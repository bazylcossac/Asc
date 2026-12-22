use crate::chat::{path_dirs, Connection, Delta, CHAT_INSTRUCTIONS};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Stdio,
};
use tauri::{AppHandle, Emitter};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
};
use uuid::Uuid;

pub fn find_program() -> Option<PathBuf> {
    let binary = if cfg!(windows) {
        "claude.exe"
    } else {
        "claude"
    };
    path_dirs()
        .into_iter()
        .map(|directory| directory.join(binary))
        .find(|path| path.is_file())
}

fn command(workspace: &Path) -> Result<Command, String> {
    let mut command = Command::new(find_program().ok_or("Install Claude Code first.")?);
    #[cfg(target_os = "windows")]
    command.creation_flags(0x0800_0000);
    if let Ok(path) = env::join_paths(path_dirs()) {
        command.env("PATH", path);
    }
    command
        .current_dir(workspace)
        .arg("--safe-mode")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(Stdio::piped())
        .kill_on_drop(true);
    Ok(command)
}

fn connection(value: &Value) -> Connection {
    match value["loggedIn"].as_bool() {
        Some(false) => Connection::SignedOut,
        Some(true)
            if value["authMethod"] == "claude.ai"
                && (value["apiProvider"].is_null() || value["apiProvider"] == "firstParty")
                && value["apiKeySource"]
                    .as_str()
                    .is_none_or(|source| source == "none") =>
        {
            Connection::connected(&value["subscriptionType"])
        }
        Some(true) => Connection::OtherAuth,
        None => Connection::Unavailable,
    }
}

pub async fn status(workspace: &Path) -> Result<Connection, String> {
    let output = command(workspace)?
        .args(["auth", "status"])
        .output()
        .await
        .map_err(|error| error.to_string())?;
    // The CLI also returns JSON with exit code 1 when signed out.
    let account = serde_json::from_slice(&output.stdout)
        .map_err(|_| "Update Claude Code to check your sign-in.")?;
    Ok(connection(&account))
}

fn user_message(prompt: &str, png: Option<&[u8]>) -> Value {
    let mut content = Vec::new();
    if let Some(bytes) = png {
        content.push(json!({"type":"image","source":{
            "type":"base64","media_type":"image/png","data":STANDARD.encode(bytes)
        }}));
    }
    content.push(json!({"type":"text","text":prompt}));
    json!({"type":"user","message":{"role":"user","content":content}})
}

#[derive(Default)]
struct Response {
    session: Option<Uuid>,
    streamed: String,
}

impl Response {
    fn accept(
        &mut self,
        message: &Value,
        mut emit: impl FnMut(&str),
    ) -> Result<Option<String>, String> {
        if let Some(id) = message["session_id"]
            .as_str()
            .and_then(|id| Uuid::parse_str(id).ok())
        {
            self.session = Some(id);
        }
        match message["type"].as_str() {
            Some("stream_event") if message["event"]["type"] == "content_block_delta" => {
                let delta = &message["event"]["delta"];
                if delta["type"] == "text_delta" {
                    if let Some(text) = delta["text"].as_str() {
                        self.streamed.push_str(text);
                        emit(text);
                    }
                }
            }
            Some("result") => {
                if message["is_error"] == true || message["subtype"] != "success" {
                    return Err(message["result"]
                        .as_str()
                        .or_else(|| message["errors"][0].as_str())
                        .unwrap_or("Claude Code could not finish this response.")
                        .to_owned());
                }
                let text = message["result"].as_str().unwrap_or(&self.streamed);
                if text.trim().is_empty() {
                    return Err("Claude Code returned an empty response.".into());
                }
                return Ok(Some(text.to_owned()));
            }
            _ => {}
        }
        Ok(None)
    }
}

pub async fn run_turn(
    app: &AppHandle,
    conversation_id: Uuid,
    session: Option<Uuid>,
    prompt: &str,
    image_path: Option<&Path>,
    workspace: &Path,
) -> Result<(String, Option<Uuid>), String> {
    let mut command = command(workspace)?;
    command.args([
        "--print",
        "--verbose",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--include-partial-messages",
        "--tools",
        "",
        "--strict-mcp-config",
        "--disable-slash-commands",
        "--permission-mode",
        "dontAsk",
        "--append-system-prompt",
        CHAT_INSTRUCTIONS,
    ]);
    if let Some(id) = session {
        command.arg("--resume").arg(id.to_string());
    }
    let png = image_path
        .map(fs::read)
        .transpose()
        .map_err(|error| error.to_string())?;
    let input = user_message(prompt, png.as_deref()).to_string() + "\n";
    let mut child = command
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start Claude Code: {error}"))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or("Could not open Claude Code input.")?;
    stdin
        .write_all(input.as_bytes())
        .await
        .map_err(|_| "Claude Code rejected the input. Check your CLI version.")?;
    drop(stdin);
    let mut lines = BufReader::new(
        child
            .stdout
            .take()
            .ok_or("Could not read Claude Code output.")?,
    )
    .lines();
    let mut response = Response {
        session,
        ..Default::default()
    };
    while let Some(line) = lines.next_line().await.map_err(|error| error.to_string())? {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if let Some(text) = response.accept(&message, |text| {
            let _ = app.emit_to(
                "main",
                "asc:delta",
                Delta {
                    conversation_id,
                    text,
                },
            );
        })? {
            // Let Claude finish writing the session before the next --resume.
            child.wait().await.map_err(|error| error.to_string())?;
            let id = response
                .session
                .ok_or("Claude Code did not return a session ID.")?;
            return Ok((text, Some(id)));
        }
    }
    Err("Claude Code exited early. Update the CLI and check your sign-in.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_claude_account_enables_plan_chat() {
        let mut status = json!({"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max","apiProvider":"firstParty"});
        assert_eq!(
            connection(&status),
            Connection::Connected {
                plan: Some("max".into())
            }
        );
        status["apiKeySource"] = json!("ANTHROPIC_API_KEY");
        assert_eq!(connection(&status), Connection::OtherAuth);
        assert_eq!(
            connection(&json!({"loggedIn":true,"authMethod":"api_key"})),
            Connection::OtherAuth
        );
        assert_eq!(
            connection(&json!({"loggedIn":false})),
            Connection::SignedOut
        );
        assert_eq!(connection(&Value::Null), Connection::Unavailable);
    }

    #[test]
    fn a_single_message_contains_pixels_and_text() {
        let msg = user_message("What?", Some(b"abc"));
        let blocks = &msg["message"]["content"];
        assert_eq!(blocks[0]["source"]["data"], "YWJj");
        assert_eq!(blocks[0]["source"]["media_type"], "image/png");
        assert_eq!(blocks[1]["text"], "What?");
        assert_eq!(
            user_message("Hi", None)["message"]["content"][0]["text"],
            "Hi"
        );
    }

    #[test]
    fn streams_text_once_and_remembers_session_for_followups() {
        let id = Uuid::new_v4();
        let mut response = Response::default();
        let mut output = String::new();
        for msg in [
            json!({"type":"system","session_id":id}),
            json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}}),
            json!({"type":"assistant","message":{"content":[{"type":"text","text":"Hi"}]}}),
        ] {
            assert!(response
                .accept(&msg, |text| output.push_str(text))
                .unwrap()
                .is_none());
        }
        assert_eq!(response.session, Some(id));
        assert_eq!(output, "Hi");
        assert_eq!(
            response
                .accept(
                    &json!({"type":"result","subtype":"success","result":"Hi!"}),
                    |_| {}
                )
                .unwrap()
                .as_deref(),
            Some("Hi!")
        );
        assert!(response
            .accept(
                &json!({"type":"result","is_error":true,"result":"Limit reached"}),
                |_| {}
            )
            .is_err());
    }
}
