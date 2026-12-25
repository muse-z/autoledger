//! 记账本的邮件扩展：通过 IMAP（TLS）拉取邮件，解码成纯文本交给 TSX 识别账单。
//! TSX 层的 `net` 只有明文 TCP，做不了 TLS，所以收信放在 Rust 里。

#[cfg(target_os = "macos")]
pub mod cli;

use std::net::{TcpStream, ToSocketAddrs};
use std::time::Duration;

use mail_parser::MessageParser;
use nsh_core::prelude::*;

#[native_module("mail-native")]
fn native(registry: &mut Registry) {
    registry.module::<Mail>();
}

/// 拉取邮件的参数。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct FetchOptions {
    /// IMAP 服务器，例如 imap.qq.com。
    pub host: String,
    /// 端口，默认 993（TLS）。
    #[prop(default = 993)]
    pub port: u32,
    /// 邮箱账号。
    pub user: String,
    /// 密码或授权码（QQ、163 等需要在网页版开启 IMAP 后生成的授权码）。
    pub password: String,
    #[prop(default)]
    pub keychain: bool,
    /// 邮箱文件夹，默认 INBOX。
    #[prop(default = String::from("INBOX"))]
    pub mailbox: String,
    /// 只取这一天及之后的邮件，IMAP 日期格式 `2-Dec-2026`。
    pub since: String,
    /// 只取 UID 大于它的邮件（增量拉取），0 表示不限。
    #[prop(default)]
    pub after_uid: u32,
    #[prop(default)]
    pub expected_validity: u32,
    /// 按 UID 升序取下一页，默认 100。
    #[prop(default = 100)]
    pub limit: u32,
    /// 只取发件人包含其中任一字符串的邮件（服务器端 FROM 过滤）；空则不限。
    #[prop(default)]
    pub senders: Vec<String>,
}

/// 一封解码后的邮件。
#[derive(Debug, Clone, PartialEq, JsObject)]
pub struct MailMessage {
    /// 邮件在该文件夹中的 UID。
    pub uid: u32,
    /// 文件夹的 UIDVALIDITY；它变了说明 UID 重新编号。
    pub uid_validity: u32,
    /// 与 Python 旧账本的 Message-ID 摘要一致，UID 重置时仍可查重。
    pub legacy_id: String,
    /// 发件人，`名字 <地址>`。
    pub from: String,
    /// 主题。
    pub subject: String,
    /// 发信时间，RFC 3339；解析不到时为空。
    pub date: String,
    /// 正文纯文本（HTML 邮件已转成文本）。
    pub text: String,
}

/// IMAP 收信。
#[module]
pub struct Mail;

#[module]
impl Mail {
    /// Read the background worker's durable results without exposing its configuration.
    pub async fn inbox(after: u32) -> Result<String, String> {
        #[cfg(target_os = "macos")]
        {
            let (tx, rx) = futures_channel::oneshot::channel();
            std::thread::spawn(move || {
                let _ = tx.send(cli::database(include_str!("inbox.sql"), &format!(
                    "SELECT json_group_array(json_object('seq',seq,'items',json(payload))) FROM
                    (SELECT seq,payload FROM mail_events WHERE seq>{after} ORDER BY seq LIMIT 20);"
                )));
            });
            rx.await.map_err(|_| "读取后台账目失败".to_string())?
        }
        #[cfg(not(target_os = "macos"))]
        { let _ = after; Ok("[]".into()) }
    }

    /// Receipts from the last background merge, committed with the same snapshot.
    pub async fn background() -> Result<String, String> {
        #[cfg(target_os = "macos")]
        {
            let (tx, rx) = futures_channel::oneshot::channel();
            std::thread::spawn(move || {
                let _ = tx.send(cli::database(include_str!("inbox.sql"),
                    "SELECT body FROM background_drive WHERE id=1;"));
            });
            rx.await.map_err(|_| "读取后台同步状态失败".to_string())?
        }
        #[cfg(not(target_os = "macos"))]
        { Ok(String::new()) }
    }

    /// Mac SQLite snapshot. Empty input reads the latest committed revision.
    pub async fn book(body: String) -> Result<String, String> {
        #[cfg(target_os = "macos")]
        {
            let (tx, rx) = futures_channel::oneshot::channel();
            std::thread::spawn(move || {
                let _ = tx.send(hold_writer().and_then(|_| cli::book(&body)));
            });
            rx.await.map_err(|_| "账本线程退出".to_string())?
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = body;
            Err("此平台使用设备存储".into())
        }
    }

    /// 根据用户刚修改的备注为一笔其他收支推荐分类。
    pub async fn suggest() -> Result<String, String> {
        #[cfg(target_os = "macos")]
        {
            let (tx, rx) = futures_channel::oneshot::channel();
            std::thread::spawn(move || { let _ = tx.send(cli::suggest()); });
            rx.await.map_err(|_| "分类线程退出".to_string())?
        }
        #[cfg(not(target_os = "macos"))]
        { Ok(String::new()) }
    }

    /// 用本机 CLI 解析交易或生成邮件筛选规则。
    pub async fn analyze(provider: String, prompt: String) -> Result<String, String> {
        #[cfg(target_os = "macos")]
        {
            let (tx, rx) = futures_channel::oneshot::channel();
            std::thread::spawn(move || {
                let _ = tx.send(cli::run(&provider, &prompt));
            });
            rx.await.map_err(|_| "解析线程退出".to_string())?
        }
        #[cfg(not(target_os = "macos"))]
        {
            let _ = (provider, prompt);
            Err("请在 Mac 上运行本地 AI".into())
        }
    }

    /// 连接邮箱，按条件拉取邮件并解码。在后台线程中进行，不会卡住界面。
    pub async fn fetch(options: FetchOptions) -> Result<Vec<MailMessage>, String> {
        let (tx, rx) = futures_channel::oneshot::channel();
        std::thread::spawn(move || {
            let _ = tx.send(fetch_blocking(&options));
        });
        rx.await.map_err(|_| "收信线程意外退出".to_string())?
    }

    /// 验证登录后才允许更新本机钥匙串。
    pub async fn test(options: FetchOptions) -> Result<bool, String> {
        let (tx, rx) = futures_channel::oneshot::channel();
        std::thread::spawn(move || {
            let result = connect(&options).and_then(|mut session| {
                let _ = session.logout();
                credentials::remember(&options)
            });
            let _ = tx.send(result);
        });
        rx.await.map_err(|_| "收信线程意外退出".to_string())?
    }
}

mod credentials;
mod paging;

type Session = imap::Session<native_tls::TlsStream<TcpStream>>;

const TIMEOUT: Duration = Duration::from_secs(30);

fn connect(o: &FetchOptions) -> Result<Session, String> {
    let host = o.host.trim();
    if host.is_empty() || o.user.trim().is_empty() {
        return Err("请填写服务器、账号和授权码".into());
    }
    let password = credentials::resolve(o)?;
    let port = u16::try_from(o.port).map_err(|_| "端口不正确".to_string())?;
    let addr = (host, port)
        .to_socket_addrs()
        .map_err(|e| format!("找不到服务器 {host}：{e}"))?
        .next()
        .ok_or_else(|| format!("找不到服务器 {host}"))?;
    let tcp = TcpStream::connect_timeout(&addr, TIMEOUT).map_err(|e| format!("连接 {host}:{port} 失败：{e}"))?;
    tcp.set_read_timeout(Some(TIMEOUT)).ok();
    tcp.set_write_timeout(Some(TIMEOUT)).ok();
    let tls = native_tls::TlsConnector::new().map_err(|e| format!("TLS 初始化失败：{e}"))?;
    let stream = tls.connect(host, tcp).map_err(|e| format!("TLS 握手失败：{e}"))?;
    let mut client = imap::Client::new(stream);
    client.read_greeting().map_err(|e| format!("服务器没有正常响应：{e}"))?;
    let mut session = client
        .login(o.user.trim(), &password)
        .map_err(|(e, _)| format!("登录失败，请检查账号和授权码（不是登录密码）：{e}"))?;
    // Only NetEase needs ID. QQ replies with an untagged ID that imap 2.4
    // cannot parse, leaving the tagged response queued for the next command.
    if matches!(host, "imap.163.com" | "imap.126.com") {
        session.run_command_and_check_ok(r#"ID ("name" "autoledger" "version" "1.0")"#)
            .map_err(|_| "邮箱客户端身份验证失败")?;
    }
    Ok(session)
}

fn quote(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\""))
}

/// 由参数拼出 UID SEARCH 条件（仅 ASCII 的发件人进服务器端过滤，其余留给 TSX）。
fn search_query(o: &FetchOptions) -> String {
    // The date window applies only to initial sync. An advancing SINCE
    // would discard earlier unseen UIDs after a long sleep or slow backfill.
    let mut q = if o.after_uid > 0 {
        format!("UID {}:*", o.after_uid.saturating_add(1))
    } else {
        format!("SINCE {}", o.since.trim())
    };
    let senders: Vec<&str> = o
        .senders
        .iter()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && s.is_ascii())
        .collect();
    // 有非 ASCII 的发件人时不在服务器端过滤，免得漏掉。
    let all_ascii = o.senders.iter().all(|s| s.trim().is_ascii());
    if all_ascii && !senders.is_empty() {
        // OR a (OR b c) ...
        let mut expr = format!("FROM {}", quote(senders[senders.len() - 1]));
        for s in senders[..senders.len() - 1].iter().rev() {
            expr = format!("OR FROM {} {expr}", quote(s));
        }
        q = format!("{q} {expr}");
    }
    q
}

#[cfg(target_os = "macos")]
fn legacy_id(msg: &mail_parser::Message<'_>, body: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let id = msg.header_raw("Message-ID").unwrap_or_default().trim();
    format!("legacy:{:x}", Sha256::digest(if id.is_empty() { body } else { id.as_bytes() }))
}

#[cfg(not(target_os = "macos"))]
fn legacy_id(_: &mail_parser::Message<'_>, _: &[u8]) -> String { String::new() }

fn fetch_blocking(o: &FetchOptions) -> Result<Vec<MailMessage>, String> {
    fetch_decoded(o, false)
}

// The worker matches the parsed mailbox, never the display name.
pub fn fetch_decoded(o: &FetchOptions, address_only: bool) -> Result<Vec<MailMessage>, String> {
    let mut session = connect(o)?;
    let result = (|| {
        let mailbox = session
            .examine(o.mailbox.trim())
            .map_err(|e| format!("打开文件夹 {} 失败：{e}", o.mailbox))?;
        let uid_validity = mailbox.uid_validity.ok_or("缺少 UIDVALIDITY")?;
        if address_only && uid_validity != o.expected_validity {
            return Err("UIDVALIDITY changed; verify migration cursor".into());
        }
        let mut options = o.clone();
        options.after_uid = paging::cursor(o.expected_validity, uid_validity, o.after_uid);
        let ids = session
            .uid_search(search_query(&options))
            .map_err(|e| format!("搜索邮件失败：{e}"))?;
        let uids = paging::page(ids, options.after_uid, o.limit);
        if uids.is_empty() {
            return Ok(Vec::new());
        }
        let set = uids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
        // BODY.PEEK 不会把邮件标成已读。
        let fetches = session
            .uid_fetch(set, "(UID BODY.PEEK[])")
            .map_err(|e| format!("下载邮件失败：{e}"))?;
        let parser = MessageParser::default();
        let mut out = Vec::new();
        for f in fetches.iter() {
            let (Some(uid), Some(body)) = (f.uid, f.body()) else { continue };
            let Some(msg) = parser.parse(body) else { continue };
            let from = msg
                .from()
                .and_then(|a| a.first())
                .map(|a| match (a.name(), a.address()) {
                    (_, addr) if address_only => addr.unwrap_or_default().to_owned(),
                    (Some(n), Some(addr)) => format!("{n} <{addr}>"),
                    (None, Some(addr)) => addr.to_string(),
                    (Some(n), None) => n.to_string(),
                    _ => String::new(),
                })
                .unwrap_or_default();
            let mut text = msg.body_text(0).map(|t| t.into_owned()).unwrap_or_default();
            if text.chars().count() > 20_000 {
                text = text.chars().take(20_000).collect();
            }
            out.push(MailMessage {
                uid,
                uid_validity,
                legacy_id: legacy_id(&msg, body),
                from,
                subject: msg.subject().unwrap_or_default().to_string(),
                date: msg.date().map(|d| d.to_rfc3339()).unwrap_or_default(),
                text,
            });
        }
        out.sort_by_key(|m| m.uid);
        if !out.iter().map(|m| m.uid).eq(uids) {
            return Err("邮件下载或解码不完整，保留原进度".into());
        }
        Ok(out)
    })();
    let _ = session.logout();
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn opts() -> FetchOptions {
        FetchOptions {
            host: "imap.example.com".into(),
            port: 993,
            user: "u".into(),
            password: "p".into(),
            keychain: false,
            mailbox: "INBOX".into(),
            since: "1-Dec-2026".into(),
            after_uid: 0,
            expected_validity: 0,
            limit: 100,
            senders: vec![],
        }
    }

    #[test]
    fn query_since_only() {
        assert_eq!(search_query(&opts()), "SINCE 1-Dec-2026");
    }

    #[test]
    fn query_with_uid_and_senders() {
        let o = FetchOptions { after_uid: 41, senders: vec!["cmbchina.com".into(), "apple.com".into(), "alipay".into()], ..opts() };
        assert_eq!(
            search_query(&o),
            r#"UID 42:* OR FROM "cmbchina.com" OR FROM "apple.com" FROM "alipay""#
        );
    }

    #[test]
    fn non_ascii_sender_skips_server_filter() {
        let o = FetchOptions { senders: vec!["招商银行".into(), "apple.com".into()], ..opts() };
        assert_eq!(search_query(&o), "SINCE 1-Dec-2026");
    }

    #[test]
    fn decodes_gbk_html_mail() {
        let raw = b"From: =?GBK?B?1dDJzNL40NA=?= <ccsvc@message.cmbchina.com>\r\nSubject: =?GBK?B?0MXTw7+ou/O30cDgzOHQ0A==?=\r\nDate: Tue, 1 Dec 2026 12:00:00 +0800\r\nContent-Type: text/html; charset=GBK\r\n\r\n<p>\xc4\xfa\xb5\xc4\xd0\xc5\xd3\xc3\xbf\xa8\xcf\xfb\xb7\xd1\xc8\xcb\xc3\xf1\xb1\xd2 25.80</p>\r\n";
        let msg = MessageParser::default().parse(&raw[..]).unwrap();
        assert_eq!(msg.from().unwrap().first().unwrap().name(), Some("招商银行"));
        assert!(msg.body_text(0).unwrap().contains("您的信用卡消费人民币 25.80"));
    }
}

// Keep ownership for the lifetime of the in-memory book, not just for one save.
#[cfg(target_os = "macos")]
fn hold_writer() -> Result<(), String> {
    static OWNER: std::sync::OnceLock<std::fs::File> = std::sync::OnceLock::new();
    if OWNER.get().is_some() { return Ok(()); }
    let dir = std::path::PathBuf::from(std::env::var_os("HOME").ok_or("缺少 HOME")?)
        .join("Library/Application Support/com.muse-z.autoledger");
    std::fs::create_dir_all(&dir).map_err(|_| "无法创建账本目录")?;
    let file = std::fs::File::create(dir.join("writer.lock")).map_err(|_| "无法打开账本锁")?;
    for _ in 0..300 {
        if OWNER.get().is_some() { return Ok(()); }
        if file.try_lock().is_ok() {
            let _ = OWNER.set(file);
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    Err("另一个进程正在使用账本".into())
}
