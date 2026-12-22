use crate::{
    capture, claude, codex,
    questions::{is_complete, Answered, Answers, Pending, Question},
    store::{Conversation, Message, Provider, Store},
    usage::{Status, Usage},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::{process::Command, sync::oneshot};
use uuid::Uuid;

const MAX_PROMPT: usize = 32_000;
pub const CHAT_INSTRUCTIONS: &str = "Answer the question using the user's text and attached images. Do not run commands, access additional files or modify anything. When the answer depends on a choice only the user can make, ask with the ask_user tool instead of ending your reply with a question. When a command or file you write needs a password, token or key, call request_secret and write the placeholder it returns. Never ask for such a value in chat.";
const REPLY_SECONDS: u32 = 240;

struct ActiveRun {
    thread: Uuid,
    cancel: Option<oneshot::Sender<()>>,
    question: Option<(Pending, oneshot::Sender<Answers>)>,
    answered: Vec<Answered>,
}

#[derive(Default)]
pub struct RunState(Mutex<Option<ActiveRun>>);

impl RunState {
    pub fn thread(&self) -> Option<Uuid> {
        self.0.lock().ok()?.as_ref().map(|run| run.thread)
    }

    fn begin(&self, thread: Uuid) -> Result<(RunGuard<'_>, oneshot::Receiver<()>), String> {
        let mut current = self.0.lock().map_err(|error| error.to_string())?;
        if current.is_some() {
            return Err("A response is already running.".into());
        }
        let (sender, receiver) = oneshot::channel();
        *current = Some(ActiveRun {
            thread,
            cancel: Some(sender),
            question: None,
            answered: Vec::new(),
        });
        Ok((RunGuard(self), receiver))
    }

    /// The question waiting for the user and the ones already answered in this run.
    pub fn questions(&self) -> (Option<Pending>, Vec<Answered>) {
        self.0
            .lock()
            .ok()
            .and_then(|current| {
                let run = current.as_ref()?;
                let question = run.question.as_ref().map(|(question, _)| question.clone());
                Some((question, run.answered.clone()))
            })
            .unwrap_or_default()
    }

    pub fn ask(&self, questions: Vec<Question>) -> Result<oneshot::Receiver<Answers>, String> {
        let mut current = self.0.lock().map_err(|error| error.to_string())?;
        let run = current.as_mut().ok_or("The reply has ended.")?;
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
        let mut current = self.0.lock().map_err(|error| error.to_string())?;
        let run = current.as_mut().ok_or("This question has expired.")?;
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
        if let Ok(mut current) = self.0.lock() {
            if let Some(sender) = current.as_mut().and_then(|run| run.cancel.take()) {
                let _ = sender.send(());
            }
        }
    }
}

struct RunGuard<'a>(&'a RunState);

impl Drop for RunGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut current) = self.0 .0.lock() {
            current.take();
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
            directories.push(PathBuf::from(path).join("Microsoft/WindowsApps"));
        }
    }
    directories.retain(|path| path.is_absolute());
    directories
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Delta<'a> {
    pub conversation_id: Uuid,
    pub text: &'a str,
}

#[derive(Deserialize)]
pub struct Request {
    pub provider: Provider,
    text: String,
    image: Option<String>,
    pub model: Option<String>,
    pub effort: Option<String>,
}

/// One question for a provider, with its choices already validated.
pub struct Turn<'a> {
    pub conversation_id: Uuid,
    pub prompt: &'a str,
    pub image_path: Option<&'a Path>,
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
    pub workspace: &'a Path,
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

fn program(provider: Provider) -> Option<PathBuf> {
    match provider {
        Provider::Codex => codex::find_program(),
        Provider::Claude => claude::find_program(),
    }
}

#[tauri::command]
pub async fn provider_status(window: WebviewWindow, provider: Provider) -> Result<Status, String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    if program(provider).is_none() {
        return Ok(Connection::Missing.into());
    }
    let workspace = window.state::<Store>().workspace();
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
    let workspace = window.state::<Store>().workspace();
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

#[tauri::command]
pub fn edit_thread(
    window: WebviewWindow,
    id: Uuid,
    title: Option<String>,
    pinned: Option<bool>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    window.state::<Store>().edit_thread(id, title, pinned)
}

#[tauri::command]
pub async fn send_message(
    window: WebviewWindow,
    conversation_id: Uuid,
    request: Request,
) -> Result<Conversation, String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    ask(window.app_handle(), conversation_id, request).await
}

/// Answers one question from the chat window or the browser extension.
pub async fn ask(
    app: &AppHandle,
    conversation_id: Uuid,
    mut request: Request,
) -> Result<Conversation, String> {
    request.text = request.text.trim().to_owned();
    if [&request.model, &request.effort]
        .into_iter()
        .flatten()
        .any(|name| !is_choice(name))
    {
        return Err("Choose a model from the list.".into());
    }
    if (request.text.is_empty() && request.image.is_none()) || request.text.len() > MAX_PROMPT {
        return Err(
            "Enter a question or attach an image. Questions can contain up to 32 KB of text."
                .into(),
        );
    }
    let state = app.state::<RunState>();
    let (active, mut cancelled) = state.begin(conversation_id)?;
    let result = process_message(app, conversation_id, request, &mut cancelled).await;
    drop(active);
    // A window reopened during sign-in or image validation must also see an early failure.
    let _ = app.emit_to("main", "asc:conversations-changed", ());
    result
}

async fn process_message(
    app: &AppHandle,
    conversation_id: Uuid,
    request: Request,
    mut cancelled: &mut oneshot::Receiver<()>,
) -> Result<Conversation, String> {
    let Request {
        provider,
        text,
        image,
        model,
        effort,
    } = request;
    let store = app.state::<Store>();
    let workspace = store.workspace();
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    if program(provider).is_none() {
        return Err("Install the selected CLI and sign in first.".into());
    }
    let data = store.read()?;
    let existing = data
        .conversations
        .iter()
        .find(|thread| thread.id == conversation_id);
    if existing.is_some_and(|thread| thread.provider != provider) {
        return Err("Start a new thread to change providers.".into());
    }
    let session = existing.and_then(|thread| thread.claude_session);
    if provider == Provider::Claude {
        tokio::select! {
            _ = &mut cancelled => return Err("Response cancelled.".into()),
            result = tokio::time::timeout(Duration::from_secs(12), claude::status(&workspace)) => {
                if !matches!(result, Ok(Ok(Connection::Connected { .. }))) {
                    return Err("Sign in to Claude Code with your Claude account (claude auth login), then refresh connections.".into());
                }
            }
        }
    }
    let image_id = image.as_ref().map(|_| Uuid::new_v4());
    let image_path = image_id.map(|id| store.image_path(id));
    if let (Some(image), Some(path)) = (image, image_path.clone()) {
        tauri::async_runtime::spawn_blocking(move || capture::write_attachment(&image, &path))
            .await
            .map_err(|error| error.to_string())??;
    }
    let written = store.update(|data| {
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
        conversation.updated_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()
            .map(|d| d.as_secs());
        conversation.messages.push(Message {
            role: "user".into(),
            text: text.clone(),
            image_id,
            ..Default::default()
        });
        data.conversations.insert(0, conversation);
        Ok(())
    });
    if let Err(error) = written {
        if let Some(path) = &image_path {
            let _ = fs::remove_file(path);
        }
        return Err(error);
    }
    let _ = app.emit_to("main", "asc:conversations-changed", ());
    let prompt = if text.is_empty() {
        "Describe the attached screenshot."
    } else {
        &text
    };
    let turn = Turn {
        conversation_id,
        prompt,
        image_path: image_path.as_deref(),
        model: model.as_deref(),
        effort: effort.as_deref(),
        workspace: &workspace,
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
        let mut left = REPLY_SECONDS;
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

#[tauri::command]
pub fn read_image(window: WebviewWindow, id: Uuid) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    let store = window.state::<Store>();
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
