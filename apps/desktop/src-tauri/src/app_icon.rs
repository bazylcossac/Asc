use crate::{
    custom_themes,
    store::{Settings, Store},
};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{image::Image, AppHandle, Emitter, Manager, WebviewWindow};

pub const TRAY_ID: &str = "asc-tray";

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum AppIcon {
    #[default]
    Meadow,
    Fireflies,
    Sunset,
    Aurora,
    Canyon,
    Glacier,
    Sakura,
    Coast,
    Dark,
    Light,
}

macro_rules! icon_bytes {
    ($name:literal) => {
        include_bytes!(concat!("../../ui/icons/", $name, ".png"))
    };
}

impl AppIcon {
    pub fn image(self) -> tauri::Result<Image<'static>> {
        let bytes: &[u8] = match self {
            Self::Meadow => icon_bytes!("meadow"),
            Self::Fireflies => icon_bytes!("fireflies"),
            Self::Sunset => icon_bytes!("sunset"),
            Self::Aurora => icon_bytes!("aurora"),
            Self::Canyon => icon_bytes!("canyon"),
            Self::Glacier => icon_bytes!("glacier"),
            Self::Sakura => icon_bytes!("sakura"),
            Self::Coast => icon_bytes!("coast"),
            Self::Dark => icon_bytes!("dark"),
            Self::Light => icon_bytes!("light"),
        };
        Ok(Image::from_bytes(bytes)?.to_owned())
    }

    /// Every theme has an icon with its name.
    fn of_theme(theme: &str) -> Option<Self> {
        serde_json::from_value(theme.into()).ok()
    }
}

impl Settings {
    pub fn icon(&self) -> AppIcon {
        self.plain_icon.unwrap_or(self.app_icon)
    }

    fn set_icon(&mut self, icon: AppIcon) {
        if matches!(icon, AppIcon::Dark | AppIcon::Light) {
            self.plain_icon = Some(icon);
        } else {
            self.plain_icon = None;
            self.app_icon = icon;
        }
    }
}

/// One change at a time, so the last one stays. The icons change on the main thread, which
/// must not wait for this.
static CHANGING: Mutex<()> = Mutex::new(());

/// Shows the icon in the tray and in the window that is open.
fn show(app: &AppHandle, icon: AppIcon) -> Result<(), String> {
    let image = icon.image().map_err(|error| error.to_string())?;
    #[cfg(not(target_os = "macos"))]
    app.tray_by_id(TRAY_ID)
        .ok_or("Asc tray is unavailable.")?
        .set_icon(Some(image.clone()))
        .map_err(|error| error.to_string())?;
    match app.get_webview_window("main") {
        Some(window) => window
            .set_icon(image)
            .and_then(|()| show_in_taskbar(&window))
            .map_err(|error| error.to_string()),
        None => Ok(()),
    }
}

/// Tauri sets only the small icon of a window. The Windows taskbar shows the large one, and
/// without it the icon of the exe, which is always Meadow. The window owns the small icon until
/// the next one replaces it, so both can use the same handle.
pub fn show_in_taskbar(window: &WebviewWindow) -> tauri::Result<()> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SendMessageW, ICON_BIG, ICON_SMALL, WM_GETICON, WM_SETICON,
        };
        let target = window.clone();
        // The main thread gets this after the change of the small icon.
        window.run_on_main_thread(move || {
            if let Ok(handle) = target.hwnd() {
                unsafe {
                    let icon = SendMessageW(handle.0, WM_GETICON, ICON_SMALL as usize, 0);
                    SendMessageW(handle.0, WM_SETICON, ICON_BIG as usize, icon);
                }
            }
        })?;
    }
    #[cfg(not(windows))]
    let _ = window;
    Ok(())
}

/// Windows connects a program with its shortcut in the Start menu and then shows the icon of
/// the shortcut in the taskbar, whatever icon the window has. A program with an identifier of
/// its own shows the icon of its window.
#[cfg(windows)]
pub mod taskbar {
    use std::{ffi::OsStr, fs, os::windows::ffi::OsStrExt, path::PathBuf};
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;

    /// Has to run before the first window.
    pub fn separate(identifier: &str) {
        let id = format!("{identifier}.window");
        let Some(program) = std::env::current_exe()
            .ok()
            .and_then(|path| Some(path.file_name()?.to_string_lossy().into_owned()))
        else {
            return;
        };
        if pins().iter().any(|pin| holds_back(pin, &program, &id)) {
            return;
        }
        let wide: Vec<u16> = OsStr::new(&id).encode_wide().chain([0]).collect();
        let result = unsafe { SetCurrentProcessExplicitAppUserModelID(wide.as_ptr()) };
        if result < 0 {
            eprintln!("The taskbar shows the icon of the shortcut: {result:#x}");
        }
    }

    /// The shortcuts that the user pinned to the taskbar.
    fn pins() -> Vec<Vec<u8>> {
        let folder = std::env::var_os("APPDATA").map(|data| {
            PathBuf::from(data).join("Microsoft/Internet Explorer/Quick Launch/User Pinned/TaskBar")
        });
        let files = folder.and_then(|folder| fs::read_dir(folder).ok());
        let files = files.into_iter().flatten().flatten();
        files
            .filter_map(|file| fs::read(file.path()).ok())
            .collect()
    }

    /// Asc pinned without this identifier would get a second button next to the pinned one.
    pub(super) fn holds_back(pin: &[u8], program: &str, id: &str) -> bool {
        let wide = |text: &str| -> Vec<u8> {
            let units = text.encode_utf16();
            units.flat_map(u16::to_le_bytes).collect()
        };
        let has = |part: &[u8]| pin.windows(part.len()).any(|bytes| bytes == part);
        (has(program.as_bytes()) || has(&wide(program))) && !has(&wide(id))
    }
}

fn change(app: &AppHandle, icon: AppIcon) -> Result<(), String> {
    let store = app.state::<Store>();
    let previous = store.settings()?.icon();
    if icon == previous {
        return Ok(());
    }
    let result = show(app, icon).and_then(|()| {
        store.update(|data| {
            data.settings.set_icon(icon);
            Ok(())
        })
    });
    match &result {
        Ok(()) => {
            let _ = app.emit("asc:app-icon", icon);
        }
        Err(_) => {
            let _ = show(app, previous);
        }
    }
    result
}

#[tauri::command(async)]
pub fn set_app_icon(app: AppHandle, icon: AppIcon) -> Result<AppIcon, String> {
    let _changing = CHANGING.lock().map_err(|error| error.to_string())?;
    change(&app, icon).map(|()| icon)
}

/// A new theme brings its icon. The user can still choose another one until the next theme.
pub fn follow_theme(app: &AppHandle) -> Result<(), String> {
    let _changing = CHANGING.lock().map_err(|error| error.to_string())?;
    let settings = app.state::<Store>().settings()?;
    let icon = match custom_themes::active(app) {
        Some(custom) => custom.theme.scene,
        None => settings.synced.theme().and_then(AppIcon::of_theme),
    };
    match icon {
        Some(icon) => change(app, icon),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_theme_has_an_icon() {
        for theme in [
            "dark",
            "light",
            "meadow",
            "fireflies",
            "sunset",
            "aurora",
            "canyon",
            "glacier",
            "sakura",
            "coast",
        ] {
            assert!(AppIcon::of_theme(theme).unwrap().image().is_ok(), "{theme}");
        }
        assert_eq!(AppIcon::of_theme("from the future"), None);
    }

    #[cfg(windows)]
    #[test]
    fn a_pinned_asc_keeps_one_button() {
        let wide =
            |text: &str| -> Vec<u8> { text.encode_utf16().flat_map(u16::to_le_bytes).collect() };
        let holds =
            |pin: &[u8]| taskbar::holds_back(pin, "asc-desktop.exe", "com.asc.desktop.window");
        let target = [b"L\0".to_vec(), wide("C:\\Asc Desktop\\asc-desktop.exe")].concat();
        assert!(holds(&target));
        assert!(holds(b"C:\\Asc Desktop\\asc-desktop.exe"));
        assert!(holds(&[target.clone(), wide("com.asc.desktop")].concat()));
        assert!(!holds(&[target, wide("com.asc.desktop.window")].concat()));
        assert!(!holds(&wide("C:\\chrome.exe")));
        assert!(!holds(b""));
    }

    /// An unknown icon would make an older Asc put the whole history aside.
    #[test]
    fn an_older_version_can_read_the_settings_with_a_plain_icon() {
        let mut settings = Settings::default();
        settings.set_icon(AppIcon::Sakura);
        settings.set_icon(AppIcon::Dark);
        assert_eq!(settings.icon(), AppIcon::Dark);
        let saved = serde_json::to_value(&settings).unwrap();
        assert_eq!(
            (&saved["appIcon"], &saved["plainIcon"]),
            (&"sakura".into(), &"dark".into())
        );
        settings.set_icon(AppIcon::Coast);
        assert_eq!(settings.icon(), AppIcon::Coast);
        assert_eq!(settings.plain_icon, None);
    }
}
