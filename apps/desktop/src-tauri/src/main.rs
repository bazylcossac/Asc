#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod access;
mod account;
mod app_icon;
mod branch;
mod bridge;
mod capture;
mod chat;
mod claude;
mod codex;
mod custom_themes;
mod dashboard;
mod dictation;
mod edit;
mod escape;
mod files;
mod followup;
mod git;
mod glass;
mod hold;
mod install;
mod language;
mod limits;
mod overlay;
mod placing;
mod project;
mod questions;
mod queue;
#[cfg(target_os = "macos")]
mod region;
#[cfg(windows)]
mod region_windows;
mod retention;
mod side;
mod store;
mod suggestions;
mod synced;
mod theme_maker;
mod threads;
mod titles;
mod updates;
mod usage;

use app_icon::TRAY_ID;
use serde::Serialize;
use std::{collections::HashMap, error::Error, sync::Mutex};
use store::{Settings, Store};
use tauri::{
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

/// In one place, because the macro may stand in the program only once.
fn context() -> tauri::Context {
    tauri::generate_context!()
}

pub fn open_chat(app: &AppHandle) -> Result<WebviewWindow, Box<dyn Error>> {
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
        .icon(settings.icon().image()?)?
        .initialization_script(synced::first_look(&settings))
        .initialization_script(custom_themes::first_look(app))
        .background_color(custom_themes::window_color(app))
        .inner_size(1080., 740.)
        .min_inner_size(570., 460.)
        .center();
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16., 27.));
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);
    let window = builder.build()?;
    app_icon::show_in_taskbar(&window)?;
    Ok(window)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    version: &'static str,
    data: threads::Overview,
    /// The thread the window has open.
    messages: Option<Vec<store::Message>>,
    /// Something the user has to know about the history, once.
    notice: Option<String>,
    autostart: bool,
    running: Vec<chat::Running>,
    /// The messages that wait. A page in the browser has no queue.
    queues: Option<HashMap<uuid::Uuid, queue::Shown>>,
    /// The threads whose last reply ended because of a limit. A page in the browser gets none.
    limits: Option<HashMap<uuid::Uuid, limits::Shown>>,
    /// New threads here can work on the computer. Those from the browser only chat.
    can_act: bool,
    shortcut_error: Option<String>,
    /// This session can detect held modifiers globally.
    can_hold: bool,
    hold_error: Option<String>,
    /// This system can turn speech into text.
    can_dictate: bool,
    /// This system can draw the overlay as Liquid Glass.
    glass: bool,
    /// The settings show where chats open on them.
    screens: Vec<overlay::Screen>,
    /// The app exchanges the synced settings with its own account. Otherwise an open
    /// dashboard does it with the account of the website.
    account_syncs: bool,
}

// Commands that touch the disk or a long history run outside the main thread.
#[tauri::command(async)]
fn snapshot(window: WebviewWindow, thread: Option<uuid::Uuid>) -> Result<Snapshot, String> {
    state_for(window.app_handle(), window.label(), thread)
}

fn state_for(app: &AppHandle, label: &str, thread: Option<uuid::Uuid>) -> Result<Snapshot, String> {
    let store = app.state::<Store>();
    let running = app.state::<chat::RunState>();
    let can_act = !dashboard::is_page(label);
    // A message that leaves the queue meanwhile is then in both, and the page shows one.
    let queues = can_act.then(|| app.state::<queue::Queues>().list(&running));
    let (data, messages) = store.view(|data| {
        let open = data
            .conversations
            .iter()
            .find(|item| Some(item.id) == thread);
        (
            threads::Overview::of(data, can_act),
            open.map(|item| item.messages.clone()),
        )
    })?;
    Ok(Snapshot {
        version: env!("CARGO_PKG_VERSION"),
        data,
        messages,
        // The overlay is too small for it and can stay hidden.
        notice: (label == "main").then(|| store.take_notice()).flatten(),
        autostart: app.autolaunch().is_enabled().unwrap_or(false),
        running: running.list(!can_act),
        queues,
        limits: can_act.then(|| app.state::<limits::Limits>().list()),
        can_act,
        shortcut_error: app
            .state::<ShortcutStatus>()
            .0
            .lock()
            .map_err(|error| error.to_string())?
            .clone(),
        can_hold: hold::supported(app),
        hold_error: hold::error(app),
        can_dictate: dictation::SUPPORTED,
        glass: glass::supported(),
        screens: overlay::screens(app),
        account_syncs: account::signed_in(app),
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
    let settings = store.settings()?;
    if settings.hold_keys.parse::<Shortcut>().ok() == Some(replacement) {
        return Err(hold::CONFLICT.into());
    }
    let previous: Shortcut = settings
        .shortcut
        .parse()
        .map_err(|_| "Invalid saved shortcut.")?;
    if replacement == previous && registration.is_none() {
        return Ok(settings);
    }
    replace_registration(
        &app,
        Some(previous),
        Some(replacement),
        &mut registration,
        || {
            store.update(|data| {
                data.settings.shortcut = shortcut;
                Ok(data.settings.clone())
            })
        },
    )
}

/// Keep the old binding if registration or persistence fails. A modifier-only
/// hold, or a disabled hold, has no system shortcut to register.
fn replace_registration<T>(
    app: &AppHandle,
    previous: Option<Shortcut>,
    replacement: Option<Shortcut>,
    error: &mut Option<String>,
    save: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let previous = previous.filter(|_| error.is_none());
    if previous == replacement {
        let value = save()?;
        *error = None;
        return Ok(value);
    }
    let manager = app.global_shortcut();
    if let Some(replacement) = replacement {
        manager
            .register(replacement)
            .map_err(|error| format!("Could not register shortcut: {error}"))?;
    }
    if let Some(previous) = previous {
        if let Err(error) = manager.unregister(previous) {
            if let Some(replacement) = replacement {
                let _ = manager.unregister(replacement);
            }
            return Err(error.to_string());
        }
    }
    let result = save();
    if result.is_err() {
        if let Some(replacement) = replacement {
            let _ = manager.unregister(replacement);
        }
        if let Some(previous) = previous {
            *error = manager.register(previous).err().map(|e| e.to_string());
        }
    } else {
        *error = None;
    }
    result
}

fn setup(app: &mut tauri::App, updated: bool) -> Result<(), Box<dyn Error>> {
    #[cfg(windows)]
    app_icon::taskbar::separate(&app.config().identifier);
    app.manage(custom_themes::Themes::load(
        app.path().app_local_data_dir()?,
    ));
    let store = Store::load(app.path().app_local_data_dir()?).map_err(std::io::Error::other)?;
    let settings = store.settings().map_err(std::io::Error::other)?;
    let queues = queue::Queues::load(&store).map_err(std::io::Error::other)?;
    if let Err(error) = files::clean(&store, &queues) {
        eprintln!("Asc could not delete unsent files: {error}");
    }
    app.manage(queues);
    app.manage(limits::Limits::load(&store).map_err(std::io::Error::other)?);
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
    hold::start(app.handle(), &settings);
    escape::keyboard::watch(app.handle());

    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);

    let menu = settings.language.menu(app.handle())?;
    let tray = TrayIconBuilder::with_id(TRAY_ID);
    #[cfg(target_os = "macos")]
    let tray = tray.icon_templated(tauri::include_image!("icons/asc-menu.png"));
    #[cfg(not(target_os = "macos"))]
    let tray = tray.icon(settings.icon().image()?);
    tray.menu(&menu)
        .tooltip("Asc")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => {
                let _ = open_chat(app);
            }
            "capture" => capture::start(app.clone()),
            "quick" => {
                let _ = overlay::open(app);
            }
            "dark" => {
                if let Err(error) = custom_themes::use_dark(app) {
                    eprintln!("Could not switch to the dark theme: {error}");
                }
            }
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

    // Asc waits in the background for the shortcut. The user can turn this off in Settings.
    // A development build needs its own server, so it must not start with the system.
    if !cfg!(debug_assertions) && !settings.autostart_offered && app.autolaunch().enable().is_ok() {
        app.state::<Store>()
            .update(|data| {
                data.settings.autostart_offered = true;
                Ok(())
            })
            .map_err(std::io::Error::other)?;
    }

    bridge::start(app.handle());
    account::sync(app.handle());
    retention::start(app.handle());
    limits::start(app.handle());
    let handle = app.handle().clone();
    updates::start(&handle);
    if !updated && std::env::args().any(|arg| arg == "--capture") {
        capture::start(handle);
    } else if updated || !std::env::args().any(|arg| arg == "--background") {
        open_chat(&handle)?;
    }
    // The first shortcut then opens the chat as fast as every later one.
    let _ = overlay::prepare(app.handle(), overlay::LABEL);
    Ok(())
}

fn main() {
    if bridge::started_by_browser() {
        bridge::relay();
    }
    if files::started_to_read() {
        files::read_and_exit();
    }
    // An update restarts Asc with the old arguments, but the user clicked in the window.
    let updated = updates::just_installed();
    let builder = tauri::Builder::default();
    // A start in the background must not take the keyboard from the app in use.
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(
        updated || !std::env::args().any(|arg| arg == "--background" || arg == "--capture"),
    );
    let builder = builder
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
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .manage(capture::Selection::default())
        .manage(chat::RunState::default())
        .manage(overlay::Overlay::default())
        .manage(files::Drafts::default())
        .manage(escape::Held::default())
        .manage(placing::Placing::default())
        .manage(questions::Secrets::default())
        .manage(suggestions::Suggesting::default())
        .manage(followup::Followups::default())
        .manage(side::Side::default())
        .manage(theme_maker::Making::default())
        .manage(dashboard::Pages::default())
        .manage(account::AccountState::default())
        .manage(install::InstallState::default())
        .manage(updates::Updates::default());
    let builder = if wayland() {
        builder
    } else {
        builder.plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if escape::is_key(shortcut) {
                        escape::pressed(app, event.state);
                    } else if !hold::handle(app, shortcut, event.state)
                        && event.state == ShortcutState::Pressed
                    {
                        capture::start(app.clone());
                    }
                })
                .build(),
        )
    };
    #[cfg(target_os = "linux")]
    let builder = builder.on_window_event(|window, event| {
        if window.label() == "selection" && matches!(event, tauri::WindowEvent::Destroyed) {
            capture::dismiss(window.app_handle());
        }
    });
    let app = builder
        .setup(move |app| setup(app, updated))
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::Focused(false) | tauri::WindowEvent::Destroyed
                )
            {
                hold::set_recording(window.app_handle(), false);
            }
            if let tauri::WindowEvent::Focused(_) = event {
                escape::sync(window.app_handle());
            }
            if let tauri::WindowEvent::DragDrop(event) = event {
                files::dragged(window, event);
            }
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::Destroyed => {
                dictation::leave(window.app_handle(), window.label());
                updates::forget_draft(window.app_handle(), window.label());
                placing::closed(window.app_handle(), window.label());
                if window.label() == "main" {
                    window.state::<side::Side>().close();
                    window.state::<theme_maker::Making>().stop();
                }
            }
            tauri::WindowEvent::Focused(true) if window.label() == "main" => {
                account::sync_if_old(window.app_handle());
                updates::opened(window.app_handle());
            }
            tauri::WindowEvent::CloseRequested { api, .. }
                if window.label().starts_with("place-") =>
            {
                api.prevent_close();
                placing::close_requested(window.app_handle(), window.label());
            }
            _ if !overlay::is_card(window.label()) => {}
            // The page stays loaded, so the next capture opens at once.
            tauri::WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = overlay::put_away(window.app_handle(), window.label());
            }
            tauri::WindowEvent::Focused(true) => {
                overlay::focused(window.app_handle(), window.label());
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            snapshot,
            set_autostart,
            app_icon::set_app_icon,
            set_shortcut,
            hold::set_hold,
            hold::record_shortcut,
            language::set_language,
            capture::begin_capture,
            #[cfg(target_os = "linux")]
            capture::capture_preview,
            #[cfg(target_os = "linux")]
            capture::finish_capture,
            #[cfg(target_os = "linux")]
            capture::cancel_capture,
            capture::take_capture,
            capture::take_capture_error,
            overlay::fit_overlay,
            overlay::overlay_requested,
            overlay::hide_overlay,
            overlay::switch_card,
            overlay::open_in_app,
            overlay::open_beside,
            overlay::take_handoff,
            placing::start_placing,
            placing::placing_ready,
            placing::add_place,
            placing::remove_place,
            placing::nudge_place,
            placing::finish_placing,
            chat::send_message,
            chat::cancel_message,
            chat::read_image,
            chat::list_screenshots,
            chat::open_screenshots,
            chat::read_thread,
            chat::search_threads,
            chat::edit_thread,
            chat::edit_folder,
            chat::mark_read,
            chat::delete_thread,
            retention::count_old_threads,
            retention::set_keep_days,
            chat::provider_status,
            chat::sign_in,
            synced::save_settings,
            custom_themes::custom_themes,
            custom_themes::save_custom_theme,
            custom_themes::use_custom_theme,
            custom_themes::delete_custom_theme,
            custom_themes::export_custom_theme,
            theme_maker::make_theme,
            theme_maker::stop_theme,
            install::install_command,
            install::install_cli,
            account::asc_account,
            account::asc_sign_in,
            account::asc_sign_in_methods,
            account::cancel_asc_sign_in,
            account::asc_sign_out,
            account::asc_delete_account,
            questions::answer_question,
            questions::fill_secrets,
            project::pick_folder,
            project::refresh_folder,
            project::pull_request,
            project::thread_worktrees,
            files::take_drop,
            files::attach_file,
            files::discard_files,
            files::read_file,
            files::open_file,
            edit::edit_message,
            queue::edit_queued,
            queue::remove_queued,
            queue::resume_queue,
            limits::continue_at_reset,
            limits::cancel_continue,
            limits::snooze_until_reset,
            suggestions::suggest_questions,
            followup::suggest_followup,
            followup::stop_followup,
            side::ask_side,
            side::stop_side,
            side::close_side,
            dictation::start_dictation,
            dictation::stop_dictation,
            dictation::dictation_languages,
            updates::update_status,
            updates::check_update,
            updates::install_update,
            updates::note_draft,
            updates::open_link,
        ])
        .build(context())
        .expect("could not start Asc Desktop");
    app.run(|app, event| match event {
        tauri::RunEvent::ExitRequested {
            code: None, api, ..
        } => api.prevent_exit(),
        tauri::RunEvent::Exit => {
            app.state::<side::Side>().close();
            app.state::<theme_maker::Making>().stop();
            app.state::<chat::RunState>().stop_before_exit();
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            let _ = open_chat(app);
        }
        _ => {}
    });
}
