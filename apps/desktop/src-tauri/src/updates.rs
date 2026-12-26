//! Finds new versions on GitHub, downloads them and installs them after a click.
//!
//! The updater plugin installs only packages signed with the key of Asc, for the version
//! the release announces. Its public half is in `tauri.conf.json`.

use crate::{bridge, chat::RunState};
use semver::Version;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    path::PathBuf,
    sync::Mutex,
    time::{Duration, SystemTime},
};
use tauri::{
    utils::{config::BundleType, platform::bundle_type},
    AppHandle, Emitter, Manager, WebviewWindow,
};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES: &str = "https://api.github.com/repos/bazylcossac/Asc/releases?per_page=20";
/// Added to a release by asc-builds.yml.
const MANIFEST: &str = "latest.json";
const CHECK_EVERY: Duration = Duration::from_secs(4 * 60 * 60);
/// Asc often runs in the background for days, so opening its window also checks. GitHub
/// allows 60 requests an hour, which this keeps far away.
const CHECK_ON_OPEN: Duration = Duration::from_secs(10 * 60);
/// Timers stop while the computer sleeps, so the clock is read more often.
const TICK: Duration = Duration::from_secs(15 * 60);
/// After a failed check. The network is often not ready yet when Asc starts with the system.
const RETRY: [Duration; 3] = [
    Duration::from_secs(20),
    Duration::from_secs(60),
    Duration::from_secs(5 * 60),
];

#[derive(Deserialize)]
struct Asset {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    html_url: String,
    body: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    assets: Vec<Asset>,
}

/// A newer version on GitHub.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    version: String,
    notes: String,
    page_url: String,
    /// The installer for people who update by hand.
    download_url: Option<String>,
    /// Versions before 0.5.0 have no manifest and cannot be installed from here.
    #[serde(skip)]
    manifest_url: Option<String>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum State {
    #[default]
    Unknown,
    Current,
    /// GitHub answers 404 for a private repository.
    Unpublished,
    /// The user has to install this version.
    Manual,
    Downloading,
    Ready,
    Installing,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    state: State,
    checking: bool,
    release: Option<Found>,
    percent: Option<u64>,
    error: Option<String>,
}

#[derive(Default)]
pub struct Updates {
    status: Mutex<Status>,
    /// The verified package that waits for a click. The lock allows one check, download
    /// or installation at a time.
    ready: tokio::sync::Mutex<Option<(Update, Vec<u8>)>>,
    /// The windows with a message that was not sent.
    drafts: Mutex<HashSet<String>>,
    /// The user came to the window.
    opened: tokio::sync::Notify,
}

/// File name endings of the installers built by asc-builds.yml, best match first.
fn installer_endings() -> &'static [&'static str] {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("windows", "x86_64") => &["_x64-setup.exe"],
        ("macos", "aarch64") => &["_aarch64.dmg"],
        ("macos", _) => &["_x64.dmg"],
        ("linux", "x86_64") if std::env::var_os("APPIMAGE").is_some() => &["_amd64.AppImage"],
        ("linux", "x86_64") => &["_amd64.deb", "_amd64.AppImage"],
        _ => &[],
    }
}

/// This copy can be replaced in place. A .deb belongs to the package manager, and a build
/// started by Cargo has no bundle.
fn replaces_itself() -> bool {
    if cfg!(target_os = "macos") {
        std::env::current_exe().is_ok_and(|path| {
            path.parent()
                .is_some_and(|folder| folder.ends_with("Contents/MacOS"))
        })
    } else if cfg!(target_os = "linux") {
        // Another AppImage that starts Asc passes on its own APPIMAGE.
        matches!(bundle_type(), Some(BundleType::AppImage))
            && std::env::var_os("APPIMAGE").is_some()
    } else {
        cfg!(all(windows, not(debug_assertions)))
    }
}

// Releases up to 0.5.0 are prereleases, which GitHub's /releases/latest skips.
fn newest(releases: Vec<Release>, current: &Version, endings: &[&str]) -> Option<Found> {
    let (version, release) = releases
        .into_iter()
        .filter(|release| !release.draft)
        .filter_map(|release| {
            let version = Version::parse(release.tag_name.trim_start_matches('v')).ok()?;
            (version > *current).then_some((version, release))
        })
        .max_by(|(left, _), (right, _)| left.cmp(right))?;
    let url = |fits: &dyn Fn(&str) -> bool| {
        let asset = release.assets.iter().find(|asset| fits(&asset.name))?;
        Some(asset.browser_download_url.clone())
    };
    Some(Found {
        version: version.to_string(),
        download_url: endings
            .iter()
            .find_map(|ending| url(&|name| name.ends_with(ending))),
        manifest_url: url(&|name| name == MANIFEST),
        notes: release.body.unwrap_or_default(),
        page_url: release.html_url,
    })
}

/// Returns nothing when GitHub shows no releases at all.
async fn releases(url: &str) -> Result<Option<Vec<Release>>, String> {
    let response = reqwest::Client::builder()
        .user_agent("asc-desktop")
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|error| error.to_string())?
        .get(url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|_| "Could not reach GitHub. Check your connection and try again.")?;
    match response.status().as_u16() {
        200 => {}
        404 => return Ok(None),
        403 | 429 => return Err("GitHub is limiting requests. Try again in an hour.".into()),
        code => {
            return Err(format!(
                "GitHub returned an error ({code}). Try again later."
            ))
        }
    }
    let releases = response
        .json()
        .await
        .map_err(|_| "GitHub returned an unexpected response.")?;
    Ok(Some(releases))
}

fn releases_url() -> String {
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("ASC_RELEASES_URL") {
        return url;
    }
    RELEASES.into()
}

fn change(app: &AppHandle, edit: impl FnOnce(&mut Status)) {
    if let Ok(mut status) = app.state::<Updates>().status.lock() {
        edit(&mut status);
        let _ = app.emit("asc:update", status.clone());
    }
}

/// Looks for a new version and downloads it. Returns false when it should be tried again soon.
async fn refresh(app: &AppHandle) -> bool {
    let updates = app.state::<Updates>();
    let Ok(mut ready) = updates.ready.try_lock() else {
        return true;
    };
    change(app, |status| {
        status.checking = true;
        status.error = None;
    });
    let current = &app.package_info().version;
    let found = releases(&releases_url())
        .await
        .map(|releases| releases.map(|releases| newest(releases, current, installer_endings())));
    let release = match found {
        Err(error) => {
            // A version that is ready stays ready.
            change(app, |status| {
                status.checking = false;
                status.error = Some(error);
            });
            return false;
        }
        Ok(None | Some(None)) => {
            *ready = None;
            let unpublished = matches!(found, Ok(None));
            change(app, |status| {
                *status = Status {
                    state: if unpublished {
                        State::Unpublished
                    } else {
                        State::Current
                    },
                    ..Default::default()
                };
            });
            return true;
        }
        Ok(Some(Some(release))) => release,
    };
    if matches!(&*ready, Some((update, _)) if update.version == release.version) {
        change(app, |status| status.checking = false);
        return true;
    }
    *ready = None;
    let manifest = release.manifest_url.clone().filter(|_| replaces_itself());
    change(app, |status| {
        *status = Status {
            state: match manifest {
                Some(_) => State::Downloading,
                None => State::Manual,
            },
            release: Some(release),
            ..Default::default()
        };
    });
    let Some(manifest) = manifest else {
        return true;
    };
    match download(app, &manifest).await {
        Ok(package) => {
            *ready = Some(package);
            change(app, |status| {
                status.state = State::Ready;
                status.percent = None;
            });
            true
        }
        Err(error) => {
            eprintln!("Asc could not download the update: {error}");
            let error = error.downcast_ref();
            let forged = error.is_some_and(is_forged);
            change(app, |status| {
                status.state = State::Manual;
                status.percent = None;
                if forged {
                    // The installer beside such a package cannot be trusted either.
                    if let Some(release) = &mut status.release {
                        release.download_url = None;
                    }
                }
                status.error = Some(if forged {
                    "The downloaded update was not signed by Asc, so it was not installed.".into()
                } else {
                    "Could not download the update. Check again or use the installer.".into()
                });
            });
            // A lost connection comes back. A refused package stays refused.
            !matches!(error, Some(tauri_plugin_updater::Error::Reqwest(_)))
        }
    }
}

fn is_forged(error: &tauri_plugin_updater::Error) -> bool {
    use tauri_plugin_updater::Error;
    matches!(
        error,
        Error::Minisign(_)
            | Error::Base64(_)
            | Error::SignatureUtf8(_)
            | Error::MissingSignedVersion
            | Error::SignedVersionMismatch { .. }
    )
}

/// The plugin refuses a package with a wrong signature or for another version.
async fn download(
    app: &AppHandle,
    manifest: &str,
) -> Result<(Update, Vec<u8>), Box<dyn std::error::Error + Send + Sync>> {
    let update = app
        .updater_builder()
        .endpoints(vec![manifest.parse()?])?
        .timeout(Duration::from_secs(15))
        // A download may take long, but it must not stand still.
        .configure_client(|client| {
            client
                .connect_timeout(Duration::from_secs(15))
                .read_timeout(Duration::from_secs(60))
        })
        .build()?
        .check()
        .await?
        .ok_or("the release does not contain a newer version")?;
    let (mut received, mut shown) = (0, 0);
    let package = update
        .download(
            |chunk, total| {
                received += chunk as u64;
                let percent = total.map_or(0, |total| received * 100 / total.max(1));
                if percent > shown {
                    shown = percent;
                    change(app, |status| status.percent = Some(percent));
                }
            },
            || {},
        )
        .await?;
    Ok((update, package))
}

/// Left behind for the new version, which should open the window the user clicked in.
fn marker() -> std::io::Result<PathBuf> {
    Ok(bridge::data_dir()?.join("updating"))
}

/// True for the first start after an update.
pub fn just_installed() -> bool {
    marker().and_then(fs::remove_file).is_ok()
}

/// Checks now and from now on in the background. Asc opens without waiting for GitHub.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let updates = app.state::<Updates>();
        let mut checked: Option<SystemTime> = None;
        let mut failures = 0;
        let mut limit = CHECK_EVERY;
        loop {
            let fresh = checked
                .and_then(|time| time.elapsed().ok())
                .is_some_and(|age| age < limit);
            if !fresh {
                if refresh(&app).await {
                    checked = Some(SystemTime::now());
                    failures = 0;
                } else {
                    checked = None;
                    failures += 1;
                }
            }
            limit = tokio::select! {
                () = tokio::time::sleep(pause(failures)) => CHECK_EVERY,
                () = updates.opened.notified() => CHECK_ON_OPEN,
            };
        }
    });
}

fn pause(failures: usize) -> Duration {
    match failures {
        0 => TICK,
        _ => RETRY.get(failures - 1).copied().unwrap_or(TICK),
    }
}

/// The user opened the window or came back to it. A check that is already running is enough.
pub fn opened(app: &AppHandle) {
    app.state::<Updates>().opened.notify_waiters();
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Chat window required.".into())
    }
}

#[tauri::command]
pub fn update_status(window: WebviewWindow) -> Result<Status, String> {
    require_main(&window)?;
    let updates = window.state::<Updates>();
    let status = updates.status.lock().map_err(|error| error.to_string())?;
    Ok(status.clone())
}

/// The result arrives as `asc:update`.
#[tauri::command]
pub async fn check_update(window: WebviewWindow) -> Result<(), String> {
    require_main(&window)?;
    refresh(window.app_handle()).await;
    Ok(())
}

/// Every chat reports whether it holds a message that a restart would lose.
#[tauri::command]
pub fn note_draft(window: WebviewWindow, unsent: bool) -> Result<(), String> {
    crate::chat::require_chat(&window)?;
    let updates = window.state::<Updates>();
    let mut drafts = updates.drafts.lock().map_err(|error| error.to_string())?;
    if unsent {
        drafts.insert(window.label().into());
    } else {
        drafts.remove(window.label());
    }
    Ok(())
}

pub fn forget_draft(app: &AppHandle, label: &str) {
    if let Ok(mut drafts) = app.state::<Updates>().drafts.lock() {
        drafts.remove(label);
    }
}

/// Installs the downloaded version and restarts. Returns false when that would lose a
/// message and the user has to agree first.
#[tauri::command]
pub async fn install_update(window: WebviewWindow, discard: bool) -> Result<bool, String> {
    require_main(&window)?;
    let app = window.app_handle();
    let updates = app.state::<Updates>();
    let busy = "Asc is checking for updates. Try again in a moment.";
    let mut ready = updates.ready.try_lock().map_err(|_| busy)?;
    if ready.is_none() {
        return Err("The update is not ready yet.".into());
    }
    if !discard && updates.drafts.lock().is_ok_and(|drafts| !drafts.is_empty()) {
        return Ok(false);
    }
    // From here on no window and no browser can start a reply.
    let run = app.state::<RunState>();
    run.close()?;
    change(app, |status| {
        status.state = State::Installing;
        status.error = None;
    });
    let _ = marker().and_then(|marker| fs::write(marker, ""));
    let (update, package) = ready.take().ok_or("The update is not ready yet.")?;
    // On Windows this starts the installer and ends Asc.
    let (result, package) = tauri::async_runtime::spawn_blocking(move || {
        let result = update.install(&package).map_err(|error| error.to_string());
        (result, Some((update, package)))
    })
    .await
    .unwrap_or_else(|error| (Err(error.to_string()), None));
    if let Err(error) = result {
        eprintln!("Asc could not install the update: {error}");
        let _ = marker().and_then(fs::remove_file);
        let error = format!("Could not install the update: {error}");
        change(app, |status| {
            status.state = match package {
                Some(_) => State::Ready,
                None => State::Manual,
            };
            status.error = Some(error.clone());
        });
        *ready = package;
        run.open();
        return Err(error);
    }
    app.request_restart();
    Ok(true)
}

/// Opens a link from a reply or a release in the default browser.
#[tauri::command]
pub fn open_link(window: WebviewWindow, url: String) -> Result<(), String> {
    crate::chat::require_chat(&window)?;
    if !is_web_link(&url) {
        return Err("Asc only opens web links.".into());
    }
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|error| error.to_string())
}

fn is_web_link(url: &str) -> bool {
    tauri::Url::parse(url).is_ok_and(|url| matches!(url.scheme(), "https" | "http"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn releases() -> Vec<Release> {
        let asset = |name: &str| json!({"name": name, "browser_download_url": format!("https://github.com/{name}")});
        serde_json::from_value(json!([
            {"tag_name":"v0.9.0","html_url":"draft","body":null,"draft":true},
            {"tag_name":"v0.2.0","html_url":"old","body":"Old"},
            {"tag_name":"v0.10.0","html_url":"page","body":"Notes","prerelease":true,"assets":[
                asset("asc-extension-local.zip"), asset("Asc.Desktop_0.10.0_x64.dmg"),
                asset("Asc.Desktop_0.10.0_x64-setup.exe"), asset("latest.json")
            ]},
            {"tag_name":"nightly","html_url":"other","body":null}
        ]))
        .unwrap()
    }

    #[test]
    fn finds_the_highest_published_version_and_its_installer() {
        let current = Version::new(0, 1, 0);
        assert_eq!(
            newest(releases(), &current, &["_x64-setup.exe"]),
            Some(Found {
                version: "0.10.0".into(),
                notes: "Notes".into(),
                page_url: "page".into(),
                download_url: Some("https://github.com/Asc.Desktop_0.10.0_x64-setup.exe".into()),
                manifest_url: Some("https://github.com/latest.json".into()),
            })
        );
        let other = newest(releases(), &current, &["_aarch64.dmg"]).unwrap();
        assert_eq!(other.download_url, None);
        assert_eq!(newest(releases(), &Version::new(0, 10, 0), &[]), None);
    }

    #[test]
    fn a_release_without_a_manifest_is_installed_by_hand() {
        let mut releases = releases();
        releases.retain(|release| release.tag_name == "v0.2.0");
        let found = newest(releases, &Version::new(0, 1, 0), &[]).unwrap();
        assert_eq!(
            (found.version.as_str(), found.manifest_url),
            ("0.2.0", None)
        );
    }

    #[test]
    fn a_failed_check_is_repeated_soon_and_then_less_often() {
        assert_eq!(pause(0), TICK);
        let pauses: Vec<_> = (1..=5).map(pause).collect();
        assert_eq!(pauses[..3], RETRY);
        assert!(pauses.is_sorted());
        assert_eq!(pauses[4], TICK);
    }

    #[test]
    fn a_build_without_a_bundle_never_replaces_its_folder() {
        assert!(!replaces_itself());
    }

    #[test]
    fn opens_only_web_links() {
        assert!(is_web_link("https://github.com/bazylcossac/Asc"));
        for url in [
            "file:///C:/Windows/System32/calc.exe",
            "ms-settings:",
            "C:\\a.exe",
            "javascript:alert(1)",
        ] {
            assert!(!is_web_link(url), "{url}");
        }
    }
}
