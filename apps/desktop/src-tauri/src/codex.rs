use crate::{
    capture,
    store::{Conversation, Message, Store},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::oneshot,
};
use uuid::Uuid;

const INSTALL_HINT: &str =
    "Codex CLI was not found. Install the official Codex CLI, run codex login, then reopen Asc.";
const MAX_PROMPT: usize = 32_000;
const CHAT_INSTRUCTIONS: &str = "Answer the question using the user's text and attached images. Do not run tools, access additional files or modify anything.";

#[derive(Default)]
pub struct RunState(Mutex<Option<oneshot::Sender<()>>>);

impl RunState {
    pub fn is_busy(&self) -> bool {
        self.0.lock().map_or(true, |current| current.is_some())
    }

    fn begin(&self) -> Result<(RunGuard<'_>, oneshot::Receiver<()>), String> {
        let mut current = self.0.lock().map_err(|error| error.to_string())?;
        if current.is_some() {
            return Err("A Codex response is already running.".into());
        }
        let (sender, receiver) = oneshot::channel();
        *current = Some(sender);
        Ok((RunGuard(self), receiver))
    }

    pub fn cancel(&self) {
        if let Ok(mut current) = self.0.lock() {
            if let Some(sender) = current.as_mut() {
                let (replacement, _) = oneshot::channel();
                let _ = std::mem::replace(sender, replacement).send(());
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

fn path_dirs() -> Vec<PathBuf> {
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

pub fn find_program() -> Option<PathBuf> {
    let dirs = path_dirs();
    let binary = if cfg!(windows) { "codex.exe" } else { "codex" };
    if let Some(path) = dirs
        .iter()
        .map(|directory| directory.join(binary))
        .find(|path| path.is_file())
    {
        return Some(path);
    }
    #[cfg(target_os = "windows")]
    {
        let (package, target) = if cfg!(target_arch = "aarch64") {
            ("codex-win32-arm64", "aarch64-pc-windows-msvc")
        } else {
            ("codex-win32-x64", "x86_64-pc-windows-msvc")
        };
        let vendor = format!("@openai/{package}/vendor/{target}/bin/codex.exe");
        let mut packaged = dirs.iter().flat_map(|directory| {
            let modules = directory.join("node_modules");
            [
                modules.join("@openai/codex/node_modules").join(&vendor),
                modules.join(&vendor),
            ]
        });
        packaged.find(|path| path.is_file())
    }
    #[cfg(not(target_os = "windows"))]
    None
}

struct Client {
    child: Child,
    input: ChildStdin,
    output: Lines<BufReader<ChildStdout>>,
}

impl Client {
    fn start(workspace: &Path) -> Result<Self, String> {
        let program = find_program().ok_or(INSTALL_HINT)?;
        let mut command = Command::new(program);
        if let Ok(path) = env::join_paths(path_dirs()) {
            command.env("PATH", path);
        }
        #[cfg(target_os = "windows")]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command
            .args([
                "app-server",
                "--listen",
                "stdio://",
                "--disable",
                "shell_tool",
                "--disable",
                "apps",
                "--disable",
                "plugins",
                "-c",
                "agents.enabled=false",
                "-c",
                "web_search=\"disabled\"",
            ])
            .env_remove("OPENAI_API_KEY")
            .env_remove("CODEX_API_KEY")
            .current_dir(workspace)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|error| format!("Could not start Codex CLI: {error}"))?;
        let input = child.stdin.take().ok_or("Could not open Codex input.")?;
        let output =
            BufReader::new(child.stdout.take().ok_or("Could not open Codex output.")?).lines();
        Ok(Self {
            child,
            input,
            output,
        })
    }

    async fn write(&mut self, value: Value) -> Result<(), String> {
        let data = value.to_string() + "\n";
        self.input
            .write_all(data.as_bytes())
            .await
            .map_err(|error| error.to_string())
    }

    async fn next(&mut self) -> Result<Value, String> {
        loop {
            let line = self
                .output
                .next_line()
                .await
                .map_err(|error| error.to_string())?
                .ok_or("Codex exited early. Check that the CLI is up to date and signed in.")?;
            if let Ok(message) = serde_json::from_str::<Value>(&line) {
                return Ok(message);
            }
        }
    }

    async fn request(&mut self, id: u32, method: &str, params: Value) -> Result<Value, String> {
        self.write(json!({"id": id, "method": method, "params": params}))
            .await?;
        loop {
            let message = self.next().await?;
            if message["id"].as_u64() == Some(u64::from(id)) && message.get("method").is_none() {
                if let Some(error) = message["error"]["message"].as_str() {
                    return Err(error.into());
                }
                return Ok(message["result"].clone());
            }
            self.reject_request(&message).await?;
        }
    }

    async fn reject_request(&mut self, message: &Value) -> Result<(), String> {
        if let (Some(method), Some(id)) = (message["method"].as_str(), message.get("id")) {
            if method.ends_with("/requestApproval") {
                self.write(json!({"id": id, "result": {"decision": "decline"}}))
                    .await?;
            } else {
                self.write(json!({"id": id, "error": {"code": -32601, "message": "Unsupported request in Asc chat"}})).await?;
            }
        }
        Ok(())
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Delta<'a> {
    conversation_id: Uuid,
    text: &'a str,
}

async fn run_turn(
    app: &AppHandle,
    client: &mut Client,
    conversation: Uuid,
    prompt: &str,
    image_path: Option<&Path>,
    workspace: &Path,
) -> Result<String, String> {
    client.request(1, "initialize", json!({
        "clientInfo": {"name": "asc_desktop", "title": "Asc Desktop", "version": env!("CARGO_PKG_VERSION")}
    })).await?;
    client.write(json!({"method": "initialized"})).await?;
    let account = client
        .request(2, "account/read", json!({"refreshToken": false}))
        .await?;
    if account["account"]["type"].as_str() != Some("chatgpt") {
        return Err("Sign in to the official Codex CLI with your ChatGPT account (codex login). Asc’s Codex connection uses that login.".into());
    }
    let store = app.state::<Store>();
    let data = store.read()?;
    let existing = data
        .conversations
        .iter()
        .find(|item| item.id == conversation)
        .and_then(|item| item.codex_thread.as_deref());
    let thread = if let Some(existing) = existing {
        client
            .request(
                3,
                "thread/resume",
                json!({
                    "threadId": existing,
                    "cwd": workspace,
                    "approvalPolicy": "never",
                    "sandbox": "read-only",
                    "developerInstructions": CHAT_INSTRUCTIONS
                }),
            )
            .await?
    } else {
        client
            .request(
                3,
                "thread/start",
                json!({
                    "cwd": workspace,
                    "approvalPolicy": "never",
                    "sandbox": "read-only",
                    "developerInstructions": CHAT_INSTRUCTIONS
                }),
            )
            .await?
    };
    let thread_id = thread["thread"]["id"]
        .as_str()
        .ok_or("Codex did not open a conversation.")?
        .to_owned();
    store.update(|data| {
        let item = data
            .conversations
            .iter_mut()
            .find(|item| item.id == conversation)
            .ok_or("Conversation was removed.")?;
        item.codex_thread = Some(thread_id.clone());
        Ok(())
    })?;
    let mut input = vec![json!({"type": "text", "text": prompt})];
    if let Some(path) = image_path {
        input.push(json!({"type": "localImage", "path": path}));
    }
    client
        .write(json!({
            "id": 4,
            "method": "turn/start",
            "params": {
                "threadId": thread_id,
                "approvalPolicy": "never",
                "sandboxPolicy": { "type": "readOnly", "networkAccess": false },
                "input": input
            }
        }))
        .await?;
    let mut streamed = String::new();
    let mut final_text = None;
    loop {
        let message = client.next().await?;
        if message["id"].as_u64() == Some(4) && message.get("method").is_none() {
            if let Some(error) = message["error"]["message"].as_str() {
                return Err(error.into());
            }
        }
        let params = &message["params"];
        match message["method"].as_str() {
            Some("item/agentMessage/delta") => {
                if let Some(delta) = params["delta"].as_str() {
                    streamed.push_str(delta);
                    let _ = app.emit_to(
                        "main",
                        "asc:delta",
                        Delta {
                            conversation_id: conversation,
                            text: delta,
                        },
                    );
                }
            }
            Some("item/completed") if params["item"]["type"] == "agentMessage" => {
                if params["item"]["phase"] != "commentary" {
                    final_text = params["item"]["text"].as_str().map(str::to_owned);
                }
            }
            Some("turn/completed") => {
                if params["turn"]["status"] == "completed" {
                    let response = final_text.unwrap_or(streamed);
                    return if response.trim().is_empty() {
                        Err("Codex returned an empty response.".into())
                    } else {
                        Ok(response)
                    };
                }
                let error = params["turn"]["error"]["message"]
                    .as_str()
                    .unwrap_or("Codex did not complete this response.");
                return Err(error.into());
            }
            _ => client.reject_request(&message).await?,
        }
    }
}

#[tauri::command]
pub async fn send_message(
    window: WebviewWindow,
    conversation_id: Uuid,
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
    let (active, mut cancelled) = state.begin()?;
    let store = app.state::<Store>();
    let workspace = store.workspace();
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    let mut client = Client::start(&workspace)?;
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
                codex_thread: None,
                messages: Vec::new(),
            });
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
    let response = tokio::select! {
        _ = &mut cancelled => Err("Response cancelled.".into()),
        result = tokio::time::timeout(Duration::from_secs(240), run_turn(app, &mut client, conversation_id, prompt, image_path.as_deref(), &workspace)) => {
            result.unwrap_or_else(|_| Err("Codex took too long to respond.".into()))
        }
    };
    let _ = client.child.kill().await;
    let stored = store.update(|data| {
        let item = data
            .conversations
            .iter_mut()
            .find(|item| item.id == conversation_id)
            .ok_or("Conversation was removed.")?;
        match &response {
            Ok(text) => item.messages.push(Message {
                role: "assistant".into(),
                text: text.clone(),
                image_id: None,
                failed: false,
            }),
            Err(_) => {
                if let Some(last) = item.messages.last_mut() {
                    last.failed = true;
                }
            }
        }
        Ok(item.clone())
    });
    drop(active);
    let _ = app.emit_to("main", "asc:conversations-changed", ());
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
