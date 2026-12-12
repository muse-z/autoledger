use super::FetchOptions;

#[cfg(target_os = "macos")]
const SERVICE: &str = "com.muse-z.autoledger.imap";

#[cfg(target_os = "macos")]
fn identity(o: &FetchOptions) -> String {
    format!(
        "{:?}",
        (o.host.trim().to_ascii_lowercase(), o.port, o.user.trim())
    )
}

pub fn resolve(o: &FetchOptions) -> Result<String, String> {
    if !o.password.is_empty() {
        return Ok(o.password.clone());
    }
    #[cfg(target_os = "macos")]
    if o.keychain {
        let bytes = security_framework::passwords::get_generic_password(SERVICE, &identity(o))
            .map_err(|_| "无法读取钥匙串，请重新填写授权码并测试连接")?;
        return String::from_utf8(bytes).map_err(|_| "授权码格式异常".into());
    }
    Err("请填写邮箱授权码".into())
}

#[cfg(target_os = "macos")]
pub fn remember(o: &FetchOptions) -> Result<bool, String> {
    if !o.password.is_empty() {
        security_framework::passwords::set_generic_password(
            SERVICE,
            &identity(o),
            o.password.as_bytes(),
        )
        .map_err(|_| "邮箱连接成功，但钥匙串写入失败")?;
    }
    Ok(true)
}

#[cfg(not(target_os = "macos"))]
pub fn remember(_: &FetchOptions) -> Result<bool, String> {
    Ok(false)
}

#[cfg(all(test, target_os = "macos"))]
#[test]
#[ignore = "Requires an unlocked Mac login keychain"]
fn keychain_roundtrip() {
    let mut o = FetchOptions {
        host: "example.invalid".into(),
        user: format!("test-{:?}", std::time::SystemTime::now()),
        port: 993,
        mailbox: "INBOX".into(),
        password: "synthetic-example".into(),
        keychain: false,
        since: String::new(),
        after_uid: 0,
        expected_validity: 0,
        limit: 1,
        senders: vec![],
    };
    assert!(remember(&o).unwrap());
    let password = std::mem::take(&mut o.password);
    o.keychain = true;
    let result = resolve(&o);
    security_framework::passwords::delete_generic_password(SERVICE, &identity(&o)).unwrap();
    assert_eq!(result.unwrap(), password);
    assert!(resolve(&o).is_err());
}
