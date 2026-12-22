use semver::Version;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::WebviewWindow;

const RELEASES: &str = "https://api.github.com/repos/bazylcossac/Asc/releases?per_page=20";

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

#[derive(Debug, PartialEq, Serialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Update {
    Current,
    /// GitHub answers 404 for a private repository.
    Unpublished,
    Available {
        version: String,
        notes: String,
        page_url: String,
        download_url: Option<String>,
    },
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

// The workflow publishes prereleases, which GitHub's /releases/latest skips.
fn newest(releases: Vec<Release>, current: &Version, endings: &[&str]) -> Update {
    let newest = releases
        .into_iter()
        .filter(|release| !release.draft)
        .filter_map(|release| {
            let version = Version::parse(release.tag_name.trim_start_matches('v')).ok()?;
            (version > *current).then_some((version, release))
        })
        .max_by(|(left, _), (right, _)| left.cmp(right));
    let Some((version, release)) = newest else {
        return Update::Current;
    };
    let download_url = endings.iter().find_map(|ending| {
        release
            .assets
            .iter()
            .find(|asset| asset.name.ends_with(ending))
            .map(|asset| asset.browser_download_url.clone())
    });
    Update::Available {
        version: version.to_string(),
        notes: release.body.unwrap_or_default(),
        page_url: release.html_url,
        download_url,
    }
}

async fn check(url: &str, current: &str) -> Result<Update, String> {
    let current = Version::parse(current).map_err(|error| error.to_string())?;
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
        404 => return Ok(Update::Unpublished),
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
    Ok(newest(releases, &current, installer_endings()))
}

#[tauri::command]
pub async fn check_update(window: WebviewWindow) -> Result<Update, String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("ASC_RELEASES_URL") {
        return check(&url, env!("CARGO_PKG_VERSION")).await;
    }
    check(RELEASES, env!("CARGO_PKG_VERSION")).await
}

/// Opens a link from a reply or a release in the default browser.
#[tauri::command]
pub fn open_link(window: WebviewWindow, url: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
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
                asset("Asc.Desktop_0.10.0_x64-setup.exe")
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
            Update::Available {
                version: "0.10.0".into(),
                notes: "Notes".into(),
                page_url: "page".into(),
                download_url: Some("https://github.com/Asc.Desktop_0.10.0_x64-setup.exe".into()),
            }
        );
        assert!(matches!(
            newest(releases(), &current, &["_aarch64.dmg"]),
            Update::Available {
                download_url: None,
                ..
            }
        ));
        assert_eq!(
            newest(releases(), &Version::new(0, 10, 0), &[]),
            Update::Current
        );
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
