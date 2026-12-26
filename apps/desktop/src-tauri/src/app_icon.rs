use crate::store::{Settings, Store};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{image::Image, AppHandle, Emitter, Manager};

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
        Some(window) => window.set_icon(image).map_err(|error| error.to_string()),
        None => Ok(()),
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
    match settings.synced.theme().and_then(AppIcon::of_theme) {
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
