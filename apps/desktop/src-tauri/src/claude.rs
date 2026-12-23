use crate::{
    chat::{path_dirs, stream, Connection, Reply, Turn, CHAT_INSTRUCTIONS},
    questions,
    usage::{strings, text, Limit, Model, Status, Usage},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::AppHandle;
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

/// Settings shared by every `stream-json` run. Built-in tools stay off.
const STREAM: [&str; 11] = [
    "--print",
    "--verbose",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--tools",
    "",
    "--strict-mcp-config",
    "--permission-mode",
    "dontAsk",
];

/// Checking the account starts the CLI, which takes a moment. Asc also checks after every
/// reply, so a recent result is enough to send the next message.
const FRESH: Duration = Duration::from_secs(300);
static CONFIRMED: Mutex<Option<Instant>> = Mutex::new(None);

fn is_fresh(confirmed: Option<Instant>, now: Instant) -> bool {
    confirmed.is_some_and(|time| now.saturating_duration_since(time) < FRESH)
}

/// Asks the CLI again before the next message.
pub fn forget_account() {
    if let Ok(mut confirmed) = CONFIRMED.lock() {
        confirmed.take();
    }
}

/// True when the CLI uses the user's Claude account.
pub async fn signed_in(workspace: &Path) -> bool {
    let recent = CONFIRMED
        .lock()
        .is_ok_and(|time| is_fresh(*time, Instant::now()));
    recent
        || account(workspace)
            .await
            .is_ok_and(|account| matches!(connection(&account), Connection::Connected { .. }))
}

async fn account(workspace: &Path) -> Result<Value, String> {
    let account = read_account(workspace).await;
    let connected = account
        .as_ref()
        .is_ok_and(|account| matches!(connection(account), Connection::Connected { .. }));
    if let Ok(mut confirmed) = CONFIRMED.lock() {
        *confirmed = connected.then(Instant::now);
    }
    account
}

async fn read_account(workspace: &Path) -> Result<Value, String> {
    let output = command(workspace)?
        .args(["auth", "status"])
        .output()
        .await
        .map_err(|error| error.to_string())?;
    // The CLI also returns JSON with exit code 1 when signed out.
    serde_json::from_slice(&output.stdout)
        .map_err(|_| "Update Claude Code to check your sign-in.".into())
}

/// Reads the account, models and limits without sending a prompt.
pub async fn details(workspace: &Path) -> Result<Status, String> {
    let account = account(workspace).await?;
    let mut status = Status::from(connection(&account));
    if !matches!(status.connection, Connection::Connected { .. }) {
        return Ok(status);
    }
    status.email = account["email"].as_str().map(str::to_owned);
    // Older CLIs lack these requests. The account alone is enough to chat.
    let read = read_details(workspace, &mut status);
    let _ = tokio::time::timeout(Duration::from_secs(8), read).await;
    Ok(status)
}

async fn read_details(workspace: &Path, status: &mut Status) -> Result<(), String> {
    let mut child = command(workspace)?
        .args(STREAM)
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut stdin = child.stdin.take().ok_or("No input.")?;
    let requests = control("models", "initialize") + &control("limits", "get_usage");
    stdin
        .write_all(requests.as_bytes())
        .await
        .map_err(|error| error.to_string())?;
    let mut lines = BufReader::new(child.stdout.take().ok_or("No output.")?).lines();
    let mut waiting = 2;
    while waiting > 0 {
        let line = lines.next_line().await.map_err(|error| error.to_string())?;
        let Ok(message) = serde_json::from_str::<Value>(&line.ok_or("Claude Code exited.")?) else {
            continue;
        };
        if message["type"] != "control_response" {
            continue;
        }
        waiting -= 1;
        let response = &message["response"];
        match response["request_id"].as_str() {
            Some("models") => {
                status.models = models(&response["response"]["models"]);
                status.version = response["response"]["claude_code_version"]
                    .as_str()
                    .map(str::to_owned);
            }
            Some("limits") => status.limits = limits(&response["response"]["rate_limits"]),
            _ => {}
        }
    }
    status.exhausted = status
        .limits
        .iter()
        .flatten()
        .any(|limit| limit.used_percent >= 100.);
    Ok(())
}

fn control(id: &str, subtype: &str) -> String {
    json!({"type":"control_request","request_id":id,"request":{"subtype":subtype}}).to_string()
        + "\n"
}

/// The `default` entry repeats another model, so it only marks that model.
fn models(list: &Value) -> Vec<Model> {
    let list = list.as_array().map(Vec::as_slice).unwrap_or_default();
    let default = list
        .iter()
        .find(|model| model["value"] == "default")
        .map(|model| &model["resolvedModel"]);
    let mut marked = false;
    list.iter()
        .filter(|model| model["value"] != "default" && model["value"].is_string())
        .map(|model| {
            let is_default = !marked && default == Some(&model["resolvedModel"]);
            marked |= is_default;
            Model {
                id: text(&model["value"]),
                resolved: text(&model["resolvedModel"]),
                name: text(&model["displayName"]),
                description: text(&model["description"]),
                efforts: strings(&model["supportedEffortLevels"], |level| level),
                default_effort: None,
                is_default,
                older: model["overflow"] == true,
            }
        })
        .collect()
}

fn limits(limits: &Value) -> Option<Vec<Limit>> {
    let read = |label: &str, minutes, window: &Value| {
        Some(Limit {
            label: label.to_owned(),
            used_percent: window["utilization"].as_f64()?,
            window_minutes: Some(minutes),
            resets_at: window["resets_at"].clone(),
        })
    };
    if !limits.is_object() {
        return None;
    }
    let mut found: Vec<_> = [
        read("5 hours", 300, &limits["five_hour"]),
        read("Weekly", 10_080, &limits["seven_day"]),
    ]
    .into_iter()
    .flatten()
    .collect();
    for window in limits["model_scoped"].as_array().into_iter().flatten() {
        if let Some(name) = window["display_name"].as_str() {
            found.extend(read(&format!("Weekly · {name}"), 10_080, window));
        }
    }
    Some(found)
}

fn read_images(paths: &[PathBuf]) -> Result<Vec<Vec<u8>>, String> {
    paths
        .iter()
        .map(|path| fs::read(path).map_err(|error| error.to_string()))
        .collect()
}

fn user_message(prompt: &str, pngs: &[Vec<u8>]) -> Value {
    let mut content: Vec<_> = pngs
        .iter()
        .map(|bytes| {
            json!({"type":"image","source":{
                "type":"base64","media_type":"image/png","data":STANDARD.encode(bytes)
            }})
        })
        .collect();
    content.push(json!({"type":"text","text":prompt}));
    json!({"type":"user","message":{"role":"user","content":content}})
}

#[derive(Default)]
struct Response {
    resumed: bool,
    session: Option<Uuid>,
    model: Option<String>,
    usage: Usage,
    streamed: String,
    /// Text blocks of the reply. A question splits it into several.
    said: Vec<String>,
}

/// Claude Code reports uncached input separately. Asc stores the whole prompt.
fn read_usage(result: &Value, resumed: bool) -> Usage {
    let count = |name: &str| result["usage"][name].as_u64().unwrap_or_default();
    let cached_tokens = count("cache_read_input_tokens");
    let input_tokens = count("input_tokens") + count("cache_creation_input_tokens") + cached_tokens;
    let output_tokens = count("output_tokens");
    Usage {
        input_tokens,
        cached_tokens,
        output_tokens,
        // After --resume the total covers the whole session, not this reply.
        cost_usd: match result["model_usage_since_last_result"].as_object() {
            Some(models) => models.values().map(|model| model["costUSD"].as_f64()).sum(),
            None if resumed => None,
            None => result["total_cost_usd"].as_f64(),
        },
        context_tokens: Some(input_tokens + output_tokens),
        context_window: result["modelUsage"]
            .as_object()
            .and_then(|models| models.values().next())
            .and_then(|model| model["contextWindow"].as_u64()),
        duration_ms: None,
    }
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
            Some("assistant") => {
                if let Some(model) = message["message"]["model"].as_str() {
                    self.model = Some(model.to_owned());
                }
                let blocks = message["message"]["content"].as_array();
                self.said.extend(
                    blocks
                        .into_iter()
                        .flatten()
                        .filter_map(|block| block["text"].as_str())
                        .filter(|text| !text.trim().is_empty())
                        .map(str::to_owned),
                );
            }
            Some("stream_event")
                if message["event"]["type"] == "content_block_start"
                    && message["event"]["content_block"]["type"] == "text"
                    && !self.streamed.is_empty() =>
            {
                self.streamed.push_str("\n\n");
                emit("\n\n");
            }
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
                self.usage = read_usage(message, self.resumed);
                // The result holds only the text after the last question.
                let whole = self.said.join("\n\n");
                let text = match message["result"].as_str() {
                    _ if self.said.len() > 1 => &whole,
                    Some(text) => text,
                    None => &self.streamed,
                };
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

/// Asc serves its tools as an MCP server over the CLI's own input and output.
async fn answer_mcp(app: &AppHandle, message: &Value) -> Value {
    let params = &message["params"];
    let result = match message["method"].as_str() {
        Some("initialize") => json!({
            "protocolVersion": params["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "asc", "version": env!("CARGO_PKG_VERSION")}
        }),
        Some("tools/list") => json!({"tools": questions::tools()}),
        Some("tools/call") => {
            let name = params["name"].as_str().unwrap_or_default();
            let result = questions::call(app, name, &params["arguments"]).await;
            let failed = result.is_err();
            let text = result.unwrap_or_else(|error| error);
            json!({"content": [{"type": "text", "text": text}], "isError": failed})
        }
        _ => json!({}),
    };
    // Notifications have no ID, but the CLI still expects a reply to its request.
    json!({"jsonrpc": "2.0", "id": message.get("id").unwrap_or(&json!(0)), "result": result})
}

async fn answer_control(app: &AppHandle, message: &Value) -> String {
    let id = &message["request_id"];
    let request = &message["request"];
    let response = if request["subtype"] == "mcp_message" {
        let reply = answer_mcp(app, &request["message"]).await;
        json!({"subtype": "success", "request_id": id, "response": {"mcp_response": reply}})
    } else {
        json!({"subtype": "error", "request_id": id, "error": "Unsupported request in Asc chat"})
    };
    json!({"type": "control_response", "response": response}).to_string() + "\n"
}

/// Answers one question about an image with the small model and saves no session.
pub async fn complete(
    workspace: &Path,
    instructions: &str,
    prompt: &str,
    image: &Path,
) -> Result<String, String> {
    let png = fs::read(image).map_err(|error| error.to_string())?;
    let mut child = command(workspace)?
        .args(STREAM)
        .args([
            "--no-session-persistence",
            "--disable-slash-commands",
            "--model",
            "haiku",
            "--effort",
            "low",
            "--system-prompt",
            instructions,
        ])
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut stdin = child.stdin.take().ok_or("No input.")?;
    let input = format!("{}\n", user_message(prompt, &[png]));
    stdin
        .write_all(input.as_bytes())
        .await
        .map_err(|error| error.to_string())?;
    let mut lines = BufReader::new(child.stdout.take().ok_or("No output.")?).lines();
    let mut response = Response::default();
    while let Some(line) = lines.next_line().await.map_err(|error| error.to_string())? {
        let message = serde_json::from_str::<Value>(&line).unwrap_or_default();
        if let Some(text) = response.accept(&message, |_| {})? {
            return Ok(text);
        }
    }
    Err("Claude Code exited early.".into())
}

pub async fn run_turn(
    app: &AppHandle,
    turn: Turn<'_>,
    session: Option<Uuid>,
) -> Result<Reply, String> {
    let mut command = command(turn.workspace)?;
    command.args(STREAM).args([
        "--include-partial-messages",
        "--disable-slash-commands",
        "--append-system-prompt",
        CHAT_INSTRUCTIONS,
        "--mcp-config",
        r#"{"mcpServers":{"asc":{"type":"sdk","name":"asc"}}}"#,
        "--allowedTools",
        "mcp__asc__ask_user,mcp__asc__request_secret",
    ]);
    // Users may need longer for an answer than a tool usually takes. Zero turns off a limit.
    command.envs([
        ("MCP_TOOL_TIMEOUT", "86400000"),
        ("CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT", "0"),
        ("CLAUDE_CODE_SDK_MCP_TOOL_IDLE_TIMEOUT", "0"),
    ]);
    if let Some(model) = turn.model {
        command.args(["--model", model]);
    }
    if let Some(effort) = turn.effort {
        command.args(["--effort", effort]);
    }
    if let Some(id) = session {
        command.arg("--resume").arg(id.to_string());
    }
    let pngs = read_images(turn.image_paths)?;
    let start = json!({"type":"control_request","request_id":"start","request":{
        "subtype":"initialize","sdkMcpServers":["asc"]
    }});
    let input = format!("{start}\n{}\n", user_message(turn.prompt, &pngs));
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
    let mut lines = BufReader::new(
        child
            .stdout
            .take()
            .ok_or("Could not read Claude Code output.")?,
    )
    .lines();
    let mut response = Response {
        resumed: session.is_some(),
        session,
        ..Default::default()
    };
    while let Some(line) = lines.next_line().await.map_err(|error| error.to_string())? {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if message["type"] == "control_request" {
            let reply = answer_control(app, &message).await;
            stdin
                .write_all(reply.as_bytes())
                .await
                .map_err(|error| error.to_string())?;
            continue;
        }
        if let Some(text) = response.accept(&message, |text| {
            stream(app, turn.conversation_id, text);
        })? {
            // The answer is complete. Missing context details must not turn it into an error.
            if stdin
                .write_all(control("context", "get_context_usage").as_bytes())
                .await
                .is_ok()
            {
                let context = tokio::time::timeout(Duration::from_secs(3), async {
                    while let Ok(Some(line)) = lines.next_line().await {
                        let message = serde_json::from_str::<Value>(&line).unwrap_or_default();
                        if message["type"] == "control_response" {
                            return Some(message["response"]["response"].clone());
                        }
                    }
                    None
                })
                .await;
                if let Ok(Some(context)) = context {
                    if let (Some(used), Some(max)) = (
                        context["totalTokens"].as_u64(),
                        context["maxTokens"].as_u64(),
                    ) {
                        response.usage.context_tokens = Some(used);
                        response.usage.context_window = Some(max);
                    }
                }
            }
            drop(stdin);
            // Let Claude finish writing the session before the next --resume.
            child.wait().await.map_err(|error| error.to_string())?;
            let id = response
                .session
                .ok_or("Claude Code did not return a session ID.")?;
            return Ok(Reply {
                text,
                claude_session: Some(id),
                model: response.model,
                usage: response.usage,
            });
        }
    }
    Err("Claude Code exited early. Update the CLI and check your sign-in.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_confirmed_account_is_checked_again_after_a_while() {
        let now = Instant::now();
        assert!(!is_fresh(None, now));
        assert!(is_fresh(Some(now), now + Duration::from_secs(299)));
        assert!(!is_fresh(Some(now), now + FRESH));
    }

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
    fn a_resumed_session_costs_only_the_latest_reply() {
        let mut result = json!({"total_cost_usd": 0.9, "model_usage_since_last_result": {
            "a": {"costUSD": 0.25}, "b": {"costUSD": 0.5}
        }});
        assert_eq!(read_usage(&result, true).cost_usd, Some(0.75));
        result["model_usage_since_last_result"] = Value::Null;
        assert_eq!(read_usage(&result, true).cost_usd, None);
        assert_eq!(read_usage(&result, false).cost_usd, Some(0.9));
    }

    #[test]
    fn reads_models_and_limits() {
        let list = models(&json!([
            {"value":"default","resolvedModel":"claude-opus-5-6","displayName":"Default"},
            {"value":"opus","resolvedModel":"claude-opus-5-6","displayName":"Opus 5.6","supportedEffortLevels":["low","max"]},
            {"value":"claude-opus-4-8","resolvedModel":"claude-opus-4-8","displayName":"Opus 4.8","overflow":true}
        ]));
        assert_eq!(list.len(), 2);
        assert!(list[0].is_default && !list[0].older);
        assert_eq!(list[0].efforts, ["low", "max"]);
        assert!(list[1].older && !list[1].is_default);

        let found = limits(&json!({
            "five_hour": {"utilization": 2, "resets_at": "2026-12-23T01:50:00+00:00"},
            "seven_day": null,
            "model_scoped": [{"display_name": "Fable", "utilization": 40.5, "resets_at": null}]
        }))
        .unwrap();
        assert_eq!(found.len(), 2);
        assert_eq!(
            (found[0].label.as_str(), found[0].used_percent),
            ("5 hours", 2.)
        );
        assert_eq!(found[1].label, "Weekly · Fable");
        assert_eq!(limits(&Value::Null), None);
    }

    #[test]
    fn a_single_message_contains_pixels_and_text() {
        let msg = user_message("What?", &[b"abc".to_vec(), b"def".to_vec()]);
        let blocks = &msg["message"]["content"];
        assert_eq!(blocks[0]["source"]["data"], "YWJj");
        assert_eq!(blocks[0]["source"]["media_type"], "image/png");
        assert_eq!(blocks[1]["source"]["data"], "ZGVm");
        assert_eq!(blocks[2]["text"], "What?");
        assert_eq!(
            user_message("Hi", &[])["message"]["content"][0]["text"],
            "Hi"
        );
    }

    #[test]
    fn keeps_the_text_from_before_a_question() {
        let mut response = Response::default();
        let mut output = String::new();
        let start = json!({"type":"stream_event","event":{"type":"content_block_start","content_block":{"type":"text"}}});
        for text in ["First.", "Second."] {
            for message in [
                start.clone(),
                json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":text}}}),
                json!({"type":"assistant","message":{"content":[{"type":"text","text":text}]}}),
                json!({"type":"assistant","message":{"content":[{"type":"tool_use","name":"mcp__asc__ask_user"}]}}),
            ] {
                response
                    .accept(&message, |text| output.push_str(text))
                    .unwrap();
            }
        }
        let result = json!({"type":"result","subtype":"success","result":"Second."});
        let text = response.accept(&result, |_| {}).unwrap().unwrap();
        assert_eq!(text, "First.\n\nSecond.");
        assert_eq!(text, output);
    }

    #[test]
    fn streams_text_once_and_remembers_session_for_followups() {
        let id = Uuid::new_v4();
        let mut response = Response::default();
        let mut output = String::new();
        for msg in [
            json!({"type":"system","session_id":id}),
            json!({"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hi"}}}),
            json!({"type":"assistant","message":{"model":"claude-haiku-5-5","content":[{"type":"text","text":"Hi"}]}}),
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
                    &json!({
                        "type":"result","subtype":"success","result":"Hi!","total_cost_usd":0.5,
                        "usage":{"input_tokens":2,"cache_creation_input_tokens":30,"cache_read_input_tokens":600,"output_tokens":9},
                        "modelUsage":{"claude-haiku-5-5":{"contextWindow":1000}}
                    }),
                    |_| {}
                )
                .unwrap()
                .as_deref(),
            Some("Hi!")
        );
        assert_eq!(response.model.as_deref(), Some("claude-haiku-5-5"));
        assert_eq!(
            response.usage,
            Usage {
                input_tokens: 632,
                cached_tokens: 600,
                output_tokens: 9,
                cost_usd: Some(0.5),
                context_tokens: Some(641),
                context_window: Some(1000),
                duration_ms: None,
            }
        );
        assert!(response
            .accept(
                &json!({"type":"result","is_error":true,"result":"Limit reached"}),
                |_| {}
            )
            .is_err());
    }
}
