//! Signs in to Asc through the website, as the browser extension does.
//!
//! The system browser opens `/connect`, where the user signs in with Google and
//! approves this computer. The website answers on a loopback port with a code that
//! works once and only together with the PKCE verifier kept here (RFC 8252).
//! Google's own tokens never leave the website.

use crate::{
    language::Language,
    store::Store,
    synced::{self, Synced, Values},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, Url, WebviewWindow};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    sync::oneshot,
    task::JoinSet,
};
use uuid::Uuid;

/// Another computer can change a setting while this app stays open.
const SYNC_AGE: Duration = Duration::from_secs(5 * 60);
const SIGN_IN_TIME: Duration = Duration::from_secs(300);
const OFFLINE: &str = "Could not reach Asc. Check your connection and try again.";

/// Set when the app is built. Development builds use the local servers.
fn servers() -> Option<Servers> {
    let origin = |value: Option<&str>, local: &str| {
        let value = value.filter(|value| !value.is_empty());
        let url = Url::parse(value.or(cfg!(debug_assertions).then_some(local))?).ok()?;
        let on_this_computer = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
        (url.scheme() == "https" || on_this_computer).then_some(url)
    };
    Some(Servers {
        web: origin(option_env!("ASC_WEB_ORIGIN"), "http://localhost:3000")?,
        proxy: origin(option_env!("ASC_PROXY_ORIGIN"), "http://localhost:3002")?,
    })
}

struct Servers {
    web: Url,
    proxy: Url,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Credentials {
    access_token: String,
    refresh_token: String,
    access_expires_at: u64,
    refresh_expires_at: u64,
    account_label: String,
}

/// The device ID stays after signing out, so this computer keeps one entry in the
/// list of devices.
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    device_id: Option<Uuid>,
    credentials: Option<Credentials>,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Account {
    /// This build has no Asc server address.
    Unconfigured,
    SignedOut,
    Connected {
        email: String,
    },
    /// Signed in, but the server could not confirm it just now.
    Offline {
        email: String,
    },
}

enum Failure {
    Rejected,
    Unreachable,
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as u64)
}

/// 32 random bytes, in the form that `isProof` in `packages/contracts` expects.
fn proof() -> Result<String, String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|error| error.to_string())?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

fn challenge(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier))
}

fn is_proof(value: &str) -> bool {
    value.len() == 43
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"-_".contains(&byte))
}

struct Client {
    servers: Servers,
    path: PathBuf,
    http: reqwest::Client,
}

impl Client {
    fn new(servers: Servers, root: &Path) -> Result<Self, String> {
        let http = reqwest::Client::builder()
            .user_agent("asc-desktop")
            .timeout(Duration::from_secs(25))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|error| error.to_string())?;
        Ok(Self {
            servers,
            path: root.join("account.json"),
            http,
        })
    }

    /// An unreadable file only means signing in again.
    fn read(&self) -> Saved {
        fs::read(&self.path)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default()
    }

    /// The temporary file is readable only by this user and keeps that after the move.
    fn write(&self, saved: &Saved) -> Result<(), String> {
        let root = self.path.parent().ok_or("No data folder.")?;
        let mut file = tempfile::NamedTempFile::new_in(root).map_err(|error| error.to_string())?;
        serde_json::to_writer(&mut file, saved).map_err(|error| error.to_string())?;
        file.flush()
            .and_then(|()| file.as_file().sync_all())
            .map_err(|error| error.to_string())?;
        file.persist(&self.path)
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    fn forget(&self) -> Result<(), String> {
        let mut saved = self.read();
        saved.credentials = None;
        self.write(&saved)
    }

    async fn send(
        &self,
        path: &str,
        body: Option<Value>,
        token: Option<&str>,
    ) -> Result<Value, Failure> {
        let url = self
            .servers
            .proxy
            .join(path)
            .map_err(|_| Failure::Unreachable)?;
        let mut request = match body {
            Some(body) => self.http.post(url).json(&body),
            None => self.http.get(url),
        };
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        let response = request.send().await.map_err(|_| Failure::Unreachable)?;
        match response.status().as_u16() {
            200 => response.json().await.map_err(|_| Failure::Unreachable),
            401 => Err(Failure::Rejected),
            _ => Err(Failure::Unreachable),
        }
    }

    /// Refresh tokens work once. Callers hold `AccountState::access`, because using
    /// one twice makes the server end the session.
    async fn access_token(&self) -> Result<String, Failure> {
        let mut saved = self.read();
        let current = saved.credentials.take().ok_or(Failure::Rejected)?;
        if current.access_expires_at > now() + 30_000 {
            return Ok(current.access_token);
        }
        if current.refresh_expires_at <= now() {
            return Err(Failure::Rejected);
        }
        let body = json!({"refreshToken": current.refresh_token});
        let fresh = self.send("/user/refresh", Some(body), None).await?;
        let fresh: Credentials = serde_json::from_value(fresh).map_err(|_| Failure::Unreachable)?;
        let token = fresh.access_token.clone();
        saved.credentials = Some(fresh);
        self.write(&saved).map_err(|_| Failure::Unreachable)?;
        Ok(token)
    }

    async fn status(&self) -> Result<Account, String> {
        let Some(saved) = self.read().credentials else {
            return Ok(Account::SignedOut);
        };
        let session = async {
            let token = self.access_token().await?;
            self.send("/user/session", None, Some(&token)).await
        };
        match session.await {
            Ok(session) => Ok(Account::Connected {
                email: session["accountLabel"]
                    .as_str()
                    .map_or(saved.account_label, str::to_owned),
            }),
            Err(Failure::Unreachable) => Ok(Account::Offline {
                email: saved.account_label,
            }),
            Err(Failure::Rejected) => self.forget().map(|()| Account::SignedOut),
        }
    }

    /// Reads the account's settings and sends what `outgoing` picks for them. Returns the
    /// settings that the account has now, and what was sent.
    async fn exchange_settings(
        &self,
        outgoing: impl FnOnce(&Values) -> Result<Values, Failure>,
    ) -> Result<(Values, Values), Failure> {
        let settings = |mut reply: Value| {
            serde_json::from_value(reply["settings"].take()).map_err(|_| Failure::Unreachable)
        };
        let token = self.access_token().await?;
        let path = "/user/settings";
        let account = settings(self.send(path, None, Some(&token)).await?)?;
        let sent = outgoing(&account)?;
        if sent.is_empty() {
            return Ok((account, sent));
        }
        let body = json!({"settings": sent});
        let account = settings(self.send(path, Some(body), Some(&token)).await?)?;
        Ok((account, sent))
    }

    async fn sign_out(&self) -> Result<(), String> {
        let revoke = async {
            let token = self.access_token().await?;
            self.send("/user/revoke", Some(json!({})), Some(&token))
                .await
        };
        match revoke.await {
            // Forgetting a session that still works would leave it active on the server.
            Err(Failure::Unreachable) => Err(OFFLINE.into()),
            Ok(_) | Err(Failure::Rejected) => self.forget(),
        }
    }

    /// Deletes the account on the server, which also ends its sessions on other computers.
    async fn delete_account(&self) -> Result<(), String> {
        let delete = async {
            let token = self.access_token().await?;
            self.send("/user/deleteAccount", Some(json!({})), Some(&token))
                .await
        };
        match delete.await {
            Ok(_) => self.forget(),
            Err(Failure::Rejected) => Err("Sign in to delete your account.".into()),
            Err(Failure::Unreachable) => Err("Could not delete the account. Please retry.".into()),
        }
    }

    async fn sign_in(
        &self,
        access: &tokio::sync::Mutex<()>,
        provider: &str,
        language: Language,
        open: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<(), String> {
        let listener = TcpListener::bind(("127.0.0.1", 0))
            .await
            .map_err(|error| format!("Could not wait for the browser: {error}"))?;
        let port = listener
            .local_addr()
            .map_err(|error| error.to_string())?
            .port();
        let redirect = format!("http://127.0.0.1:{port}/callback");
        let (state, verifier) = (proof()?, proof()?);
        let mut url = self
            .servers
            .web
            .join("/connect")
            .map_err(|error| error.to_string())?;
        url.query_pairs_mut()
            .append_pair("state", &state)
            .append_pair("codeChallenge", &challenge(&verifier))
            .append_pair("redirectUri", &redirect)
            .append_pair("provider", provider);
        open(url.as_str())?;
        let (code, mut browser) = callback(&listener, &state).await?;
        let result = async {
            let _access = access.lock().await;
            self.exchange(&code, &verifier, &redirect).await
        }
        .await;
        let texts = language.texts();
        let page = match &result {
            Ok(()) => texts.signed_in,
            Err(_) => texts.sign_in_failed,
        };
        // The app already knows the outcome, even if this tab was closed.
        let _ = respond(&mut browser, "200 OK", page).await;
        result
    }

    async fn exchange(&self, code: &str, verifier: &str, redirect: &str) -> Result<(), String> {
        let device_id = self.read().device_id.unwrap_or_else(Uuid::new_v4);
        let system = match std::env::consts::OS {
            "macos" => "macOS",
            "windows" => "Windows",
            _ => "Linux",
        };
        let body = json!({
            "code": code,
            "codeVerifier": verifier,
            "redirectUri": redirect,
            "deviceId": device_id,
            "deviceLabel": format!("Asc Desktop on {system}"),
        });
        let credentials = self
            .send("/user/setupConnection", Some(body), None)
            .await
            .map_err(|failure| match failure {
                Failure::Rejected => "Asc did not accept this sign-in. Try again.",
                Failure::Unreachable => OFFLINE,
            })?;
        let credentials: Credentials = serde_json::from_value(credentials)
            .map_err(|_| "Asc returned an unexpected response. Update the app.")?;
        self.write(&Saved {
            device_id: Some(device_id),
            credentials: Some(credentials),
        })
    }
}

/// Waits for the browser to return. Browsers also open idle connections and ask for
/// a favicon, so every connection is read on its own.
async fn callback(listener: &TcpListener, state: &str) -> Result<(String, TcpStream), String> {
    let mut readers = JoinSet::new();
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let (stream, _) = accepted.map_err(|error| error.to_string())?;
                readers.spawn(tokio::time::timeout(Duration::from_secs(10), read_target(stream)));
            }
            Some(read) = readers.join_next() => {
                let Ok(Ok(Some((target, mut stream)))) = read else { continue };
                match callback_code(&target, state) {
                    Some(code) => return Ok((code, stream)),
                    // Another program may knock on this port. Keep waiting for the browser.
                    None => {
                        let _ = respond(&mut stream, "404 Not Found", "Nothing here.").await;
                    }
                }
            }
        }
    }
}

/// The path of a `GET` request, once its headers have arrived.
async fn read_target(mut stream: TcpStream) -> Option<(String, TcpStream)> {
    let mut request = Vec::new();
    let mut chunk = [0; 2048];
    while !request.windows(4).any(|end| end == b"\r\n\r\n") {
        let count = stream.read(&mut chunk).await.ok()?;
        if count == 0 || request.len() > 32 * 1024 {
            return None;
        }
        request.extend_from_slice(&chunk[..count]);
    }
    let line = String::from_utf8_lossy(&request);
    let target = line.lines().next()?.strip_prefix("GET ")?;
    let target = target.split_once(' ')?.0.to_owned();
    Some((target, stream))
}

fn callback_code(target: &str, state: &str) -> Option<String> {
    let (mut code, mut returned) = (None, None);
    let url = Url::parse("http://127.0.0.1").ok()?.join(target).ok()?;
    if url.host_str() != Some("127.0.0.1") || url.path() != "/callback" {
        return None;
    }
    for (key, value) in url.query_pairs() {
        let slot = match key.as_ref() {
            "code" => &mut code,
            "state" => &mut returned,
            _ => return None,
        };
        if slot.replace(value.into_owned()).is_some() {
            return None;
        }
    }
    (returned.as_deref() == Some(state))
        .then_some(code?)
        .filter(|code| is_proof(code))
}

async fn respond(stream: &mut TcpStream, status: &str, text: &str) -> std::io::Result<()> {
    // The page can load nothing, so it repeats only the colors of the Meadow theme.
    let page = format!(
        "<!doctype html><html lang=en><meta charset=utf-8><title>Asc</title>\
         <meta name=viewport content=\"width=device-width\"><style>\
         body{{margin:0;min-height:100vh;display:grid;place-items:center;font:17px/1.5 system-ui;\
         color:#eef7f1;background:linear-gradient(#03110d,#06281f 62%,#2f6f4c)}}\
         p{{margin:24px;padding:36px;text-align:center;border:2px solid #a9e8bb;border-radius:14px;\
         animation:in .7s cubic-bezier(.22,1,.36,1)}}\
         @keyframes in{{from{{opacity:0;transform:translateY(10px)}}}}\
         @media(prefers-reduced-motion:reduce){{p{{animation:none}}}}</style><p>{text}</html>"
    );
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n\
         Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n\
         Connection: close\r\n\r\n",
        page.len()
    );
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(page.as_bytes()).await?;
    stream.shutdown().await
}

#[derive(Default)]
pub struct AccountState {
    /// Dropping the sender ends the sign-in that waits for the browser.
    pending: Mutex<Option<oneshot::Sender<()>>>,
    access: tokio::sync::Mutex<()>,
    synced_at: Mutex<Option<Instant>>,
}

fn client(window: &WebviewWindow) -> Result<Option<Client>, String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    client_of(window.app_handle())
}

fn client_of(app: &AppHandle) -> Result<Option<Client>, String> {
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;
    servers()
        .map(|servers| Client::new(servers, &root))
        .transpose()
}

#[tauri::command]
pub async fn asc_account(window: WebviewWindow) -> Result<Account, String> {
    let Some(client) = client(&window)? else {
        return Ok(Account::Unconfigured);
    };
    let state = window.state::<AccountState>();
    let _access = state.access.lock().await;
    client.status().await
}

/// The accounts that the website can sign in with, such as `google`.
#[tauri::command]
pub async fn asc_sign_in_methods(window: WebviewWindow) -> Result<Vec<String>, String> {
    let Some(client) = client(&window)? else {
        return Ok(Vec::new());
    };
    let url = client
        .servers
        .web
        .join("/api/sign-in-methods")
        .map_err(|error| error.to_string())?;
    let response = client.http.get(url).send().await;
    let response = response.and_then(reqwest::Response::error_for_status);
    let methods = response.map_err(|_| OFFLINE)?.json().await;
    methods.map_err(|_| OFFLINE.into())
}

/// Returns `false` when the user cancelled or started again.
#[tauri::command]
pub async fn asc_sign_in(window: WebviewWindow, provider: String) -> Result<bool, String> {
    let client = client(&window)?.ok_or("This build is not connected to an Asc server.")?;
    let app = window.app_handle().clone();
    let state = app.state::<AccountState>();
    let (sender, cancelled) = oneshot::channel();
    state
        .pending
        .lock()
        .map_err(|error| error.to_string())?
        .replace(sender);
    let language = app.state::<Store>().settings()?.language;
    let open = |url: &str| {
        tauri_plugin_opener::open_url(url, None::<&str>)
            .map_err(|error| format!("Could not open the browser: {error}"))
    };
    tokio::select! {
        _ = cancelled => return Ok(false),
        result = tokio::time::timeout(SIGN_IN_TIME, client.sign_in(&state.access, &provider, language, open)) => {
            result.map_err(|_| "Sign-in took too long. Try again.")??;
        }
    }
    sync(&app);
    let _ = crate::open_chat(&app);
    Ok(true)
}

#[tauri::command]
pub fn cancel_asc_sign_in(state: tauri::State<'_, AccountState>) {
    if let Ok(mut pending) = state.pending.lock() {
        pending.take();
    }
}

#[tauri::command]
pub async fn asc_sign_out(window: WebviewWindow) -> Result<(), String> {
    let Some(client) = client(&window)? else {
        return Ok(());
    };
    let state = window.state::<AccountState>();
    let _access = state.access.lock().await;
    client.sign_out().await?;
    synced::update(window.app_handle(), Synced::forget_changes).map(drop)
}

#[tauri::command]
pub async fn asc_delete_account(window: WebviewWindow) -> Result<(), String> {
    let client = client(&window)?.ok_or("This build is not connected to an Asc server.")?;
    let state = window.state::<AccountState>();
    let _access = state.access.lock().await;
    client.delete_account().await?;
    synced::update(window.app_handle(), Synced::forget_changes).map(drop)
}

pub fn signed_in(app: &AppHandle) -> bool {
    matches!(client_of(app), Ok(Some(client)) if client.read().credentials.is_some())
}

/// Exchanges the synced settings with the account. Without a connection the changes wait
/// for the next time.
pub fn sync(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Ok(Some(client)) = client_of(&app) else {
            return;
        };
        let state = app.state::<AccountState>();
        // Signing in to another account has to wait, or it would receive these settings.
        let _access = state.access.lock().await;
        if client.read().credentials.is_none() {
            return;
        }
        if let Ok(mut time) = state.synced_at.lock() {
            time.replace(Instant::now());
        }
        let store = app.state::<Store>();
        let outgoing = |account: &Values| {
            let settings = store.settings().map_err(|_| Failure::Unreachable)?;
            Ok(settings.synced.outgoing(account))
        };
        match client.exchange_settings(outgoing).await {
            Ok((account, sent)) => {
                if let Err(error) = synced::update(&app, |synced| synced.merge(account, &sent)) {
                    eprintln!("Asc could not save the settings of the account: {error}");
                }
            }
            Err(_) => eprintln!("Asc could not sync the settings with the account."),
        }
    });
}

pub fn sync_if_old(app: &AppHandle) {
    let state = app.state::<AccountState>();
    let recent = state
        .synced_at
        .lock()
        .is_ok_and(|time| time.is_some_and(|time| time.elapsed() < SYNC_AGE));
    if !recent {
        sync(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STATE: &str = "sssssssssssssssssssssssssssssssssssssssssss";
    const CODE: &str = "ccccccccccccccccccccccccccccccccccccccccccc";

    #[test]
    fn proofs_match_the_shared_contract() {
        let (one, two) = (proof().unwrap(), proof().unwrap());
        assert!(is_proof(&one) && is_proof(&two) && one != two);
        // RFC 7636, appendix B.
        assert_eq!(
            challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn only_the_callback_of_this_attempt_carries_a_code() {
        let valid = format!("/callback?code={CODE}&state={STATE}");
        assert_eq!(callback_code(&valid, STATE).as_deref(), Some(CODE));
        for target in [
            "/favicon.ico".to_owned(),
            "/callback".to_owned(),
            format!("/callback?code={CODE}"),
            format!("/callback?code={CODE}&state={CODE}"),
            format!("/callback?code=short&state={STATE}"),
            format!("/other?code={CODE}&state={STATE}"),
            format!("//evil.example/callback?code={CODE}&state={STATE}"),
            format!("{valid}&code={CODE}"),
            format!("{valid}&next=evil"),
        ] {
            assert_eq!(callback_code(&target, STATE), None, "{target}");
        }
    }

    /// Answers the given requests in order and returns what it was sent.
    async fn server(replies: Vec<(u16, Value)>) -> (Url, tokio::task::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let address = listener.local_addr().unwrap();
        let task = tokio::spawn(async move {
            let mut seen = Vec::new();
            for (status, body) in replies {
                let (mut stream, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                loop {
                    let mut chunk = [0; 4096];
                    let count = stream.read(&mut chunk).await.unwrap();
                    request.extend_from_slice(&chunk[..count]);
                    let text = String::from_utf8_lossy(&request).to_lowercase();
                    let Some((head, body)) = text.split_once("\r\n\r\n") else {
                        continue;
                    };
                    let length = head
                        .lines()
                        .find_map(|line| line.strip_prefix("content-length: "))
                        .map_or(0, |length| length.parse().unwrap());
                    if body.len() >= length {
                        break;
                    }
                }
                seen.push(String::from_utf8(request).unwrap());
                let body = body.to_string();
                let reply = format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(reply.as_bytes()).await.unwrap();
            }
            seen
        });
        (Url::parse(&format!("http://{address}")).unwrap(), task)
    }

    fn client_for(proxy: Url, root: &Path) -> Client {
        let web = Url::parse("http://localhost:3000").unwrap();
        Client::new(Servers { web, proxy }, root).unwrap()
    }

    fn credentials(access_expires_at: u64, refresh: &str) -> Value {
        json!({
            "accessToken": format!("access-for-{refresh}"),
            "refreshToken": refresh,
            "accessExpiresAt": access_expires_at,
            "refreshExpiresAt": now() + 1_000_000,
            "sessionId": Uuid::new_v4(),
            "accountLabel": "one@example.com",
        })
    }

    fn save(client: &Client, access_expires_at: u64) {
        client
            .write(&Saved {
                device_id: Some(Uuid::new_v4()),
                credentials: serde_json::from_value(credentials(access_expires_at, "old")).unwrap(),
            })
            .unwrap();
    }

    #[tokio::test]
    async fn signs_in_through_the_browser_and_stores_a_private_session() {
        let root = tempfile::tempdir().unwrap();
        let (proxy, requests) = server(vec![(200, credentials(now() + 600_000, "first"))]).await;
        let client = client_for(proxy, root.path());
        let (sender, opened) = oneshot::channel();
        let open = |url: &str| sender.send(url.to_owned());
        let browser = async {
            let url = Url::parse(&opened.await.unwrap()).unwrap();
            assert_eq!(url.path(), "/connect");
            let query: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
            assert_eq!(query["provider"], "google");
            let redirect = Url::parse(&query["redirectUri"]).unwrap();
            let address = ("127.0.0.1", redirect.port().unwrap());
            // An idle connection and a forged return come before the real one.
            let _idle = TcpStream::connect(address).await.unwrap();
            let mut page = String::new();
            for (state, status) in [(STATE, "404"), (query["state"].as_str(), "200")] {
                let mut tab = TcpStream::connect(address).await.unwrap();
                let request = format!("GET /callback?code={CODE}&state={state} HTTP/1.1\r\n\r\n");
                tab.write_all(request.as_bytes()).await.unwrap();
                page.clear();
                tab.read_to_string(&mut page).await.unwrap();
                assert!(page.starts_with(&format!("HTTP/1.1 {status}")), "{page}");
            }
            assert!(page.contains("You are signed in"));
            query["codeChallenge"].clone()
        };
        let access = tokio::sync::Mutex::new(());
        let (result, expected) = tokio::join!(
            client.sign_in(&access, "google", Language::En, open),
            browser
        );
        result.unwrap();

        let request = requests.await.unwrap().remove(0);
        let (head, body) = request.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("POST /user/setupConnection "));
        let body: Value = serde_json::from_str(body).unwrap();
        assert_eq!(body["code"], CODE);
        assert_eq!(challenge(body["codeVerifier"].as_str().unwrap()), expected);
        let saved = client.read();
        assert_eq!(body["deviceId"], saved.device_id.unwrap().to_string());
        assert_eq!(saved.credentials.unwrap().refresh_token, "first");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&client.path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
    }

    #[tokio::test]
    async fn an_expired_access_token_is_refreshed_and_the_new_one_kept() {
        let root = tempfile::tempdir().unwrap();
        let (proxy, requests) = server(vec![
            (200, credentials(now() + 600_000, "new")),
            (
                200,
                json!({"connected": true, "accountLabel": "new@example.com"}),
            ),
        ])
        .await;
        let client = client_for(proxy, root.path());
        save(&client, now());
        let email = "new@example.com".to_owned();
        assert_eq!(client.status().await, Ok(Account::Connected { email }));
        assert_eq!(client.read().credentials.unwrap().refresh_token, "new");
        let requests = requests.await.unwrap();
        assert!(requests[0].contains(r#"{"refreshToken":"old"}"#));
        assert!(requests[1].contains("Bearer access-for-new"));
    }

    #[tokio::test]
    async fn settings_are_read_first_and_only_changes_are_sent() {
        let root = tempfile::tempdir().unwrap();
        let reply = |settings: Value| (200, json!({"settings": settings}));
        let (proxy, requests) = server(vec![
            reply(json!({"theme": "dark"})),
            reply(json!({"theme": "dark", "suggestions": false})),
            reply(json!({"theme": "dark"})),
        ])
        .await;
        let client = client_for(proxy, root.path());
        save(&client, now() + 600_000);
        let change: Values = serde_json::from_value(json!({"suggestions": false})).unwrap();
        let exchange = client.exchange_settings(|account| {
            assert_eq!(account["theme"], "dark");
            Ok(change.clone())
        });
        let Ok((account, sent)) = exchange.await else {
            panic!("the exchange failed");
        };
        assert_eq!(account["suggestions"], false);
        assert_eq!(sent, change);
        assert!(client
            .exchange_settings(|_| Ok(Values::new()))
            .await
            .is_ok());
        let requests = requests.await.unwrap();
        assert!(requests[0].starts_with("GET /user/settings "));
        assert!(requests[1].starts_with("POST /user/settings "));
        assert!(requests[1].ends_with(r#"{"settings":{"suggestions":false}}"#));
        assert_eq!(requests.len(), 3);
    }

    #[tokio::test]
    async fn a_deleted_account_signs_out_and_a_failure_does_not() {
        let root = tempfile::tempdir().unwrap();
        let replies = vec![(503, json!({})), (200, json!({"deleted": true}))];
        let (proxy, requests) = server(replies).await;
        let client = client_for(proxy, root.path());
        save(&client, now() + 600_000);
        let device = client.read().device_id;
        assert!(client.delete_account().await.is_err());
        assert!(client.read().credentials.is_some());
        assert_eq!(client.delete_account().await, Ok(()));
        assert!(client.read().credentials.is_none());
        assert_eq!(client.read().device_id, device);
        for request in requests.await.unwrap() {
            assert!(request.starts_with("POST /user/deleteAccount "));
            assert!(request.contains("Bearer access-for-old"));
        }
    }

    #[tokio::test]
    async fn only_a_rejected_session_signs_out() {
        let root = tempfile::tempdir().unwrap();
        let (proxy, _requests) =
            server(vec![(503, json!({})), (503, json!({})), (401, json!({}))]).await;
        let client = client_for(proxy, root.path());
        save(&client, now() + 600_000);
        let device = client.read().device_id;
        let email = "one@example.com".to_owned();
        assert_eq!(client.status().await, Ok(Account::Offline { email }));
        assert!(client.sign_out().await.is_err());
        assert!(client.read().credentials.is_some());
        assert_eq!(client.status().await, Ok(Account::SignedOut));
        assert!(client.read().credentials.is_none());
        assert_eq!(client.read().device_id, device);
    }

    #[tokio::test]
    #[ignore = "requires a local Asc whose /connect page approves without a click"]
    async fn local_sign_in() {
        let root = tempfile::tempdir().unwrap();
        let client = Client::new(servers().unwrap(), root.path()).unwrap();
        let access = tokio::sync::Mutex::new(());
        let open = |url: &str| {
            tokio::spawn(reqwest::get(url.to_owned()));
            Ok(())
        };
        client
            .sign_in(&access, "google", Language::En, open)
            .await
            .unwrap();
        assert!(matches!(
            client.status().await,
            Ok(Account::Connected { .. })
        ));
        let mut saved = client.read();
        let used = saved.credentials.as_mut().unwrap();
        used.access_expires_at = 0;
        client.write(&saved).unwrap();
        assert!(matches!(
            client.status().await,
            Ok(Account::Connected { .. })
        ));
        client.sign_out().await.unwrap();
        assert_eq!(client.status().await, Ok(Account::SignedOut));
    }
}
