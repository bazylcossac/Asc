use crate::{
    capture, claude, codex,
    store::{Conversation, Message, Provider, Store},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::{
    env, fs,
    path::PathBuf,
    process::Stdio,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::{process::Command, sync::oneshot};
use uuid::Uuid;

const MAX_PROMPT: usize = 32_000;
pub const CHAT_INSTRUCTIONS: &str = "Answer the question using the user's text and attached images. Do not run tools, access additional files or modify anything.";

struct ActiveRun {
    thread: Uuid,
    cancel: Option<oneshot::Sender<()>>,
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
        });
        Ok((RunGuard(self), receiver))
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
pub async fn provider_status(
    window: WebviewWindow,
    provider: Provider,
) -> Result<Connection, String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    if program(provider).is_none() {
        return Ok(Connection::Missing);
    }
    let workspace = window.state::<Store>().workspace();
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    let check = async {
        match provider {
            Provider::Codex => codex::status(&workspace).await,
            Provider::Claude => claude::status(&workspace).await,
        }
    };
    Ok(tokio::time::timeout(Duration::from_secs(12), check)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(Connection::Unavailable))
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
    provider: Provider,
    text: String,
    image: Option<String>,
) -> Result<Conversation, String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    let text = text.trim().to_owned();
    if (text.is_empty() && image.is_none()) || text.len() > MAX_PROMPT {
        return Err(
            "Enter a question or attach an image. Questions can contain up to 32 KB of text."
                .into(),
        );
    }
    let app = window.app_handle();
    let state = app.state::<RunState>();
    let (active, mut cancelled) = state.begin(conversation_id)?;
    let result = process_message(app, conversation_id, provider, text, image, &mut cancelled).await;
    drop(active);
    // A window reopened during sign-in or image validation must also see an early failure.
    let _ = app.emit_to("main", "asc:conversations-changed", ());
    result
}

async fn process_message(
    app: &AppHandle,
    conversation_id: Uuid,
    provider: Provider,
    text: String,
    image: Option<String>,
    mut cancelled: &mut oneshot::Receiver<()>,
) -> Result<Conversation, String> {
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
                pinned: false,
                updated_at: None,
                claude_session: None,
                codex_thread: None,
                messages: Vec::new(),
            });
        conversation.updated_at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()
            .map(|d| d.as_secs());
        conversation.messages.push(Message {
            role: "user".into(),
            text: text.clone(),
            image_id,
            failed: false,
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
    let turn = async {
        match provider {
            Provider::Codex => codex::run_turn(
                app,
                conversation_id,
                prompt,
                image_path.as_deref(),
                &workspace,
            )
            .await
            .map(|text| (text, None)),
            Provider::Claude => {
                claude::run_turn(
                    app,
                    conversation_id,
                    session,
                    prompt,
                    image_path.as_deref(),
                    &workspace,
                )
                .await
            }
        }
    };
    let response = tokio::select! {
        _ = &mut cancelled => Err("Response cancelled.".into()),
        result = tokio::time::timeout(Duration::from_secs(240), turn) => {
            result.unwrap_or_else(|_| Err("The response timed out.".into()))
        }
    };
    let stored = store.update(|data| {
        let item = data
            .conversations
            .iter_mut()
            .find(|item| item.id == conversation_id)
            .ok_or("Conversation was removed.")?;
        match &response {
            Ok((text, session)) => {
                item.claude_session = *session;
                item.messages.push(Message {
                    role: "assistant".into(),
                    text: text.clone(),
                    image_id: None,
                    failed: false,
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

    #[tokio::test]
    #[ignore = "requires installed CLIs, reads local sign-in state without sending a prompt"]
    async fn local_cli_status() {
        let root = tempfile::tempdir().unwrap();
        for provider in [Provider::Codex, Provider::Claude] {
            let connection = tokio::time::timeout(Duration::from_secs(12), async {
                match provider {
                    Provider::Codex => codex::status(root.path()).await,
                    Provider::Claude => claude::status(root.path()).await,
                }
            })
            .await
            .unwrap()
            .unwrap();
            assert_ne!(connection, Connection::Unavailable);
            println!("{provider:?}: {connection:?}");
        }
    }
}
