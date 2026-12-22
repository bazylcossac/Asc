#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app_icon;
mod bridge;
mod capture;
mod chat;
mod claude;
mod codex;
mod questions;
mod store;
mod updates;
mod usage;

use app_icon::{AppIcon, TRAY_ID};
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

fn open_chat(app: &AppHandle) -> Result<WebviewWindow, Box<dyn Error>> {
    if let Some(window) = app.get_webview_window("main") {
        window.unminimize()?;
        window.show()?;
        window.set_focus()?;
        return Ok(window);
    }
    let settings = app
        .state::<Store>()
        .settings()
        .map_err(std::io::Error::other)?;
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Asc")
        .icon(settings.app_icon.image()?)?
        .background_color(tauri::window::Color(6, 6, 7, 255))
        .inner_size(1080., 740.)
        .min_inner_size(570., 460.)
        .center();
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(15., 17.));
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);
    Ok(builder.build()?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    version: &'static str,
    data: Data,
    autostart: bool,
    running_thread: Option<uuid::Uuid>,
    question: Option<questions::Pending>,
    answered: Vec<questions::Answered>,
    shortcut_error: Option<String>,
}

#[tauri::command]
fn snapshot(app: AppHandle) -> Result<Snapshot, String> {
    let run = app.state::<chat::RunState>();
    let (question, answered) = run.questions();
    Ok(Snapshot {
        version: env!("CARGO_PKG_VERSION"),
        data: app.state::<Store>().read()?,
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        running_thread: run.thread(),
        question,
        answered,
        shortcut_error: app
            .state::<ShortcutStatus>()
            .0
            .lock()
            .map_err(|error| error.to_string())?
            .clone(),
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
fn set_app_icon(app: AppHandle, icon: AppIcon) -> Result<AppIcon, String> {
    let store = app.state::<Store>();
    let previous = store.settings()?.app_icon;
    if icon == previous {
        return Ok(icon);
    }

    let tray = app.tray_by_id(TRAY_ID).ok_or("Asc tray is unavailable.")?;
    let window = app
        .get_webview_window("main")
        .ok_or("Asc window is unavailable.")?;
    let next_image = icon.image().map_err(|error| error.to_string())?;
    let previous_image = previous.image().map_err(|error| error.to_string())?;

    tray.set_icon(Some(next_image.clone()))
        .map_err(|error| error.to_string())?;
    let result = window
        .set_icon(next_image)
        .map_err(|error| error.to_string())
        .and_then(|()| {
            store.update(|data| {
                data.settings.app_icon = icon;
                Ok(icon)
            })
        });
    if result.is_err() {
        let _ = tray.set_icon(Some(previous_image.clone()));
        let _ = window.set_icon(previous_image);
    }
    result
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
    let settings = store.settings().map_err(std::io::Error::other)?;
    app.manage(store);
    let shortcut_error = if wayland() {
        Some("Wayland: add asc-desktop --capture in your system’s keyboard shortcuts. Capture is also available in the menu.".into())
    } else {
        app.global_shortcut()
            .register(settings.shortcut.as_str())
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
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(settings.app_icon.image()?)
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

    bridge::start(app.handle());
    let handle = app.handle().clone();
    if std::env::args().any(|arg| arg == "--capture") {
        capture::start(handle);
    } else if !std::env::args().any(|arg| arg == "--background") {
        open_chat(&handle)?;
    }
    Ok(())
}

fn main() {
    if bridge::started_by_browser() {
        bridge::relay();
    }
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
        .manage(chat::RunState::default())
        .manage(questions::Secrets::default());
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
            set_app_icon,
            set_shortcut,
            capture::begin_capture,
            capture::capture_preview,
            capture::finish_capture,
            capture::cancel_capture,
            capture::take_capture,
            capture::take_capture_error,
            chat::send_message,
            chat::cancel_message,
            chat::read_image,
            chat::edit_thread,
            chat::provider_status,
            chat::sign_in,
            questions::answer_question,
            questions::fill_secrets,
            updates::check_update,
            updates::open_link,
        ])
        .build(tauri::generate_context!())
        .expect("could not start Asc Desktop");
    app.run(|app, event| match event {
        tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } => api.prevent_exit(),
        tauri::RunEvent::Exit => app.state::<chat::RunState>().cancel(),
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            let _ = open_chat(app);
        }
        _ => {}
    });
}
