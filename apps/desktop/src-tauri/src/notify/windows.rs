//! Toasts. Windows returns a click through COM, also after the toast has moved to the
//! notification center, where the events of the toast itself no longer arrive. The same way
//! starts Asc again when it was closed.

use super::{Note, Open, Permission};
use std::{path::Path, sync::Arc};
use uuid::Uuid;
use windows::{
    core::{implement, IUnknown, Interface, Ref, BOOL, GUID, HSTRING, PCWSTR},
    Data::Xml::Dom::XmlDocument,
    Win32::{
        Foundation::CLASS_E_NOAGGREGATION,
        System::Com::{
            CoInitializeEx, CoRegisterClassObject, IClassFactory, IClassFactory_Impl,
            CLSCTX_LOCAL_SERVER, COINIT_MULTITHREADED, REGCLS_MULTIPLEUSE,
        },
        UI::Notifications::{
            INotificationActivationCallback, INotificationActivationCallback_Impl,
            NOTIFICATION_USER_INPUT_DATA,
        },
    },
    UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager},
};

/// The shortcut in the Start menu has the plain identifier but knows nothing of the clicks, so
/// notifications have one of their own. A development build must not take over the clicks of
/// the installed Asc.
const ID: &str = if cfg!(debug_assertions) {
    "com.asc.desktop.notifications.dev"
} else {
    "com.asc.desktop.notifications"
};
const CLICKS: GUID = if cfg!(debug_assertions) {
    GUID::from_u128(0x0e4f3a52_7c0b_4f0e_9b61_6d2a4f1c8b37)
} else {
    GUID::from_u128(0xa6c1f7d4_2b95_4d38_8e0a_51f3c97e2d60)
};
const GROUP: &str = "threads";
pub const SETTINGS: Option<&str> = Some("ms-settings:notifications");

pub fn start(open: Open, icon: &Path) {
    if let Err(error) = register(icon) {
        eprintln!("Asc could not register its notifications: {error}");
    }
    std::thread::spawn(move || match listen(open) {
        // The registration lasts as long as this thread.
        Ok(()) => loop {
            std::thread::park();
        },
        Err(error) => eprintln!("Asc cannot receive clicks on notifications: {error}"),
    });
}

/// The name and the icon of the notifications, and what a click calls.
fn register(icon: &Path) -> std::io::Result<()> {
    let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    let clicks = format!("{{{CLICKS:?}}}");
    // A development build runs only with its own server, so a click cannot start it.
    if !cfg!(debug_assertions) {
        let program = std::env::current_exe()?;
        let path = format!("Software\\Classes\\CLSID\\{clicks}\\LocalServer32");
        // In the background, because the click then opens the window with its thread.
        let command = format!("\"{}\" --background", program.display());
        user.create_subkey(path)?.0.set_value("", &command)?;
    }
    let (key, _) = user.create_subkey(format!("Software\\Classes\\AppUserModelId\\{ID}"))?;
    let name = if cfg!(debug_assertions) {
        "Asc Desktop (dev)"
    } else {
        "Asc Desktop"
    };
    key.set_value("DisplayName", &name)?;
    key.set_value("IconUri", &icon.as_os_str())?;
    key.set_value("CustomActivator", &clicks)
}

fn listen(open: Open) -> windows::core::Result<()> {
    let factory: IClassFactory = Factory(open).into();
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok()?;
        CoRegisterClassObject(&CLICKS, &factory, CLSCTX_LOCAL_SERVER, REGCLS_MULTIPLEUSE)?;
    }
    Ok(())
}

#[implement(IClassFactory)]
struct Factory(Open);

impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(
        &self,
        outer: Ref<IUnknown>,
        interface: *const GUID,
        object: *mut *mut core::ffi::c_void,
    ) -> windows::core::Result<()> {
        if outer.is_some() {
            return Err(CLASS_E_NOAGGREGATION.into());
        }
        let clicks: INotificationActivationCallback = Clicks(Arc::clone(&self.0)).into();
        // SAFETY: COM passes valid pointers.
        unsafe { clicks.query(interface, object).ok() }
    }

    fn LockServer(&self, _: BOOL) -> windows::core::Result<()> {
        Ok(())
    }
}

#[implement(INotificationActivationCallback)]
struct Clicks(Open);

impl INotificationActivationCallback_Impl for Clicks_Impl {
    fn Activate(
        &self,
        _: &PCWSTR,
        launch: &PCWSTR,
        _: *const NOTIFICATION_USER_INPUT_DATA,
        _: u32,
    ) -> windows::core::Result<()> {
        // SAFETY: Windows passes the text of the `launch` attribute.
        let launch = unsafe { launch.to_string() }.unwrap_or_default();
        if let Ok(thread) = Uuid::parse_str(&launch) {
            (self.0)(thread);
        }
        Ok(())
    }
}

/// The title is the user's own text. Characters that XML does not allow would lose the toast.
fn escaped(text: &str) -> String {
    let mut safe = String::with_capacity(text.len());
    for letter in text.chars() {
        match letter {
            '&' => safe.push_str("&amp;"),
            '<' => safe.push_str("&lt;"),
            '>' => safe.push_str("&gt;"),
            '\u{fffe}' | '\u{ffff}' => {}
            _ if letter.is_control() => safe.push(' '),
            _ => safe.push(letter),
        }
    }
    safe
}

fn xml(note: &Note) -> String {
    format!(
        r#"<toast launch="{}"><visual><binding template="ToastGeneric"><text>{}</text><text>{}</text></binding></visual></toast>"#,
        note.thread,
        escaped(&note.title),
        escaped(note.line)
    )
}

fn tag(thread: Uuid) -> HSTRING {
    HSTRING::from(thread.simple().to_string())
}

pub fn show(note: Note) -> Result<(), String> {
    toast(&note).map_err(|error| error.to_string())
}

fn toast(note: &Note) -> windows::core::Result<()> {
    let page = XmlDocument::new()?;
    page.LoadXml(&HSTRING::from(xml(note)))?;
    let toast = ToastNotification::CreateToastNotification(&page)?;
    toast.SetTag(&tag(note.thread))?;
    toast.SetGroup(&HSTRING::from(GROUP))?;
    ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(ID))?.Show(&toast)
}

pub fn withdraw(thread: Uuid) {
    // It fails when the user has already removed the toast.
    let _ = ToastNotificationManager::History().and_then(|history| {
        history.RemoveGroupedTagWithId(&tag(thread), &HSTRING::from(GROUP), &HSTRING::from(ID))
    });
}

pub async fn permission() -> Permission {
    let setting = ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(ID))
        .and_then(|notifier| notifier.Setting());
    match setting {
        // Windows can have no answer before the first toast.
        Ok(NotificationSetting::Enabled) | Err(_) => Permission::Allowed,
        Ok(_) => Permission::Blocked,
    }
}

/// Windows allows notifications until the user turns them off.
pub async fn ask() -> Permission {
    permission().await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{sync::mpsc, time::Duration};
    use windows::Win32::System::Com::CoCreateInstance;

    #[test]
    fn a_title_cannot_break_the_toast() {
        let note = Note {
            thread: Uuid::nil(),
            title: "</text><a b=\"c\"> & \u{1}\u{ffff}żółć 🌊".into(),
            line: "Line",
        };
        let page = XmlDocument::new().unwrap();
        page.LoadXml(&HSTRING::from(xml(&note))).unwrap();
        let texts = page.GetElementsByTagName(&HSTRING::from("text")).unwrap();
        assert_eq!(texts.Length().unwrap(), 2);
        let title = texts.Item(0).unwrap().InnerText().unwrap();
        assert_eq!(title, "</text><a b=\"c\"> &  żółć 🌊");
        let toast = page.DocumentElement().unwrap();
        let launch = toast.GetAttribute(&HSTRING::from("launch")).unwrap();
        assert_eq!(launch, Uuid::nil().to_string());
    }

    /// Shows a real toast, which has to be clicked within 40 seconds.
    #[test]
    #[ignore = "shows a notification and waits for a click"]
    fn a_click_on_a_toast_comes_back() {
        let (sender, clicks) = mpsc::channel();
        let icon = std::env::temp_dir().join("asc-notification-test.png");
        std::fs::write(&icon, crate::app_icon::AppIcon::default().bytes()).unwrap();
        start(Arc::new(move |thread| sender.send(thread).unwrap()), &icon);
        std::thread::sleep(Duration::from_millis(500));

        // The way Windows calls Asc.
        let direct = Uuid::new_v4();
        unsafe {
            CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
            let callback: INotificationActivationCallback =
                CoCreateInstance(&CLICKS, None, CLSCTX_LOCAL_SERVER).unwrap();
            let launch = HSTRING::from(direct.to_string());
            callback.Activate(&HSTRING::from(ID), &launch, &[]).unwrap();
        }
        let wait = Duration::from_secs(5);
        assert_eq!(clicks.recv_timeout(wait), Ok(direct));

        let note = |title: &str| Note {
            thread: Uuid::from_u128(7),
            title: title.into(),
            line: "Click this notification.",
        };
        let kept = || {
            let history = ToastNotificationManager::History().unwrap();
            let kept = history.GetHistoryWithId(&HSTRING::from(ID)).unwrap();
            kept.Size().unwrap()
        };
        show(note("An older test")).unwrap();
        withdraw(Uuid::from_u128(7));
        std::thread::sleep(Duration::from_millis(500));
        assert_eq!(kept(), 0);
        show(note("Asc test")).unwrap();
        let clicked = clicks.recv_timeout(Duration::from_secs(40));

        withdraw(Uuid::from_u128(7));
        let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
        let key = format!("Software\\Classes\\AppUserModelId\\{ID}");
        user.delete_subkey_all(key).unwrap();
        std::fs::remove_file(icon).unwrap();
        assert_eq!(clicked, Ok(Uuid::from_u128(7)));
    }
}
