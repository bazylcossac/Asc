use crate::{
    access::{Access, Approval, AutoOff, Report, Step},
    branch::{Start, LOST},
    chat::{
        accept, auto_is_off, note, path_dirs, refuse, stream, Connection, Reply, RunState, Turn,
    },
    limits::{from_codex, may_be_codex, USED_UP},
    questions::{self, Choice, Question},
    side::Pick,
    store::{now, Store},
    usage::{strings, text, Limit, Model, Status, Usage},
};
use semver::Version;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    env,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
};

const INSTALL_HINT: &str =
    "Codex CLI was not found. Install the official Codex CLI, run codex login, then reopen Asc.";

/// Older versions ran some commands without asking, also in "Ask every time", and cannot take
/// `view_image` away from the model.
const OLDEST: Version = Version::new(0, 160, 0);

/// The programs found and the one Asc uses, until the next status check.
static CHOSEN: Mutex<Option<(Vec<PathBuf>, PathBuf)>> = Mutex::new(None);

/// Several installs are common. An outdated one lists models that no longer work,
/// so the newest wins over PATH order.
pub fn find_program() -> Option<PathBuf> {
    let found = installed();
    if found.len() < 2 {
        return found.into_iter().next();
    }
    let mut chosen = CHOSEN.lock().ok()?;
    if let Some((seen, program)) = chosen.as_ref() {
        if *seen == found {
            return Some(program.clone());
        }
    }
    let newest = found
        .iter()
        .rev()
        .max_by_key(|path| version(path))
        .cloned()?;
    *chosen = Some((found, newest.clone()));
    Some(newest)
}

fn version(program: &Path) -> Option<Version> {
    let mut command = std::process::Command::new(program);
    #[cfg(target_os = "windows")]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let output = command
        .arg("--version")
        .stdin(Stdio::null())
        .output()
        .ok()?;
    parse_version(&String::from_utf8_lossy(&output.stdout))
}

/// "codex-cli 0.160.0"
fn parse_version(output: &str) -> Option<Version> {
    Version::parse(output.split_whitespace().last()?).ok()
}

fn installed() -> Vec<PathBuf> {
    let dirs = path_dirs();
    let binary = if cfg!(windows) { "codex.exe" } else { "codex" };
    #[allow(unused_mut)]
    let mut found: Vec<_> = dirs
        .iter()
        .map(|directory| directory.join(binary))
        .collect();
    #[cfg(target_os = "windows")]
    {
        let (package, target) = if cfg!(target_arch = "aarch64") {
            ("codex-win32-arm64", "aarch64-pc-windows-msvc")
        } else {
            ("codex-win32-x64", "x86_64-pc-windows-msvc")
        };
        let vendor = format!("@openai/{package}/vendor/{target}/bin/codex.exe");
        found.extend(dirs.iter().flat_map(|directory| {
            let modules = directory.join("node_modules");
            [
                modules.join("@openai/codex/node_modules").join(&vendor),
                modules.join(&vendor),
            ]
        }));
    }
    let mut seen = HashSet::new();
    found.retain(|path| path.is_file() && seen.insert(path.clone()));
    found
}

/// Without a version that Asc can read, it cannot tell what Codex does without asking.
fn check_version(version: Option<&str>) -> Result<(), String> {
    match version.and_then(|version| Version::parse(version).ok()) {
        Some(version) if version >= OLDEST => Ok(()),
        _ => Err(format!(
            "Asc needs Codex {OLDEST} or newer. Update the Codex CLI and try again."
        )),
    }
}

/// Codex passes some API errors through as JSON.
fn readable(error: &str) -> String {
    serde_json::from_str::<Value>(error)
        .ok()
        .and_then(|error| error["error"]["message"].as_str().map(str::to_owned))
        .unwrap_or_else(|| error.to_owned())
}

/// Nothing here asks the user, so only full access has it.
const NO_EXTRAS: [&str; 12] = [
    // It opens any picture on the computer.
    "--disable",
    "view_image",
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
];

/// Without it the model takes the sandbox for a refusal and gives up before the review.
const SANDBOX_INSTRUCTIONS: &str = "Your commands start in a sandbox that can read files but cannot write them or use the network. That is not a refusal. When a command needs more, run it with escalated permissions and a short justification, and the reviewer decides about it.";

/// How `Access` looks to Codex.
impl Access {
    fn developer_instructions(self) -> String {
        match self {
            Self::Auto => format!("{} {SANDBOX_INSTRUCTIONS}", self.instructions()),
            _ => self.instructions(),
        }
    }

    fn arguments(self) -> Vec<&'static str> {
        match self {
            Self::Chat => [&["--disable", "shell_tool"], &NO_EXTRAS[..]].concat(),
            Self::Ask | Self::Auto => NO_EXTRAS.to_vec(),
            Self::Full => Vec::new(),
        }
    }

    /// `untrusted` asks before every command and change.
    fn approval_policy(self) -> &'static str {
        match self {
            Self::Ask => "untrusted",
            // The reviewer never gets what `untrusted` asks about.
            Self::Auto => "on-request",
            Self::Chat | Self::Full => "never",
        }
    }

    fn approvals_reviewer(self) -> &'static str {
        match self {
            Self::Auto => "auto_review",
            // Otherwise Codex can let another model decide instead of the user.
            Self::Chat | Self::Ask | Self::Full => "user",
        }
    }

    /// What the user allowed has to work, so asking needs no sandbox around it. In Auto the
    /// sandbox is what leads to a review: without one Codex runs everything at once.
    fn sandbox(self) -> &'static str {
        match self {
            Self::Chat | Self::Auto => "read-only",
            Self::Ask | Self::Full => "danger-full-access",
        }
    }

    fn sandbox_policy(self) -> Value {
        match self {
            Self::Chat | Self::Auto => json!({"type": "readOnly", "networkAccess": false}),
            Self::Ask | Self::Full => json!({"type": "dangerFullAccess"}),
        }
    }
}

/// Whether the rules of an organization leave room for Auto. Without rules everything is allowed.
fn permits_auto(requirements: &Value) -> bool {
    let allows = |name: &str, value: &str| match &requirements[name] {
        Value::Null => true,
        Value::Array(list) => list.iter().any(|item| item == value),
        _ => false,
    };
    allows("allowedApprovalPolicies", Access::Auto.approval_policy())
        && allows(
            "allowedApprovalsReviewers",
            Access::Auto.approvals_reviewer(),
        )
        && allows("allowedSandboxModes", Access::Auto.sandbox())
}

/// Codex says what a thread really got, which can be less strict than what Asc asked for.
fn is_auto(thread: &Value) -> bool {
    thread["approvalPolicy"] == Access::Auto.approval_policy()
        && thread["approvalsReviewer"] == Access::Auto.approvals_reviewer()
        && thread["sandbox"] == Access::Auto.sandbox_policy()
}

/// How long Codex may take to stop its commands and exit.
const EXIT: Duration = Duration::from_secs(5);

struct Client {
    /// Both are present until the drop.
    process: Option<(Child, ChildStdin)>,
    output: Lines<BufReader<ChildStdout>>,
}

impl Drop for Client {
    /// Killing Codex would leave the commands it runs behind. It stops them itself when its
    /// input closes.
    fn drop(&mut self) {
        if let Some((mut child, input)) = self.process.take() {
            drop(input);
            tauri::async_runtime::spawn(async move {
                let _ = tokio::time::timeout(EXIT, child.wait()).await;
            });
        }
    }
}

impl Client {
    fn start(workspace: &Path, access: Access) -> Result<Self, String> {
        let program = find_program().ok_or(INSTALL_HINT)?;
        let mut command = Command::new(program);
        if let Ok(path) = env::join_paths(path_dirs()) {
            command.env("PATH", path);
        }
        #[cfg(target_os = "windows")]
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = command
            .args(["app-server", "--listen", "stdio://"])
            .args(access.arguments())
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
            process: Some((child, input)),
            output,
        })
    }

    /// Starts Codex and introduces Asc, which Codex accepts only once.
    async fn open(workspace: &Path, access: Access) -> Result<Self, String> {
        let mut client = Self::start(workspace, access)?;
        initialize(&mut client).await?;
        Ok(client)
    }

    fn is_running(&mut self) -> bool {
        let process = self.process.as_mut();
        process.is_some_and(|(child, _)| matches!(child.try_wait(), Ok(None)))
    }

    async fn write(&mut self, value: Value) -> Result<(), String> {
        let data = value.to_string() + "\n";
        let (_, input) = self.process.as_mut().ok_or("Codex has exited.")?;
        input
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

    /// The settings of a thread. Codex starts every MCP server of the user, also for a chat
    /// without tools, and their tools do not ask Asc. So only full access has them.
    async fn config(&mut self, workspace: &Path, access: Access) -> Result<Value, String> {
        if access == Access::Full {
            return Ok(Value::Null);
        }
        let read = self.request(90, "config/read", json!({"cwd": workspace}));
        let config = read.await?;
        let servers = config["config"]["mcp_servers"].as_object();
        let off: serde_json::Map<_, _> = servers
            .into_iter()
            .flatten()
            .map(|(name, _)| (name.clone(), json!({"enabled": false})))
            .collect();
        Ok(json!({"mcp_servers": off}))
    }

    /// Why the reviewer of Codex cannot decide here, or `None` when it can.
    async fn auto_off(&mut self, workspace: &Path) -> Option<AutoOff> {
        let read = self.request(91, "configRequirements/read", Value::Null);
        let Ok(rules) = read.await else {
            return Some(AutoOff::Unavailable);
        };
        let read = self.request(92, "config/read", json!({"cwd": workspace}));
        let Ok(config) = read.await else {
            return Some(AutoOff::Unavailable);
        };
        let rules = &rules["requirements"];
        let turned_off = rules["featureRequirements"]["guardian_approval"] == false
            || config["config"]["features"]["guardian_approval"] == false;
        if turned_off || !permits_auto(rules) {
            return Some(AutoOff::Settings);
        }
        // Codex names a sandbox also on a Windows that has none set up.
        if cfg!(windows) {
            let read = self.request(93, "windowsSandbox/readiness", Value::Null);
            if !matches!(read.await, Ok(ready) if ready["status"] == "ready") {
                return Some(AutoOff::Sandbox);
            }
        }
        None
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

/// Reads the account, models and limits without sending a prompt.
pub async fn details(workspace: &Path) -> Result<Status, String> {
    // An upgrade may have changed a version in place.
    if let Ok(mut chosen) = CHOSEN.lock() {
        chosen.take();
    }
    let mut client = Client::start(workspace, Access::Chat)?;
    let (version, account) = read_account(&mut client).await?;
    let mut status = Status::from(connection(&account));
    status.version = version.clone();
    if !matches!(status.connection, Connection::Connected { .. }) {
        return Ok(status);
    }
    status.email = account["email"].as_str().map(str::to_owned);
    // Older CLIs may lack these requests. The account alone is enough to chat.
    if let Ok(list) = client.request(3, "model/list", json!({})).await {
        status.models = models(&list["data"]);
    }
    let mut usage = client
        .request(4, "account/rateLimits/read", json!({}))
        .await;
    if is_rejected(&usage) {
        // The account comes from a saved file, so Codex reports it even when OpenAI
        // no longer accepts the login. A renewed token decides which of the two it is.
        let _ = client
            .request(5, "account/read", json!({"refreshToken": true}))
            .await;
        usage = client
            .request(6, "account/rateLimits/read", json!({}))
            .await;
        if is_rejected(&usage) {
            let mut status = Status::from(Connection::SignedOut);
            status.version = version;
            return Ok(status);
        }
    }
    if let Ok(usage) = usage {
        status.limits = Some(limits(&usage));
        status.exhausted = usage["ordinaryUsageAllowed"] == false
            || !usage["rateLimits"]["rateLimitReachedType"].is_null();
    }
    Ok(status)
}

fn is_rejected(usage: &Result<Value, String>) -> bool {
    matches!(usage, Err(error) if error.contains("401 Unauthorized"))
}

fn models(list: &Value) -> Vec<Model> {
    list.as_array()
        .into_iter()
        .flatten()
        .filter(|model| model["hidden"] != true && model["model"].is_string())
        .map(|model| Model {
            id: text(&model["model"]),
            resolved: text(&model["model"]),
            name: text(&model["displayName"]),
            description: text(&model["description"]),
            efforts: strings(&model["supportedReasoningEfforts"], |effort| {
                &effort["reasoningEffort"]
            }),
            default_effort: model["defaultReasoningEffort"].as_str().map(str::to_owned),
            is_default: model["isDefault"] == true,
            older: false,
        })
        .collect()
}

fn limits(usage: &Value) -> Vec<Limit> {
    let single = &usage["rateLimits"];
    let mut buckets: Vec<_> = usage["rateLimitsByLimitId"]
        .as_object()
        .map(|buckets| buckets.values().collect())
        .unwrap_or_default();
    if buckets.is_empty() {
        buckets.push(single);
    }
    // The general allowance comes first, then limits of particular models.
    buckets.sort_by_key(|bucket| bucket["limitId"] != single["limitId"]);
    let mut found = Vec::new();
    for bucket in buckets {
        for window in [&bucket["primary"], &bucket["secondary"]] {
            let Some(used_percent) = window["usedPercent"].as_f64() else {
                continue;
            };
            let window_minutes = window["windowDurationMins"].as_u64();
            let period = match window_minutes {
                Some(10_080) => "Weekly".to_owned(),
                Some(minutes) if minutes > 1440 && minutes % 1440 == 0 => {
                    format!("{} days", minutes / 1440)
                }
                Some(minutes) if minutes % 60 == 0 => format!("{} hours", minutes / 60),
                Some(minutes) => format!("{minutes} minutes"),
                None => "Limit".to_owned(),
            };
            found.push(Limit {
                label: match bucket["limitName"].as_str() {
                    Some(name) => format!("{period} · {name}"),
                    None => period,
                },
                used_percent,
                window_minutes,
                resets_at: window["resetsAt"].clone(),
            });
        }
    }
    found
}

/// API list prices in USD per million input, cached input and output tokens.
/// From LiteLLM's model_prices_and_context_window.json, 22 December 2026.
fn price(model: &str) -> Option<(f64, f64, f64)> {
    Some(match model {
        "gpt-6.3-astra" | "gpt-6.2-astra" => (8., 0.4, 40.),
        "gpt-6.2-sol" | "gpt-6.1-sol" => (2., 0.1, 10.),
        "gpt-6.1-terra" => (1., 0.05, 5.),
        "gpt-6-astra" => (10., 1., 50.),
        "gpt-6-sol" => (2., 0.2, 10.),
        "gpt-6-luna" => (0.1, 0.01, 0.5),
        "gpt-5.6-luna" => (0.2, 0.02, 1.2),
        _ => return None,
    })
}

/// The model for small background work. Unknown prices leave the choice to Codex.
fn cheapest(models: &[Model]) -> Option<&Model> {
    models
        .iter()
        .filter_map(|model| Some((price(&model.id)?.0, model)))
        .min_by(|(first, _), (second, _)| first.total_cmp(second))
        .map(|(_, model)| model)
}

/// Codex reports tokens only. Unknown models get no estimate.
fn cost(model: &str, tokens: &Value) -> Option<f64> {
    let (input, cached, output) = price(model)?;
    let count = |name: &str| tokens[name].as_f64().unwrap_or_default();
    let (total, read, write) = (
        count("inputTokens"),
        count("cachedInputTokens"),
        count("cacheWriteInputTokens"),
    );
    let (input_rate, output_rate) = if total > 272_000. {
        (2., 1.5)
    } else {
        (1., 1.)
    };
    let prompt = (total - read - write).max(0.) * input + read * cached + write * input * 1.25;
    Some((prompt * input_rate + count("outputTokens") * output * output_rate) / 1_000_000.)
}

/// Adds one model call to the turn.
fn add_usage(usage: &mut Usage, model: Option<&str>, report: &Value) {
    let last = &report["last"];
    let count = |name: &str| last[name].as_u64().unwrap_or_default();
    let first = usage.output_tokens == 0 && usage.input_tokens == 0;
    usage.input_tokens += count("inputTokens");
    usage.cached_tokens += count("cachedInputTokens");
    usage.output_tokens += count("outputTokens");
    let call = model.and_then(|model| cost(model, last));
    usage.cost_usd = if first {
        call
    } else {
        usage.cost_usd.zip(call).map(|(sum, call)| sum + call)
    };
    usage.context_tokens = last["totalTokens"].as_u64();
    usage.context_window = report["modelContextWindow"].as_u64();
}

async fn read_account(client: &mut Client) -> Result<(Option<String>, Value), String> {
    let version = initialize(client).await?;
    Ok((version, account(client).await?))
}

async fn account(client: &mut Client) -> Result<Value, String> {
    let read = client.request(2, "account/read", json!({"refreshToken": false}));
    Ok(read.await?["account"].clone())
}

/// Returns the version of Codex.
async fn initialize(client: &mut Client) -> Result<Option<String>, String> {
    let server = client.request(1, "initialize", json!({
        "clientInfo": {"name": "asc_desktop", "title": "Asc Desktop", "version": env!("CARGO_PKG_VERSION")},
        // Asc's own tools are part of this API.
        "capabilities": {"experimentalApi": true}
    })).await?;
    client.write(json!({"method": "initialized"})).await?;
    // "asc_desktop/0.160.0 (Windows …)"
    let version = server["userAgent"]
        .as_str()
        .and_then(|agent| agent.split_once('/'))
        .and_then(|(_, rest)| rest.split_whitespace().next())
        .map(str::to_owned);
    check_version(version.as_deref())?;
    Ok(version)
}

fn tools(access: Access) -> Vec<Value> {
    let mut tools = questions::tools(access);
    for tool in &mut tools {
        tool["type"] = "function".into();
    }
    tools
}

/// Newer Codex versions also have a tool that asks without waiting for the answer.
fn unanswered(item: &Value) -> Vec<Question> {
    let questions = item["questions"].as_array().into_iter().flatten();
    questions
        .map(|question| Question {
            header: "Question".into(),
            question: text(&question["title"]),
            options: strings(&question["options"], |option| option)
                .into_iter()
                .map(|label| Choice {
                    label,
                    description: String::new(),
                })
                .collect(),
            ..Default::default()
        })
        .collect()
}

/// The model has begun. A limit or another refusal ends the turn without such an item.
fn is_answer(item: &Value) -> bool {
    let kind = item["type"].as_str().unwrap_or_default();
    !matches!(
        kind,
        "" | "userMessage" | "hookPrompt" | "contextCompaction"
    )
}

fn input(prompt: &str, images: &[PathBuf]) -> Vec<Value> {
    let mut input = vec![json!({"type": "text", "text": prompt})];
    input.extend(
        images
            .iter()
            .map(|path| json!({"type": "localImage", "path": path})),
    );
    input
}

/// Answers one question with the cheapest model and saves no thread.
pub async fn complete(
    workspace: &Path,
    instructions: &str,
    prompt: &str,
) -> Result<String, String> {
    let mut client = Client::open(workspace, Access::Chat).await?;
    let answer = client.answer(workspace, instructions, prompt, &[], |_| {});
    answer.await.map(|(text, _)| text)
}

/// Like `complete`, but for work that the cheapest model does badly. It takes the default model.
pub async fn compose(
    workspace: &Path,
    instructions: &str,
    prompt: &str,
    images: &[PathBuf],
) -> Result<String, String> {
    let start = Start::New;
    let mut aside = Aside::with(workspace, &Pick::default(), &start, Some(instructions)).await?;
    aside.answer(prompt, images, |_| {}, |_| {}).await
}

/// Starting Codex takes longer than its first words, so one stays ready between screenshots.
static READY: tokio::sync::Mutex<Option<Client>> = tokio::sync::Mutex::const_new(None);
/// Counts the uses, so only the timer of the last one closes the program.
static USES: AtomicU64 = AtomicU64::new(0);
/// Counts the calls of `close_ready`, so a Codex that was busy then does not come back.
static CLOSES: AtomicU64 = AtomicU64::new(0);
const IDLE: Duration = Duration::from_secs(300);

/// Starts Codex before the question is known. Nothing is sent to the model.
pub async fn prepare(workspace: &Path) -> Result<(), String> {
    // A question asked in the meantime waits here instead of starting another Codex.
    let mut ready = READY.lock().await;
    if !ready.as_mut().is_some_and(Client::is_running) {
        *ready = None;
        let mut client = Client::open(workspace, Access::Chat).await?;
        client.settings(workspace).await?;
        *ready = Some(client);
    }
    close_later();
    Ok(())
}

/// Like `complete`, but about an image and with the Codex that is ready. `emit` gets the text
/// written so far.
pub async fn complete_ready(
    workspace: &Path,
    instructions: &str,
    prompt: &str,
    image: &Path,
    emit: impl FnMut(&str),
) -> Result<String, String> {
    let closes = CLOSES.load(Ordering::Relaxed);
    let mut kept = READY.lock().await.take();
    let mut client = match kept.take_if(Client::is_running) {
        Some(client) => client,
        None => Client::open(workspace, Access::Chat).await?,
    };
    // After an error or a stopped question the next one gets a new Codex.
    let image = [image.to_owned()];
    let answer = client.answer(workspace, instructions, prompt, &image, emit);
    let (text, thread) = answer.await?;
    tauri::async_runtime::spawn(async move {
        // Otherwise Codex would keep the thread in memory.
        let forget = client.request(6, "thread/unsubscribe", json!({"threadId": thread}));
        if matches!(tokio::time::timeout(EXIT, forget).await, Ok(Ok(_))) {
            let mut ready = READY.lock().await;
            if CLOSES.load(Ordering::Relaxed) == closes {
                *ready = Some(client);
                close_later();
            }
        }
    });
    Ok(text)
}

fn close_later() {
    let used = USES.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(IDLE).await;
        let mut ready = READY.lock().await;
        if USES.load(Ordering::Relaxed) == used {
            ready.take();
        }
    });
}

/// For a new account, which the running Codex may not know, and when suggestions are turned off.
pub async fn close_ready() {
    CLOSES.fetch_add(1, Ordering::Relaxed);
    READY.lock().await.take();
}

impl Client {
    /// Opens the thread for a turn: a new one, the same or a branch.
    async fn open_thread(
        &mut self,
        workspace: &Path,
        access: Access,
        config: Value,
        instructions: String,
        start: &Start,
    ) -> Result<Value, String> {
        let mut params = json!({
            "cwd": workspace,
            "approvalPolicy": access.approval_policy(),
            "approvalsReviewer": access.approvals_reviewer(),
            "sandbox": access.sandbox(),
            "config": config,
            "developerInstructions": instructions
        });
        let method = match start {
            Start::New => {
                params["dynamicTools"] = json!(tools(access));
                "thread/start"
            }
            Start::Resume(session) => {
                params["threadId"] = json!(session);
                "thread/resume"
            }
            Start::Branch { session, at } => {
                params["threadId"] = json!(session);
                params["lastTurnId"] = json!(at);
                params["excludeTurns"] = json!(true);
                "thread/fork"
            }
        };
        let opened = self.request(3, method, params).await;
        opened.map_err(|error| match start.is_branch() {
            true => LOST.into(),
            false => error,
        })
    }

    /// The model, its effort and the settings of a thread for a short question.
    async fn settings(&mut self, workspace: &Path) -> Result<(Value, Value, Value), String> {
        let account = account(self).await?;
        if !matches!(connection(&account), Connection::Connected { .. }) {
            return Err("Sign in to Codex first.".into());
        }
        let list = self.request(3, "model/list", json!({})).await?;
        let models = models(&list["data"]);
        let model = cheapest(&models);
        let effort = model.and_then(|model| model.efforts.iter().find(|effort| *effort == "low"));
        let config = self.config(workspace, Access::Chat).await?;
        Ok((json!(model.map(|model| &model.id)), json!(effort), config))
    }

    /// Returns the text and the thread it was written in. `emit` gets the text written so far.
    async fn answer(
        &mut self,
        workspace: &Path,
        instructions: &str,
        prompt: &str,
        images: &[PathBuf],
        emit: impl FnMut(&str),
    ) -> Result<(String, Value), String> {
        let (model, effort, config) = self.settings(workspace).await?;
        let mut params = unsaved(workspace, Access::Chat, config);
        params["developerInstructions"] = json!(instructions);
        let started = self.request(4, "thread/start", params).await?;
        let thread = started["thread"]["id"].clone();
        let input = input(prompt, images);
        let turn = short_turn(&thread, Access::Chat, &model, &effort, input);
        let text = self.follow(turn, emit, |_| {}).await?;
        Ok((text, thread))
    }

    /// Runs a turn without a thread in Asc and returns its text. `work` gets the actions on the
    /// computer.
    async fn follow(
        &mut self,
        turn: Value,
        mut emit: impl FnMut(&str),
        mut work: impl FnMut(Report),
    ) -> Result<String, String> {
        self.write(json!({"id": 5, "method": "turn/start", "params": turn}))
            .await?;
        let mut text = String::new();
        let mut item = Value::Null;
        loop {
            let message = self.next().await?;
            if message["id"] == 5 && message.get("method").is_none() {
                if let Some(error) = message["error"]["message"].as_str() {
                    return Err(error.into());
                }
            }
            let params = &message["params"];
            let method = message["method"].as_str();
            if let Some("item/started" | "item/completed") = method {
                let completed = method == Some("item/completed");
                let step = Step::from_codex(&params["item"], completed);
                step.map(Report::Started).into_iter().for_each(&mut work);
            }
            match method {
                Some("item/agentMessage/delta") => {
                    if item != params["itemId"] {
                        item = params["itemId"].clone();
                        text.clear();
                    }
                    text.push_str(params["delta"].as_str().unwrap_or_default());
                    emit(&text);
                }
                Some("item/completed") if params["item"]["type"] == "agentMessage" => {
                    text = params["item"]["text"]
                        .as_str()
                        .unwrap_or_default()
                        .to_owned();
                }
                Some("turn/completed") if params["turn"]["status"] == "completed" => {
                    return Ok(text);
                }
                Some("turn/completed") => {
                    let error = &params["turn"]["error"];
                    if error["codexErrorInfo"] == "usageLimitExceeded" {
                        return Err(USED_UP.into());
                    }
                    let error = error["message"].as_str();
                    return Err(readable(
                        error.unwrap_or("Codex did not complete this response."),
                    ));
                }
                // A branch of a thread that can act still lists the tools of Asc. They end here.
                _ => self.reject_request(&message).await?,
            }
        }
    }
}

/// A thread that Codex keeps only in memory.
fn unsaved(workspace: &Path, access: Access, config: Value) -> Value {
    json!({
        "cwd": workspace,
        "ephemeral": true,
        "approvalPolicy": access.approval_policy(),
        "approvalsReviewer": access.approvals_reviewer(),
        "sandbox": access.sandbox(),
        "config": config
    })
}

fn short_turn(
    thread: &Value,
    access: Access,
    model: &Value,
    effort: &Value,
    input: Vec<Value>,
) -> Value {
    json!({
        "threadId": thread,
        "approvalPolicy": access.approval_policy(),
        "approvalsReviewer": access.approvals_reviewer(),
        "sandboxPolicy": access.sandbox_policy(),
        "model": model,
        "effort": effort,
        "input": input
    })
}

/// Codex for the side questions of one panel. See `side.rs`.
pub struct Aside {
    client: Client,
    thread: Value,
    access: Access,
    model: Value,
    effort: Value,
}

impl Aside {
    /// A branch keeps the developer instructions of its thread, so new ones have to come with
    /// the question.
    pub async fn open(workspace: &Path, pick: &Pick, start: &Start) -> Result<Self, String> {
        Self::with(workspace, pick, start, None).await
    }

    async fn with(
        workspace: &Path,
        pick: &Pick,
        start: &Start,
        instructions: Option<&str>,
    ) -> Result<Self, String> {
        let mut client = Client::open(workspace, pick.access).await?;
        let account = account(&mut client).await?;
        if !matches!(connection(&account), Connection::Connected { .. }) {
            return Err("Sign in to Codex first.".into());
        }
        let config = client.config(workspace, pick.access).await?;
        let mut params = unsaved(workspace, pick.access, config);
        let method = match start {
            Start::Branch { session, at } => {
                params["threadId"] = json!(session);
                params["lastTurnId"] = json!(at);
                params["excludeTurns"] = json!(true);
                "thread/fork"
            }
            // Going on in the session itself would change it.
            Start::New | Start::Resume(_) => "thread/start",
        };
        if let Some(instructions) = instructions {
            params["developerInstructions"] = json!(instructions);
        }
        let opened = client.request(3, method, params).await;
        let opened = opened.map_err(|error| match start.is_branch() {
            true => LOST.into(),
            false => error,
        })?;
        Ok(Self {
            thread: opened["thread"]["id"].clone(),
            client,
            access: pick.access,
            model: json!(pick.model),
            effort: json!(pick.effort),
        })
    }

    /// Answers one question. The next one goes on with the same conversation.
    pub async fn answer(
        &mut self,
        prompt: &str,
        images: &[PathBuf],
        emit: impl FnMut(&str),
        work: impl FnMut(Report),
    ) -> Result<String, String> {
        let input = input(prompt, images);
        let turn = short_turn(&self.thread, self.access, &self.model, &self.effort, input);
        let text = self.client.follow(turn, emit, work).await?;
        match text.trim().is_empty() {
            true => Err("Codex returned an empty response.".into()),
            false => Ok(text),
        }
    }
}

pub async fn run_turn(app: &AppHandle, turn: Turn<'_>) -> Result<Reply, String> {
    let Turn {
        conversation_id: conversation,
        workspace,
        mut access,
        ..
    } = turn;
    let mut client = Client::start(workspace, access)?;
    let (_, account) = read_account(&mut client).await?;
    if !matches!(connection(&account), Connection::Connected { .. }) {
        return Err("Sign in to the official Codex CLI with your ChatGPT account (codex login). Asc’s Codex connection uses that login.".into());
    }
    if access == Access::Auto {
        if let Some(off) = client.auto_off(workspace).await {
            access = Access::Ask;
            auto_is_off(app, conversation, off);
        }
    }
    let config = client.config(workspace, access).await?;
    let instructions = turn.with_folder(access.developer_instructions());
    let opened = client.open_thread(workspace, access, config, instructions, &turn.start);
    let thread = opened.await?;
    let thread_id = thread["thread"]["id"]
        .as_str()
        .ok_or("Codex did not open a conversation.")?
        .to_owned();
    if access == Access::Auto && !is_auto(&thread) {
        access = Access::Ask;
        auto_is_off(app, conversation, AutoOff::Settings);
    }
    let state = app.state::<RunState>();
    state.opened(conversation, Some(thread_id.clone()));
    // An edited question brings its session along when the thread gets it.
    if !state.is_edit_waiting(conversation) {
        app.state::<Store>().update(|data| {
            let item = data
                .conversations
                .iter_mut()
                .find(|item| item.id == conversation)
                .ok_or("Conversation was removed.")?;
            item.codex_thread = Some(thread_id.clone());
            Ok(())
        })?;
    }
    let input = input(turn.prompt, turn.image_paths);
    let start = |id: u64, input: Value| {
        json!({
            "id": id,
            "method": "turn/start",
            "params": {
                "threadId": thread_id,
                "approvalPolicy": access.approval_policy(),
                "approvalsReviewer": access.approvals_reviewer(),
                "sandboxPolicy": access.sandbox_policy(),
                "model": turn.model,
                "effort": turn.effort,
                "input": input
            }
        })
    };
    let mut request = 4;
    client.write(start(request, input.into())).await?;
    let model = turn.model.or(thread["model"].as_str()).map(str::to_owned);
    let mut usage = Usage::default();
    let mut total = Value::Null;
    let mut turn_id = Value::Null;
    let mut streamed = String::new();
    let mut final_text = None;
    let mut open = Vec::new();
    // A request to change files only names the item that has the changes.
    let mut changes = HashMap::new();
    loop {
        let message = client.next().await?;
        if message["id"].as_u64() == Some(request) && message.get("method").is_none() {
            if let Some(error) = message["error"]["message"].as_str() {
                return Err(error.into());
            }
            turn_id = message["result"]["turn"]["id"].clone();
            if let Some(id) = turn_id.as_str() {
                state.reached(conversation, id);
            }
        }
        let params = &message["params"];
        let method = message["method"].as_str();
        if let Some("item/started" | "item/completed") = method {
            let completed = method == Some("item/completed");
            if is_answer(&params["item"]) {
                accept(app, conversation)?;
            }
            if let Some(step) = Step::from_codex(&params["item"], completed) {
                note(app, conversation, step);
            }
        }
        match method {
            Some("item/started") if params["item"]["type"] == "fileChange" => {
                let id = params["item"]["id"].to_string();
                changes.insert(id, params["item"]["changes"].clone());
            }
            Some(
                method @ ("item/commandExecution/requestApproval"
                | "item/fileChange/requestApproval"),
            ) if access.asks() => {
                let approval = if method == "item/fileChange/requestApproval" {
                    let changes = changes.get(&params["itemId"].to_string());
                    changes.and_then(|changes| Approval::from_codex_changes(changes, params))
                } else {
                    Approval::from_codex_command(params)
                };
                let allowed = match approval {
                    Some(approval) => {
                        let step = params["itemId"].as_str().unwrap_or_default();
                        questions::approve(app, conversation, step, approval).await?
                    }
                    None => false,
                };
                let decision = if allowed { "accept" } else { "decline" };
                client
                    .write(json!({"id": message["id"], "result": {"decision": decision}}))
                    .await?;
            }
            // The step itself ends later, as declined.
            Some("item/autoApprovalReview/completed")
                if params["review"]["status"] != "approved" =>
            {
                if let Some(id) = params["targetItemId"].as_str() {
                    let reason = params["review"]["rationale"].as_str();
                    refuse(app, conversation, id, reason);
                }
            }
            // Between commands Codex writes several messages.
            Some("item/started")
                if params["item"]["type"] == "agentMessage" && !streamed.is_empty() =>
            {
                streamed.push_str("\n\n");
                stream(app, conversation, "\n\n");
            }
            Some("item/agentMessage/delta") => {
                if let Some(delta) = params["delta"].as_str() {
                    streamed.push_str(delta);
                    stream(app, conversation, delta);
                }
            }
            // Resuming repeats the previous turn's report, and a report can arrive twice.
            Some("thread/tokenUsage/updated")
                if params["turnId"] == turn_id && params["tokenUsage"]["total"] != total =>
            {
                total = params["tokenUsage"]["total"].clone();
                add_usage(&mut usage, model.as_deref(), &params["tokenUsage"]);
            }
            Some("item/tool/call") => {
                let tool = params["tool"].as_str().unwrap_or_default();
                let result = questions::call(app, conversation, tool, &params["arguments"]).await;
                let success = result.is_ok();
                let text = result.unwrap_or_else(|error| error);
                client
                    .write(json!({"id": message["id"], "result": {
                        "contentItems": [{"type": "inputText", "text": text}], "success": success
                    }}))
                    .await?;
            }
            Some("item/completed") if params["item"]["questions"].is_array() => {
                open.extend(unanswered(&params["item"]));
            }
            Some("item/completed") if params["item"]["type"] == "agentMessage" => {
                if params["item"]["phase"] != "commentary" {
                    final_text = params["item"]["text"].as_str().map(str::to_owned);
                }
            }
            Some("turn/completed") => {
                if params["turn"]["status"] == "completed" {
                    let asked = std::mem::take(&mut open);
                    if !asked.is_empty() {
                        if let Some(answers) =
                            questions::ask(app, conversation, asked.clone()).await?
                        {
                            let text = questions::transcript(&asked, &answers);
                            request += 1;
                            let input = json!([{"type": "text", "text": text}]);
                            client.write(start(request, input)).await?;
                            continue;
                        }
                        final_text = final_text.or_else(|| {
                            let titles = asked.iter().map(|asked| asked.question.as_str());
                            Some(titles.collect::<Vec<_>>().join("\n\n"))
                        });
                    }
                    let response = final_text.unwrap_or(streamed);
                    return if response.trim().is_empty() {
                        Err("Codex returned an empty response.".into())
                    } else {
                        Ok(Reply {
                            text: response,
                            claude_session: None,
                            model,
                            usage,
                        })
                    };
                }
                let error = &params["turn"]["error"];
                if may_be_codex(error) {
                    // The error itself has no time of the reset.
                    let read = client.request(91, "account/rateLimits/read", json!({}));
                    let usage = tokio::time::timeout(EXIT, read).await;
                    let limits = usage.map_or_else(
                        |_| Vec::new(),
                        |usage| usage.map(|usage| limits(&usage)).unwrap_or_default(),
                    );
                    let model = model.as_deref().unwrap_or_default();
                    let limit = from_codex(error, &limits, model, now());
                    app.state::<RunState>().limited(conversation, limit);
                }
                let stopped = params["turn"]["status"] == "interrupted";
                return Err(readable(error["message"].as_str().unwrap_or(
                    // Nobody else interrupts it: Asc closes Codex to stop a reply.
                    match stopped && access == Access::Auto {
                        true => "Codex stopped, because its reviewer refused too many actions.",
                        false => "Codex did not complete this response.",
                    },
                )));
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

    #[test]
    fn a_rejected_login_is_not_a_connection_problem() {
        let failed = |error: &str| Err(format!("failed to fetch codex rate limits: {error}"));
        assert!(is_rejected(&failed(
            "GET https://x failed: 401 Unauthorized; body={}"
        )));
        assert!(!is_rejected(&failed(
            "GET https://x failed: 503 Service Unavailable"
        )));
        assert!(!is_rejected(&failed("error sending request")));
        assert!(!is_rejected(&Ok(Value::Null)));
    }

    #[tokio::test]
    #[ignore = "requires the Codex CLI and the network, sends a made-up login to OpenAI"]
    async fn local_rejected_login_is_signed_out() {
        use base64::{prelude::BASE64_URL_SAFE_NO_PAD, Engine};
        let part = |value: Value| BASE64_URL_SAFE_NO_PAD.encode(value.to_string());
        let claims = json!({"email": "one@example.com", "exp": 1_700_000_000,
            "https://api.openai.com/auth": {"chatgpt_plan_type": "free"}});
        let token = format!("{}.{}.x", part(json!({"alg": "none"})), part(claims));
        let home = tempfile::tempdir().unwrap();
        let login = json!({"auth_mode": "chatgpt", "last_refresh": "2026-12-25T00:00:00Z",
            "tokens": {"id_token": token, "access_token": token, "refresh_token": "fake"}});
        std::fs::write(home.path().join("auth.json"), login.to_string()).unwrap();
        env::set_var("CODEX_HOME", home.path());
        let status = details(home.path()).await.unwrap();
        assert_eq!(status.connection, Connection::SignedOut);
    }

    #[test]
    fn a_chat_has_no_commands_and_only_full_access_does_not_ask() {
        assert!(Access::Chat.arguments().contains(&"shell_tool"));
        assert_eq!(Access::Chat.sandbox(), "read-only");
        assert_eq!(Access::Chat.sandbox_policy()["type"], "readOnly");
        assert!(!Access::Ask.arguments().contains(&"shell_tool"));
        for access in [Access::Chat, Access::Ask] {
            assert!(access
                .arguments()
                .windows(2)
                .any(|pair| pair == ["--disable", "view_image"]));
        }
        assert!(Access::Ask.arguments().contains(&"plugins"));
        assert_eq!(Access::Ask.approval_policy(), "untrusted");
        assert_eq!(Access::Full.approval_policy(), "never");
        assert!(Access::Full.arguments().is_empty());
        assert_eq!(Access::Full.sandbox(), "danger-full-access");
        assert_eq!(Access::Full.sandbox_policy()["type"], "dangerFullAccess");
    }

    #[test]
    fn auto_always_has_a_sandbox_and_a_reviewer() {
        assert_eq!(Access::Auto.arguments(), Access::Ask.arguments());
        // With "untrusted" there is no review, and without a sandbox nothing to review.
        assert_eq!(Access::Auto.approval_policy(), "on-request");
        assert_eq!(Access::Auto.approvals_reviewer(), "auto_review");
        assert_eq!(Access::Auto.sandbox(), "read-only");
        let sandbox = json!({"type": "readOnly", "networkAccess": false});
        assert_eq!(Access::Auto.sandbox_policy(), sandbox);
        for access in [Access::Chat, Access::Ask, Access::Full] {
            assert_eq!(access.approvals_reviewer(), "user");
        }

        let thread = json!({
            "approvalPolicy": "on-request", "approvalsReviewer": "auto_review", "sandbox": sandbox
        });
        assert!(is_auto(&thread));
        for (name, value) in [
            ("approvalPolicy", json!("never")),
            ("approvalsReviewer", json!("user")),
            ("sandbox", json!({"type": "dangerFullAccess"})),
            (
                "sandbox",
                json!({"type": "readOnly", "networkAccess": true}),
            ),
            ("sandbox", Value::Null),
        ] {
            let mut thread = thread.clone();
            thread[name] = value;
            assert!(!is_auto(&thread), "{name}");
        }
    }

    #[test]
    fn an_organization_can_turn_auto_off() {
        assert!(permits_auto(&Value::Null));
        assert!(permits_auto(&json!({"allowedApprovalsReviewers": null})));
        assert!(permits_auto(&json!({
            "allowedApprovalPolicies": ["untrusted", "on-request"],
            "allowedApprovalsReviewers": ["user", "auto_review"],
            "allowedSandboxModes": ["read-only"]
        })));
        for rules in [
            json!({"allowedApprovalPolicies": ["untrusted"]}),
            json!({"allowedApprovalsReviewers": ["user"]}),
            json!({"allowedApprovalsReviewers": []}),
            json!({"allowedSandboxModes": ["workspace-write"]}),
            json!({"allowedSandboxModes": "read-only"}),
        ] {
            assert!(!permits_auto(&rules), "{rules}");
        }
    }

    #[test]
    fn only_work_of_the_model_accepts_a_question() {
        for (kind, answers) in [
            ("userMessage", false),
            ("contextCompaction", false),
            ("reasoning", true),
            ("agentMessage", true),
            ("commandExecution", true),
        ] {
            assert_eq!(is_answer(&json!({"type": kind})), answers, "{kind}");
        }
        assert!(!is_answer(&Value::Null));
    }

    #[test]
    fn reads_questions_that_do_not_wait() {
        let asked = unanswered(&json!({"questions": [
            {"title": "Tea or coffee?", "options": ["Tea", "Coffee"]}, {"title": "Why?", "options": null}
        ]}));
        assert_eq!(asked[0].options[1].label, "Coffee");
        assert_eq!(
            (asked[1].question.as_str(), asked[1].options.len()),
            ("Why?", 0)
        );
        assert!(unanswered(&json!({"questions": null})).is_empty());
        assert_eq!(tools(Access::Chat)[1]["type"], "function");
    }

    #[test]
    fn refuses_versions_that_act_without_asking() {
        for version in ["0.160.0", "0.179.0", "1.0.0"] {
            assert!(check_version(Some(version)).is_ok());
        }
        for version in [Some("0.138.0"), Some("0.160.0-alpha.1"), Some("dev"), None] {
            assert!(check_version(version)
                .unwrap_err()
                .contains("Codex 0.160.0 or newer"));
        }
    }

    #[test]
    fn reads_versions_and_nested_errors() {
        assert!(
            parse_version("codex-cli 0.160.0\r\n") > parse_version("codex-cli 0.138.0")
                && parse_version("codex-cli 0.138.0") > parse_version("")
        );
        assert_eq!(
            readable(r#"{"type":"error","error":{"message":"Not supported."}}"#),
            "Not supported."
        );
        assert_eq!(readable("Limit reached"), "Limit reached");
    }

    #[test]
    fn lists_general_limits_before_model_limits() {
        let general = json!({"limitId":"codex","limitName":null,
            "primary":{"usedPercent":100,"windowDurationMins":300,"resetsAt":1797981116},
            "secondary":{"usedPercent":50,"windowDurationMins":10080,"resetsAt":null}});
        let found = limits(&json!({
            "rateLimits": general,
            "rateLimitsByLimitId": {
                "a_model": {"limitId":"a_model","limitName":"Spark","primary":{"usedPercent":1,"windowDurationMins":1440},"secondary":null},
                "codex": general
            }
        }));
        let labels: Vec<_> = found.iter().map(|limit| limit.label.as_str()).collect();
        assert_eq!(labels, ["5 hours", "Weekly", "24 hours · Spark"]);
        assert_eq!(found[0].resets_at, 1797981116);
        assert_eq!(limits(&json!({"rateLimits": general})).len(), 2);
    }

    #[test]
    fn background_work_uses_the_cheapest_known_model() {
        let list = models(&json!([
            {"model": "unreleased"}, {"model": "gpt-6.2-sol"}, {"model": "gpt-6-luna"}, {"model": "gpt-6.1-terra"}
        ]));
        assert_eq!(cheapest(&list).unwrap().id, "gpt-6-luna");
        assert!(cheapest(&list[..1]).is_none());
    }

    #[test]
    fn prices_each_call_and_skips_unknown_models() {
        let report = json!({
            "last": {"totalTokens":1100,"inputTokens":1000,"cachedInputTokens":400,"cacheWriteInputTokens":0,"outputTokens":100},
            "modelContextWindow": 272000
        });
        let mut usage = Usage::default();
        add_usage(&mut usage, Some("gpt-6.1-terra"), &report);
        // 600 × $1 + 400 × $0.05 + 100 × $5 per million.
        assert!((usage.cost_usd.unwrap() - 0.00112).abs() < 1e-9);
        add_usage(&mut usage, Some("gpt-6.1-terra"), &report);
        assert!((usage.cost_usd.unwrap() - 0.00224).abs() < 1e-9);
        assert_eq!((usage.input_tokens, usage.output_tokens), (2000, 200));
        assert_eq!(usage.context_tokens, Some(1100));

        let mut usage = Usage::default();
        add_usage(&mut usage, Some("unreleased"), &report);
        assert_eq!((usage.cost_usd, usage.input_tokens), (None, 1000));
    }

    #[tokio::test]
    #[ignore = "requires the Codex CLI on Windows, but no login or prompt"]
    async fn auto_needs_the_windows_sandbox() {
        let home = tempfile::tempdir().unwrap();
        env::set_var("CODEX_HOME", home.path());
        let off = async |config: &str| {
            std::fs::write(home.path().join("config.toml"), config).unwrap();
            let mut client = Client::open(home.path(), Access::Auto).await.unwrap();
            client.auto_off(home.path()).await
        };
        let missing = cfg!(windows).then_some(AutoOff::Sandbox);
        assert_eq!(off("").await, missing);
        let turned_off = off("[features]\nguardian_approval = false\n").await;
        assert_eq!(turned_off, Some(AutoOff::Settings));
    }

    #[tokio::test]
    #[ignore = "requires a signed-in Codex CLI with a sandbox and sends one short prompt"]
    async fn auto_reviews_what_leaves_the_sandbox() {
        let root = tempfile::tempdir().unwrap();
        let access = Access::Auto;
        let mut client = Client::start(root.path(), access).unwrap();
        read_account(&mut client).await.unwrap();
        assert_eq!(client.auto_off(root.path()).await, None);
        let list = client.request(3, "model/list", json!({})).await.unwrap();
        let models = models(&list["data"]);
        let config = client.config(root.path(), access).await.unwrap();
        let thread = json!({
            "cwd": root.path(),
            "ephemeral": true,
            "approvalPolicy": access.approval_policy(),
            "approvalsReviewer": access.approvals_reviewer(),
            "sandbox": access.sandbox(),
            "config": config,
            "developerInstructions": access.developer_instructions()
        });
        let thread = client.request(4, "thread/start", thread).await.unwrap();
        assert!(is_auto(&thread), "{thread}");
        let turn = json!({"id": 5, "method": "turn/start", "params": {
            "threadId": thread["thread"]["id"],
            "approvalPolicy": access.approval_policy(),
            "approvalsReviewer": access.approvals_reviewer(),
            "sandboxPolicy": access.sandbox_policy(),
            "model": cheapest(&models).map(|model| &model.id),
            "input": input("Run this command in the current folder: echo one > one.txt", &[])
        }});
        client.write(turn).await.unwrap();
        let file = root.path().join("one.txt");
        let (mut reviews, mut asked) = (0, 0);
        let work = async {
            loop {
                let message = client.next().await.unwrap();
                match message["method"].as_str() {
                    Some("turn/completed") => return,
                    Some("item/autoApprovalReview/started") => {
                        assert!(!file.exists());
                        reviews += 1;
                    }
                    Some(method) if method.ends_with("/requestApproval") => asked += 1,
                    _ => {}
                }
            }
        };
        let done = tokio::time::timeout(Duration::from_secs(55), work).await;
        done.unwrap();
        assert!(reviews > 0 && asked == 0, "{reviews} {asked}");
        assert!(file.exists());
    }

    #[cfg(unix)]
    #[tokio::test]
    #[ignore = "requires a signed-in Codex CLI and sends one short prompt"]
    async fn full_access_runs_commands_and_stopping_ends_them() {
        let root = tempfile::tempdir().unwrap();
        let file = root.path().join("started");
        let mut client = Client::start(root.path(), Access::Full).unwrap();
        read_account(&mut client).await.unwrap();
        let list = client.request(3, "model/list", json!({})).await.unwrap();
        let models = models(&list["data"]);
        let thread = json!({
            "cwd": root.path(),
            "ephemeral": true,
            "approvalPolicy": "never",
            "sandbox": Access::Full.sandbox(),
            "developerInstructions": Access::Full.instructions(),
            "dynamicTools": tools(Access::Full)
        });
        let thread = client.request(4, "thread/start", thread).await.unwrap();
        let prompt = "Run exactly this command: echo $$ > started; sleep 600; true";
        let turn = json!({
            "threadId": thread["thread"]["id"],
            "approvalPolicy": "never",
            "sandboxPolicy": Access::Full.sandbox_policy(),
            "model": cheapest(&models).map(|model| &model.id),
            "input": input(prompt, &[])
        });
        client.request(5, "turn/start", turn).await.unwrap();
        let shell = async {
            loop {
                match std::fs::read_to_string(&file) {
                    Ok(id) if id.ends_with('\n') => return id.trim().to_owned(),
                    _ => tokio::time::sleep(Duration::from_millis(200)).await,
                }
            }
        };
        let shell = tokio::time::timeout(Duration::from_secs(50), shell)
            .await
            .unwrap();
        let runs = || {
            let mut kill = std::process::Command::new("kill");
            kill.args(["-0", &shell]).stderr(Stdio::null());
            kill.status().unwrap().success()
        };
        assert!(runs());
        drop(client);
        tokio::time::sleep(EXIT).await;
        assert!(!runs());
    }

    #[cfg(unix)]
    #[tokio::test]
    #[ignore = "requires the Codex CLI, but no login or prompt"]
    async fn a_chat_starts_none_of_the_users_servers() {
        let root = tempfile::tempdir().unwrap();
        let started = root.path().join("started");
        let config =
            format!("[mcp_servers.probe]\ncommand = \"/usr/bin/touch\"\nargs = [{started:?}]\n");
        std::fs::write(root.path().join("config.toml"), config).unwrap();
        env::set_var("CODEX_HOME", root.path());
        for (access, starts) in [
            (Access::Chat, false),
            (Access::Ask, false),
            (Access::Full, true),
        ] {
            let mut client = Client::start(root.path(), access).unwrap();
            read_account(&mut client).await.unwrap();
            let config = client.config(root.path(), access).await.unwrap();
            let thread = json!({
                "cwd": root.path(),
                "ephemeral": true,
                "approvalPolicy": access.approval_policy(),
                "sandbox": access.sandbox(),
                "config": config
            });
            client.request(3, "thread/start", thread).await.unwrap();
            tokio::time::sleep(Duration::from_secs(3)).await;
            assert_eq!(started.exists(), starts, "{access:?}");
        }
    }

    #[cfg(unix)]
    #[tokio::test]
    #[ignore = "requires a signed-in Codex CLI and sends one short prompt"]
    async fn asking_runs_only_what_the_user_allows() {
        let root = tempfile::tempdir().unwrap();
        let access = Access::Ask;
        let mut client = Client::start(root.path(), access).unwrap();
        read_account(&mut client).await.unwrap();
        let list = client.request(3, "model/list", json!({})).await.unwrap();
        let models = models(&list["data"]);
        let config = client.config(root.path(), access).await.unwrap();
        let thread = json!({
            "cwd": root.path(),
            "ephemeral": true,
            "approvalPolicy": access.approval_policy(),
            "approvalsReviewer": "user",
            "sandbox": access.sandbox(),
            "config": config,
            "developerInstructions": access.instructions()
        });
        let thread = client.request(4, "thread/start", thread).await.unwrap();
        let prompt = "Run these commands one by one and continue when one is not allowed: 1. ls 2. echo one > allowed.txt 3. echo two > refused.txt";
        let turn = json!({"id": 5, "method": "turn/start", "params": {
            "threadId": thread["thread"]["id"],
            "approvalPolicy": access.approval_policy(),
            "approvalsReviewer": "user",
            "sandboxPolicy": access.sandbox_policy(),
            "model": cheapest(&models).map(|model| &model.id),
            "input": input(prompt, &[])
        }});
        client.write(turn).await.unwrap();
        let mut asked = Vec::new();
        let work = async {
            loop {
                let message = client.next().await.unwrap();
                match message["method"].as_str() {
                    Some("turn/completed") => return,
                    Some("item/commandExecution/requestApproval") => {
                        let approval = Approval::from_codex_command(&message["params"]).unwrap();
                        let decision = match approval.detail.contains("refused") {
                            true => "decline",
                            false => "accept",
                        };
                        asked.push(approval.detail);
                        let reply = json!({"id": message["id"], "result": {"decision": decision}});
                        client.write(reply).await.unwrap();
                    }
                    _ => {}
                }
            }
        };
        let done = tokio::time::timeout(Duration::from_secs(55), work).await;
        done.unwrap();
        println!("{asked:?}");
        assert!(root.path().join("allowed.txt").exists());
        assert!(!root.path().join("refused.txt").exists());
    }
}
