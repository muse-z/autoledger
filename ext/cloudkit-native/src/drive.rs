// Two single-writer files. The phone never opens the master for writing.
use futures_channel::oneshot;
use objc2::rc::Retained;
use objc2_foundation::{
    NSFileCoordinator, NSFileCoordinatorReadingOptions as Read,
    NSFileCoordinatorWritingOptions as Write, NSFileManager, NSString, NSURL,
};
use std::{cell::RefCell, ptr::NonNull};

#[cfg(target_os = "ios")]
mod picker;

pub async fn run(action: String, body: String) -> Result<String, String> {
    #[cfg(target_os = "ios")]
    if action == "choose" {
        return picker::choose().await;
    }
    let (tx, rx) = oneshot::channel();
    std::thread::spawn(move || {
        let result = objc2::rc::autoreleasepool(|_| access(&action, &body));
        let _ = tx.send(result);
    });
    rx.await.map_err(|_| "文件同步线程退出".to_string())?
}

#[cfg(target_os = "macos")]
fn folder() -> Result<Option<Retained<NSURL>>, String> {
    let file = std::path::PathBuf::from(std::env::var_os("HOME").ok_or("找不到用户目录")?)
        .join("Library/Application Support/com.muse-z.autoledger/drive-folder");
    if !file.exists() {
        return Ok(None);
    }
    let path = std::fs::read_to_string(file).map_err(|_| "无法读取同步目录配置")?;
    let path = path.trim();
    if !std::path::Path::new(path).is_dir() {
        return Err("同步目录不可用".into());
    }
    Ok(Some(NSURL::fileURLWithPath(&NSString::from_str(path))))
}
#[cfg(target_os = "ios")]
use picker::folder;

pub fn access(action: &str, body: &str) -> Result<String, String> {
    let Some(folder) = folder()? else {
        return if action == "status" {
            Ok(String::new())
        } else {
            Err("请先选择 iCloud Drive 中的账本文件夹".into())
        };
    };
    if action == "status" {
        return Ok("linked".into());
    }
    #[cfg(target_os = "ios")]
    if !unsafe { folder.startAccessingSecurityScopedResource() } {
        return Err("文件夹授权已失效，请重新选择".into());
    }
    let result = coordinate(&folder, action, body);
    #[cfg(target_os = "ios")]
    unsafe {
        folder.stopAccessingSecurityScopedResource()
    };
    result
}

fn coordinate(folder: &NSURL, action: &str, body: &str) -> Result<String, String> {
    let master = "AutoLedger-Mac.json";
    let requests = "AutoLedger-iPhone.json";
    let phone = cfg!(target_os = "ios");
    let name = match action {
        "master" if !phone => master,
        "read" => {
            if phone {
                master
            } else {
                requests
            }
        }
        "write" => {
            if phone {
                requests
            } else {
                master
            }
        }
        "legacy" if !phone => "账本.json",
        _ => return Err("不支持的同步操作".into()),
    };
    let url = folder
        .URLByAppendingPathComponent(&NSString::from_str(name))
        .ok_or("同步路径错误")?;
    if action != "write" {
        let manager = NSFileManager::defaultManager();
        let _ = manager.startDownloadingUbiquitousItemAtURL_error(&url);
        if !phone && !manager.fileExistsAtPath(&*url.path().ok_or("同步路径错误")?) {
            return Ok(String::new());
        }
    }
    let result = RefCell::new(Err("同步文件尚未就绪，请稍后重试".to_string()));
    let accessor = block2::RcBlock::new(|ptr: NonNull<NSURL>| {
        let Some(path) = unsafe { ptr.as_ref() }.path() else {
            return;
        };
        let path = std::path::PathBuf::from(path.to_string());
        if path.is_symlink() {
            return;
        }
        let res = if action == "write" {
            let tmp = path.with_extension("json.tmp");
            use std::io::Write;
            use std::os::unix::fs::OpenOptionsExt;
            let save = || -> std::io::Result<()> {
                let mut f = std::fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .mode(0o600)
                    .open(&tmp)?;
                f.write_all(body.as_bytes())?;
                f.sync_all()?;
                std::fs::rename(&tmp, &path)
            };
            let r = save();
            if r.is_err() {
                let _ = std::fs::remove_file(&tmp);
            }
            r.map(|_| String::new())
                .map_err(|_| "写入同步文件失败，请检查文件夹权限".to_string())
        } else {
            std::fs::read_to_string(path).map_err(|_| "等待 iCloud Drive 下载同步文件".to_string())
        };
        *result.borrow_mut() = res;
    });
    let coord = NSFileCoordinator::new();
    let mut err = None;
    if action == "write" {
        coord.coordinateWritingItemAtURL_options_error_byAccessor(
            &url,
            Write::ForReplacing,
            Some(&mut err),
            &accessor,
        );
    } else {
        coord.coordinateReadingItemAtURL_options_error_byAccessor(
            &url,
            Read::WithoutChanges,
            Some(&mut err),
            &accessor,
        );
    }
    drop(accessor);
    if err.is_some() {
        return Err("请检查 iCloud Drive 文件夹和下载状态".into());
    }
    result.into_inner()
}
