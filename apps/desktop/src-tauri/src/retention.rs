//! Deletes threads that had no message for as long as the user chose. It is off until they choose.

use crate::{
    chat::{require_chat, RunState},
    limits::Limits,
    queue::Queues,
    store::{now, Store},
};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const CHOICES: [u64; 5] = [0, 7, 30, 90, 365];
const CHECK_EVERY: Duration = Duration::from_secs(60 * 60);

/// Threads without a message since this time are old. Zero days keeps everything.
fn limit(days: u64, now: u64) -> Option<u64> {
    (days > 0).then(|| now.saturating_sub(days * 24 * 60 * 60))
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        if let Err(error) = sweep(&app) {
            eprintln!("Asc could not delete old threads: {error}");
        }
        std::thread::sleep(CHECK_EVERY);
    });
}

fn sweep(app: &AppHandle) -> Result<(), String> {
    let store = app.state::<Store>();
    let Some(before) = limit(store.settings()?.keep_days, now()) else {
        return Ok(());
    };
    let deleted = app.state::<Queues>().delete_old_threads(
        &app.state::<RunState>(),
        &store,
        before,
        &app.state::<Limits>().waiting(),
    );
    if !matches!(deleted, Ok(0)) {
        let _ = app.emit("asc:conversations-changed", ());
    }
    deleted.map(|_| ())
}

fn check(days: u64) -> Result<(), String> {
    if CHOICES.contains(&days) {
        Ok(())
    } else {
        Err("Choose a time from the list.".into())
    }
}

/// How many threads this choice would delete at once. The user has to agree first.
#[tauri::command(async)]
pub fn count_old_threads(window: WebviewWindow, days: u64) -> Result<usize, String> {
    require_chat(&window)?;
    check(days)?;
    let Some(before) = limit(days, now()) else {
        return Ok(0);
    };
    let mut waiting = window.state::<Queues>().waiting();
    waiting.extend(window.state::<Limits>().waiting());
    window.state::<Store>().view(|data| {
        let threads = data.conversations.iter();
        threads
            .filter(|thread| thread.is_old(before) && !waiting.contains(&thread.id))
            .count()
    })
}

#[tauri::command(async)]
pub fn set_keep_days(window: WebviewWindow, days: u64) -> Result<(), String> {
    require_chat(&window)?;
    check(days)?;
    window.state::<Store>().update(|data| {
        data.settings.keep_days = days;
        Ok(())
    })?;
    sweep(window.app_handle())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_choice_gives_a_time_and_never_gives_none() {
        assert_eq!(limit(0, 1_000_000), None);
        assert_eq!(limit(7, 1_000_000), Some(1_000_000 - 604_800));
        // A computer without a clock must not delete everything.
        assert_eq!(limit(365, 5), Some(0));
        assert!(check(30).is_ok());
        assert!(check(1).is_err());
    }
}
