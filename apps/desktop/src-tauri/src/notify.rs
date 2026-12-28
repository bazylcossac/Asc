//! Tells the user about a reply or a question in a thread that they are not looking at.
//!
//! `is_wanted` decides, and the files in `notify/` show the notification of each system. It has
//! the title of the thread and one general line, because it also shows on a locked screen.

use crate::{
    access::Origin,
    chat::{self, RunState},
    overlay,
    store::Store,
};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{
    collections::{HashMap, HashSet},
    fs,
    sync::{mpsc, Arc, Mutex},
    time::Duration,
};
use tauri::{AppHandle, Manager, WebviewWindow};
use uuid::Uuid;

#[cfg(target_os = "linux")]
#[path = "notify/linux.rs"]
mod system;
#[cfg(target_os = "macos")]
#[path = "notify/macos.rs"]
mod system;
#[cfg(windows)]
#[path = "notify/windows.rs"]
mod system;

/// The choice in the settings of this computer.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Choice {
    pub replies: bool,
    pub questions: bool,
}

impl Default for Choice {
    fn default() -> Self {
        Self {
            replies: true,
            questions: true,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Event {
    Ready,
    Failed,
    Question,
}

/// What happens around an event.
#[derive(Clone, Copy, Default)]
struct Moment {
    /// The thread is in front of the user.
    seen: bool,
    /// The user ended the reply.
    stopped: bool,
    /// The page in the browser that asked shows the reply and can answer the question.
    in_browser: bool,
}

fn is_wanted(event: Event, choice: Choice, moment: Moment) -> bool {
    let on = match event {
        Event::Ready | Event::Failed => choice.replies,
        Event::Question => choice.questions,
    };
    on && !moment.seen && !moment.stopped && !moment.in_browser
}

/// A window with a thread. The user reads it only in the window with the keyboard, and a folded
/// card shows none of it.
struct View {
    thread: Uuid,
    visible: bool,
    focused: bool,
    folded: bool,
}

impl View {
    fn shows(&self, thread: Uuid) -> bool {
        self.thread == thread && self.visible && self.focused && !self.folded
    }
}

/// Whether the system lets Asc show notifications.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub enum Permission {
    Allowed,
    /// macOS asks the user before the first one.
    Unasked,
    Blocked,
}

/// What the system shows. A newer note replaces the one of the same thread.
struct Note {
    thread: Uuid,
    title: String,
    line: &'static str,
}

/// Called with the thread of a notification that the user clicked.
type Open = Arc<dyn Fn(Uuid) + Send + Sync>;

enum Job {
    Show(Note),
    Withdraw(Uuid),
}

#[derive(Default)]
pub struct Notices {
    /// The thread that each window has open.
    views: Mutex<HashMap<String, Uuid>>,
    /// Threads with a notification that can still be on the screen.
    shown: Mutex<HashSet<Uuid>>,
    /// One thread talks to the system, which can be slow, and keeps the order.
    jobs: Mutex<Option<mpsc::Sender<Job>>>,
}

impl Notices {
    fn send(&self, job: Job) {
        if let Some(jobs) = self.jobs.lock().ok().as_deref().and_then(Option::as_ref) {
            let _ = jobs.send(job);
        }
    }

    fn show(&self, note: Note) {
        if let Ok(mut shown) = self.shown.lock() {
            shown.insert(note.thread);
        }
        self.send(Job::Show(note));
    }

    fn withdraw(&self, thread: Uuid) {
        if self
            .shown
            .lock()
            .is_ok_and(|mut shown| shown.remove(&thread))
        {
            self.send(Job::Withdraw(thread));
        }
    }
}

/// Has to run during the start of the app, because a click can be what started it.
pub fn start(app: &AppHandle) {
    let icon = app
        .path()
        .app_local_data_dir()
        .map(|folder| folder.join("notification-icon.png"))
        .unwrap_or_default();
    if let Ok(settings) = app.state::<Store>().settings() {
        if let Err(error) = fs::write(&icon, settings.icon().bytes()) {
            eprintln!("Asc could not save the icon of its notifications: {error}");
        }
    }
    let handle = app.clone();
    system::start(Arc::new(move |thread| open(&handle, thread)), &icon);
    let (sender, jobs) = mpsc::channel();
    if let Ok(mut slot) = app.state::<Notices>().jobs.lock() {
        *slot = Some(sender);
    }
    std::thread::spawn(move || {
        for job in jobs {
            match job {
                Job::Show(note) => {
                    if let Err(error) = system::show(note) {
                        eprintln!("Asc could not show a notification: {error}");
                    }
                }
                Job::Withdraw(thread) => system::withdraw(thread),
            }
        }
    });
}

/// True while the user looks at this thread in a window of Asc.
pub fn is_seen(app: &AppHandle, thread: Uuid) -> bool {
    // The windows answer on the main thread, which must not wait for this lock.
    let notices = app.state::<Notices>();
    let views = notices.views.lock().map(|views| views.clone());
    views.unwrap_or_default().into_iter().any(|(label, open)| {
        let Some(window) = app.get_webview_window(&label).filter(|_| open == thread) else {
            return false;
        };
        let view = View {
            thread: open,
            visible: window.is_visible().unwrap_or(false),
            focused: window.is_focused().unwrap_or(false),
            folded: overlay::is_card(&label) && overlay::is_folded(app, &label),
        };
        view.shows(thread)
    })
}

/// A reply has ended.
pub fn replied(app: &AppHandle, thread: Uuid, failed: bool, stopped: bool, origin: Origin) {
    let event = if failed { Event::Failed } else { Event::Ready };
    let moment = Moment {
        seen: is_seen(app, thread),
        stopped,
        in_browser: origin == Origin::Browser,
    };
    tell(app, thread, event, moment);
}

/// The model waits for the user. `opened` says that a window is just opening for it.
pub fn asked(app: &AppHandle, thread: Uuid, in_browser: bool, opened: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // A window that opens and a card that unfolds need a moment to show the question.
        let wait = Duration::from_millis(if opened { 3000 } else { 500 });
        tokio::time::sleep(wait).await;
        if app.state::<RunState>().asks(thread) {
            let moment = Moment {
                seen: is_seen(&app, thread),
                in_browser,
                ..Default::default()
            };
            tell(&app, thread, Event::Question, moment);
        }
    });
}

/// The question has its answer.
pub fn answered(app: &AppHandle, thread: Uuid) {
    app.state::<Notices>().withdraw(thread);
}

/// Whether a notification can bring the user to a question.
pub async fn reaches(app: &AppHandle) -> bool {
    let settings = app.state::<Store>().settings();
    settings.is_ok_and(|settings| settings.notifications.questions)
        && system::permission().await == Permission::Allowed
}

fn tell(app: &AppHandle, thread: Uuid, event: Event, moment: Moment) {
    let notices = app.state::<Notices>();
    let known = app.state::<Store>().view(|data| {
        let mut threads = data.conversations.iter();
        let title = threads
            .find(|item| item.id == thread)
            .map(|item| item.title.clone());
        (
            data.settings.notifications,
            data.settings.language.texts(),
            title,
        )
    });
    let Ok((choice, texts, title)) = known else {
        return;
    };
    if !is_wanted(event, choice, moment) {
        // An older one of this thread says something that is over.
        return notices.withdraw(thread);
    }
    let title = match title.as_deref() {
        // A reply can fail before its thread is saved.
        None => "Asc".into(),
        Some("Screenshot") => texts.screenshot.into(),
        Some(title) => title.to_owned(),
    };
    let line = match event {
        Event::Ready => texts.reply_ready,
        Event::Failed => texts.reply_failed,
        Event::Question => texts.question,
    };
    notices.show(Note {
        thread,
        title,
        line,
    });
}

/// Brings back the card that owns the thread, or else shows it in the desktop window.
fn open(app: &AppHandle, thread: Uuid) {
    let app = app.clone();
    // Windows cannot create a window inside this call.
    tauri::async_runtime::spawn(async move {
        app.state::<Notices>().withdraw(thread);
        let saved = app.state::<Store>().view(|data| {
            let mut threads = data.conversations.iter();
            threads.any(|item| item.id == thread)
        });
        let saved = saved.unwrap_or(false);
        let card = app.state::<overlay::Overlay>().owner(thread);
        let opened = match card.filter(|label| app.get_webview_window(label).is_some()) {
            Some(label) => overlay::show_thread(&app, &label, saved.then_some(thread)),
            None if saved => {
                let draft = json!({"text": "", "images": []});
                overlay::continue_in_app(&app, json!({"id": thread, "draft": draft}))
            }
            None => crate::open_chat(&app)
                .map(|_| ())
                .map_err(|error| error.to_string()),
        };
        if let Err(error) = opened {
            eprintln!("Asc could not open the thread of a notification: {error}");
        }
    });
}

/// Takes back the notifications of threads that the user looks at now.
pub fn looked(app: &AppHandle) {
    let notices = app.state::<Notices>();
    let shown = notices.shown.lock().map(|shown| shown.clone());
    let shown = shown.unwrap_or_default();
    if shown.is_empty() {
        return;
    }
    let app = app.clone();
    // The window gets the keyboard only after this event.
    tauri::async_runtime::spawn(async move {
        for thread in shown {
            if is_seen(&app, thread) {
                app.state::<Notices>().withdraw(thread);
            }
        }
    });
}

pub fn closed(app: &AppHandle, label: &str) {
    if let Ok(mut views) = app.state::<Notices>().views.lock() {
        views.remove(label);
    }
}

/// A page says which thread it shows. The settings cover it, so they show none.
#[tauri::command(async)]
pub fn view_thread(window: WebviewWindow, thread: Option<Uuid>) -> Result<(), String> {
    chat::require_chat(&window)?;
    let notices = window.state::<Notices>();
    if let Ok(mut views) = notices.views.lock() {
        match thread {
            Some(thread) => views.insert(window.label().to_owned(), thread),
            None => views.remove(window.label()),
        };
    }
    looked(window.app_handle());
    Ok(())
}

#[tauri::command]
pub async fn notification_permission(window: WebviewWindow) -> Result<Permission, String> {
    chat::require_chat(&window)?;
    Ok(system::permission().await)
}

/// Saves the choice. The user has just asked for notifications, so macOS may ask about them.
#[tauri::command]
pub async fn set_notifications(
    window: WebviewWindow,
    choice: Choice,
) -> Result<Permission, String> {
    chat::require_chat(&window)?;
    window.state::<Store>().update(|data| {
        data.settings.notifications = choice;
        Ok(())
    })?;
    Ok(if choice.replies || choice.questions {
        system::ask().await
    } else {
        system::permission().await
    })
}

/// Opens the settings of the system where the user can allow the notifications.
#[tauri::command]
pub fn open_notification_settings(window: WebviewWindow) -> Result<(), String> {
    chat::require_chat(&window)?;
    let settings = system::SETTINGS.ok_or("Open the notification settings of your system.")?;
    tauri_plugin_opener::open_url(settings, None::<&str>).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const ALL: [Event; 3] = [Event::Ready, Event::Failed, Event::Question];

    #[test]
    fn every_event_reaches_a_user_who_looks_away() {
        for event in ALL {
            assert!(is_wanted(event, Choice::default(), Moment::default()));
        }
    }

    #[test]
    fn nothing_repeats_what_the_user_sees_or_did() {
        let moments = [
            Moment {
                seen: true,
                ..Default::default()
            },
            Moment {
                stopped: true,
                ..Default::default()
            },
            Moment {
                in_browser: true,
                ..Default::default()
            },
        ];
        for event in ALL {
            for moment in moments {
                assert!(!is_wanted(event, Choice::default(), moment));
            }
        }
    }

    #[test]
    fn each_switch_has_its_own_events() {
        let wanted = |replies, questions| {
            let choice = Choice { replies, questions };
            ALL.map(|event| is_wanted(event, choice, Moment::default()))
        };
        assert_eq!(wanted(true, false), [true, true, false]);
        assert_eq!(wanted(false, true), [false, false, true]);
        assert_eq!(wanted(false, false), [false; 3]);
    }

    #[test]
    fn a_thread_is_seen_only_in_the_open_window_with_the_keyboard() {
        let thread = Uuid::new_v4();
        let view = |visible, focused, folded| View {
            thread,
            visible,
            focused,
            folded,
        };
        assert!(view(true, true, false).shows(thread));
        assert!(!view(true, true, false).shows(Uuid::new_v4()));
        assert!(!view(false, true, false).shows(thread));
        assert!(!view(true, false, false).shows(thread));
        assert!(!view(true, true, true).shows(thread));
    }

    #[test]
    fn a_notification_goes_away_once() {
        let notices = Notices::default();
        let (sender, jobs) = mpsc::channel();
        *notices.jobs.lock().unwrap() = Some(sender);
        let thread = Uuid::new_v4();
        notices.withdraw(thread);
        let note = || Note {
            thread,
            title: String::new(),
            line: "",
        };
        notices.show(note());
        notices.show(note());
        notices.withdraw(thread);
        notices.withdraw(thread);
        let jobs: Vec<_> = jobs
            .try_iter()
            .map(|job| matches!(job, Job::Show(_)))
            .collect();
        assert_eq!(jobs, [true, true, false]);
    }

    #[test]
    fn older_settings_have_both_switches_on() {
        assert_eq!(
            serde_json::from_str::<Choice>("{}").unwrap(),
            Choice::default()
        );
        let saved = serde_json::from_str::<Choice>(r#"{"replies":false}"#).unwrap();
        assert!(!saved.replies && saved.questions);
    }
}
