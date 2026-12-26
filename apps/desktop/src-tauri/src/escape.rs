//! Esc closes an open card even while another app has the keyboard.
//!
//! The system gives a shortcut to one app only, so the app in use does not get this key. That
//! is why Asc takes it only while there is a card to close, and gives it back right after.

use crate::{capture, overlay, placing};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Shortcut, ShortcutState};

/// The key is still down after it closed a card.
#[derive(Default)]
pub struct Held(AtomicBool);

/// Esc alone. The shortcut for a capture always has a modifier, so they cannot be the same.
fn key() -> Shortcut {
    Shortcut::new(None, Code::Escape)
}

pub fn is_key(shortcut: &Shortcut) -> bool {
    *shortcut == key()
}

/// The card that Esc closes from another app: of the open ones, the one used last. A folded
/// card waits for a reply while the user works, so it leaves the key to the other app.
fn target(app: &AppHandle) -> Option<String> {
    // Esc ends these two before anything else.
    if capture::selecting(app) || placing::active(app) {
        return None;
    }
    // A window of Asc handles the key itself.
    if keyboard::is_here(app) {
        return None;
    }
    let mut open = overlay::open_cards(app);
    open.retain(|window| !overlay::is_folded(app, window.label()));
    open.pop().map(|window| window.label().to_owned())
}

/// Takes the key or gives it back. Call after a card shows, hides or folds, and after the
/// keyboard moves.
pub fn sync(app: &AppHandle) {
    // Wayland has no shortcuts for apps.
    if crate::wayland() {
        return;
    }
    let target_app = app.clone();
    let _ = app.run_on_main_thread(move || {
        let app = target_app;
        let shortcuts = app.global_shortcut();
        let wanted = target(&app).is_some();
        if wanted == shortcuts.is_registered(key()) {
            return;
        }
        if wanted {
            // Another app can own the key. Esc then works only in the card.
            let _ = shortcuts.register(key());
        } else if !app.state::<Held>().0.load(Ordering::Relaxed) {
            // A held key repeats, and the app in use would get the rest of this press.
            let _ = shortcuts.unregister(key());
        }
    });
}

pub fn pressed(app: &AppHandle, state: ShortcutState) {
    let held = state == ShortcutState::Pressed;
    app.state::<Held>().0.store(held, Ordering::Relaxed);
    if !held {
        return sync(app);
    }
    // The page knows what is open in the card, for example a menu.
    if let Some(label) = target(app) {
        let _ = app.emit_to(&label, "asc:escape", &label);
    }
}

#[cfg(not(windows))]
pub mod keyboard {
    use tauri::{AppHandle, Manager};

    /// The events of the windows are enough here.
    pub fn watch(_: &AppHandle) {}

    pub fn is_here(app: &AppHandle) -> bool {
        let windows = app.webview_windows();
        let mut windows = windows.values();
        windows.any(|window| window.is_focused().unwrap_or(false))
    }
}

/// A page can report the focus although Windows refused to bring its window to the front, so
/// this asks the system.
#[cfg(windows)]
pub mod keyboard {
    use std::{ptr::null_mut, sync::OnceLock};
    use tauri::AppHandle;
    use windows_sys::Win32::{
        Foundation::HWND,
        UI::{
            Accessibility::{SetWinEventHook, HWINEVENTHOOK},
            WindowsAndMessaging::{
                GetForegroundWindow, GetWindowThreadProcessId, EVENT_SYSTEM_FOREGROUND,
                WINEVENT_OUTOFCONTEXT,
            },
        },
    };

    static APP: OnceLock<AppHandle> = OnceLock::new();

    /// Follows the window in front. Call on the main thread, which reads messages.
    pub fn watch(app: &AppHandle) {
        if APP.set(app.clone()).is_err() {
            return;
        }
        let event = EVENT_SYSTEM_FOREGROUND;
        // SAFETY: The callback lives as long as the program and does not run in other apps.
        unsafe {
            SetWinEventHook(
                event,
                event,
                null_mut(),
                Some(changed),
                0,
                0,
                WINEVENT_OUTOFCONTEXT,
            )
        };
    }

    unsafe extern "system" fn changed(
        _: HWINEVENTHOOK,
        _: u32,
        _: HWND,
        _: i32,
        _: i32,
        _: u32,
        _: u32,
    ) {
        if let Some(app) = APP.get() {
            super::sync(app);
        }
    }

    pub fn is_here(_: &AppHandle) -> bool {
        let mut process = 0;
        // SAFETY: Both functions accept any window, and the id goes to a valid pointer.
        unsafe { GetWindowThreadProcessId(GetForegroundWindow(), &mut process) };
        process == std::process::id()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_esc_without_modifiers_closes_a_card() {
        assert!(is_key(&"Escape".parse().unwrap()));
        assert!(!is_key(&"Shift+Escape".parse().unwrap()));
        assert!(!is_key(&"CommandOrControl+Shift+Space".parse().unwrap()));
    }
}
