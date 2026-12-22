use crate::{
    chat::{path_dirs, Connection, Delta, CHAT_INSTRUCTIONS},
    store::Store,
};
use serde_json::{json, Value};
use std::{
    env,
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
};
use uuid::Uuid;

const INSTALL_HINT: &str =
    "Codex CLI was not found. Install the official Codex CLI, run codex login, then reopen Asc.";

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
    _child: Child,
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
                "features.multi_agent=false",
                "-c",
                "features.multi_agent_v2=false",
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
            _child: child,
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

fn connection(account: &Value) -> Connection {
    match account["type"].as_str() {
        Some("chatgpt") => Connection::connected(&account["planType"]),
        None if account.is_null() => Connection::SignedOut,
        Some(_) => Connection::OtherAuth,
        None => Connection::Unavailable,
    }
}

pub async fn status(workspace: &Path) -> Result<Connection, String> {
    let mut client = Client::start(workspace)?;
    read_account(&mut client).await
}

async fn read_account(client: &mut Client) -> Result<Connection, String> {
    client.request(1, "initialize", json!({
        "clientInfo": {"name": "asc_desktop", "title": "Asc Desktop", "version": env!("CARGO_PKG_VERSION")}
    })).await?;
    client.write(json!({"method": "initialized"})).await?;
    let account = client
        .request(2, "account/read", json!({"refreshToken": false}))
        .await?;
    Ok(connection(&account["account"]))
}

pub async fn run_turn(
    app: &AppHandle,
    conversation: Uuid,
    prompt: &str,
    image_path: Option<&Path>,
    workspace: &Path,
) -> Result<String, String> {
    let mut client = Client::start(workspace)?;
    if !matches!(
        read_account(&mut client).await?,
        Connection::Connected { .. }
    ) {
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn distinguishes_plan_from_key_and_signout() {
        assert_eq!(
            connection(&json!({"type":"chatgpt", "planType":"plus"})),
            Connection::Connected {
                plan: Some("plus".into())
            }
        );
        assert_eq!(connection(&json!({"type":"apiKey"})), Connection::OtherAuth);
        assert_eq!(connection(&Value::Null), Connection::SignedOut);
    }
}
