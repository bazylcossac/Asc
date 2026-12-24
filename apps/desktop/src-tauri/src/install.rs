//! Installs a missing CLI with the provider's own installer.
//!
//! These are the commands from the official documentation. Both installers check the
//! download's checksum, need neither Node nor administrator rights, and install for
//! the current user only.

use crate::{chat, store::Provider};
use serde::Serialize;
use std::{collections::VecDeque, process::Stdio, sync::Mutex, time::Duration};
use tauri::{Emitter, Manager, WebviewWindow};
use tokio::{
    io::{AsyncBufReadExt, AsyncRead, BufReader},
    process::Command,
};

const TIME_LIMIT: Duration = Duration::from_secs(15 * 60);

/// A second request for the same CLI waits and then finds it installed.
#[derive(Default)]
pub struct InstallState {
    codex: tokio::sync::Mutex<()>,
    claude: tokio::sync::Mutex<()>,
}

#[derive(Clone, Serialize)]
struct Progress<'a> {
    provider: Provider,
    line: &'a str,
}

/// The command as the user would type it.
fn script(provider: Provider) -> &'static str {
    match (provider, cfg!(windows)) {
        (Provider::Codex, false) => "curl -fsSL https://chatgpt.com/codex/install.sh | sh",
        (Provider::Codex, true) => "irm https://chatgpt.com/codex/install.ps1 | iex",
        (Provider::Claude, false) => "curl -fsSL https://claude.ai/install.sh | bash",
        (Provider::Claude, true) => "irm https://claude.ai/install.ps1 | iex",
    }
}

#[tauri::command]
pub fn install_command(provider: Provider) -> &'static str {
    script(provider)
}

fn shell(script: &str) -> Command {
    #[cfg(windows)]
    let command = {
        let mut command = Command::new("powershell.exe");
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        command.args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            script,
        ]);
        command
    };
    #[cfg(not(windows))]
    let command = {
        // Without pipefail a failed download would count as a finished install.
        let mut command = Command::new("/bin/bash");
        command.args(["-o", "pipefail", "-c", script]);
        command
    };
    command
}

/// Installers color their output and redraw progress on one line.
fn plain(line: &str) -> String {
    let line = line.trim_end().rsplit('\r').next().unwrap_or_default();
    let mut text = String::new();
    let mut letters = line.chars();
    while let Some(letter) = letters.next() {
        if letter == '\u{1b}' {
            if letters.next() == Some('[') {
                letters.find(|end| ('@'..='~').contains(end));
            }
        } else if !letter.is_control() {
            text.push(letter);
        }
    }
    text.trim()
        .trim_start_matches("==> ")
        .chars()
        .take(300)
        .collect()
}

async fn read_lines(output: impl AsyncRead + Unpin, mut seen: impl FnMut(String)) {
    let mut output = BufReader::new(output);
    let mut line = Vec::new();
    while matches!(output.read_until(b'\n', &mut line).await, Ok(count) if count > 0) {
        let text = plain(&String::from_utf8_lossy(&line));
        if !text.is_empty() {
            seen(text);
        }
        line.clear();
    }
}

/// Runs a script and reports each line. The error holds the last lines.
async fn run(script: &str, report: impl Fn(&str)) -> Result<(), String> {
    let mut child = shell(script)
        .env("CODEX_NON_INTERACTIVE", "1")
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|error| format!("Could not start the installer: {error}"))?;
    let stdout = child.stdout.take().ok_or("No installer output.")?;
    let stderr = child.stderr.take().ok_or("No installer output.")?;
    let last = Mutex::new(VecDeque::new());
    let seen = |line: String| {
        report(&line);
        if let Ok(mut last) = last.lock() {
            last.push_back(line);
            if last.len() > 4 {
                last.pop_front();
            }
        }
    };
    let finished = async {
        let reading = async { tokio::join!(read_lines(stdout, seen), read_lines(stderr, seen)) };
        tokio::pin!(reading);
        tokio::select! {
            _ = &mut reading => child.wait().await,
            // A helper left in the background can keep the output open.
            status = child.wait() => {
                let _ = tokio::time::timeout(Duration::from_secs(2), reading).await;
                status
            }
        }
    };
    let status = tokio::time::timeout(TIME_LIMIT, finished)
        .await
        .map_err(|_| "The installer took too long.")?
        .map_err(|error| error.to_string())?;
    if status.success() {
        return Ok(());
    }
    let last = Vec::from(last.into_inner().unwrap_or_default()).join("\n");
    Err(format!("The installer did not finish.\n{last}")
        .trim_end()
        .into())
}

#[tauri::command]
pub async fn install_cli(window: WebviewWindow, provider: Provider) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    let app = window.app_handle().clone();
    let state = app.state::<InstallState>();
    let _running = match provider {
        Provider::Codex => state.codex.lock().await,
        Provider::Claude => state.claude.lock().await,
    };
    if chat::program(provider).is_some() {
        return Ok(());
    }
    run(script(provider), |line| {
        let _ = app.emit_to("main", "asc:install", Progress { provider, line });
    })
    .await?;
    chat::program(provider)
        .map(drop)
        .ok_or_else(|| "Installed, but Asc cannot find it. Restart Asc.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_is_readable_without_a_terminal() {
        assert_eq!(plain("\u{1b}[1;32m==>\u{1b}[0m Installing\n"), "Installing");
        assert_eq!(plain("10%\r55%\r100%\r\n"), "100%");
        assert_eq!(plain("\u{1b}[2K\n"), "");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn reports_lines_and_fails_with_the_reason() {
        let lines = std::cell::RefCell::new(Vec::new());
        let report = |line: &str| lines.borrow_mut().push(line.to_owned());
        run("echo one; echo $CODEX_NON_INTERACTIVE", report)
            .await
            .unwrap();
        assert_eq!(*lines.borrow(), ["one", "1"]);
        let error = run("echo 'No space left' >&2; exit 3", |_| {}).await;
        assert_eq!(
            error.unwrap_err(),
            "The installer did not finish.\nNo space left"
        );
        // A failed download feeds an empty script to a shell that succeeds.
        assert!(run("false | sh", |_| {}).await.is_err());
    }

    #[tokio::test]
    #[ignore = "downloads both CLIs into HOME, which should be an empty folder"]
    async fn official_installers_work() {
        let print = |line: &str| println!("{line}");
        let (codex, claude) = tokio::join!(
            run(script(Provider::Codex), print),
            run(script(Provider::Claude), print),
        );
        codex.unwrap();
        claude.unwrap();
        for provider in [Provider::Codex, Provider::Claude] {
            println!("{:?}", chat::program(provider).unwrap());
        }
    }
}
