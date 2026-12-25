// Only compiled on Mac. Never interpolate model output or user text into a shell.
use sha2::{Digest, Sha256};
use std::{
    io::{Read, Write},
    os::unix::process::CommandExt,
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

fn command(provider: &str) -> Result<Command, String> {
    let args: &[&str] = match provider {
        "codex" => &[
            "exec",
            "--ephemeral",
            "--ignore-user-config",
            "--skip-git-repo-check",
            "--sandbox",
            "read-only",
            "-c",
            "features.shell_tool=false",
            "-c",
            "web_search=\"disabled\"",
            "-",
        ],
        "claude" => &[
            "-p",
            "--no-session-persistence",
            "--tools",
            "",
            "--strict-mcp-config",
            "--permission-mode",
            "dontAsk",
            "--setting-sources",
            "",
        ],
        "pi" => &[
            "--print",
            "--no-session",
            "--no-tools",
            "--no-mcp",
            "--no-extensions",
            "--no-skills",
            "--no-context-files",
            "--no-prompt-templates",
            "--no-approve",
        ],
        _ => return Err("未知 CLI".into()),
    };
    let home = std::env::var("HOME").map_err(|_| "缺少 HOME")?;
    let path = format!("{home}/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin");
    let mut cmd = Command::new(provider);
    cmd.args(args)
        .env_clear()
        .env("HOME", home)
        .env("PATH", path)
        .env("LANG", "en_US.UTF-8");
    Ok(cmd)
}

pub fn execute(mut cmd: Command, input: &str, limit: u64) -> Result<String, String> {
    let dir = tempfile::tempdir().map_err(|_| "无法创建临时目录")?;
    let mut child = cmd
        .current_dir(dir.path())
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "无法启动本地 CLI，请检查安装路径")?;
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let bytes = input.as_bytes().to_vec();
    let writer = thread::spawn(move || stdin.write_all(&bytes));
    let reader = thread::spawn(move || {
        let mut out = String::new();
        stdout.take(limit + 1).read_to_string(&mut out).map(|_| out)
    });
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return Err("CLI 执行失败，请检查本机登录、额度和版本".into()),
            Ok(None) if start.elapsed() < Duration::from_secs(90) => {
                thread::sleep(Duration::from_millis(80))
            }
            _ => {
                // Kill the private process group, including CLI wrappers.
                unsafe {
                    libc::kill(-(child.id() as i32), libc::SIGKILL);
                }
                let _ = child.wait();
                return Err("本地服务超时".into());
            }
        }
    }
    writer.join().ok().and_then(Result::ok).ok_or("输入失败")?;
    let out = reader.join().ok().and_then(Result::ok).ok_or("读取失败")?;
    if out.len() as u64 > limit {
        return Err("返回内容过长".into());
    }
    Ok(out.trim().to_owned())
}

// Only an opaque digest and the validated JSON response enter the retry cache.
pub fn database(schema: &str, sql: &str) -> Result<String, String> {
    use std::os::unix::fs::DirBuilderExt;
    #[cfg(test)]
    let dir = TEST_DB.with(|tmp| tmp.path().to_owned());
    #[cfg(not(test))]
    let dir = std::path::PathBuf::from(std::env::var_os("HOME").ok_or("缺少 HOME")?)
        .join("Library/Application Support/com.muse-z.autoledger");
    std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir)
        .map_err(|_| "无法创建数据库目录")?;
    let mut cmd = Command::new("/usr/bin/sqlite3");
    cmd.args(["-batch", "-bail", "-init", "/dev/null"])
        .arg(dir.join("ledger.sqlite3"));
    execute(cmd, &format!("{schema}\n{sql}\n"), 32 * 1024 * 1024)
}

pub fn run(provider: &str, prompt: &str) -> Result<String, String> {
    let cmd = command(provider)?;
    if prompt.len() > 65536 {
        return Err("单封邮件过长，请手动核对".into());
    }
    let key = format!("{:x}", Sha256::digest(format!("{provider}\0{prompt}")));
    let cached = database(
        include_str!("cache.sql"),
        &format!("SELECT response FROM ai_cache WHERE id='{key}';"),
    )?;
    if !cached.is_empty() {
        return Ok(cached);
    }
    let raw = execute(cmd, prompt, 131072)?;
    let parsed: serde_json::Value =
        serde_json::from_str(&raw).map_err(|_| "CLI 未返回有效 JSON")?;
    if !parsed["transactions"].is_array() && !parsed["senders"].is_array() {
        return Err("CLI 返回格式错误".into());
    }
    let json = parsed.to_string();
    database(
        include_str!("cache.sql"),
        &format!(
            "INSERT OR REPLACE INTO ai_cache(id,response) VALUES('{key}','{}');",
            json.replace('\'', "''")
        ),
    )?;
    Ok(json)
}

// The three most recent commits remain available for local recovery.
// JSON serialization keeps untrusted text on one SQL line (no sqlite dot commands).
pub fn book(body: &str) -> Result<String, String> {
    let schema = include_str!("book.sql");
    if body.is_empty() {
        return database(
            schema,
            "SELECT body FROM books ORDER BY revision DESC LIMIT 1;",
        );
    }
    let value: serde_json::Value = serde_json::from_str(body).map_err(|_| "账本格式错误")?;
    if value["version"] != 2 || !value["entries"].is_array() || !value["accounts"].is_array() {
        return Err("无法保存无效账本".into());
    }
    let json = value.to_string();
    if json.len() > 32 * 1024 * 1024 - 1 {
        return Err("账本超过 32 MiB".into());
    }
    database(
        schema,
        &include_str!("save.sql").replace("__BODY__", &json.replace('\'', "''")),
    )
}

#[cfg(test)]
thread_local! {
    static TEST_DB: tempfile::TempDir = tempfile::tempdir().unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_roundtrip() {
        assert_eq!(book("").unwrap(), "");
        let body = r#"{"version":2,"entries":[{"note":"O'Neill\n.quit 中文"}],"accounts":[]}"#;
        book(body).unwrap();
        assert!(book("broken").is_err());
        let parse = |s: &str| serde_json::from_str::<serde_json::Value>(s).unwrap();
        assert_eq!(parse(&book("").unwrap()), parse(body));
    }

    #[test]
    fn rejects_unknown_executables() {
        assert!(command("other").is_err());
    }

    #[test]
    #[ignore = "Requires an authenticated local subscription CLI"]
    fn live_synthetic_transaction() {
        let provider = std::env::var("LEDGER_TEST_CLI").unwrap();
        let prompt = r#"只输出一个 JSON 对象 {"transactions":[{"cents":整数分}]}。虚构测试邮件：咖啡店消费人民币18.90元，余额99元。只提取消费。"#;
        let result = run(&provider, prompt).unwrap();
        let data: serde_json::Value = serde_json::from_str(&result).unwrap();
        assert_eq!(data["transactions"][0]["cents"], 1890);
        assert_eq!(run(&provider, prompt).unwrap(), result);
    }
}

#[path = "suggest.rs"]
mod suggestion;
pub use suggestion::suggest;
