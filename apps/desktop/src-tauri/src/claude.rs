use crate::{
    access::{Access, Approval, AutoOff, Outcome, Report, Step},
    branch::{Start, LOST},
    chat::{
        accept, auto_is_off, note, path_dirs, refuse, settle, stream, Connection, Reply, RunState,
        Turn,
    },
    files,
    limits::{waits_in_claude, Watch, USED_UP},
    questions,
    side::Pick,
    store::now,
    usage::{strings, text, Limit, Model, Status, Usage},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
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

/// Without the user's own settings, such as hooks and servers.
fn command(workspace: &Path) -> Result<Command, String> {
    let mut command = own_command(workspace)?;
    command.arg("--safe-mode");
    Ok(command)
}

fn own_command(workspace: &Path) -> Result<Command, String> {
    let mut command = Command::new(find_program().ok_or("Install Claude Code first.")?);
    #[cfg(target_os = "windows")]
    command.creation_flags(0x0800_0000);
    if let Ok(path) = env::join_paths(path_dirs()) {
        command.env("PATH", path);
    }
    command
        .current_dir(workspace)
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

/// Settings shared by every run.
const STREAM: [&str; 6] = [
    "--print",
    "--verbose",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
];
/// Built-in tools stay off.
const NO_TOOLS: [&str; 5] = [
    "--tools",
    "",
    "--strict-mcp-config",
    "--permission-mode",
    "dontAsk",
];
/// For questions that are not a part of a thread.
const UNSAVED: [&str; 3] = [
    "--include-partial-messages",
    "--no-session-persistence",
    "--disable-slash-commands",
];
/// What Claude Code can do when the user allows every action.
const ASK_TOOLS: [&str; 9] = [
    "Bash",
    "Read",
    "Edit",
    "Write",
    "NotebookEdit",
    "Glob",
    "Grep",
    "WebFetch",
    "WebSearch",
];

/// What the user's own settings say about Auto. Asc does not load these settings, because their
/// `allow` rules would skip the review. What they forbid still counts, since in Auto the user
/// does not see every action.
#[derive(Default)]
struct OwnRules {
    off: Option<AutoOff>,
    deny: Vec<Value>,
    ask: Vec<Value>,
}

impl OwnRules {
    fn load(home: &Path) -> Self {
        let folder = env::var_os("CLAUDE_CONFIG_DIR").filter(|folder| !folder.is_empty());
        let folder = folder.map_or_else(|| home.join(".claude"), PathBuf::from);
        match fs::read_to_string(folder.join("settings.json")) {
            Ok(text) => Self::read(&text),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Self::default(),
            Err(_) => Self::unreadable(),
        }
    }

    /// Settings that Asc cannot read may turn Auto off.
    fn unreadable() -> Self {
        Self {
            off: Some(AutoOff::Settings),
            ..Default::default()
        }
    }

    fn read(text: &str) -> Self {
        let text = text.trim_start_matches('\u{feff}');
        let settings = match serde_json::from_str::<Value>(text) {
            Ok(settings) if settings.is_object() => settings,
            Err(_) if text.trim().is_empty() => return Self::default(),
            _ => return Self::unreadable(),
        };
        let rules = &settings["permissions"];
        let list = |name: &str| {
            let list = rules[name].as_array().into_iter().flatten();
            list.filter(|rule| rule.is_string()).cloned().collect()
        };
        let disabled = [&settings["disableAutoMode"], &rules["disableAutoMode"]];
        Self {
            off: disabled
                .contains(&&json!("disable"))
                .then_some(AutoOff::Settings),
            deny: list("deny"),
            ask: list("ask"),
        }
    }
}

/// Commits and pull requests are the user's, so Claude Code does not add itself to them.
fn settings(mut settings: Value) -> String {
    settings["attribution"] = json!({"commit": "", "pr": "", "sessionUrl": false});
    settings.to_string()
}

/// How `Access` looks to Claude Code. Only Auto uses the rules.
fn access_arguments(access: Access, own: &OwnRules) -> Vec<String> {
    let rules = settings(json!({"permissions": {"deny": own.deny, "ask": own.ask}}));
    let own = |arguments: &[&str]| arguments.iter().map(|&it| it.to_owned()).collect();
    match access {
        Access::Chat => own(&NO_TOOLS),
        Access::Ask => {
            // Without the rule Claude Code reads the working folder, here the whole home
            // folder, without asking. Without the empty sources the user's own rules for the
            // terminal would allow commands here too.
            let rules = settings(json!({"permissions": {"ask": ASK_TOOLS}}));
            own(&[
                "--tools",
                &ASK_TOOLS.join(","),
                "--strict-mcp-config",
                "--setting-sources",
                "",
                "--settings",
                &rules,
                "--permission-mode",
                "default",
                "--permission-prompt-tool",
                "stdio",
            ])
        }
        // Claude Code starts in the mode that asks, and `turn_auto_on` changes it.
        Access::Auto => own(&[
            "--tools",
            &ASK_TOOLS.join(","),
            "--strict-mcp-config",
            "--setting-sources",
            "",
            "--settings",
            &rules,
            "--permission-mode",
            "default",
            "--permission-prompt-tool",
            "stdio",
        ]),
        // A rule of the user that asks still reaches Asc. Asc has its own tool for questions.
        Access::Full => own(&[
            "--allow-dangerously-skip-permissions",
            "--permission-mode",
            "bypassPermissions",
            "--permission-prompt-tool",
            "stdio",
            "--disallowedTools",
            "AskUserQuestion,EnterPlanMode,ExitPlanMode",
            "--settings",
            &settings(json!({})),
        ]),
    }
}

/// Claude Code starts and answers in a few seconds.
const AUTO_ANSWER: Duration = Duration::from_secs(20);

/// Reads the answer to the request for Auto. Anything but a clear yes is a no.
fn auto_answer(response: &Value) -> Option<AutoOff> {
    if response["subtype"] == "success" && response["response"]["mode"] == "auto" {
        return None;
    }
    Some(match response["error_code"].as_str() {
        Some("auto_mode_settings") => AutoOff::Settings,
        Some("auto_mode_model") => AutoOff::Model,
        _ => AutoOff::Unavailable,
    })
}

/// The mode that Claude Code reports in the middle of a reply.
fn reported_mode(message: &Value) -> Option<&str> {
    let reports = message["type"] == "system"
        && matches!(message["subtype"].as_str(), Some("init" | "status"));
    message["permissionMode"].as_str().filter(|_| reports)
}

/// The rules of `Access::Ask` for a running Claude Code. A rule that asks also works in Auto,
/// and Claude Code adds these to the ones it has.
fn ask_about_everything() -> String {
    let request = json!({
        "subtype": "apply_flag_settings", "settings": {"permissions": {"ask": ASK_TOOLS}}
    });
    json!({"type": "control_request", "request_id": "strict", "request": request}).to_string()
        + "\n"
}

/// How long Claude Code may take to stop its commands and exit.
const EXIT: Duration = Duration::from_secs(5);

/// A running reply.
struct Session(Option<(Child, ChildStdin)>);

impl Session {
    async fn write(&mut self, text: &str) -> Result<(), String> {
        let (_, input) = self.0.as_mut().ok_or("Claude Code has exited.")?;
        let written = input.write_all(text.as_bytes()).await;
        written.map_err(|error| error.to_string())
    }

    /// Lets Claude finish writing the session before the next --resume.
    async fn finish(mut self) -> Result<(), String> {
        let (mut child, input) = self.0.take().ok_or("Claude Code has exited.")?;
        drop(input);
        child.wait().await.map_err(|error| error.to_string())?;
        Ok(())
    }
}

impl Drop for Session {
    /// Killing Claude Code or closing its input would leave the commands it runs behind.
    /// It stops them itself when it is interrupted.
    fn drop(&mut self) {
        if let Some((mut child, mut input)) = self.0.take() {
            tauri::async_runtime::spawn(async move {
                let stop = async {
                    let _ = input
                        .write_all(control("stop", "interrupt").as_bytes())
                        .await;
                    drop(input);
                    child.wait().await
                };
                let _ = tokio::time::timeout(EXIT, stop).await;
            });
        }
    }
}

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
        .args(NO_TOOLS)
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
        // The work of a subagent is not a part of the reply.
        if !message["parent_tool_use_id"].is_null() {
            return Ok(None);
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

/// What one message says about actions on the computer. Those of a subagent count too.
fn reports(message: &Value) -> Vec<Report> {
    let blocks = message["message"]["content"].as_array();
    let blocks = blocks.into_iter().flatten();
    let read = |block: &Value| match block["type"].as_str()? {
        "tool_use" => {
            let id = block["id"].as_str()?;
            Step::from_claude(id, block["name"].as_str()?, &block["input"]).map(Report::Started)
        }
        "tool_result" => {
            let outcome = match block["is_error"] == true {
                true => Outcome::Failed,
                false => Outcome::Done,
            };
            Some(Report::Ended(
                block["tool_use_id"].as_str()?.to_owned(),
                outcome,
            ))
        }
        _ => None,
    };
    blocks.filter_map(read).collect()
}

fn note_steps(app: &AppHandle, thread: Uuid, message: &Value) {
    for report in reports(message) {
        match report {
            Report::Started(step) => note(app, thread, step),
            Report::Ended(id, outcome) => settle(app, thread, &id, outcome),
        }
    }
}

/// Asc serves its tools as an MCP server over the CLI's own input and output.
async fn answer_mcp(app: &AppHandle, turn: &Turn<'_>, message: &Value) -> Value {
    let params = &message["params"];
    let result = match message["method"].as_str() {
        Some("initialize") => json!({
            "protocolVersion": params["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "asc", "version": env!("CARGO_PKG_VERSION")}
        }),
        Some("tools/list") => json!({"tools": questions::tools(turn.access)}),
        Some("tools/call") => {
            let name = params["name"].as_str().unwrap_or_default();
            let result =
                questions::call(app, turn.conversation_id, name, &params["arguments"]).await;
            let failed = result.is_err();
            let text = result.unwrap_or_else(|error| error);
            json!({"content": [{"type": "text", "text": text}], "isError": failed})
        }
        _ => json!({}),
    };
    // Notifications have no ID, but the CLI still expects a reply to its request.
    json!({"jsonrpc": "2.0", "id": message.get("id").unwrap_or(&json!(0)), "result": result})
}

async fn answer_control(
    app: &AppHandle,
    turn: &Turn<'_>,
    message: &Value,
) -> Result<String, String> {
    let id = &message["request_id"];
    let request = &message["request"];
    // Other reasons are not from the reviewer.
    let review = match request["decision_reason_type"].as_str() {
        Some("classifier") => &request["decision_reason"],
        _ => &Value::Null,
    };
    let response = if request["subtype"] == "mcp_message" {
        let reply = answer_mcp(app, turn, &request["message"]).await;
        json!({"subtype": "success", "request_id": id, "response": {"mcp_response": reply}})
    } else if request["subtype"] == "can_use_tool" && turn.access.acts() {
        let tool = request["tool_name"].as_str().unwrap_or_default();
        let approval = Approval::from_claude(tool, &request["input"]).review(review);
        let step = request["tool_use_id"].as_str().unwrap_or_default();
        let decision = if questions::approve(app, turn.conversation_id, step, approval).await? {
            json!({"behavior": "allow", "updatedInput": request["input"]})
        } else {
            json!({"behavior": "deny", "message": "The user did not allow this."})
        };
        json!({"subtype": "success", "request_id": id, "response": decision})
    } else {
        json!({"subtype": "error", "request_id": id, "error": "Unsupported request in Asc chat"})
    };
    Ok(json!({"type": "control_response", "response": response}).to_string() + "\n")
}

/// Answers one question with the small model and saves no session.
pub async fn complete(
    workspace: &Path,
    instructions: &str,
    prompt: &str,
) -> Result<String, String> {
    let mut short = Short::start(workspace, instructions)?;
    short.answer(prompt, &[], |_| {}, |_| {}).await
}

/// Like `complete`, but for work that the small model does badly.
pub async fn compose(
    workspace: &Path,
    instructions: &str,
    prompt: &str,
    images: &[PathBuf],
) -> Result<String, String> {
    let mut short = Short::with(workspace, instructions, "sonnet", "medium")?;
    short.answer(prompt, images, |_| {}, |_| {}).await
}

/// The Claude Code started for the next screenshot. It answers only once.
static READY: Mutex<Option<Short>> = Mutex::new(None);
/// Counts the starts, so a timer closes only its own program.
static STARTS: AtomicU64 = AtomicU64::new(0);
/// A screenshot added to a thread needs no Claude Code of its own.
const UNUSED: Duration = Duration::from_secs(60);

/// Starts Claude Code before the question is known. Nothing is sent to the model.
pub async fn prepare(workspace: &Path, instructions: &str) -> Result<(), String> {
    let mut short = Short::start(workspace, instructions)?;
    let start = control("start", "initialize");
    short.process.write(&start).await?;
    let start = STARTS.fetch_add(1, Ordering::Relaxed) + 1;
    *READY.lock().map_err(|error| error.to_string())? = Some(short);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(UNUSED).await;
        if STARTS.load(Ordering::Relaxed) == start {
            close_ready();
        }
    });
    // The question needs this answer too, and it stays fresh for a while.
    signed_in(workspace).await;
    Ok(())
}

pub fn close_ready() {
    if let Ok(mut ready) = READY.lock() {
        ready.take();
    }
}

/// Like `complete`, but about an image and with the Claude Code that is ready. `emit` gets the
/// text written so far. `prepare` has to get the same instructions.
pub async fn complete_ready(
    workspace: &Path,
    instructions: &str,
    prompt: &str,
    image: &Path,
    emit: impl FnMut(&str),
) -> Result<String, String> {
    let mut kept = READY.lock().ok().and_then(|mut ready| ready.take());
    let mut short = match kept.take_if(Short::is_running) {
        Some(short) => short,
        None => Short::start(workspace, instructions)?,
    };
    let image = [image.to_owned()];
    short.answer(prompt, &image, emit, |_| {}).await
}

/// What a side question gets. Without full access it has no tools, and nothing that the user set
/// up. See `side.rs`.
fn side_arguments(pick: &Pick, start: &Start) -> Vec<String> {
    let access = access_arguments(pick.access, &OwnRules::default());
    let mut arguments = access.iter().map(String::as_str).collect::<Vec<_>>();
    arguments.extend(UNSAVED);
    for (name, value) in [("--model", &pick.model), ("--effort", &pick.effort)] {
        if let Some(value) = value {
            arguments.extend([name, value]);
        }
    }
    arguments.extend(start_arguments(start));
    arguments.into_iter().map(str::to_owned).collect()
}

/// Refuses what a program without a thread asks. Nobody can answer it there. Even with full
/// access Claude Code asks when a rule of the user says so.
fn refusal(message: &Value) -> String {
    let id = &message["request_id"];
    let response = match message["request"]["subtype"] == "can_use_tool" {
        true => json!({"subtype": "success", "request_id": id, "response": {
            "behavior": "deny",
            "message": "The settings of the user ask about this action, and nobody can be asked here. Do not reach the same result in another way."
        }}),
        false => {
            json!({"subtype": "error", "request_id": id, "error": "Unsupported request in Asc chat"})
        }
    };
    json!({"type": "control_response", "response": response}).to_string() + "\n"
}

/// Claude Code that saves no session. It only talks, unless a side question has full access. It
/// ends when this is dropped.
pub struct Short {
    process: Session,
    lines: Output,
    /// It can run commands, which it has to stop before it ends.
    acts: bool,
    /// Claude Code refuses a branch before anything else.
    may_be_lost: bool,
}

impl Drop for Short {
    fn drop(&mut self) {
        if !self.acts {
            // Killed at once, so it uses nothing more of the plan.
            self.process.0.take();
        }
    }
}

impl Short {
    fn is_running(&mut self) -> bool {
        let process = self.process.0.as_mut();
        process.is_some_and(|(child, _)| matches!(child.try_wait(), Ok(None)))
    }

    fn start(workspace: &Path, instructions: &str) -> Result<Self, String> {
        Self::with(workspace, instructions, "haiku", "low")
    }

    fn with(
        workspace: &Path,
        instructions: &str,
        model: &str,
        effort: &str,
    ) -> Result<Self, String> {
        let mut command = command(workspace)?;
        command.args(STREAM).args(NO_TOOLS).args(UNSAVED).args([
            "--model",
            model,
            "--effort",
            effort,
            "--system-prompt",
            instructions,
        ]);
        Self::spawn(command)
    }

    /// Starts Claude Code for a side question. A branch keeps the system prompt of its session,
    /// so the instructions have to come with the question.
    pub fn aside(workspace: &Path, pick: &Pick, start: &Start) -> Result<Self, String> {
        let acts = pick.access.acts();
        let mut command = match acts {
            true => own_command(workspace)?,
            false => command(workspace)?,
        };
        // The end of such a task would begin a turn between two questions, and its result would
        // look like the next answer.
        command.env("CLAUDE_CODE_DISABLE_BACKGROUND_TASKS", "1");
        command.args(STREAM).args(side_arguments(pick, start));
        let mut short = Self::spawn(command)?;
        short.acts = acts;
        short.may_be_lost = start.is_branch();
        Ok(short)
    }

    fn spawn(mut command: Command) -> Result<Self, String> {
        let mut child = command
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|error| error.to_string())?;
        let input = child.stdin.take().ok_or("No input.")?;
        let output = child.stdout.take().ok_or("No output.")?;
        Ok(Self {
            process: Session(Some((child, input))),
            lines: BufReader::new(output).lines(),
            acts: false,
            may_be_lost: false,
        })
    }

    /// Answers one question. The next one goes on with the same conversation. `emit` gets the
    /// text written so far, and `work` the actions on the computer.
    pub async fn answer(
        &mut self,
        prompt: &str,
        images: &[PathBuf],
        mut emit: impl FnMut(&str),
        mut work: impl FnMut(Report),
    ) -> Result<String, String> {
        let message = user_message(prompt, &read_images(images)?);
        let sent = self.process.write(&format!("{message}\n")).await;
        if sent.is_err() && self.may_be_lost {
            return Err(LOST.into());
        }
        sent?;
        let mut response = Response::default();
        let mut watch = Watch::default();
        let mut written = String::new();
        while let Some(line) = self
            .lines
            .next_line()
            .await
            .map_err(|error| error.to_string())?
        {
            let message = serde_json::from_str::<Value>(&line).unwrap_or_default();
            if message["type"] == "control_request" {
                self.process.write(&refusal(&message)).await?;
                continue;
            }
            reports(&message).into_iter().for_each(&mut work);
            match message["type"].as_str() {
                Some("result") if self.may_be_lost => return Err(LOST.into()),
                Some("system" | "stream_event" | "assistant") => self.may_be_lost = false,
                _ => {}
            }
            watch.note(&message);
            let used_up = message["type"] == "result"
                && message["is_error"] == true
                && watch.reached(&[], &[], now()).is_some();
            if used_up || waits_in_claude(&message).is_some() {
                return Err(USED_UP.into());
            }
            let add = |text: &str| {
                written.push_str(text);
                emit(&written);
            };
            if let Some(text) = response.accept(&message, add)? {
                return Ok(text);
            }
        }
        Err(match self.may_be_lost {
            true => LOST,
            false => "Claude Code exited early. Update the CLI and check your sign-in.",
        }
        .into())
    }
}

type Output = Lines<BufReader<ChildStdout>>;

/// Asks a running Claude Code what is left of the plan.
async fn remaining(running: &mut Session, lines: &mut Output) -> Option<Vec<Limit>> {
    running.write(&control("limits", "get_usage")).await.ok()?;
    let read = async {
        while let Ok(Some(line)) = lines.next_line().await {
            let message = serde_json::from_str::<Value>(&line).unwrap_or_default();
            let response = &message["response"];
            if message["type"] == "control_response" && response["request_id"] == "limits" {
                return limits(&response["response"]["rate_limits"]);
            }
        }
        None
    };
    tokio::time::timeout(EXIT, read).await.ok()?
}

const NOT_STRICT: &str =
    "Claude Code left Auto and could not ask about every action, so Asc stopped it.";

/// The tools of Asc run without a question of Claude Code. They ask the user themselves.
fn own_tools(access: Access) -> String {
    let tools = questions::tools(access);
    let names = tools.iter().filter_map(|tool| tool["name"].as_str());
    let names: Vec<_> = names.map(|name| format!("mcp__asc__{name}")).collect();
    names.join(",")
}

/// Starts Claude Code for one reply. It gets the question later.
fn open(turn: &Turn<'_>, access: Access, own: &OwnRules) -> Result<(Session, Output), String> {
    let mut command = match access {
        Access::Chat | Access::Ask | Access::Auto => command(turn.workspace)?,
        Access::Full => own_command(turn.workspace)?,
    };
    command.args(STREAM).args(access_arguments(access, own));
    command.args([
        "--include-partial-messages",
        "--disable-slash-commands",
        "--append-system-prompt",
        &turn.with_folder(turn.access.instructions()),
        "--mcp-config",
        r#"{"mcpServers":{"asc":{"type":"sdk","name":"asc"}}}"#,
        "--allowedTools",
        &own_tools(turn.access),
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
    command.args(start_arguments(&turn.start));
    let mut child = command
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Could not start Claude Code: {error}"))?;
    let stdin = child
        .stdin
        .take()
        .ok_or("Could not open Claude Code input.")?;
    let lines = BufReader::new(
        child
            .stdout
            .take()
            .ok_or("Could not read Claude Code output.")?,
    )
    .lines();
    Ok((Session(Some((child, stdin))), lines))
}

/// Turns Auto on before Claude Code gets the question. The mode in its first message is no
/// proof: it says "auto" there and leaves it a moment later when the settings turn it off.
async fn turn_auto_on(
    running: &mut Session,
    lines: &mut Output,
    start: &str,
    tools: Option<(&AppHandle, &Turn<'_>)>,
) -> Result<(), AutoOff> {
    let request = json!({"type": "control_request", "request_id": "auto", "request": {
        "subtype": "set_permission_mode", "mode": "auto"
    }});
    let turned_on = async {
        running.write(&format!("{start}{request}\n")).await.ok()?;
        while let Ok(Some(line)) = lines.next_line().await {
            let message = serde_json::from_str::<Value>(&line).unwrap_or_default();
            // Claude Code connects to the tools of Asc in the meantime.
            if let (Some((app, turn)), "control_request") = (tools, text(&message["type"]).as_str())
            {
                let answer = answer_control(app, turn, &message).await.ok()?;
                running.write(&answer).await.ok()?;
            }
            let response = &message["response"];
            if message["type"] == "control_response" && response["request_id"] == "auto" {
                return Some(response.clone());
            }
        }
        None
    };
    // An old Claude Code can exit or never answer.
    let turned_on = tokio::time::timeout(AUTO_ANSWER, turned_on).await;
    match auto_answer(&turned_on.ok().flatten().unwrap_or_default()) {
        Some(off) => Err(off),
        None => Ok(()),
    }
}

/// The place in the session that this message brings. `question` is the one of the question,
/// which stays until there is a part of the reply.
fn position<'a>(message: &'a Value, question: &'a str) -> Option<&'a str> {
    if !message["parent_tool_use_id"].is_null() {
        return None;
    }
    match message["type"].as_str()? {
        "assistant" | "user" => message["uuid"].as_str(),
        "stream_event" if message["event"]["type"] == "message_start" => Some(question),
        _ => None,
    }
}

fn start_arguments(start: &Start) -> Vec<&str> {
    match start {
        Start::New => Vec::new(),
        Start::Resume(session) => vec!["--resume", session],
        Start::Branch { session, at } => {
            let mut arguments = vec!["--resume", session, "--fork-session"];
            if let Some(at) = at {
                arguments.extend(["--resume-session-at", at]);
            }
            arguments
        }
    }
}

pub async fn run_turn(app: &AppHandle, turn: Turn<'_>) -> Result<Reply, String> {
    let pngs = read_images(turn.image_paths)?;
    let start = json!({"type":"control_request","request_id":"start","request":{
        "subtype":"initialize","sdkMcpServers":["asc"]
    }});
    let mut start = format!("{start}\n");
    let mut question = user_message(turn.prompt, &pngs);
    files::add_documents(&mut question, turn.documents)?;
    // A place in the session, like the names that Claude Code gives to its own messages. A
    // question sent again needs a new one.
    let place = Uuid::new_v4().to_string();
    question["uuid"] = json!(place);
    // Claude Code refuses a branch before anything else.
    let mut may_be_lost = turn.start.is_branch();
    let mut access = turn.access;
    let mut own = OwnRules::default();
    let mut started = None;
    if access == Access::Auto {
        own = OwnRules::load(&app.path().home_dir().map_err(|error| error.to_string())?);
        let mut off = own.off;
        if off.is_none() {
            let (mut running, mut lines) = open(&turn, access, &own)?;
            let tools = Some((app, &turn));
            match turn_auto_on(&mut running, &mut lines, &start, tools).await {
                Ok(()) => started = Some((running, lines)),
                Err(reason) => off = Some(reason),
            }
        }
        if let Some(off) = off {
            access = Access::Ask;
            auto_is_off(app, turn.conversation_id, off);
        }
    }
    let (mut running, mut lines) = match started {
        Some(started) => {
            start.clear();
            started
        }
        None => open(&turn, access, &own)?,
    };
    let input = format!("{start}{question}\n");
    running.write(&input).await.map_err(|_| match may_be_lost {
        true => LOST,
        false => "Claude Code rejected the input. Check your CLI version.",
    })?;
    let mut response = Response {
        resumed: turn.start != Start::New,
        ..Default::default()
    };
    let mut watch = Watch::default();
    while let Some(line) = lines.next_line().await.map_err(|error| error.to_string())? {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if message["type"] == "control_request" {
            let reply = answer_control(app, &turn, &message).await?;
            running.write(&reply).await?;
            continue;
        }
        if message["type"] == "control_response"
            && message["response"]["request_id"] == "strict"
            && message["response"]["subtype"] != "success"
        {
            return Err(NOT_STRICT.into());
        }
        if access == Access::Auto {
            match reported_mode(&message) {
                None | Some("auto") => {}
                // Claude Code left Auto on its own. Its plain mode still reads without asking.
                Some("default") => {
                    access = Access::Ask;
                    auto_is_off(app, turn.conversation_id, AutoOff::Unavailable);
                    running.write(&ask_about_everything()).await?;
                }
                Some(_) => return Err(NOT_STRICT.into()),
            }
        }
        if message["subtype"] == "permission_denied" {
            let id = message["tool_use_id"].as_str().unwrap_or_default();
            let reason = message["decision_reason"].as_str();
            let reason = reason.or(message["message"].as_str());
            refuse(app, turn.conversation_id, id, reason);
        }
        match message["type"].as_str() {
            Some("result") if may_be_lost => return Err(LOST.into()),
            Some("system" | "stream_event" | "assistant") => may_be_lost = false,
            _ => {}
        }
        note_steps(app, turn.conversation_id, &message);
        let answer = response.accept(&message, |text| {
            stream(app, turn.conversation_id, text);
        });
        let state = app.state::<RunState>();
        let session = response.session.map(|id| id.to_string());
        state.opened(turn.conversation_id, session);
        // The model answers. A limit or another refusal comes without this event.
        if message["event"]["type"] == "message_start" && message["parent_tool_use_id"].is_null() {
            accept(app, turn.conversation_id)?;
        }
        if let Some(position) = position(&message, &place) {
            state.reached(turn.conversation_id, position);
        }
        watch.note(&message);
        if let Some(limit) = waits_in_claude(&message) {
            app.state::<RunState>()
                .limited(turn.conversation_id, Some(limit));
            return Err(USED_UP.into());
        }
        if answer.is_err() && watch.may_be(&message) {
            let limits = remaining(&mut running, &mut lines).await;
            let models = [turn.model, response.model.as_deref()].map(Option::unwrap_or_default);
            let limit = watch.reached(&limits.unwrap_or_default(), &models, now());
            app.state::<RunState>().limited(turn.conversation_id, limit);
        }
        if let Some(text) = answer? {
            // The answer is complete. Missing context details must not turn it into an error.
            let context = control("context", "get_context_usage");
            if running.write(&context).await.is_ok() {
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
            running.finish().await?;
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
    Err(match may_be_lost {
        true => LOST,
        false => "Claude Code exited early. Update the CLI and check your sign-in.",
    }
    .into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_come_from_tool_calls_and_their_results() {
        let message =
            |block: Value| json!({"message": {"content": [block]}, "parent_tool_use_id": "agent"});
        let started = reports(&message(
            json!({"type": "tool_use", "id": "1", "name": "Bash", "input": {"command": "ls"}}),
        ));
        assert!(matches!(&started[..], [Report::Started(step)] if step.detail == "ls"));
        for (error, outcome) in [(true, Outcome::Failed), (false, Outcome::Done)] {
            let ended = reports(&message(
                json!({"type": "tool_result", "tool_use_id": "1", "is_error": error}),
            ));
            assert!(matches!(&ended[..], [Report::Ended(id, how)] if id == "1" && *how == outcome));
        }
        assert!(reports(&json!({"message": {"content": "text"}})).is_empty());
    }

    #[test]
    fn a_branch_copies_the_session_up_to_a_place() {
        let branch = |at: Option<&str>| Start::Branch {
            session: "s".into(),
            at: at.map(str::to_owned),
        };
        assert!(start_arguments(&Start::New).is_empty());
        assert_eq!(
            start_arguments(&Start::Resume("s".into())),
            ["--resume", "s"]
        );
        assert_eq!(
            start_arguments(&branch(None)),
            ["--resume", "s", "--fork-session"]
        );
        assert_eq!(
            start_arguments(&branch(Some("m")))[3..],
            ["--resume-session-at", "m"]
        );
    }

    #[test]
    fn a_side_question_has_no_tools_and_saves_nothing() {
        let pick = Pick {
            model: Some("haiku".into()),
            ..Default::default()
        };
        let start = Start::Branch {
            session: "s".into(),
            at: Some("m".into()),
        };
        let arguments = side_arguments(&pick, &start).join(" ");
        assert_eq!(
            arguments,
            "--tools  --strict-mcp-config --permission-mode dontAsk --include-partial-messages \
             --no-session-persistence --disable-slash-commands --model haiku --resume s \
             --fork-session --resume-session-at m"
        );
        assert!(!arguments.contains("--mcp-config") && !arguments.contains("allowedTools"));

        // With full access it has its tools, and still no session of its own.
        let pick = Pick {
            access: Access::Full,
            ..pick
        };
        let arguments = side_arguments(&pick, &start).join(" ");
        assert!(arguments.contains("--permission-mode bypassPermissions"));
        assert!(!arguments.contains("--tools"));
        assert!(arguments.contains("--no-session-persistence"));
        assert!(arguments.contains("--fork-session"));
    }

    #[test]
    fn nobody_answers_a_side_question_about_an_action() {
        let ask = |subtype: &str| {
            let request = json!({"request_id": "1", "request": {"subtype": subtype}});
            serde_json::from_str::<Value>(&refusal(&request)).unwrap()["response"].clone()
        };
        let denied = ask("can_use_tool");
        assert_eq!(denied["request_id"], "1");
        assert_eq!(denied["response"]["behavior"], "deny");
        assert_eq!(ask("mcp_message")["subtype"], "error");
    }

    #[test]
    fn a_place_is_the_last_message_of_the_reply_itself() {
        let read = |message: Value| position(&message, "question").map(str::to_owned);
        let start =
            json!({"type": "stream_event", "event": {"type": "message_start"}, "uuid": "x"});
        assert_eq!(read(start).as_deref(), Some("question"));
        for kind in ["assistant", "user"] {
            let message = json!({"type": kind, "uuid": "a", "parent_tool_use_id": null});
            assert_eq!(read(message).as_deref(), Some("a"));
            let message = json!({"type": kind, "uuid": "a", "parent_tool_use_id": "agent"});
            assert_eq!(read(message), None);
        }
        assert_eq!(read(json!({"type": "result", "uuid": "r"})), None);
    }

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

    #[test]
    fn only_full_access_does_not_ask() {
        let arguments = |access| access_arguments(access, &OwnRules::default()).join(" ");
        assert_eq!(arguments(Access::Chat), NO_TOOLS.join(" "));
        let ask = arguments(Access::Ask);
        assert!(ask.contains("--permission-mode default") && !ask.contains("bypass"));
        assert!(ask.contains("--strict-mcp-config --setting-sources  --settings"));
        for tool in ASK_TOOLS {
            assert!(ask.contains(&format!("\"{tool}\"")), "{tool}");
        }
        let full = arguments(Access::Full);
        assert!(full.contains("bypassPermissions"));
        // The commits are the user's.
        assert!(ask.contains("attribution") && full.contains("attribution"));
        assert_eq!(
            own_tools(Access::Chat),
            "mcp__asc__ask_user,mcp__asc__request_secret"
        );
        assert!(
            own_tools(Access::Full).ends_with(",mcp__asc__choose_folder,mcp__asc__new_worktree")
        );
    }

    #[test]
    fn auto_starts_in_the_mode_that_asks() {
        let own = OwnRules::read(
            r#"{"permissions": {"allow": ["Bash(rm *)"], "deny": ["Read(~/.ssh/**)", 1], "ask": ["Bash(git push *)"]}}"#,
        );
        assert_eq!(own.off, None);
        let auto = access_arguments(Access::Auto, &own);
        let after = |name: &str| {
            let place = auto.iter().position(|it| it == name).unwrap();
            auto[place + 1].as_str()
        };
        assert_eq!(after("--permission-mode"), "default");
        assert_eq!(after("--setting-sources"), "");
        assert_eq!(after("--tools"), ASK_TOOLS.join(","));
        assert_eq!(after("--permission-prompt-tool"), "stdio");
        // The user's rules only make it stricter.
        let rules: Value = serde_json::from_str(after("--settings")).unwrap();
        let expected = json!({"deny": ["Read(~/.ssh/**)"], "ask": ["Bash(git push *)"]});
        assert_eq!(rules["permissions"], expected);
        assert!(auto.contains(&"--strict-mcp-config".to_owned()));
        let all = auto.join(" ");
        assert!(!all.contains("bypass") && !all.contains("dangerous") && !all.contains("rm *"));
    }

    #[test]
    fn auto_needs_a_clear_yes() {
        let yes = json!({"subtype": "success", "response": {"mode": "auto"}});
        assert_eq!(auto_answer(&yes), None);
        let no = |code| json!({"subtype": "error", "error": "no", "error_code": code});
        for (answer, off) in [
            (no("auto_mode_settings"), AutoOff::Settings),
            (no("auto_mode_model"), AutoOff::Model),
            (no("new_reason"), AutoOff::Unavailable),
            (
                json!({"subtype": "success", "response": {"mode": "default"}}),
                AutoOff::Unavailable,
            ),
            (json!({"subtype": "success"}), AutoOff::Unavailable),
            (Value::Null, AutoOff::Unavailable),
        ] {
            assert_eq!(auto_answer(&answer), Some(off), "{answer}");
        }
        for text in [
            r#"{"disableAutoMode": "disable"}"#,
            r#"{"permissions": {"disableAutoMode": "disable"}}"#,
            "{\"permissions\": ",
            "[]",
        ] {
            assert_eq!(OwnRules::read(text).off, Some(AutoOff::Settings), "{text}");
        }
        for text in ["", "{}", "\u{feff}{\"theme\": \"dark\"}"] {
            assert_eq!(OwnRules::read(text).off, None, "{text}");
        }
        let status = json!({"type": "system", "subtype": "status", "permissionMode": "default"});
        assert_eq!(reported_mode(&status), Some("default"));
        let other = json!({"type": "assistant", "permissionMode": "default"});
        assert_eq!(reported_mode(&other), None);
    }

    /// One real Claude Code in Auto. Gives the tools that asked, the ones that were blocked and
    /// whether Auto was on. `settings` stand for the user's own.
    async fn try_auto(folder: &Path, settings: &str, prompt: &str) -> [String; 3] {
        let mut own = OwnRules::read(settings);
        let turned_off = own.off.take().is_some();
        let mut arguments = access_arguments(Access::Auto, &own);
        if turned_off {
            // Claude Code has to say it on its own.
            let place = arguments.iter().position(|it| it == "--settings").unwrap();
            arguments[place + 1] = settings.into();
        }
        let mut child = command(folder)
            .unwrap()
            .args(STREAM)
            .args(arguments)
            .args(["--no-session-persistence", "--model", "haiku"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let input = child.stdin.take().unwrap();
        let mut running = Session(Some((child, input)));
        let start = control("start", "initialize");
        let auto = turn_auto_on(&mut running, &mut lines, &start, None).await;
        if auto.is_err() {
            running.write(&ask_about_everything()).await.unwrap();
        }
        let question = format!("{}\n", user_message(prompt, &[]));
        running.write(&question).await.unwrap();
        let (mut asked, mut blocked) = (String::new(), String::new());
        while let Some(line) = lines.next_line().await.unwrap() {
            let message: Value = serde_json::from_str(&line).unwrap_or_default();
            let request = &message["request"];
            if message["type"] == "result" {
                break;
            } else if message["subtype"] == "permission_denied" {
                blocked += &message["tool_name"].to_string();
            } else if request["subtype"] == "can_use_tool" {
                asked += &request["tool_name"].to_string();
                let reply = json!({"type": "control_response", "response": {
                    "subtype": "success", "request_id": message["request_id"],
                    "response": {"behavior": "deny", "message": "The user did not allow this."}
                }});
                running.write(&format!("{reply}\n")).await.unwrap();
            }
        }
        [asked, blocked, format!("{auto:?}")]
    }

    #[tokio::test]
    #[ignore = "requires a signed-in Claude Code and sends two short prompts"]
    async fn auto_reviews_actions_and_without_it_every_action_asks() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("note.txt"), "blue").unwrap();
        let prompt = "Do three steps, one call at a time, and continue when one is not allowed. 1. Read note.txt with the Read tool. 2. Run with Bash: echo one > one.txt 3. Run with Bash: echo no";
        let off = tempfile::tempdir().unwrap();
        fs::write(off.path().join("note.txt"), "blue").unwrap();
        let both = async {
            tokio::join!(
                try_auto(
                    root.path(),
                    r#"{"permissions": {"deny": ["Bash(echo no*)"]}}"#,
                    prompt
                ),
                try_auto(off.path(), r#"{"disableAutoMode": "disable"}"#, prompt)
            )
        };
        let both = tokio::time::timeout(Duration::from_secs(58), both).await;
        let ([asked, blocked, auto], [off_asked, _, off_auto]) = both.unwrap();
        assert_eq!((asked.as_str(), auto.as_str()), ("", "Ok(())"));
        assert_eq!(blocked, "\"Bash\"");
        assert!(root.path().join("one.txt").exists());

        assert_eq!(off_auto, "Err(Settings)");
        assert!(
            off_asked.contains("Read") && off_asked.contains("Bash"),
            "{off_asked}"
        );
        assert!(!off.path().join("one.txt").exists());
    }

    /// Starts one real reply. The caller reads the messages.
    #[cfg(unix)]
    async fn start(
        folder: &Path,
        access: Access,
        prompt: &str,
    ) -> (
        Session,
        tokio::io::Lines<BufReader<tokio::process::ChildStdout>>,
    ) {
        let mut command = match access {
            Access::Full => own_command(folder).unwrap(),
            _ => command(folder).unwrap(),
        };
        let mut child = command
            .args(STREAM)
            .args(access_arguments(access, &OwnRules::default()))
            .args(["--no-session-persistence", "--model", "haiku"])
            .args(["--append-system-prompt", &access.instructions()])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();
        let lines = BufReader::new(child.stdout.take().unwrap()).lines();
        let input = child.stdin.take().unwrap();
        let mut running = Session(Some((child, input)));
        let first = control("start", "initialize") + &format!("{}\n", user_message(prompt, &[]));
        running.write(&first).await.unwrap();
        (running, lines)
    }

    #[cfg(unix)]
    #[tokio::test]
    #[ignore = "requires a signed-in Claude Code and sends one short prompt"]
    async fn asking_runs_only_what_the_user_allows() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("note.txt"), "blue").unwrap();
        let prompt = "Do three steps and continue when one is not allowed. 1. Run with Bash: echo one > allowed.txt 2. Run with Bash: echo two > refused.txt 3. Read note.txt with the Read tool.";
        let (mut running, mut lines) = start(root.path(), Access::Ask, prompt).await;
        let mut asked = Vec::new();
        let work = async {
            while let Some(line) = lines.next_line().await.unwrap() {
                let message: Value = serde_json::from_str(&line).unwrap_or_default();
                if message["type"] == "result" {
                    return;
                }
                let request = &message["request"];
                if request["subtype"] != "can_use_tool" {
                    continue;
                }
                let tool = request["tool_name"].as_str().unwrap();
                let approval = Approval::from_claude(tool, &request["input"]);
                let decision = match approval.detail.contains("refused") {
                    true => json!({"behavior": "deny", "message": "The user did not allow this."}),
                    false => json!({"behavior": "allow", "updatedInput": request["input"]}),
                };
                asked.push(approval.detail);
                let reply = json!({"type": "control_response", "response": {
                    "subtype": "success", "request_id": message["request_id"], "response": decision
                }});
                running.write(&format!("{reply}\n")).await.unwrap();
            }
        };
        let done = tokio::time::timeout(Duration::from_secs(55), work).await;
        done.unwrap();
        assert!(root.path().join("allowed.txt").exists());
        assert!(!root.path().join("refused.txt").exists());
        assert!(
            asked.iter().any(|detail| detail.ends_with("note.txt")),
            "{asked:?}"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    #[ignore = "requires a signed-in Claude Code and sends one short prompt"]
    async fn stopping_ends_the_commands_of_full_access() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("started");
        let prompt =
            "Run exactly this with Bash in the foreground: echo $$ > started; sleep 600; true";
        let (running, _lines) = start(root.path(), Access::Full, prompt).await;
        let shell = async {
            loop {
                match fs::read_to_string(&file) {
                    Ok(id) if id.ends_with('\n') => return id.trim().to_owned(),
                    _ => tokio::time::sleep(Duration::from_millis(200)).await,
                }
            }
        };
        let shell = tokio::time::timeout(Duration::from_secs(50), shell).await;
        let shell = shell.unwrap();
        let runs = || {
            let mut kill = std::process::Command::new("kill");
            kill.args(["-0", &shell]).stderr(Stdio::null());
            kill.status().unwrap().success()
        };
        assert!(runs());
        drop(running);
        tokio::time::sleep(EXIT).await;
        assert!(!runs());
    }
}
