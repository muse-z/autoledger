use super::*;
use objc2::{
    DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send,
    rc::Allocated,
    runtime::{AnyClass, AnyObject, Bool},
};
use objc2_foundation::{
    NSArray, NSObject, NSObjectProtocol, NSURLBookmarkCreationOptions as Create,
    NSURLBookmarkResolutionOptions as Resolve, NSUserDefaults,
};
type Reply = oneshot::Sender<Result<String, String>>;
thread_local! {static ACTIVE:RefCell<Option<Retained<FolderPicker>>>=const{RefCell::new(None)};}
fn key() -> Retained<NSString> {
    NSString::from_str("LedgerDirectoryBookmark")
}
fn remember(url: &NSURL) -> Result<String, String> {
    if !unsafe { url.startAccessingSecurityScopedResource() } {
        return Err("无法访问所选文件夹".into());
    }
    let data = url.bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
        Create::MinimalBookmark,
        None,
        None,
    );
    unsafe { url.stopAccessingSecurityScopedResource() };
    let data = data.map_err(|_| "保存文件夹授权失败")?;
    unsafe { NSUserDefaults::standardUserDefaults().setObject_forKey(Some(&data), &key()) };
    Ok("linked".into())
}
pub fn folder() -> Result<Option<Retained<NSURL>>, String> {
    let Some(data) = NSUserDefaults::standardUserDefaults().dataForKey(&key()) else {
        return Ok(None);
    };
    let mut stale = Bool::NO;
    let url = unsafe {
        NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
            &data,
            Resolve::WithoutUI,
            None,
            &mut stale,
        )
    }
    .map_err(|_| "文件夹授权失效，请重新选择")?;
    if stale.as_bool() {
        remember(&url)?;
    }
    Ok(Some(url))
}

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name="LedgerDrivePicker"]
    #[ivars=RefCell<Option<Reply>>]
    struct FolderPicker;
    unsafe impl NSObjectProtocol for FolderPicker {}
    impl FolderPicker {
        #[unsafe(method(documentPicker:didPickDocumentsAtURLs:))]
        fn picked(&self,_picker:&AnyObject,urls:&NSArray<NSURL>){
            self.finish(urls.firstObject().ok_or("没有选择文件夹".to_string()).and_then(|u|remember(&u)));
        }
        #[unsafe(method(documentPickerWasCancelled:))]
        fn cancel(&self,_picker:&AnyObject){self.finish(Err("已取消选择".into()))}
        #[unsafe(method(presentationControllerDidDismiss:))]
        fn dismissed(&self,_controller:&AnyObject){self.finish(Err("已取消选择".into()))}
    }
);
impl FolderPicker {
    fn finish(&self, result: Result<String, String>) {
        if let Some(tx) = self.ivars().borrow_mut().take() {
            let _ = tx.send(result);
        }
        dispatch2::DispatchQueue::main().exec_async(|| {
            ACTIVE.with_borrow_mut(|a| {
                a.take();
            })
        });
    }
}
#[link(name = "UniformTypeIdentifiers", kind = "framework")]
unsafe extern "C" {
    static UTTypeFolder: &'static AnyObject;
}
fn show(tx: Reply) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    if ACTIVE.with_borrow(|a| a.is_some()) {
        return;
    }
    // UIKit presents a folder in place (not a copy); its delegate is weak.
    unsafe {
        let (Some(app_class), Some(picker_class)) = (
            AnyClass::get(c"UIApplication"),
            AnyClass::get(c"UIDocumentPickerViewController"),
        ) else {
            return;
        };
        let app: Retained<AnyObject> = msg_send![app_class, sharedApplication];
        let windows: Retained<NSArray<AnyObject>> = msg_send![&app, windows];
        let Some(window) = windows.iter().find(|w| {
            let key: bool = msg_send![&**w, isKeyWindow];
            key
        }) else {
            return;
        };
        let Some(mut top): Option<Retained<AnyObject>> = msg_send![&window, rootViewController]
        else {
            return;
        };
        while let Some(child) = msg_send![&top, presentedViewController] {
            top = child;
        }
        let types = NSArray::from_slice(&[UTTypeFolder]);
        let alloc: Allocated<AnyObject> = msg_send![picker_class, alloc];
        let picker: Retained<AnyObject> =
            msg_send![alloc,initForOpeningContentTypes:&*types,asCopy:false];
        let delegate = FolderPicker::alloc(mtm).set_ivars(RefCell::new(Some(tx)));
        let delegate: Retained<FolderPicker> = msg_send![super(delegate), init];
        let _: () = msg_send![&picker,setDelegate:&*delegate];
        let sheet: Option<Retained<AnyObject>> = msg_send![&picker, presentationController];
        if let Some(sheet) = sheet {
            let _: () = msg_send![&sheet,setDelegate:&*delegate];
        }
        ACTIVE.with_borrow_mut(|a| *a = Some(delegate));
        let done: Option<&block2::DynBlock<dyn Fn()>> = None;
        let _: () = msg_send![&top,presentViewController:&*picker,animated:true,completion:done];
    }
}
pub async fn choose() -> Result<String, String> {
    let (tx, rx) = oneshot::channel();
    dispatch2::DispatchQueue::main().exec_async(move || show(tx));
    rx.await.map_err(|_| "无法打开文件夹选择器".to_string())?
}
