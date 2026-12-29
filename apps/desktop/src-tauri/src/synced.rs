//! Settings that follow the Asc account: default models, theme, suggestions, favorites and
//! where new chats open.
//!
//! This is their one copy on the computer. The window, the dashboard and questions from the
//! browser extension all use it, also without an account. `account.rs` exchanges it with the
//! server. The last change of each setting wins. Shortcuts and the like stay on the computer.

use crate::{
    account, app_icon, custom_themes,
    store::{NextCapture, Provider, Settings, Store},
    suggestions,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, Manager};

pub type Values = BTreeMap<String, Value>;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Synced {
    values: Values,
    /// Changed here, and not yet in the account.
    pending: BTreeSet<String>,
}

/// A place that the user chose for a chat.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Place {
    /// 0 is the main screen. The others follow from left to right.
    pub screen: usize,
    /// The share of the free space on the left of the chat and above it, from 0 to 1.
    pub x: f64,
    pub y: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Places {
    automatic: bool,
    spots: Vec<Place>,
}

impl Places {
    fn read(value: &Value) -> Option<Self> {
        let places: Self = serde_json::from_value(value.clone()).ok()?;
        let fits = |spot: &Place| {
            spot.screen < 16 && (0. ..=1.).contains(&spot.x) && (0. ..=1.).contains(&spot.y)
        };
        ((1..=5).contains(&places.spots.len()) && places.spots.iter().all(fits)).then_some(places)
    }
}

fn name(value: &Value, length: usize) -> bool {
    value
        .as_str()
        .is_some_and(|text| !text.is_empty() && text.len() <= length)
}

/// The same list as `parseAccountSettings` in `packages/contracts`.
fn valid(key: &str, value: &Value) -> bool {
    match key {
        "model:codex" | "model:claude" => {
            value.is_null()
                || value.as_object().is_some_and(|choice| {
                    choice.len() == 2
                        && name(&value["model"], 120)
                        && choice
                            .get("effort")
                            .is_some_and(|effort| effort.is_null() || name(effort, 40))
                })
        }
        "theme" => name(value, 40),
        "suggestions" => value.is_boolean(),
        "favorites" => value
            .as_array()
            .is_some_and(|list| list.len() <= 50 && list.iter().all(|item| name(item, 140))),
        "nextCapture" => NextCapture::deserialize(value).is_ok(),
        "places" => Places::read(value).is_some(),
        _ => false,
    }
}

impl Synced {
    /// `adopted` values come from an older version of the app. The account's win over them.
    fn change(&mut self, values: Values, adopted: bool) -> Result<(), String> {
        if !values.iter().all(|(key, value)| valid(key, value)) {
            return Err("Asc cannot save this setting.".into());
        }
        if adopted {
            for (key, value) in values {
                self.values.entry(key).or_insert(value);
            }
        } else {
            self.pending.extend(values.keys().cloned());
            self.values.extend(values);
        }
        Ok(())
    }

    /// What the account has to learn: changes made here, and settings it never had.
    pub fn outgoing(&self, account: &Values) -> Values {
        let new = |key: &String| self.pending.contains(key) || !account.contains_key(key);
        let values = self.values.iter().filter(|(key, _)| new(key));
        values
            .map(|(key, value)| (key.clone(), value.clone()))
            .collect()
    }

    /// Takes the account's settings over after it received `sent`.
    pub fn merge(&mut self, account: Values, sent: &Values) {
        // The user can change a setting again while the earlier value is on its way.
        self.pending
            .retain(|key| sent.get(key) != self.values.get(key));
        for (key, value) in account {
            // A newer version of Asc can keep settings that this one does not know.
            if !self.pending.contains(&key) && valid(&key, &value) {
                self.values.insert(key, value);
            }
        }
    }

    /// The changes belong to the account that was signed in.
    pub fn forget_changes(&mut self) {
        self.pending.clear();
    }

    /// The model and effort that every new thread of this provider starts with.
    pub fn default_model(&self, provider: Provider) -> Option<(String, Option<String>)> {
        let choice = self.values.get(match provider {
            Provider::Codex => "model:codex",
            Provider::Claude => "model:claude",
        })?;
        let effort = choice["effort"].as_str().map(str::to_owned);
        Some((choice["model"].as_str()?.to_owned(), effort))
    }

    pub fn theme(&self) -> Option<&str> {
        self.values.get("theme")?.as_str()
    }

    /// Suggested questions are on until the user turns them off.
    pub fn suggesting(&self) -> bool {
        self.values.get("suggestions") != Some(&Value::Bool(false))
    }

    /// What a new screenshot does while a chat is open, once the user chose it.
    pub fn next_capture(&self) -> Option<NextCapture> {
        NextCapture::deserialize(self.values.get("nextCapture")?).ok()
    }

    fn saved_places(&self) -> Option<Places> {
        self.values.get("places").and_then(Places::read)
    }

    /// Where new chats open. Empty when Asc picks the place itself.
    pub fn places(&self) -> Vec<Place> {
        self.saved_places()
            .filter(|places| !places.automatic)
            .map(|places| places.spots)
            .unwrap_or_default()
    }

    /// The places to change in the settings, also while Asc picks the place itself.
    pub fn spots(&self) -> Vec<Place> {
        self.saved_places()
            .map(|places| places.spots)
            .unwrap_or_default()
    }
}

/// Runs in a new window before its page, which reads the look from localStorage. So the first
/// paint already has the theme and the picture that the user chose, and nothing changes later.
pub fn first_look(settings: &Settings) -> String {
    let mut look = serde_json::json!({ "lastIcon": settings.app_icon });
    if let Some(theme) = settings.synced.theme() {
        look["theme"] = theme.into();
    }
    format!("for (const [key, value] of Object.entries({look})) localStorage.setItem(key, value);")
}

/// Saves a change of these settings and shows it in every window and open dashboard.
pub fn update(app: &AppHandle, change: impl FnOnce(&mut Synced)) -> Result<Synced, String> {
    let (before, after) = replace(app, change)?;
    // A custom theme lies over this one and has its own icon.
    if before.theme() != after.theme() && custom_themes::active(app).is_none() {
        if let Err(error) = app_icon::follow_theme(app) {
            eprintln!("The app icon does not match the theme: {error}");
        }
    }
    Ok(after)
}

/// Returns the settings before and after the change.
fn replace(app: &AppHandle, change: impl FnOnce(&mut Synced)) -> Result<(Synced, Synced), String> {
    // A window and the account can change different settings at the same moment.
    static CHANGING: Mutex<()> = Mutex::new(());
    let _changing = CHANGING.lock().map_err(|error| error.to_string())?;
    let store = app.state::<Store>();
    let before = store.settings()?.synced;
    let mut after = before.clone();
    change(&mut after);
    // Every save writes the whole history.
    if after != before {
        store.update(|data| {
            data.settings.synced = after.clone();
            Ok(())
        })?;
    }
    if after.values != before.values {
        let _ = app.emit("asc:settings", &after.values);
    }
    if before.suggesting() && !after.suggesting() {
        suggestions::turn_off(app);
    }
    Ok((before, after))
}

pub fn save(app: &AppHandle, values: Values, adopted: bool) -> Result<Synced, String> {
    let mut result = Ok(());
    let change = |synced: &mut Synced| result = synced.change(values, adopted);
    let saved = if adopted {
        // The page had this theme before, so the user's icon stays.
        replace(app, change)?.1
    } else {
        update(app, change)?
    };
    result?;
    account::sync(app);
    Ok(saved)
}

#[tauri::command(async)]
pub fn save_settings(app: AppHandle, values: Values, adopted: bool) -> Result<Synced, String> {
    save(&app, values, adopted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_icon::AppIcon;
    use serde_json::json;

    fn values(value: Value) -> Values {
        serde_json::from_value(value).unwrap()
    }

    fn saved(value: Value) -> Synced {
        let mut synced = Synced::default();
        synced.change(values(value), false).unwrap();
        synced
    }

    #[test]
    fn the_last_change_of_each_setting_wins() {
        let model = json!({"model": "gpt-6.1-sol", "effort": "high"});
        let mut here = saved(json!({"theme": "light"}));
        let account = values(json!({"theme": "dark", "model:codex": model}));
        let sent = here.outgoing(&account);
        assert_eq!(sent, values(json!({"theme": "light"})));
        here.merge(
            values(json!({"theme": "light", "model:codex": model})),
            &sent,
        );
        assert!(here.pending.is_empty());
        assert_eq!(
            here.default_model(Provider::Codex),
            Some(("gpt-6.1-sol".into(), Some("high".into())))
        );
        // Another computer changes both, and this one follows.
        let later = values(json!({"theme": "sakura", "model:codex": null}));
        assert!(here.outgoing(&later).is_empty());
        here.merge(later, &Values::new());
        assert_eq!(here.values["theme"], "sakura");
        assert_eq!(here.default_model(Provider::Codex), None);
    }

    #[test]
    fn a_change_during_the_exchange_is_kept_for_the_next_one() {
        let mut here = saved(json!({"theme": "light"}));
        let sent = here.outgoing(&Values::new());
        here.change(values(json!({"theme": "aurora"})), false)
            .unwrap();
        here.merge(sent.clone(), &sent);
        assert_eq!(here.values["theme"], "aurora");
        assert_eq!(here.outgoing(&sent), values(json!({"theme": "aurora"})));
    }

    #[test]
    fn values_of_an_older_version_fill_only_what_the_account_lacks() {
        let mut here = Synced::default();
        let old = json!({"theme": "light", "suggestions": false});
        here.change(values(old), true).unwrap();
        let account = values(json!({"theme": "dark"}));
        assert_eq!(
            here.outgoing(&account),
            values(json!({"suggestions": false}))
        );
    }

    #[test]
    fn chosen_places_count_only_while_they_are_on() {
        let spots = json!([{"screen": 1, "x": 0, "y": 0.5}]);
        let chosen =
            |automatic| saved(json!({"places": {"automatic": automatic, "spots": spots}})).places();
        let place = Place {
            screen: 1,
            x: 0.,
            y: 0.5,
        };
        assert_eq!(chosen(false), [place]);
        assert_eq!(
            saved(json!({"places": {"automatic": true, "spots": spots}})).spots(),
            [place]
        );
        assert!(chosen(true).is_empty() && Synced::default().places().is_empty());
        assert_eq!(Synced::default().next_capture(), None);
        assert!(Synced::default().suggesting());
        assert!(!saved(json!({"suggestions": false})).suggesting());
        assert_eq!(
            saved(json!({"nextCapture": "window"})).next_capture(),
            Some(NextCapture::Window)
        );
    }

    #[test]
    fn a_window_starts_with_the_saved_look() {
        let mut settings = Settings::default();
        settings.app_icon = AppIcon::Sakura;
        let start = |settings: &Settings| {
            let script = first_look(settings);
            let (_, rest) = script.split_once("entries(").unwrap();
            serde_json::from_str::<Value>(rest.split_once("))").unwrap().0).unwrap()
        };
        // Without a choice, the page keeps the theme that it has.
        assert_eq!(start(&settings), json!({"lastIcon": "sakura"}));
        settings.synced = saved(json!({"theme": "light"}));
        assert_eq!(
            start(&settings),
            json!({"lastIcon": "sakura", "theme": "light"})
        );
    }

    #[test]
    fn unknown_or_damaged_settings_are_refused() {
        for wrong in [
            json!({"shortcut": "CommandOrControl+9"}),
            json!({"model:codex": {"model": "x"}}),
            json!({"model:codex": {"model": "x", "effort": null, "more": 1}}),
            json!({"suggestions": "off"}),
            json!({"favorites": vec!["x"; 51]}),
            json!({"nextCapture": "close"}),
            json!({"places": {"automatic": false, "spots": []}}),
            json!({"places": {"automatic": false, "spots": [{"screen": 0, "x": 1.1, "y": 0}]}}),
            json!({"places": {"automatic": false, "spots": [{"screen": 0, "x": 1}]}}),
        ] {
            assert!(Synced::default().change(values(wrong), false).is_err());
        }
        let mut here = Synced::default();
        here.merge(
            values(json!({"from the future": 1, "theme": 5})),
            &Values::new(),
        );
        assert!(here.values.is_empty());
    }
}
