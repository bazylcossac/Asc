//! Notifications of the desktop over D-Bus. Most servers report a click as the action `default`.

use super::{Note, Open, Permission};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
};
use uuid::Uuid;
use zbus::{
    blocking::{Connection, Proxy},
    zvariant::Value,
};

const NAME: &str = "org.freedesktop.Notifications";
pub const SETTINGS: Option<&str> = None;

static ICON: OnceLock<PathBuf> = OnceLock::new();
static SERVER: OnceLock<Proxy<'static>> = OnceLock::new();
/// The numbers that the server gave to the notifications.
static SHOWN: Mutex<Vec<(Uuid, u32)>> = Mutex::new(Vec::new());

pub fn start(open: Open, icon: &Path) {
    let _ = ICON.set(icon.to_owned());
    std::thread::spawn(move || {
        if let Err(error) = listen(&open) {
            eprintln!("Asc cannot use the notifications of this desktop: {error}");
        }
    });
}

fn listen(open: &Open) -> zbus::Result<()> {
    let server = Proxy::new(
        &Connection::session()?,
        NAME,
        "/org/freedesktop/Notifications",
        NAME,
    )?;
    let clicks = server.receive_signal("ActionInvoked")?;
    let _ = SERVER.set(server);
    for click in clicks {
        let Ok((id, action)) = click.body().deserialize::<(u32, String)>() else {
            continue;
        };
        // Other programs get their clicks through the same signal.
        let thread = SHOWN.lock().ok().and_then(|shown| {
            let mut shown = shown.iter();
            shown
                .find(|(_, known)| *known == id)
                .map(|(thread, _)| *thread)
        });
        if let Some(thread) = thread.filter(|_| action == "default") {
            open(thread);
        }
    }
    Ok(())
}

fn number(thread: Uuid) -> Option<u32> {
    let shown = SHOWN.lock().ok()?;
    let mut shown = shown.iter();
    shown.find(|(known, _)| *known == thread).map(|(_, id)| *id)
}

pub fn show(note: Note) -> Result<(), String> {
    let server = SERVER.get().ok_or("There is no notification service.")?;
    let icon = ICON.get().map(|icon| icon.to_string_lossy());
    let hints = HashMap::from([("desktop-entry", Value::from("Asc Desktop"))]);
    let id: u32 = server
        .call(
            "Notify",
            &(
                "Asc Desktop",
                // Zero is a new one. Otherwise it replaces the last one of this thread.
                number(note.thread).unwrap_or(0),
                icon.as_deref().unwrap_or_default(),
                note.title.as_str(),
                note.line,
                ["default", "Asc"].as_slice(),
                hints,
                -1i32,
            ),
        )
        .map_err(|error| error.to_string())?;
    if let Ok(mut shown) = SHOWN.lock() {
        shown.retain(|(thread, _)| *thread != note.thread);
        shown.push((note.thread, id));
    }
    Ok(())
}

pub fn withdraw(thread: Uuid) {
    if let (Some(server), Some(id)) = (SERVER.get(), number(thread)) {
        // It fails when the notification is already gone.
        let _ = server.call_method("CloseNotification", &(id,));
    }
    if let Ok(mut shown) = SHOWN.lock() {
        shown.retain(|(known, _)| *known != thread);
    }
}

pub async fn permission() -> Permission {
    match SERVER.get() {
        Some(_) => Permission::Allowed,
        None => Permission::Blocked,
    }
}

pub async fn ask() -> Permission {
    permission().await
}
