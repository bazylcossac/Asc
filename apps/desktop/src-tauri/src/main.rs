#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod capture;
mod codex;
mod store;

use serde::Serialize;
use std::{error::Error, sync::Mutex};
use store::{Data, Settings, Store};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

struct ShortcutStatus(Mutex<Option<String>>);

fn wayland() -> bool {
    cfg!(target_os = "linux")
        && (std::env::var("XDG_SESSION_TYPE").is_ok_and(|session| session == "wayland")
            || std::env::var_os("WAYLAND_DISPLAY").is_some())
}

fn open_chat(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = app.get_webview_window("main") {
        window.unminimize()?;
        window.show()?;
        window.set_focus()?;
        return Ok(window);
    }
    WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Asc")
        .inner_size(940., 680.)
        .min_inner_size(570., 460.)
        .center()
        .build()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    data: Data,
    autostart: bool,
    busy: bool,
    shortcut_error: Option<String>,
    codex_available: bool,
}

#[tauri::command]
fn snapshot(app: AppHandle) -> Result<Snapshot, String> {
    Ok(Snapshot {
        data: app.state::<Store>().read()?,
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        busy: app.state::<codex::RunState>().is_busy(),
        shortcut_error: app
            .state::<ShortcutStatus>()
            .0
            .lock()
            .map_err(|error| error.to_string())?
            .clone(),
        codex_available: codex::find_program().is_some(),
    })
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable()
    } else {
        manager.disable()
    }
    .map_err(|error| error.to_string())?;
    manager.is_enabled().map_err(|error| error.to_string())
}

#[tauri::command]
fn set_shortcut(app: AppHandle, shortcut: String) -> Result<Settings, String> {
    if wayland() {
        return Err("Set a system keyboard shortcut for asc-desktop --capture on Wayland.".into());
    }
    if !shortcut.contains('+') || shortcut.len() > 80 {
        return Err("Choose a key combination with at least one modifier.".into());
    }
    let replacement: Shortcut = shortcut.parse().map_err(|_| "Invalid keyboard shortcut.")?;
    let status = app.state::<ShortcutStatus>();
    let mut registration = status.0.lock().map_err(|error| error.to_string())?;
    let store = app.state::<Store>();
    let previous: Shortcut = store
        .read()?
        .settings
        .shortcut
        .parse()
        .map_err(|_| "Invalid saved shortcut.")?;
    let had_registration = registration.is_none();
    if replacement == previous && had_registration {
        return Ok(store.read()?.settings);
    }
    let manager = app.global_shortcut();
    manager
        .register(replacement)
        .map_err(|error| format!("Could not register shortcut: {error}"))?;
    if had_registration {
        if let Err(error) = manager.unregister(previous) {
            let _ = manager.unregister(replacement);
            return Err(error.to_string());
        }
    }
    let result = store.update(|data| {
        data.settings.shortcut = shortcut;
        Ok(data.settings.clone())
    });
    if result.is_err() {
        let _ = manager.unregister(replacement);
        if had_registration {
            if let Err(error) = manager.register(previous) {
                *registration = Some(error.to_string());
            }
        }
    } else {
        *registration = None;
    }
    result
}

fn setup(app: &mut tauri::App) -> Result<(), Box<dyn Error>> {
    let store = Store::load(app.path().app_local_data_dir()?).map_err(std::io::Error::other)?;
    let shortcut = store
        .read()
        .map_err(std::io::Error::other)?
        .settings
        .shortcut;
    app.manage(store);
    let shortcut_error = if wayland() {
        Some("Wayland: add asc-desktop --capture in your system’s keyboard shortcuts. Capture is also available in the menu.".into())
    } else {
        app.global_shortcut()
            .register(shortcut.as_str())
            .err()
            .map(|error| error.to_string())
    };
    app.manage(ShortcutStatus(Mutex::new(shortcut_error)));

    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);

    let open = MenuItem::with_id(app, "open", "Open conversations", true, None::<&str>)?;
    let select = MenuItem::with_id(app, "capture", "Capture a region", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Asc", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &select, &quit])?;
    TrayIconBuilder::new()
        .icon(tauri::image::Image::from_bytes(include_bytes!(
            "../icons/32x32.png"
        ))?)
        .menu(&menu)
        .tooltip("Asc")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => {
                let _ = open_chat(app);
            }
            "capture" => capture::start(app.clone()),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                let _ = open_chat(tray.app_handle());
            }
        })
        .build(app)?;

    let handle = app.handle().clone();
    if std::env::args().any(|arg| arg == "--capture") {
        capture::start(handle);
    } else if !std::env::args().any(|arg| arg == "--background") {
        open_chat(&handle)?;
    }
    Ok(())
}

fn main() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().any(|arg| arg == "--capture") {
                capture::start(app.clone());
            } else if !args.iter().any(|arg| arg == "--background") {
                let _ = open_chat(app);
            }
        }))
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ))
        .manage(capture::Selection::default())
        .manage(codex::RunState::default());
    let builder = if wayland() {
        builder
    } else {
        builder.plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, _, event| {
                    if event.state == ShortcutState::Pressed {
                        capture::start(app.clone());
                    }
                })
                .build(),
        )
    };
    let app = builder
        .setup(setup)
        .on_window_event(|window, event| {
            if window.label() == "selection" && matches!(event, tauri::WindowEvent::Destroyed) {
                capture::dismiss(window.app_handle());
            }
        })
        .invoke_handler(tauri::generate_handler![
            snapshot,
            set_autostart,
            set_shortcut,
            capture::begin_capture,
            capture::capture_preview,
            capture::finish_capture,
            capture::cancel_capture,
            capture::take_capture,
            capture::take_capture_error,
            codex::send_message,
            codex::cancel_message,
            codex::read_image,
        ])
        .build(tauri::generate_context!())
        .expect("could not start Asc Desktop");
    app.run(|app, event| match event {
        tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } => api.prevent_exit(),
        tauri::RunEvent::Exit => app.state::<codex::RunState>().cancel(),
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            let _ = open_chat(app);
        }
        _ => {}
    });
}
