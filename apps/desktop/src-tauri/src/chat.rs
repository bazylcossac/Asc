use crate::{
    capture, claude, codex, overlay,
    questions::{is_complete, Answered, Answers, Pending, Question},
    store::{now, one_or_many, Conversation, Message, Provider, Store},
    suggestions::Suggesting,
    threads,
    usage::{Status, Usage},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::{process::Command, sync::oneshot};
use uuid::Uuid;

const MAX_PROMPT: usize = 32_000;
/// The page has the same limit.
const MAX_IMAGES: usize = 8;
pub const CHAT_INSTRUCTIONS: &str = "Answer the question using the user's text and attached images. Do not run commands, access additional files or modify anything. When the answer depends on a choice only the user can make, ask with the ask_user tool instead of ending your reply with a question. When a command or file you write needs a password, token or key, call request_secret and write the placeholder it returns. Never ask for such a value in chat.";
const REPLY_SECONDS: u32 = 240;
/// Work on the computer, such as a build, takes longer than an answer.
const WORK_SECONDS: u32 = 60 * 60;

/// What the model may do while it answers.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    /// It only answers. Questions from the browser always use this, so that a page or
    /// an extension cannot run commands on the computer.
    Chat,
    /// It runs commands and changes files without asking.
    Full,
}

struct ActiveRun {
    thread: Uuid,
    cancel: Option<oneshot::Sender<()>>,
    question: Option<(Pending, oneshot::Sender<Answers>)>,
    answered: Vec<Answered>,
    text: String,
}

#[derive(Default)]
struct Runs {
    active: Option<ActiveRun>,
    /// Asc is about to restart, so no reply may start.
    closed: bool,
}

#[derive(Default)]
pub struct RunState(Mutex<Runs>);

impl RunState {
    /// Refuses new replies until `open`. Fails while one is running.
    pub fn close(&self) -> Result<(), String> {
        let mut runs = self.0.lock().map_err(|error| error.to_string())?;
        if runs.active.is_some() {
            return Err("Asc is still answering. Restart after the reply.".into());
        }
        runs.closed = true;
        Ok(())
    }

    pub fn open(&self) {
        if let Ok(mut runs) = self.0.lock() {
            runs.closed = false;
        }
    }

    pub fn thread(&self) -> Option<Uuid> {
        self.0.lock().ok()?.active.as_ref().map(|run| run.thread)
    }

    /// The part of the reply received so far, for a window opened in the middle of it.
    pub fn text(&self) -> String {
        self.0
            .lock()
            .ok()
            .and_then(|runs| Some(runs.active.as_ref()?.text.clone()))
            .unwrap_or_default()
    }

    fn begin(&self, thread: Uuid) -> Result<(RunGuard<'_>, oneshot::Receiver<()>), String> {
        let mut runs = self.0.lock().map_err(|error| error.to_string())?;
        if runs.closed {
            return Err("Asc is restarting to update. Try again in a moment.".into());
        }
        if runs.active.is_some() {
            return Err("A response is already running.".into());
        }
        let (sender, receiver) = oneshot::channel();
        runs.active = Some(ActiveRun {
            thread,
            cancel: Some(sender),
            question: None,
            answered: Vec::new(),
            text: String::new(),
        });
        Ok((RunGuard(self), receiver))
    }

    /// The question waiting for the user and the ones already answered in this run.
    pub fn questions(&self) -> (Option<Pending>, Vec<Answered>) {
        self.0
            .lock()
            .ok()
            .and_then(|runs| {
                let run = runs.active.as_ref()?;
                let question = run.question.as_ref().map(|(question, _)| question.clone());
                Some((question, run.answered.clone()))
            })
            .unwrap_or_default()
    }

    pub fn ask(&self, questions: Vec<Question>) -> Result<oneshot::Receiver<Answers>, String> {
        let mut runs = self.0.lock().map_err(|error| error.to_string())?;
        let run = runs.active.as_mut().ok_or("The reply has ended.")?;
        let (sender, receiver) = oneshot::channel();
        let question = Pending {
            id: Uuid::new_v4(),
            conversation_id: run.thread,
            questions,
        };
        run.question = Some((question, sender));
        Ok(receiver)
    }

    pub fn answer(&self, id: Uuid, answers: Answers) -> Result<(), String> {
        let mut runs = self.0.lock().map_err(|error| error.to_string())?;
        let run = runs.active.as_mut().ok_or("This question has expired.")?;
        let (question, sender) = run
            .question
            .take_if(|(question, _)| {
                question.id == id
                    && answers
                        .as_ref()
                        .is_none_or(|answers| is_complete(&question.questions, answers))
            })
            .ok_or("This question has expired or needs a complete answer.")?;
        for (index, question) in question.questions.into_iter().enumerate() {
            run.answered.push(Answered {
                answer: answers.as_ref().map(|answers| match question.secret {
                    true => "Saved privately".into(),
                    false => answers[index].join(", "),
                }),
                question: if question.secret {
                    question.header
                } else {
                    question.question
                },
            });
        }
        let _ = sender.send(answers);
        Ok(())
    }

    pub fn cancel(&self) {
        if let Ok(mut runs) = self.0.lock() {
            if let Some(sender) = runs.active.as_mut().and_then(|run| run.cancel.take()) {
                let _ = sender.send(());
            }
        }
    }
}

struct RunGuard<'a>(&'a RunState);

impl Drop for RunGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut runs) = self.0 .0.lock() {
            runs.active.take();
        }
    }
}

pub fn path_dirs() -> Vec<PathBuf> {
    let mut directories = env::var_os("PATH")
        .map(|path| env::split_paths(&path).collect::<Vec<_>>())
        .unwrap_or_default();
    #[cfg(not(target_os = "windows"))]
    {
        directories.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
        if let Some(home) = env::var_os("HOME").map(PathBuf::from) {
            directories.push(home.join(".local/bin"));
            directories.push(home.join(".bun/bin"));
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(home) = env::var_os("USERPROFILE") {
            directories.push(PathBuf::from(home).join(".local/bin"));
        }
        if let Some(path) = env::var_os("APPDATA") {
            directories.push(PathBuf::from(path).join("npm"));
        }
        if let Some(path) = env::var_os("LOCALAPPDATA") {
            let path = PathBuf::from(path);
            directories.push(path.join("Programs/OpenAI/Codex/bin"));
            directories.push(path.join("Microsoft/WindowsApps"));
        }
    }
    directories.retain(|path| path.is_absolute());
    directories
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Delta<'a> {
    conversation_id: Uuid,
    text: &'a str,
}

/// Sends the next part of a reply to every open chat.
pub fn stream(app: &AppHandle, conversation_id: Uuid, text: &str) {
    if let Ok(mut runs) = app.state::<RunState>().0.lock() {
        if let Some(run) = runs.active.as_mut() {
            run.text.push_str(text);
        }
    }
    let delta = Delta {
        conversation_id,
        text,
    };
    let _ = app.emit("asc:delta", delta);
}

/// The desktop window and the overlay show the same chats. Other windows get nothing.
pub fn require_chat(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" || overlay::is_card(window.label()) {
        Ok(())
    } else {
        Err("Chat window required.".into())
    }
}

#[derive(Deserialize)]
pub struct Request {
    pub provider: Provider,
    text: String,
    /// The browser extension sends a single `image`.
    #[serde(default, alias = "image", deserialize_with = "one_or_many")]
    images: Vec<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
}

/// One question for a provider, with its choices already validated.
pub struct Turn<'a> {
    pub conversation_id: Uuid,
    pub prompt: &'a str,
    pub image_paths: &'a [PathBuf],
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
    pub workspace: &'a Path,
    pub access: Access,
}

pub struct Reply {
    pub text: String,
    pub claude_session: Option<Uuid>,
    pub model: Option<String>,
    pub usage: Usage,
}

/// Model and effort names become CLI arguments, so they must not look like flags.
fn is_choice(name: &str) -> bool {
    name.len() <= 80
        && name.starts_with(|first: char| first.is_ascii_alphanumeric())
        && name
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || "-._:/[]".contains(letter))
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Connection {
    Missing,
    SignedOut,
    OtherAuth,
    Unavailable,
    Connected { plan: Option<String> },
}

impl Connection {
    pub fn connected(value: &serde_json::Value) -> Self {
        let plan = value
            .as_str()
            .filter(|s| !s.is_empty() && *s != "unknown" && s.len() <= 40)
            .map(str::to_owned);
        Self::Connected { plan }
    }
}

pub fn program(provider: Provider) -> Option<PathBuf> {
    match provider {
        Provider::Codex => codex::find_program(),
        Provider::Claude => claude::find_program(),
    }
}

#[tauri::command]
pub async fn provider_status(window: WebviewWindow, provider: Provider) -> Result<Status, String> {
    require_chat(&window)?;
    check(window.app_handle(), provider).await
}

pub async fn check(app: &AppHandle, provider: Provider) -> Result<Status, String> {
    if program(provider).is_none() {
        return Ok(Connection::Missing.into());
    }
    let workspace = app.state::<Store>().workspace();
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    let check = async {
        match provider {
            Provider::Codex => codex::details(&workspace).await,
            Provider::Claude => claude::details(&workspace).await,
        }
    };
    Ok(tokio::time::timeout(Duration::from_secs(12), check)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(Connection::Unavailable.into()))
}

#[tauri::command]
pub async fn sign_in(window: WebviewWindow, provider: Provider) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    log_in(window.app_handle(), provider).await
}

pub async fn log_in(app: &AppHandle, provider: Provider) -> Result<(), String> {
    let workspace = app.state::<Store>().workspace();
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    let mut command = Command::new(program(provider).ok_or("Install the official CLI first.")?);
    #[cfg(target_os = "windows")]
    command.creation_flags(0x0800_0000);
    match provider {
        Provider::Codex => command.arg("login"),
        Provider::Claude => command.args(["auth", "login", "--claudeai"]),
    };
    let login = command
        .current_dir(workspace)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .status();
    let result = tokio::time::timeout(Duration::from_secs(180), login).await;
    if matches!(result, Ok(Ok(status)) if status.success()) {
        Ok(())
    } else {
        Err("Sign-in did not finish. Run the command in your terminal, then refresh.".into())
    }
}

#[tauri::command(async)]
pub fn edit_thread(
    window: WebviewWindow,
    id: Uuid,
    title: Option<String>,
    pinned: Option<bool>,
    snooze_hours: Option<u64>,
) -> Result<(), String> {
    require_chat(&window)?;
    change(window.app_handle(), id, title, pinned, snooze_hours)
}

pub fn change(
    app: &AppHandle,
    id: Uuid,
    title: Option<String>,
    pinned: Option<bool>,
    snooze_hours: Option<u64>,
) -> Result<(), String> {
    app.state::<Store>()
        .edit_thread(id, title, pinned, snooze_hours)?;
    // The desktop window, the overlay and the dashboard list the same threads.
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

#[tauri::command(async)]
pub fn delete_thread(window: WebviewWindow, id: Uuid) -> Result<(), String> {
    require_chat(&window)?;
    remove(window.app_handle(), id)
}

pub fn remove(app: &AppHandle, id: Uuid) -> Result<(), String> {
    if app.state::<RunState>().thread() == Some(id) {
        return Err("Stop the reply before you delete this thread.".into());
    }
    let deleted = app.state::<Store>().delete_thread(id);
    let _ = app.emit("asc:conversations-changed", ());
    deleted
}

#[tauri::command]
pub async fn send_message(
    window: WebviewWindow,
    conversation_id: Uuid,
    request: Request,
) -> Result<(), String> {
    require_chat(&window)?;
    if overlay::is_card(window.label()) {
        window
            .state::<overlay::Overlay>()
            .own(window.label(), conversation_id);
    }
    window.state::<Suggesting>().stop(window.label());
    // The page reads the thread when it changes.
    ask(window.app_handle(), conversation_id, request, Access::Full)
        .await
        .map(|_| ())
}

/// Answers one question from the chat window, the browser extension or the dashboard.
pub async fn ask(
    app: &AppHandle,
    conversation_id: Uuid,
    mut request: Request,
    access: Access,
) -> Result<Conversation, String> {
    request.text = request.text.trim().to_owned();
    if [&request.model, &request.effort]
        .into_iter()
        .flatten()
        .any(|name| !is_choice(name))
    {
        return Err("Choose a model from the list.".into());
    }
    if (request.text.is_empty() && request.images.is_empty()) || request.text.len() > MAX_PROMPT {
        return Err(
            "Enter a question or attach an image. Questions can contain up to 32 KB of text."
                .into(),
        );
    }
    if request.images.len() > MAX_IMAGES {
        return Err(format!("Attach up to {MAX_IMAGES} images."));
    }
    let state = app.state::<RunState>();
    let (active, mut cancelled) = state.begin(conversation_id)?;
    let result = process_message(app, conversation_id, request, access, &mut cancelled).await;
    drop(active);
    // A window reopened during sign-in or image validation must also see an early failure.
    let _ = app.emit("asc:conversations-changed", ());
    result
}

async fn process_message(
    app: &AppHandle,
    conversation_id: Uuid,
    request: Request,
    access: Access,
    mut cancelled: &mut oneshot::Receiver<()>,
) -> Result<Conversation, String> {
    let Request {
        provider,
        text,
        images,
        model,
        effort,
    } = request;
    let store = app.state::<Store>();
    // Claude Code has no tools in Asc yet.
    let access = match provider {
        Provider::Codex => access,
        Provider::Claude => Access::Chat,
    };
    let workspace = match access {
        Access::Chat => store.workspace(),
        Access::Full => app.path().home_dir().map_err(|error| error.to_string())?,
    };
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    if program(provider).is_none() {
        return Err("Install the selected CLI and sign in first.".into());
    }
    let existing = store.view(|data| {
        let mut threads = data.conversations.iter();
        let thread = threads.find(|thread| thread.id == conversation_id)?;
        Some((thread.provider, thread.claude_session))
    })?;
    if existing.is_some_and(|(used, _)| used != provider) {
        return Err("Start a new thread to change providers.".into());
    }
    let session = existing.and_then(|(_, session)| session);
    if provider == Provider::Claude {
        tokio::select! {
            _ = &mut cancelled => return Err("Response cancelled.".into()),
            result = tokio::time::timeout(Duration::from_secs(12), claude::signed_in(&workspace)) => {
                if !matches!(result, Ok(true)) {
                    return Err("Sign in to Claude Code with your Claude account (claude auth login), then refresh connections.".into());
                }
            }
        }
    }
    let image_ids: Vec<_> = images.iter().map(|_| Uuid::new_v4()).collect();
    let image_paths: Vec<_> = image_ids.iter().map(|id| store.image_path(*id)).collect();
    let several = image_paths.len() > 1;
    let targets = image_paths.clone();
    let saved =
        tauri::async_runtime::spawn_blocking(move || capture::write_attachments(&images, &targets))
            .await
            .unwrap_or_else(|error| Err(error.to_string()));
    let written = saved.and_then(|()| {
        store.update(|data| {
            let index = data
                .conversations
                .iter()
                .position(|item| item.id == conversation_id);
            let mut conversation = index
                .map(|index| data.conversations.remove(index))
                .unwrap_or_else(|| Conversation {
                    id: conversation_id,
                    title: if text.is_empty() {
                        "Screenshot".into()
                    } else {
                        text.split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ")
                            .chars()
                            .take(72)
                            .collect()
                    },
                    provider,
                    ..Default::default()
                });
            conversation.model = model.clone();
            conversation.effort = effort.clone();
            conversation.updated_at = Some(now());
            conversation.snoozed_until = None;
            conversation.messages.push(Message {
                role: "user".into(),
                text: text.clone(),
                image_ids,
                ..Default::default()
            });
            data.conversations.insert(0, conversation);
            Ok(())
        })
    });
    if let Err(error) = written {
        for path in &image_paths {
            let _ = fs::remove_file(path);
        }
        return Err(error);
    }
    let _ = app.emit("asc:conversations-changed", ());
    let prompt = match (text.as_str(), several) {
        ("", true) => "Describe the attached screenshots.",
        ("", false) => "Describe the attached screenshot.",
        (text, _) => text,
    };
    let turn = Turn {
        conversation_id,
        prompt,
        image_paths: &image_paths,
        model: model.as_deref(),
        effort: effort.as_deref(),
        workspace: &workspace,
        access,
    };
    let turn = async {
        match provider {
            Provider::Codex => codex::run_turn(app, turn).await,
            Provider::Claude => claude::run_turn(app, turn, session).await,
        }
    };
    let state = app.state::<RunState>();
    let started = Instant::now();
    let mut waited = Duration::ZERO;
    // Time the user takes to answer a question counts neither as a timeout nor as reply time.
    let deadline = async {
        let mut left = match access {
            Access::Chat => REPLY_SECONDS,
            Access::Full => WORK_SECONDS,
        };
        while left > 0 {
            let tick = Instant::now();
            tokio::time::sleep(Duration::from_secs(1)).await;
            if state.questions().0.is_some() {
                waited += tick.elapsed();
            } else {
                left -= 1;
            }
        }
    };
    let response = tokio::select! {
        _ = &mut cancelled => Err("Response cancelled.".into()),
        _ = deadline => Err("The response timed out.".into()),
        result = turn => result,
    };
    let duration = started.elapsed().saturating_sub(waited);
    if provider == Provider::Claude && response.is_err() {
        // The account may be the reason.
        claude::forget_account();
    }
    let stored = store.update(|data| {
        let item = data
            .conversations
            .iter_mut()
            .find(|item| item.id == conversation_id)
            .ok_or("Conversation was removed.")?;
        match &response {
            Ok(reply) => {
                item.claude_session = reply.claude_session;
                item.messages.push(Message {
                    role: "assistant".into(),
                    text: reply.text.clone(),
                    model: reply.model.clone(),
                    answers: state.questions().1,
                    usage: Some(Usage {
                        duration_ms: u64::try_from(duration.as_millis()).ok(),
                        ..reply.usage.clone()
                    }),
                    ..Default::default()
                });
            }
            Err(_) => {
                if let Some(last) = item.messages.last_mut() {
                    last.failed = true;
                }
            }
        }
        Ok(item.clone())
    });
    response.and(stored)
}

#[tauri::command]
pub fn cancel_message(state: tauri::State<'_, RunState>) {
    state.cancel();
}

#[tauri::command(async)]
pub fn read_thread(window: WebviewWindow, id: Uuid) -> Result<Vec<Message>, String> {
    require_chat(&window)?;
    messages(window.app_handle(), id)
}

pub fn messages(app: &AppHandle, id: Uuid) -> Result<Vec<Message>, String> {
    let messages = app.state::<Store>().view(|data| {
        let thread = data.conversations.iter().find(|item| item.id == id);
        thread.map(|thread| thread.messages.clone())
    })?;
    messages.ok_or_else(|| "Conversation not found.".into())
}

#[tauri::command(async)]
pub fn search_threads(window: WebviewWindow, query: String) -> Result<Vec<threads::Hit>, String> {
    require_chat(&window)?;
    search(window.app_handle(), &query)
}

pub fn search(app: &AppHandle, query: &str) -> Result<Vec<threads::Hit>, String> {
    app.state::<Store>()
        .view(|data| threads::search(data, query))
}

#[tauri::command(async)]
pub fn read_image(window: WebviewWindow, id: Uuid) -> Result<String, String> {
    require_chat(&window)?;
    image(window.app_handle(), id)
}

pub fn image(app: &AppHandle, id: Uuid) -> Result<String, String> {
    let store = app.state::<Store>();
    let bytes = fs::read(store.image_path(id)).map_err(|_| "Image is no longer available.")?;
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cancel_does_not_unlock_the_thread_before_cleanup() {
        let state = RunState::default();
        let id = Uuid::new_v4();
        let (guard, mut receiver) = state.begin(id).unwrap();
        assert_eq!(state.thread(), Some(id));
        state.cancel();
        assert!(receiver.try_recv().is_ok());
        assert!(state.begin(Uuid::new_v4()).is_err());
        drop(guard);
        assert!(state.thread().is_none());
    }

    #[test]
    fn a_restart_waits_for_the_reply_and_then_blocks_new_ones() {
        let state = RunState::default();
        let (guard, _cancel) = state.begin(Uuid::new_v4()).unwrap();
        assert!(state.close().is_err());
        drop(guard);
        state.close().unwrap();
        assert!(state.begin(Uuid::new_v4()).is_err());
        state.open();
        assert!(state.begin(Uuid::new_v4()).is_ok());
    }

    #[test]
    fn a_question_accepts_one_complete_answer_and_forgets_private_values() {
        let state = RunState::default();
        assert!(state.ask(Vec::new()).is_err());
        let (guard, _cancel) = state.begin(Uuid::new_v4()).unwrap();
        let secret = Question {
            header: "API token".into(),
            secret: true,
            ..Default::default()
        };
        let mut receiver = state.ask(vec![secret]).unwrap();
        let id = state.questions().0.unwrap().id;
        let answer = Some(vec![vec!["hunter2".to_owned()]]);
        assert!(state.answer(Uuid::new_v4(), answer.clone()).is_err());
        assert!(state.answer(id, Some(Vec::new())).is_err());
        assert!(receiver.try_recv().is_err());
        state.answer(id, answer.clone()).unwrap();
        assert_eq!(receiver.try_recv().unwrap(), answer);
        assert!(state.answer(id, None).is_err());
        let (pending, answered) = state.questions();
        assert!(pending.is_none());
        assert_eq!(answered[0].question, "API token");
        assert_eq!(answered[0].answer.as_deref(), Some("Saved privately"));

        // Stopping the reply ends the wait.
        let mut receiver = state.ask(vec![Question::default()]).unwrap();
        drop(guard);
        assert_eq!(
            receiver.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
        assert!(state.questions().0.is_none());
    }

    #[test]
    fn a_request_has_several_images_or_the_one_of_the_extension() {
        let read = |request| serde_json::from_value::<Request>(request).unwrap().images;
        let ask = |key: &str, value: serde_json::Value| {
            read(serde_json::json!({"provider": "claude", "text": "Hi", key: value}))
        };
        assert_eq!(ask("images", serde_json::json!(["a", "b"])), ["a", "b"]);
        assert_eq!(ask("image", "a".into()), ["a"]);
        assert!(ask("image", serde_json::Value::Null).is_empty());
        assert!(read(serde_json::json!({"provider": "codex", "text": "Hi"})).is_empty());
    }

    #[test]
    fn choices_cannot_be_read_as_cli_flags() {
        for name in ["opus", "claude-opus-5-6[1m]", "gpt-6.1-terra", "xhigh"] {
            assert!(is_choice(name), "{name}");
        }
        for name in ["", "--dangerously-skip-permissions", "a b", "a;b", "a\n"] {
            assert!(!is_choice(name), "{name}");
        }
    }

    #[tokio::test]
    #[ignore = "requires installed CLIs, reads local sign-in state without sending a prompt"]
    async fn local_cli_status() {
        let root = tempfile::tempdir().unwrap();
        for provider in [Provider::Codex, Provider::Claude] {
            let status = tokio::time::timeout(Duration::from_secs(12), async {
                match provider {
                    Provider::Codex => codex::details(root.path()).await,
                    Provider::Claude => claude::details(root.path()).await,
                }
            })
            .await
            .unwrap()
            .unwrap();
            assert_ne!(status.connection, Connection::Unavailable);
            if matches!(status.connection, Connection::Connected { .. }) {
                assert!(status.models.iter().any(|model| model.is_default));
                assert!(status.limits.is_some_and(|limits| !limits.is_empty()));
            }
            println!("{provider:?}: {:?}", status.connection);
        }
    }
}
