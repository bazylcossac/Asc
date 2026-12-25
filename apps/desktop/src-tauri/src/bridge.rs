//! Lets the Chrome extension and the Asc dashboard ask through this app.
//!
//! Chrome starts a second copy of this executable as its native messaging host.
//! That copy only relays frames to the running app, which stays the single owner
//! of conversations and provider processes. Both links use Chrome's framing:
//! a native-endian `u32` length, then JSON.

use crate::{
    account,
    chat::{self, Access, RunState},
    dashboard,
    store::{Conversation, Data, Provider, Store},
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{AppHandle, Listener, Manager};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt},
    sync::mpsc,
};
use uuid::Uuid;

const HOST: &str = "com.asc.desktop";
/// ID of builds made with the public key in `apps/extension/.env.example`.
const EXTENSION: &str = "gcmebpjgfidbjbfoonndogehpaojbnmj";
/// A message from the dashboard can carry several images as data URLs.
const MAX_REQUEST: usize = 48 * 1024 * 1024;
/// Chrome drops the connection above 1 MiB.
pub const MAX_REPLY: usize = 1024 * 1024;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Message {
    Status,
    Ask {
        question: Question,
    },
    /// Keeps the connection open for the dashboard.
    Dashboard {
        #[serde(default)]
        launch: bool,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Question {
    conversation_id: Uuid,
    #[serde(flatten)]
    request: chat::Request,
}

pub async fn read_frame(from: &mut (impl AsyncRead + Unpin)) -> std::io::Result<Vec<u8>> {
    let mut length = [0; 4];
    from.read_exact(&mut length).await?;
    let length = u32::from_ne_bytes(length) as usize;
    if length > MAX_REQUEST {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    let mut frame = vec![0; length];
    from.read_exact(&mut frame).await?;
    Ok(frame)
}

pub async fn write_frame(to: &mut (impl AsyncWrite + Unpin), frame: &[u8]) -> std::io::Result<()> {
    let length = u32::try_from(frame.len()).map_err(|_| std::io::ErrorKind::InvalidData)?;
    to.write_all(&length.to_ne_bytes()).await?;
    to.write_all(frame).await?;
    to.flush().await
}

async fn reply(to: &mut (impl AsyncWrite + Unpin), value: Value) -> std::io::Result<()> {
    let mut frame = value.to_string().into_bytes();
    if frame.len() > MAX_REPLY {
        frame = failure("This answer is too long for the browser. Open it in Asc Desktop.")
            .to_string()
            .into_bytes();
    }
    write_frame(to, &frame).await
}

fn failure(message: &str) -> Value {
    json!({"type": "error", "message": message})
}

// --- Started by Chrome ---

/// Chrome passes the calling extension's origin as the first argument.
pub fn started_by_browser() -> bool {
    env::args()
        .nth(1)
        .is_some_and(|origin| origin.starts_with("chrome-extension://"))
}

/// Relays one connection between Chrome and the running app, then exits.
pub fn relay() -> ! {
    let result = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .and_then(|runtime| runtime.block_on(relay_connection()));
    // Dropping the runtime would wait for a blocked read of stdin.
    std::process::exit(i32::from(result.is_err()));
}

async fn relay_connection() -> std::io::Result<()> {
    let (mut stdin, mut stdout) = (tokio::io::stdin(), tokio::io::stdout());
    let first = read_frame(&mut stdin).await?;
    let app = match transport::connect(&data_dir()?).await {
        Ok(app) => app,
        // Opening a page must not launch the app. A question or a click may.
        Err(_)
            if matches!(
                serde_json::from_slice(&first),
                Ok(Message::Status | Message::Dashboard { launch: false })
            ) =>
        {
            return reply(&mut stdout, json!({"running": false})).await;
        }
        Err(_) => match launch().await {
            Ok(app) => app,
            Err(_) => {
                return reply(
                    &mut stdout,
                    failure("Asc Desktop did not start. Open it and try again."),
                )
                .await;
            }
        },
    };
    let (mut from_app, mut to_app) = tokio::io::split(app);
    write_frame(&mut to_app, &first).await?;
    // Chrome closes stdin to cancel. The app closes its end after the last reply.
    tokio::select! {
        result = tokio::io::copy(&mut stdin, &mut to_app) => result,
        result = tokio::io::copy(&mut from_app, &mut stdout) => result,
    }?;
    stdout.flush().await
}

async fn launch() -> std::io::Result<transport::Client> {
    let mut command = std::process::Command::new(program()?);
    command
        .arg("--background")
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        keep_browser_pipes_private();
        // Chrome ends its host's job, and the app has to outlive this relay.
        const DETACHED_PROCESS: u32 = 0x8;
        const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
        command.creation_flags(DETACHED_PROCESS | CREATE_BREAKAWAY_FROM_JOB);
        if command.spawn().is_err() {
            command.creation_flags(DETACHED_PROCESS).spawn()?;
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0).spawn()?;
    }
    let directory = data_dir()?;
    for _ in 0..60 {
        tokio::time::sleep(Duration::from_millis(250)).await;
        if let Ok(app) = transport::connect(&directory).await {
            return Ok(app);
        }
    }
    Err(std::io::ErrorKind::TimedOut.into())
}

/// Otherwise the app would hold Chrome's pipes open for as long as it runs.
#[cfg(target_os = "windows")]
fn keep_browser_pipes_private() {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::{SetHandleInformation, HANDLE_FLAG_INHERIT};
    for handle in [
        std::io::stdin().as_raw_handle(),
        std::io::stdout().as_raw_handle(),
        std::io::stderr().as_raw_handle(),
    ] {
        // SAFETY: this only clears a flag. An absent handle makes the call fail.
        unsafe { SetHandleInformation(handle, HANDLE_FLAG_INHERIT, 0) };
    }
}

/// The mounted path of an AppImage changes on every start.
fn program() -> std::io::Result<PathBuf> {
    env::var_os("APPIMAGE").map_or_else(env::current_exe, |path| Ok(path.into()))
}

/// Same folder as Tauri's `app_local_data_dir`, for code that runs without an app.
pub fn data_dir() -> std::io::Result<PathBuf> {
    let base = if cfg!(target_os = "windows") {
        env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        let home = env::var_os("HOME").map(PathBuf::from);
        if cfg!(target_os = "macos") {
            home.map(|home| home.join("Library/Application Support"))
        } else {
            env::var_os("XDG_DATA_HOME")
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
                .or_else(|| home.map(|home| home.join(".local/share")))
        }
    };
    base.map(|base| base.join(HOST))
        .ok_or_else(|| std::io::ErrorKind::NotFound.into())
}

// --- Inside the app ---

/// Registers the host for this user's browsers and accepts connections from relays.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = async {
            let directory = app
                .path()
                .app_local_data_dir()
                .map_err(std::io::Error::other)?;
            register(&directory)?;
            transport::serve(&directory, |client| {
                tauri::async_runtime::spawn(handle(app.clone(), client));
            })
            .await
        }
        .await;
        if let Err(error) = result {
            eprintln!("The browser extension cannot connect: {error}");
        }
    });
}

async fn handle(app: AppHandle, client: impl AsyncRead + AsyncWrite + Send + 'static) {
    let (mut from, mut to) = tokio::io::split(client);
    let Ok(Ok(frame)) = tokio::time::timeout(Duration::from_secs(30), read_frame(&mut from)).await
    else {
        return;
    };
    let _ = match serde_json::from_slice(&frame) {
        Ok(Message::Status) => {
            let shortcut = app.state::<Store>().settings().ok().map(|it| it.shortcut);
            let version = env!("CARGO_PKG_VERSION");
            let status = json!({"running": true, "version": version, "shortcut": shortcut});
            reply(&mut to, status).await
        }
        Ok(Message::Ask { question }) => answer(&app, question, from, &mut to).await,
        Ok(Message::Dashboard { .. }) => dashboard::serve(&app, from, &mut to).await,
        Err(_) => reply(&mut to, failure("Update Asc Desktop and the extension.")).await,
    };
    let _ = to.shutdown().await;
}

async fn answer(
    app: &AppHandle,
    mut question: Question,
    mut from: impl AsyncRead + Unpin,
    to: &mut (impl AsyncWrite + Unpin),
) -> std::io::Result<()> {
    let id = question.conversation_id;
    account::sync_if_old(app);
    let choice = app
        .state::<Store>()
        .view(|data| model_choice(data, id, question.request.provider));
    if let Ok(Some((model, effort))) = choice {
        question.request.model = model;
        question.request.effort = effort;
    }
    let (sender, mut deltas) = mpsc::unbounded_channel();
    let listener = app.listen_any("asc:delta", move |event| {
        if let Some(text) = delta(event.payload(), id) {
            let _ = sender.send(text);
        }
    });
    let ask = chat::ask(app, id, question.request, Access::Chat);
    tokio::pin!(ask);
    let mut connected = true;
    let result = loop {
        let mut end = [0; 1];
        tokio::select! {
            biased;
            Some(text) = deltas.recv(), if connected => {
                connected = reply(to, json!({"type": "delta", "text": text})).await.is_ok();
                if !connected { cancel(app, id); }
            }
            result = &mut ask => break result,
            // The relay sends nothing after the question, so this is a cancel.
            _ = from.read(&mut end), if connected => {
                connected = false;
                cancel(app, id);
            }
        }
    };
    app.unlisten(listener);
    let last = match result {
        Ok(conversation) => {
            let text = conversation.messages.last().map(|message| &message.text);
            json!({"type": "done", "text": text})
        }
        Err(error) => failure(&error),
    };
    reply(to, last).await
}

/// The extension has no model picker, so it starts threads like the app does: with the default
/// model, or else the last used one. Without both, the provider's own default applies.
fn model_choice(
    data: &Data,
    id: Uuid,
    provider: Provider,
) -> Option<(Option<String>, Option<String>)> {
    let mut chosen = data
        .conversations
        .iter()
        .filter(|thread| thread.provider == provider && thread.model.is_some());
    let of = |thread: &Conversation| (thread.model.clone(), thread.effort.clone());
    let default = || {
        let (model, effort) = data.settings.synced.default_model(provider)?;
        Some((Some(model), effort))
    };
    let own = chosen.clone().find(|thread| thread.id == id).map(of);
    own.or_else(default).or_else(|| chosen.next().map(of))
}

/// Another window's answer may be the active one.
fn cancel(app: &AppHandle, id: Uuid) {
    let state = app.state::<RunState>();
    if state.thread() == Some(id) {
        state.cancel();
    }
}

fn delta(payload: &str, id: Uuid) -> Option<String> {
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Delta {
        conversation_id: Uuid,
        text: String,
    }
    serde_json::from_str::<Delta>(payload)
        .ok()
        .filter(|delta| delta.conversation_id == id)
        .map(|delta| delta.text)
}

/// Other IDs, such as the Chrome Web Store build, come from `ASC_EXTENSION_IDS`.
fn origins(extra: &str) -> Vec<String> {
    let mut ids = vec![EXTENSION];
    ids.extend(
        extra.split(',').map(str::trim).filter(|id| {
            id.len() == 32 && id.bytes().all(|letter| (b'a'..=b'p').contains(&letter))
        }),
    );
    ids.dedup();
    ids.iter()
        .map(|id| format!("chrome-extension://{id}/"))
        .collect()
}

fn manifest(program: &Path) -> Value {
    let extra = [
        option_env!("ASC_EXTENSION_IDS")
            .unwrap_or_default()
            .to_owned(),
        env::var("ASC_EXTENSION_IDS").unwrap_or_default(),
    ]
    .join(",");
    json!({
        "name": HOST,
        "description": "Sends questions from the Asc extension to Asc Desktop",
        "path": program,
        "type": "stdio",
        "allowed_origins": origins(&extra),
    })
}

#[cfg(target_os = "windows")]
fn register(directory: &Path) -> std::io::Result<()> {
    let file = directory.join("native-messaging-host.json");
    fs::write(&file, manifest(&program()?).to_string())?;
    let user = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER);
    for browser in ["Google\\Chrome", "Chromium", "Microsoft\\Edge"] {
        let path = format!("Software\\{browser}\\NativeMessagingHosts\\{HOST}");
        let (key, _) = user.create_subkey(path)?;
        key.set_value("", &file.as_os_str())?;
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
fn register(_: &Path) -> std::io::Result<()> {
    let (base, browsers) = if cfg!(target_os = "macos") {
        (
            "Library/Application Support",
            ["Google/Chrome", "Chromium", "Microsoft Edge"],
        )
    } else {
        (".config", ["google-chrome", "chromium", "microsoft-edge"])
    };
    let home = env::var_os("HOME").ok_or(std::io::ErrorKind::NotFound)?;
    let manifest = manifest(&program()?).to_string();
    for browser in browsers {
        let profile = PathBuf::from(&home).join(base).join(browser);
        if profile.is_dir() {
            let hosts = profile.join("NativeMessagingHosts");
            fs::create_dir_all(&hosts)?;
            fs::write(hosts.join(format!("{HOST}.json")), &manifest)?;
        }
    }
    Ok(())
}

#[cfg(target_os = "windows")]
mod transport {
    use std::{fs, path::Path};
    use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient, NamedPipeServer};
    use tokio::net::windows::named_pipe::{PipeMode, ServerOptions};
    use uuid::Uuid;

    pub type Client = NamedPipeClient;

    // Other users can guess a fixed pipe name and claim it first. A random one is
    // shared through this user's private application data.
    fn address(directory: &Path) -> std::path::PathBuf {
        directory.join("bridge")
    }

    pub async fn connect(directory: &Path) -> std::io::Result<Client> {
        let id = Uuid::parse_str(&fs::read_to_string(address(directory))?)
            .map_err(std::io::Error::other)?;
        ClientOptions::new().open(name(id))
    }

    fn name(id: Uuid) -> String {
        format!(r"\\.\pipe\asc-desktop-{id}")
    }

    pub async fn serve(directory: &Path, accept: impl Fn(NamedPipeServer)) -> std::io::Result<()> {
        let id = Uuid::new_v4();
        let mut options = ServerOptions::new();
        options.pipe_mode(PipeMode::Byte);
        let mut server = options.first_pipe_instance(true).create(name(id))?;
        fs::write(address(directory), id.to_string())?;
        options.first_pipe_instance(false);
        loop {
            server.connect().await?;
            // The next instance must exist before this one is handed over.
            let next = options.create(name(id))?;
            accept(std::mem::replace(&mut server, next));
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod transport {
    use std::{fs, os::unix::fs::PermissionsExt, path::Path};
    use tokio::net::{UnixListener, UnixStream};

    pub type Client = UnixStream;

    pub async fn connect(directory: &Path) -> std::io::Result<Client> {
        UnixStream::connect(directory.join("bridge.sock")).await
    }

    pub async fn serve(directory: &Path, accept: impl Fn(UnixStream)) -> std::io::Result<()> {
        // The app is single-instance, so an existing socket is left from a crash.
        let path = directory.join("bridge.sock");
        let _ = fs::remove_file(&path);
        fs::set_permissions(directory, fs::Permissions::from_mode(0o700))?;
        let listener = UnixListener::bind(&path)?;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600))?;
        loop {
            accept(listener.accept().await?.0);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn frames_round_trip_and_oversized_ones_are_refused() {
        let (mut left, mut right) = tokio::io::duplex(64);
        let sent = "zażółć".as_bytes();
        let (written, read) = tokio::join!(write_frame(&mut left, sent), read_frame(&mut right));
        written.unwrap();
        assert_eq!(read.unwrap(), sent);
        left.write_all(&u32::MAX.to_ne_bytes()).await.unwrap();
        assert!(read_frame(&mut right).await.is_err());
    }

    #[test]
    fn reads_the_extension_protocol() {
        let id = Uuid::new_v4();
        let ask = json!({"protocolVersion": 1, "type": "ask", "question": {
            "conversationId": id, "provider": "claude", "text": "Hi", "image": "data:"
        }});
        let Ok(Message::Ask { question }) = serde_json::from_value(ask) else {
            panic!("question was not accepted");
        };
        assert_eq!(question.conversation_id, id);
        let status = json!({"protocolVersion": 1, "type": "status"});
        assert!(matches!(
            serde_json::from_value(status),
            Ok(Message::Status)
        ));
    }

    #[test]
    fn forwards_only_text_of_its_own_conversation() {
        let id = Uuid::new_v4();
        let payload = json!({"conversationId": id, "text": "Hi"}).to_string();
        assert_eq!(delta(&payload, id).as_deref(), Some("Hi"));
        assert_eq!(delta(&payload, Uuid::new_v4()), None);
    }

    #[test]
    fn starts_with_the_default_model_like_the_app() {
        let thread = |provider, model: Option<&str>| Conversation {
            id: Uuid::new_v4(),
            provider,
            model: model.map(str::to_owned),
            ..Default::default()
        };
        // The store keeps the most recently used thread first.
        let conversations = vec![
            thread(Provider::Claude, Some("opus")),
            thread(Provider::Codex, None),
            thread(Provider::Codex, Some("new")),
            thread(Provider::Codex, Some("old")),
        ];
        let (new, old) = (Uuid::new_v4(), conversations[3].id);
        let mut data = Data {
            conversations,
            ..Default::default()
        };
        let model = |data: &Data, id| model_choice(data, id, Provider::Codex)?.0;
        assert_eq!(model(&data, new).as_deref(), Some("new"));
        assert_eq!(model(&data, old).as_deref(), Some("old"));
        data.settings.synced = serde_json::from_value(json!({
            "values": {"model:codex": {"model": "default", "effort": "high"}}
        }))
        .unwrap();
        assert_eq!(
            model_choice(&data, new, Provider::Codex),
            Some((Some("default".into()), Some("high".into())))
        );
        // A follow-up stays with the model of its thread.
        assert_eq!(model(&data, old).as_deref(), Some("old"));
        assert_eq!(
            model_choice(&data, new, Provider::Claude).unwrap().0,
            Some("opus".into())
        );
        data.conversations.truncate(1);
        data.settings.synced = Default::default();
        assert_eq!(model(&data, new), None);
    }

    #[test]
    fn allows_exact_extension_ids_only() {
        let extra = "p".repeat(32);
        assert_eq!(
            origins(&format!(" {extra}, *, https://evil.example,")),
            [EXTENSION, &extra].map(|id| format!("chrome-extension://{id}/"))
        );
    }

    #[tokio::test]
    async fn relays_reach_the_app_and_a_closed_app_is_noticed() {
        let directory = tempfile::tempdir().unwrap();
        assert!(transport::connect(directory.path()).await.is_err());
        let path = directory.path().to_owned();
        let server = tokio::spawn(async move {
            transport::serve(&path, |mut client| {
                tokio::spawn(async move {
                    let frame = read_frame(&mut client).await.unwrap();
                    write_frame(&mut client, &frame).await.unwrap();
                });
            })
            .await
        });
        for text in ["one", "two"] {
            let mut client = loop {
                match transport::connect(directory.path()).await {
                    Ok(client) => break client,
                    Err(_) => tokio::time::sleep(Duration::from_millis(5)).await,
                }
            };
            write_frame(&mut client, text.as_bytes()).await.unwrap();
            assert_eq!(read_frame(&mut client).await.unwrap(), text.as_bytes());
        }
        server.abort();
        let _ = server.await;
        // A program that another test starts can hold the socket for a moment.
        let closed = async {
            while transport::connect(directory.path()).await.is_ok() {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        };
        assert!(tokio::time::timeout(Duration::from_secs(5), closed)
            .await
            .is_ok());
    }
}
