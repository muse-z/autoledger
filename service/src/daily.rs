use super::{Result, V, cli, db, fetch_decoded, field, number, options, parse};
use chrono::{DateTime, Local, NaiveDate, Timelike};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};

fn save(path: &Path, text: &str) -> Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, text)
        .and_then(|_| fs::rename(tmp, path))
        .map_err(|_| "cannot save daily report".into())
}

fn due(
    today: NaiveDate,
    minutes: u32,
    next: NaiveDate,
    checked: bool,
) -> Option<(NaiveDate, bool)> {
    if next < today && (minutes >= 480 || next < today.pred_opt()?) {
        return Some((next, true));
    }
    if minutes >= 1410 && !checked {
        return Some((today, false));
    }
    None
}

fn reconcile(c: &V, day: NaiveDate) -> Result<String> {
    let validity = number(&parse(&db(
        "SELECT validity FROM mail_progress WHERE id=1;",
    )?)?)?;
    let mut o = options(c, validity, 0)?;
    // IMAP SINCE uses the server's internal date. Allow for timezone differences.
    o.since = day
        .pred_opt()
        .ok_or("invalid day")?
        .format("%d-%b-%Y")
        .to_string();
    o.limit = 80;
    let mut ids = HashSet::new();
    let mut duplicates = 0;
    let mut undated = 0;
    let sender = field(c, "sender")?;
    let subject = field(c, "subject")?;
    loop {
        let messages = fetch_decoded(&o, true).map_err(|_| "daily IMAP check failed")?;
        let last = messages.len() < o.limit as usize;
        for m in messages {
            o.after_uid = m.uid;
            if !m.from.eq_ignore_ascii_case(sender) || m.subject.trim() != subject {
                continue;
            }
            let Ok(date) = DateTime::parse_from_rfc3339(&m.date) else {
                undated += 1;
                continue;
            };
            if date.with_timezone(&Local).date_naive() == day && !ids.insert(m.legacy_id) {
                duplicates += 1;
            }
        }
        if last {
            break;
        }
    }
    let events = parse(&db(
        "SELECT json_group_array(json(payload)) FROM mail_events;",
    )?)?;
    let book = parse(&cli::book("")?)?;
    summary(day, &ids, &events, &book, duplicates, undated)
}

fn money(n: i64) -> String {
    format!("¥{}.{:02}", n / 100, n % 100)
}

fn summary(
    day: NaiveDate,
    ids: &HashSet<String>,
    events: &V,
    book: &V,
    duplicates: usize,
    undated: usize,
) -> Result<String> {
    let date = day.to_string();
    let mut sources = HashMap::new();
    let mut income = 0;
    let mut expense = 0;
    let mut refund = 0;
    let mut other = 0;
    let mut count = 0;
    let mut repeated = 0;
    let mut categories = std::collections::BTreeMap::new();
    for e in book["entries"].as_array().ok_or("missing ledger")? {
        if let Some(s) = e["source"].as_str().filter(|s| !s.is_empty()) {
            if sources.insert(s, e).is_some() && ids.contains(s) {
                repeated += 1;
            }
        }
        if e["date"] != date {
            continue;
        }
        let cents = e["cents"].as_i64().ok_or("invalid amount")?;
        match e["kind"].as_str() {
            Some("expense") => {
                expense += cents;
                *categories
                    .entry(e["category"].as_str().unwrap_or("其他"))
                    .or_insert(0) += cents;
            }
            Some("income")
                if e["category"] == "退款"
                    || e["tags"]
                        .as_array()
                        .is_some_and(|a| a.iter().any(|t| t == "退款")) =>
            {
                refund += cents
            }
            Some("income") => income += cents,
            _ => continue,
        }
        count += 1;
        if e["category"] == "其他" {
            other += 1;
        }
    }
    let mut matched = 0;
    let mut unseen = 0;
    let mut pending = vec![];
    let rows = events.as_array().ok_or("missing mail history")?;
    let mut differences = 0;
    for id in ids {
        let item = rows
            .iter()
            .flat_map(|row| row.as_array().into_iter().flatten())
            .find(|c| c["key"] == *id);
        if let Some(e) = sources.get(id.as_str()) {
            matched += 1;
            if item.is_some_and(|c| {
                c["cents"] != e["cents"] || c["date"] != e["date"] || c["kind"] != e["kind"]
            }) {
                differences += 1;
            }
            continue;
        }
        if let Some(c) = item {
            let amount = c["cents"]
                .as_i64()
                .filter(|n| *n > 0)
                .map(money)
                .unwrap_or_else(|| "金额待核".into());
            pending.push(format!(
                "{} · {}",
                amount,
                c["issues"][0]
                    .as_str()
                    .unwrap_or("请检查重复、忽略或删除记录")
            ));
        } else {
            unseen += 1;
        }
    }
    pending.sort();
    let breakdown = categories
        .into_iter()
        .map(|(name, n)| format!("{name} {}", money(n)))
        .collect::<Vec<_>>()
        .join("，");
    let mut text = format!(
        "{day} 记账日报\n\n共 {count} 笔收支，支出 {}，收入 {}，退款 {}\n支出分类：{}\n「其他」已入账 {other} 笔，可在手机补充用途。\n\n邮件核对（按邮件日期）\n匹配 {} 封，已入账 {matched} 封，已解析未入账 {} 封，未找到解析记录 {unseen} 封。\n",
        money(expense),
        money(income),
        money(refund),
        if breakdown.is_empty() {
            "无"
        } else {
            &breakdown
        },
        ids.len(),
        pending.len()
    );
    if duplicates + undated + repeated > 0 {
        text += &format!("重复邮件 {duplicates}，日期异常 {undated}，重复来源 {repeated}。\n");
    }
    if differences > 0 {
        text +=
            &format!("有 {differences} 笔的金额、日期或方向与原解析结果不同，请核对手动修改。\n");
    }
    for p in pending {
        text += &format!("• {p}\n");
    }
    if matched == ids.len() && duplicates + undated + repeated == 0 {
        text += "未发现未入账的匹配邮件。\n";
    }
    Ok(text)
}

pub(super) fn run(preview: bool) -> Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    let dir = PathBuf::from(std::env::var_os("HOME").ok_or("HOME")?)
        .join("Library/Application Support/com.muse-z.autoledger/worker");
    let reports = dir.join("reports");
    let now = Local::now();
    let today = now.date_naive();
    let c =
        parse(&fs::read_to_string(dir.join("config.json")).map_err(|_| "missing worker config")?)?;
    if preview {
        print!("{}", reconcile(&c, today)?);
        return Ok(());
    }
    fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&reports)
        .map_err(|_| "reports directory")?;
    let lock = fs::File::create(reports.join("report.lock")).map_err(|_| "report lock")?;
    lock.try_lock().map_err(|_| "daily report busy")?;
    let marker = reports.join("next-day");
    let next = match fs::read_to_string(&marker) {
        Ok(raw) => raw
            .trim()
            .parse::<NaiveDate>()
            .map_err(|_| "bad report date")?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            save(&marker, &today.to_string())?;
            today
        }
        Err(_) => return Err("cannot read report date".into()),
    };
    let draft = reports.join(format!("{today}-night.txt"));
    let Some((day, send)) = due(today, now.hour() * 60 + now.minute(), next, draft.exists()) else {
        return Ok(());
    };
    let text = reconcile(&c, day)?;
    if !send {
        save(&draft, &text)?;
        println!("night reconciliation completed {day}");
        return Ok(());
    }
    let path = reports.join(format!("{day}.txt"));
    save(&path, &text)?;
    deliver(&c, day, &text)?;
    save(
        &marker,
        &day.succ_opt().ok_or("report date overflow")?.to_string(),
    )?;
    println!("daily report delivered {day}");
    Ok(())
}

// This channel is opt-in and only delivers to the same QQ mailbox as IMAP.
fn email(c: &V, day: NaiveDate, text: &str) -> Result<()> {
    use std::io::Write;
    let o = options(c, 0, 0)?;
    if !o
        .user
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"@._+-".contains(&b))
        || o.user.matches('@').count() != 1
        || o.password.is_empty()
        || !o.password.bytes().all(|b| b.is_ascii_alphanumeric())
    {
        return Err("invalid report mailbox or authorization code".into());
    }
    // Pass the authorization code only through stdin, never argv or the file.
    let mut file = tempfile::Builder::new()
        .prefix("autoledger-")
        .tempfile()
        .map_err(|_| "report temporary file")?;
    let address = &o.user;
    let body = text.replace('\r', "").replace('\n', "\r\n");
    write!(file,"From: AutoLedger <{address}>\r\nTo: <{address}>\r\nSubject: AutoLedger {day}\r\nDate: {}\r\nMessage-ID: <autoledger-{day}-{address}>\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n{body}\r\n",Local::now().to_rfc2822()).map_err(|_|"cannot prepare report")?;
    let mut cmd = std::process::Command::new("/usr/bin/curl");
    cmd.args([
        "-q",
        "--silent",
        "--max-time",
        "40",
        "--noproxy",
        "*",
        "--url",
        "smtps://smtp.qq.com:465",
        "--mail-from",
        address,
        "--mail-rcpt",
        address,
        "--upload-file",
    ])
    .arg(file.path())
    .args(["--config", "-"]);
    cli::execute(cmd, &format!("user = \"{address}:{}\"\n", o.password), 1024)
        .map_err(|_| "daily SMTP delivery failed".to_string())?;
    Ok(())
}

fn deliver(c: &V, day: NaiveDate, text: &str) -> Result<()> {
    match c["dailyDelivery"].as_str() {
        Some("qq") => return email(c, day, text),
        None | Some("mac") => (),
        _ => return Err("unknown daily report channel".into()),
    }
    let script = r#"on run argv
display notification (item 1 of argv) with title (item 2 of argv)
end run"#;
    let message = format!(
        "{}\n{}",
        text.lines().nth(2).unwrap_or("日报已生成"),
        text.lines().nth(7).unwrap_or("")
    );
    let result = std::process::Command::new("/usr/bin/osascript")
        .args(["-e", script, "--", &message, &format!("自动记账 · {day}")])
        .status();
    if !result.is_ok_and(|s| s.success()) {
        return Err("notification failed".into());
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn schedule() {
        let d = NaiveDate::from_ymd_opt(2026, 12, 17).unwrap();
        let tomorrow = d.succ_opt().unwrap();
        assert_eq!(due(d, 1409, d, false), None);
        assert_eq!(due(d, 1410, d, false), Some((d, false)));
        assert_eq!(due(d, 1415, d, true), None);
        assert_eq!(due(tomorrow, 479, d, false), None);
        assert_eq!(due(tomorrow, 480, d, false), Some((d, true)));
        assert_eq!(due(tomorrow, 485, tomorrow, false), None);
        assert_eq!(due(tomorrow, 700, d, false), Some((d, true)));
    }
    #[test]
    fn accounts_for_missing_and_pending() {
        use serde_json::json;
        let d = NaiveDate::from_ymd_opt(2026, 12, 17).unwrap();
        let report=summary(d,&HashSet::from(["a".into(),"b".into(),"c".into()]),
            &json!([[{"key":"b","cents":45,"issues":["需核对"]}]]),
            &json!({"entries":[{"source":"a","date":"2026-12-17","cents":62500,"kind":"expense","category":"其他"},{"date":"2026-12-16","cents":100,"kind":"expense"}]}),0,0).unwrap();
        assert!(report.contains("已入账 1 封，已解析未入账 1 封，未找到解析记录 1 封"));
        assert!(report.contains("支出 ¥625.00"));
        assert!(report.contains("¥0.45"));
    }
}
