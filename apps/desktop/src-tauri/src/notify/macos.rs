//! Notifications of macOS through UserNotifications.

use super::{Note, Open, Permission};
use block2::{DynBlock, RcBlock};
use objc2::{
    define_class, msg_send,
    rc::Retained,
    runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject},
    AnyThread, DefinedClass,
};
use objc2_foundation::{NSArray, NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
    UNNotificationSettings, UNNotificationSound, UNUserNotificationCenter,
    UNUserNotificationCenterDelegate,
};
use std::{cell::Cell, path::Path, ptr::NonNull};
use tokio::sync::oneshot;
use uuid::Uuid;

pub const SETTINGS: Option<&str> =
    Some("x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.asc.desktop");

define_class!(
    // SAFETY: NSObject has no subclassing requirements and this class has no Drop.
    #[unsafe(super(NSObject))]
    #[name = "AscNotificationDelegate"]
    #[ivars = Open]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        // Without this macOS hides the notifications while a window of Asc has the keyboard.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notification: &UNNotification,
            done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            done.call((UNNotificationPresentationOptions::Banner
                | UNNotificationPresentationOptions::List
                | UNNotificationPresentationOptions::Sound,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            done: &DynBlock<dyn Fn()>,
        ) {
            let id = response.notification().request().identifier().to_string();
            if let Ok(thread) = Uuid::parse_str(&id) {
                (self.ivars())(thread);
            }
            done.call(());
        }
    }
);

/// A development build is not a bundle, and macOS would end it for asking.
fn center() -> Option<Retained<UNUserNotificationCenter>> {
    let path = NSBundle::mainBundle().bundlePath().to_string();
    path.ends_with(".app")
        .then(UNUserNotificationCenter::currentNotificationCenter)
}

/// Has to run before the start of the app ends, so a click that started Asc arrives too.
pub fn start(open: Open, _icon: &Path) {
    let Some(center) = center() else { return };
    let delegate = Delegate::alloc().set_ivars(open);
    // SAFETY: The initializer of NSObject.
    let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
    center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // The center does not keep its delegate.
    std::mem::forget(delegate);
}

/// The first call shows the question of macOS. Later ones only repeat the answer.
fn authorize(answered: impl Fn(bool) + 'static) {
    let Some(center) = center() else {
        return answered(false);
    };
    let answered = RcBlock::new(move |granted: Bool, _: *mut NSError| answered(granted.as_bool()));
    center.requestAuthorizationWithOptions_completionHandler(
        UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound,
        &answered,
    );
}

pub fn show(note: Note) -> Result<(), String> {
    authorize(move |granted| {
        let Some(center) = center().filter(|_| granted) else {
            return;
        };
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&note.title));
        content.setBody(&NSString::from_str(note.line));
        content.setSound(Some(&UNNotificationSound::defaultSound()));
        // A notification with the same name replaces the older one.
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&note.thread.to_string()),
            &content,
            None,
        );
        center.addNotificationRequest_withCompletionHandler(&request, None);
    });
    Ok(())
}

pub fn withdraw(thread: Uuid) {
    if let Some(center) = center() {
        let id = NSString::from_str(&thread.to_string());
        center.removeDeliveredNotificationsWithIdentifiers(&NSArray::from_slice(&[&*id]));
    }
}

pub async fn permission() -> Permission {
    let (sender, receiver) = oneshot::channel();
    read_permission(sender);
    receiver.await.unwrap_or(Permission::Blocked)
}

fn read_permission(sender: oneshot::Sender<Permission>) {
    let Some(center) = center() else { return };
    let sender = Cell::new(Some(sender));
    let read = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
        // SAFETY: macOS passes a live object.
        let permission = match unsafe { settings.as_ref() }.authorizationStatus() {
            UNAuthorizationStatus::Denied => Permission::Blocked,
            UNAuthorizationStatus::NotDetermined => Permission::Unasked,
            _ => Permission::Allowed,
        };
        if let Some(sender) = sender.take() {
            let _ = sender.send(permission);
        }
    });
    center.getNotificationSettingsWithCompletionHandler(&read);
}

pub async fn ask() -> Permission {
    let (sender, receiver) = oneshot::channel();
    let sender = Cell::new(Some(sender));
    authorize(move |granted| {
        if let Some(sender) = sender.take() {
            let _ = sender.send(granted);
        }
    });
    match receiver.await {
        Ok(true) => Permission::Allowed,
        _ => Permission::Blocked,
    }
}
