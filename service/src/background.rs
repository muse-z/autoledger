use super::{Result, V, db, field, json, parse};
use mail_native::cli;
use std::{fs, path::Path, process::Command};

#[allow(dead_code)]
#[path = "../../ext/cloudkit-native/src/drive.rs"]
mod drive;

fn read_settings(storage: &V, key: &str, default: &str) -> Result<V> {
    parse(storage[key].as_str().unwrap_or(default))
}
fn file(op: &str, body: &str) -> Result<String> {
    objc2::rc::autoreleasepool(|_| drive::access(op, body))
}

pub fn sync(root: &Path) -> Result<()> {
    let pending = merge(root, V::Null)?;
    // Never hold the app writer lock while waiting for the subscription CLI.
    if pending {
        let raw = cli::suggest()?;
        if !raw.is_empty() {
            merge(root, parse(&raw)?)?;
        }
    }
    Ok(())
}

fn merge(root: &Path, suggestion: V) -> Result<bool> {
    let lock = fs::File::create(root.join("writer.lock")).map_err(|_| "writer lock unavailable")?;
    match lock.try_lock() {
        Ok(()) => (),
        Err(fs::TryLockError::WouldBlock) => {
            println!("sync delegated to running app");
            return Ok(false);
        }
        Err(_) => return Err("writer lock failed".into()),
    }
    // The GUI app owns this file. Only read its preferences after obtaining the lock.
    let storage = parse(
        &fs::read_to_string(
            root.parent()
                .ok_or("bad root")?
                .join("com.example.app/storage.json"),
        )
        .map_err(|_| "client settings missing")?,
    )?;
    let app = read_settings(&storage, "ledger.drive.v1", "{}")?;
    let enabled = read_settings(&storage, "ledger.cloud.v2", "{}")?["enabled"] == true;
    let after = read_settings(&storage, "ledger.inbox.seq", "0")?
        .as_u64()
        .ok_or("invalid inbox position")?;
    let previous = db("SELECT body FROM background_drive WHERE id=1;")?;
    let bg = if previous.is_empty() {
        json!({})
    } else {
        parse(&previous)?
    };
    let ledger = field(&app, "ledger")?;
    if !bg.is_null() && bg["ledger"].is_string() && bg["ledger"] != ledger {
        return Err("ledger changed".into());
    }
    let mut rev = app["revision"].as_u64().ok_or("missing revision")?;
    let mut replies = app["replies"].clone();
    if let Some(r) = bg["revision"].as_u64().filter(|r| *r > rev) {
        rev = r;
        replies = bg["replies"].clone();
    }
    // The UI has a separate cursor so it can still present deferred items.
    // Continue beyond the first page even if the UI stays closed for months.
    let after = after.max(bg["through"].as_u64().unwrap_or(0));
    let snapshot = parse(&cli::book("")?)?;
    let rows = parse(&db(&format!(
        "SELECT json_group_array(json_object('seq',seq,'items',json(payload))) FROM
        (SELECT seq,payload FROM mail_events WHERE seq>{after} ORDER BY seq LIMIT 500);"
    ))?)?;
    let through = rows
        .as_array()
        .and_then(|items| items.last())
        .and_then(|row| row["seq"].as_u64())
        .unwrap_or(after);
    // A missing cloud directory must not block local mail processing.
    let master = if enabled {
        file("master", "")
    } else {
        Ok(String::new())
    };
    let requests = if enabled && master.is_ok() {
        file("read", "")
    } else {
        Ok(String::new())
    };
    let request = match &requests {
        Ok(v) if !v.is_empty() => parse(v),
        _ => Ok(V::Null),
    };
    let now = chrono::Utc::now().timestamp_millis() as u64;
    let pending = read_settings(&storage, "ledger.mail.pending.v1", "[]")?;
    let handled = read_settings(&storage, "ledger.mail.v1", "{}")?["handled"].clone();
    let input = json!({"suggestion":suggestion,"snapshot":snapshot,"after":after,"rows":rows,"pending":pending,
        "handled":handled.as_array().cloned().unwrap_or_default(),"replies":replies,
        "requests":request.as_ref().ok(),"ledger":ledger,"now":now});
    let result = parse(&cli::execute(
        Command::new(root.join("worker/merge")),
        &input.to_string(),
        40 * 1024 * 1024,
    )?)?;
    let mut next = result["book"].clone();
    next["syncMeta"] = result["meta"].clone();
    if next["version"] != 2
        || !next["entries"].is_array()
        || !result["replies"].is_object()
        || next["entries"].as_array().unwrap().len()
            < snapshot["entries"].as_array().ok_or("invalid book")?.len()
    {
        return Err("merge integrity check failed".into());
    }
    let changed = next != snapshot;
    let mut payload = json!({"format":"ledger-master-v1","ledger":ledger,"revision":rev,"book":result["book"],
        "meta":result["meta"],"replies":result["replies"]});
    let old = match &master {
        Ok(raw) if !raw.is_empty() => parse(raw),
        _ => Ok(V::Null),
    };
    if let Ok(v) = &old {
        if !v.is_null()
            && (v["ledger"] != ledger
                || v["format"] != "ledger-master-v1"
                || v["revision"].as_u64().is_none_or(|r| r > rev))
        {
            return Err("refusing to replace different or newer master".into());
        }
    }
    let publish = enabled
        && old
            .as_ref()
            .is_ok_and(|v| *v != payload || bg.is_object() && bg["revision"].is_null());
    if replies != result["replies"] || publish {
        rev = now.max(rev + 1)
    }
    payload["revision"] = json!(rev);
    let state =
        json!({"ledger":ledger,"revision":rev,"replies":result["replies"],"through":through});
    if changed || bg != state {
        // Reserve the outgoing revision with the book. A retry after a failed
        // upload can publish the committed snapshot without reapplying edits.
        let mut sql = String::from("BEGIN IMMEDIATE;\n");
        if changed {
            let body = next.to_string().replace('\'', "''");
            if body.len() > 32 * 1024 * 1024 {
                return Err("snapshot too large".into());
            }
            sql += &format!(
                "INSERT INTO books(revision,body) SELECT max(revision)+1,'{body}' FROM books;\nDELETE FROM books WHERE revision<=(SELECT max(revision)-3 FROM books);\n"
            );
        }
        let data = state.to_string().replace('\'', "''");
        sql += &format!("INSERT OR REPLACE INTO background_drive VALUES(1,'{data}');\nCOMMIT;");
        db(&sql)?;
    }
    println!(
        "merge added={} review={} accepted={} conflicts={} entries={}",
        result["added"],
        result["review"],
        result["accepted"],
        result["conflicts"],
        next["entries"].as_array().unwrap().len()
    );
    master?;
    old?;
    if publish {
        file("write", &payload.to_string())?;
        println!("published revision={rev}");
    }
    requests?;
    request?;
    Ok(next["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["needsCategory"] == true))
}
