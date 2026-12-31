//! Lets the Asc dashboard in the browser work with this app.
//!
//! The dashboard is the page of the desktop window with another way to reach this code.
//! Its calls come through the extension over one connection. `Command` is the full list of
//! what a page may do. It leaves out what installs programs, changes the system or reads
//! private values.

use crate::{
    access::{Origin, APP_ONLY},
    account,
    bridge::{read_frame, write_frame, MAX_REPLY},
    capture,
    chat::{self, RunState},
    project::Project,
    questions::Answers,
    state_for,
    store::{Data, FolderChange, Provider, Store},
    suggestions::{self, Suggesting},
    synced::{self, Values},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    sync::Mutex,
};
use tauri::{AppHandle, Listener, Manager};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    sync::mpsc,
};
use uuid::Uuid;

const PREFIX: &str = "dashboard-";
/// Quotes and backslashes can double a part when it becomes a JSON string.
const PART: usize = MAX_REPLY / 2 - 1024;
/// An event is a part of no call.
const EVENT: u32 = 0;
const EVENTS: [&str; 6] = [
    "asc:delta",
    "asc:conversations-changed",
    "asc:capture-ready",
    "asc:capture-error",
    "asc:settings",
    "asc:suggestions",
];

pub fn is_page(label: &str) -> bool {
    label.starts_with(PREFIX)
}

/// The open pages, each with the threads it asked in.
#[derive(Default)]
pub struct Pages(Mutex<HashMap<String, HashSet<Uuid>>>);

impl Pages {
    fn open(&self, label: &str) {
        if let Ok(mut pages) = self.0.lock() {
            pages.entry(label.to_owned()).or_default();
        }
    }

    fn add(&self, label: &str, thread: Uuid) {
        if let Ok(mut pages) = self.0.lock() {
            pages.entry(label.to_owned()).or_default().insert(thread);
        }
    }

    fn threads(&self, label: &str) -> HashSet<Uuid> {
        let pages = self.0.lock().ok();
        pages
            .and_then(|pages| pages.get(label).cloned())
            .unwrap_or_default()
    }

    fn close(&self, label: &str) {
        if let Ok(mut pages) = self.0.lock() {
            pages.remove(label);
        }
    }

    /// True while the page that asked in this thread is still open.
    pub fn asked(&self, thread: Uuid) -> bool {
        self.0
            .lock()
            .is_ok_and(|pages| pages.values().any(|asked| asked.contains(&thread)))
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "command",
    content = "args",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
enum Command {
    Snapshot {
        thread: Option<Uuid>,
    },
    ReadThread {
        id: Uuid,
    },
    SearchThreads {
        query: String,
    },
    ReadImage {
        id: Uuid,
    },
    EditThread {
        id: Uuid,
        title: Option<String>,
        pinned: Option<bool>,
        snooze_hours: Option<u64>,
    },
    EditFolder {
        change: FolderChange,
    },
    MarkRead {
        id: Uuid,
    },
    DeleteThread {
        id: Uuid,
    },
    ProviderStatus {
        provider: Provider,
    },
    SignIn {
        provider: Provider,
    },
    SendMessage {
        conversation_id: Uuid,
        request: chat::Request,
    },
    /// A page from before replies ran side by side names no thread.
    CancelMessage(Option<Stop>),
    AnswerQuestion {
        id: Uuid,
        answers: Answers,
    },
    SuggestQuestions {
        provider: Provider,
        image: String,
        language: String,
        /// A page from before suggestions came one by one sends none.
        id: Option<Uuid>,
    },
    SaveSettings {
        values: Values,
        adopted: bool,
    },
    /// The page exchanged the settings with the website's account. See `account_syncs`.
    MergeSettings {
        values: Values,
        sent: Values,
    },
    BeginCapture,
    TakeCapture,
    TakeCaptureError,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Stop {
    conversation_id: Uuid,
}

#[derive(Deserialize)]
struct Call {
    id: u32,
    #[serde(flatten)]
    command: Value,
}

fn value(result: Result<impl Serialize, String>) -> Result<Value, String> {
    serde_json::to_value(result?).map_err(|error| error.to_string())
}

fn has_worktree(data: &Data, id: Uuid) -> bool {
    let mut threads = data.conversations.iter().filter(|it| it.id == id);
    threads.any(|it| it.project.as_ref().is_some_and(Project::has_worktree))
}

async fn run(app: &AppHandle, label: &str, command: Command) -> Result<Value, String> {
    match command {
        Command::Snapshot { thread } => value(state_for(app, label, thread)),
        Command::ReadThread { id } => value(chat::messages(app, id)),
        Command::SearchThreads { query } => value(chat::search(app, &query)),
        Command::ReadImage { id } => value(chat::image(app, id)),
        Command::EditThread {
            id,
            title,
            pinned,
            snooze_hours,
        } => value(chat::change(app, id, title, pinned, snooze_hours)),
        Command::EditFolder { change } => value(chat::organize(app, change)),
        Command::MarkRead { id } => value(chat::read(app, id)),
        Command::DeleteThread { id } => {
            // The page cannot say where the worktree of the thread stays.
            if app.state::<Store>().view(|data| has_worktree(data, id))? {
                return Err(APP_ONLY.into());
            }
            value(chat::remove(app, id))
        }
        Command::ProviderStatus { provider } => value(chat::check(app, provider).await),
        Command::SignIn { provider } => value(chat::log_in(app, provider).await),
        Command::SendMessage {
            conversation_id,
            request,
        } => {
            app.state::<Pages>().add(label, conversation_id);
            app.state::<Suggesting>().stop(label);
            value(
                chat::ask(app, conversation_id, request, Origin::Browser)
                    .await
                    .map(|_| Value::Null),
            )
        }
        Command::CancelMessage(stop) => {
            let run = app.state::<RunState>();
            let threads = match stop {
                Some(stop) => HashSet::from([stop.conversation_id]),
                None => app.state::<Pages>().threads(label),
            };
            for thread in threads {
                if run.acts(thread) {
                    return Err(APP_ONLY.into());
                }
                run.cancel(thread);
            }
            Ok(Value::Null)
        }
        Command::AnswerQuestion { id, answers } => {
            // An answer can tell the model what to do next, so a page must not give one here.
            let run = app.state::<RunState>();
            if run.asked_in(id).is_some_and(|thread| run.acts(thread)) {
                return Err(APP_ONLY.into());
            }
            value(run.answer(id, answers))
        }
        Command::SuggestQuestions {
            provider,
            image,
            language,
            id,
        } => value(suggestions::suggest(app, label, provider, image, language, id).await),
        Command::SaveSettings { values, adopted } => value(synced::save(app, values, adopted)),
        Command::MergeSettings { values, sent } => {
            // The app's own account may have come in between.
            if account::signed_in(app) {
                return Ok(Value::Null);
            }
            value(synced::update(app, |synced| synced.merge(values, &sent)))
        }
        Command::BeginCapture => {
            capture::start_for(app.clone(), label.to_owned());
            Ok(Value::Null)
        }
        Command::TakeCapture => value(Ok(capture::take(app, label))),
        Command::TakeCaptureError => value(Ok(capture::take_error(app, label))),
    }
}

/// Cuts a reply into frames that Chrome accepts. The page joins the text and reads it as JSON.
fn parts(id: u32, text: &str) -> Vec<Vec<u8>> {
    let mut rest = text;
    let mut frames = Vec::new();
    loop {
        let (part, next) = rest.split_at(rest.floor_char_boundary(PART));
        rest = next;
        let last = rest.is_empty();
        let frame = json!({"type": "part", "id": id, "text": part, "last": last});
        frames.push(frame.to_string().into_bytes());
        if last {
            return frames;
        }
    }
}

/// Serves one open page until it closes. Replies already started go on without it.
pub async fn serve(
    app: &AppHandle,
    mut from: impl AsyncRead + Unpin,
    to: &mut (impl AsyncWrite + Unpin),
) -> std::io::Result<()> {
    let label = format!("{PREFIX}{}", Uuid::new_v4());
    let (sender, mut replies) = mpsc::unbounded_channel::<(u32, String)>();
    app.state::<Pages>().open(&label);
    account::sync_if_old(app);
    let listeners = EVENTS.map(|name| {
        let sender = sender.clone();
        app.listen_any(name, move |event| {
            let payload = event.payload();
            let text = format!(r#"{{"event":"{name}","payload":{payload}}}"#);
            let _ = sender.send((EVENT, text));
        })
    });
    let write = async {
        let ready = json!({"type": "ready", "version": env!("CARGO_PKG_VERSION")});
        write_frame(to, ready.to_string().as_bytes()).await?;
        while let Some((id, text)) = replies.recv().await {
            for frame in parts(id, &text) {
                write_frame(to, &frame).await?;
            }
        }
        Ok(())
    };
    let read = async {
        loop {
            let frame = read_frame(&mut from).await?;
            let call: Call = serde_json::from_slice(&frame)?;
            let (app, label, sender) = (app.clone(), label.clone(), sender.clone());
            tauri::async_runtime::spawn(async move {
                let result = match serde_json::from_value(call.command) {
                    Ok(command) => run(&app, &label, command).await,
                    Err(_) => Err("This version of Asc Desktop cannot do that.".into()),
                };
                let text = match result {
                    Ok(result) => json!({"ok": true, "result": result}),
                    Err(error) => json!({"ok": false, "error": error}),
                };
                let _ = sender.send((call.id, text.to_string()));
            });
        }
    };
    let result = tokio::select! {
        result = write => result,
        result = read => result,
    };
    for listener in listeners {
        app.unlisten(listener);
    }
    app.state::<Pages>().close(&label);
    app.state::<Suggesting>().stop(&label);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn command(value: Value) -> Option<Command> {
        let call: Call = serde_json::from_value(value).unwrap();
        assert_eq!(call.id, 7);
        serde_json::from_value(call.command).ok()
    }

    #[test]
    fn a_long_reply_arrives_whole_in_frames_that_chrome_accepts() {
        for text in [
            String::new(),
            "short".into(),
            "\"\\".repeat(PART),
            "żółć".repeat(PART / 3),
        ] {
            let frames = parts(7, &text);
            let mut joined = String::new();
            for (index, frame) in frames.iter().enumerate() {
                assert!(frame.len() <= MAX_REPLY);
                let frame: Value = serde_json::from_slice(frame).unwrap();
                assert_eq!(frame["id"], 7);
                assert_eq!(frame["last"], index == frames.len() - 1);
                joined.push_str(frame["text"].as_str().unwrap());
            }
            assert!(joined == text);
        }
    }

    #[test]
    fn reads_the_calls_of_the_page() {
        let id = Uuid::new_v4();
        let snooze =
            json!({"id": 7, "command": "edit_thread", "args": {"id": id, "snoozeHours": 3}});
        assert!(matches!(
            command(snooze),
            Some(Command::EditThread {
                snooze_hours: Some(3),
                title: None,
                ..
            })
        ));
        let send = json!({"id": 7, "command": "send_message", "args": {
            "conversationId": id,
            "request": {"provider": "claude", "text": "Hi", "images": [], "model": null, "effort": null}
        }});
        assert!(matches!(command(send), Some(Command::SendMessage { .. })));
        let stop = json!({"id": 7, "command": "cancel_message"});
        assert!(matches!(command(stop), Some(Command::CancelMessage(None))));
        let stop = json!({"id": 7, "command": "cancel_message", "args": {"conversationId": id}});
        assert!(matches!(
            command(stop),
            Some(Command::CancelMessage(Some(Stop { conversation_id }))) if conversation_id == id
        ));
    }

    #[test]
    fn a_page_cannot_install_change_the_system_or_read_private_values() {
        for name in [
            "install_cli",
            "asc_account",
            "asc_sign_out",
            "asc_delete_account",
            "fill_secrets",
            "set_shortcut",
            "set_autostart",
            "open_link",
            "open_in_app",
            // Only a window of Asc fills or starts a queue. Its thread may work on the computer.
            "edit_queued",
            "remove_queued",
            "resume_queue",
            // Only a window of Asc edits a question, as its thread may work on the computer.
            "edit_message",
            // Only a window of Asc gets the next question.
            "suggest_followup",
            "stop_followup",
            // Only the window of Asc has side questions.
            "ask_side",
            "stop_side",
            "close_side",
            // Own themes stay on this computer.
            "make_theme",
            "stop_theme",
            // Files are attached and opened only in Asc.
            "take_drop",
            "attach_file",
            "discard_files",
            "read_file",
            "open_file",
            // So does a thread that waits for a limit.
            "continue_at_reset",
            "cancel_continue",
            "snooze_until_reset",
            // The page never learns or chooses a folder.
            "pick_folder",
            "refresh_folder",
            "pull_request",
            "thread_worktrees",
            "open_beside",
        ] {
            let args = json!({"provider": "claude", "text": "", "url": "https://asc.example", "conversationId": Uuid::nil(), "id": Uuid::nil(), "ids": [], "name": "a", "data": "", "place": {"index": 0, "id": null, "count": 1, "imageIds": [], "files": []}, "reset": 1});
            assert!(command(json!({"id": 7, "command": name, "args": args})).is_none());
        }
    }

    #[test]
    fn a_question_stays_on_the_page_only_while_it_is_open() {
        let pages = Pages::default();
        let thread = Uuid::new_v4();
        pages.open("dashboard-1");
        assert!(!pages.asked(thread));
        pages.add("dashboard-1", thread);
        pages.add("dashboard-1", Uuid::new_v4());
        assert!(pages.asked(thread));
        assert_eq!(pages.threads("dashboard-1").len(), 2);
        pages.close("dashboard-1");
        assert!(!pages.asked(thread));
    }
}
