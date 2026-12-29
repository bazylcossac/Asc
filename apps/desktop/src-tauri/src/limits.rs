//! Threads whose last reply ended because the plan of the provider had nothing left.
//!
//! Asc remembers which limit it was and when it resets. When the user asks for it, Asc goes on
//! with the thread at that time, once. The thread waits here and not in a page, so it works
//! without a window and after a restart. Times are seconds since 1970, as the providers give
//! them, so a new time zone or a sleeping computer changes nothing.
//!
//! The lock of `Queues` comes before the one here, and the one of `Store` after it.

use crate::{
    chat::{self, RunState},
    overlay::Overlay,
    queue::{Outgoing, Queues},
    store::{now, Conversation, Provider, Store},
    usage::Limit,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{BTreeMap, HashMap},
    fs,
    io::Write,
    path::PathBuf,
    sync::{Mutex, MutexGuard, PoisonError},
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use uuid::Uuid;

/// A file of its own, like the queue. Older versions leave it alone.
const FILE: &str = "limits.json";
/// The clock of the provider can be a little behind this one.
const MARGIN: u64 = 60;
/// A later reset is a mistake. The longest known window is a month.
const LONGEST: u64 = 40 * 24 * 60 * 60;
/// Work that waited longer than this after the reset needs the user again.
const TOO_LATE: u64 = 24 * 60 * 60;
/// Pauses between tries when the provider does not say when the limit resets.
const PAUSES: [u64; 3] = [2 * 60, 10 * 60, 30 * 60];
/// How often Asc sends for one choice of the user.
const MAX_SENDS: usize = 5;
/// One thread starts at each check, so the others wait their turn.
const CHECK_EVERY: Duration = Duration::from_secs(20);

pub const USED_UP: &str = "The usage limit is used up.";

/// A limit that ended a reply.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Reached {
    /// Its name as in `usage::Limit`.
    pub limit: Option<String>,
    pub resets_at: Option<u64>,
}

/// Reads the time of a reset: Unix seconds, or ISO 8601 from Claude Code.
fn seconds(time: &Value) -> Option<u64> {
    if let Some(text) = time.as_str() {
        return iso_seconds(text);
    }
    time.as_u64().filter(|time| *time > 0)
}

/// "2026-12-23T01:50:00.5+00:00"
fn iso_seconds(text: &str) -> Option<u64> {
    let number = |range: std::ops::Range<usize>| text.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13)?, number(14..16)?, number(17..19)?);
    let zone = text.get(19..)?.trim_start_matches('.');
    let zone = zone.trim_start_matches(|letter: char| letter.is_ascii_digit());
    let offset = match zone {
        "Z" | "z" => 0,
        _ => {
            let (hours, minutes) = zone.get(1..)?.split_once(':')?;
            let offset = hours.parse::<i64>().ok()? * 3600 + minutes.parse::<i64>().ok()? * 60;
            match zone.as_bytes()[0] {
                b'+' => offset,
                b'-' => -offset,
                _ => return None,
            }
        }
    };
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    // Years start in March here, so the leap day is the last one.
    let (year, month) = match month > 2 {
        true => (year, month - 3),
        false => (year - 1, month + 9),
    };
    let days = year * 365 + year / 4 - year / 100 + year / 400 + (month * 153 + 2) / 5 + day - 1;
    let time = (days - 719_468) * 86_400 + hour * 3600 + minute * 60 + second - offset;
    u64::try_from(time).ok()
}

/// "Weekly · Opus" is only for Opus.
fn model_of(label: &str) -> Option<&str> {
    label.split_once(" · ").map(|(_, model)| model)
}

fn is_for(limited: &str, models: &[&str]) -> bool {
    let plain = |name: &str| {
        let letters = name.chars().filter(|letter| letter.is_ascii_alphanumeric());
        letters.collect::<String>().to_lowercase()
    };
    let limited = plain(limited);
    !limited.is_empty() && models.iter().any(|model| plain(model).contains(&limited))
}

/// The used up limit that keeps the model waiting the longest. `ui/resets.js` does the same.
fn longest(provider: Provider, limits: &[Limit], models: &[&str], now: u64) -> Option<Reached> {
    let own = |limit: &Limit| model_of(&limit.label).map(|model| is_for(model, models));
    // A Codex model with a limit of its own does not use the general one.
    let apart = provider == Provider::Codex && limits.iter().any(|limit| own(limit) == Some(true));
    let blocks = |limit: &&Limit| {
        limit.used_percent >= 100. && own(limit).unwrap_or(!apart)
            // This window has already started again.
            && seconds(&limit.resets_at).is_none_or(|time| time > now)
    };
    let found = limits.iter().filter(blocks).map(|limit| Reached {
        limit: Some(limit.label.clone()),
        resets_at: seconds(&limit.resets_at),
    });
    found.max_by_key(|reached| reached.resets_at)
}

/// Whether the error of a Codex turn can be about a limit. See `CodexErrorInfo` in the schema
/// that `codex app-server generate-json-schema` writes.
pub fn may_be_codex(error: &Value) -> bool {
    let info = &error["codexErrorInfo"];
    info == "usageLimitExceeded"
        || info == "rateLimitExceeded"
        || info["responseTooManyFailedAttempts"]["httpStatusCode"] == 429
}

/// The limit behind the error of a Codex turn. `limits` is what Codex says right after it.
pub fn from_codex(error: &Value, limits: &[Limit], model: &str, now: u64) -> Option<Reached> {
    let found = longest(Provider::Codex, limits, &[model], now);
    // Too many requests in a short time look alike, so those need a limit that is used up.
    let certain = error["codexErrorInfo"] == "usageLimitExceeded";
    found.or_else(|| certain.then(Reached::default))
}

/// Follows what Claude Code says about limits during a reply. See `SDKRateLimitInfo` in the
/// types of the Claude Agent SDK.
#[derive(Default)]
pub struct Watch(BTreeMap<String, Option<u64>>);

fn claude_label(kind: &str) -> Option<String> {
    let label = match kind {
        "five_hour" => "5 hours",
        "seven_day" | "seven_day_overage_included" => "Weekly",
        "seven_day_opus" => "Weekly · Opus",
        "seven_day_sonnet" => "Weekly · Sonnet",
        _ => return None,
    };
    Some(label.into())
}

/// Paid use that is turned off does not come back with time.
fn is_paid_only(info: &Value) -> bool {
    let reason = info["overageDisabledReason"].as_str().unwrap_or_default();
    info["errorCode"] == "credits_required"
        || (info["rateLimitType"] == "overage"
            && (matches!(reason, "overage_not_provisioned" | "no_limits_configured")
                || reason.ends_with("_disabled")
                || reason.ends_with("_zero_credit_limit")))
}

impl Watch {
    pub fn note(&mut self, message: &Value) {
        let info = match message["type"].as_str() {
            Some("rate_limit_event") => &message["rate_limit_info"],
            Some("assistant") if message["parent_tool_use_id"].is_null() => {
                if message["error"].is_null() {
                    // The model answers again.
                    self.0.clear();
                }
                &message["api_error_params"]["rate_limit_info"]
            }
            _ => return,
        };
        let Some(status) = info["status"].as_str() else {
            return;
        };
        let kind = text(&info["rateLimitType"]);
        let paid = info["overageStatus"]
            .as_str()
            .is_some_and(|status| status.starts_with("allowed"))
            || info["isUsingOverage"] == true
            || info["overageInUse"] == true;
        if status != "rejected" || paid {
            self.0.remove(&kind);
        } else if !is_paid_only(info) {
            self.0.insert(kind, seconds(&info["resetsAt"]));
        }
    }

    /// Whether the result of a failed reply can be about a limit.
    pub fn may_be(&self, result: &Value) -> bool {
        result["api_error"] != "model_requires_usage_credits"
            && (!self.0.is_empty() || result["api_error_status"] == 429)
    }

    /// The limit that ended the reply. `limits` is what Claude Code says right after it, and a
    /// longer one there counts too.
    pub fn reached(&self, limits: &[Limit], models: &[&str], now: u64) -> Option<Reached> {
        let rejected = self.0.iter().map(|(kind, resets_at)| Reached {
            limit: claude_label(kind),
            resets_at: resets_at.filter(|time| *time > now),
        });
        rejected
            .chain(longest(Provider::Claude, limits, models, now))
            .max_by_key(|reached| reached.resets_at)
    }
}

/// A setting of the user can make Claude Code wait for the reset by itself. The reply would run
/// into its time limit, so Asc ends it and waits instead.
pub fn waits_in_claude(message: &Value) -> Option<Reached> {
    let limit = &message["usage_limit"];
    let waits = message["subtype"] == "api_retry" && limit.is_object();
    waits.then(|| Reached {
        limit: claude_label(&text(&limit["rate_limit_type"])),
        resets_at: seconds(&limit["resets_at"]),
    })
}

fn text(value: &Value) -> String {
    crate::usage::text(value)
}

/// The choice of the user to go on with a thread.
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Plan {
    at: u64,
    /// How many times Asc has already sent for this choice.
    sends: usize,
    /// How many of them came back without a time of the next reset.
    blind: usize,
}

impl Plan {
    /// The next try after the limit was still used up.
    fn again(self, resets_at: Option<u64>, now: u64) -> Option<Self> {
        if self.sends >= MAX_SENDS {
            return None;
        }
        Some(match resets_at {
            Some(time) => Self {
                at: time + MARGIN,
                ..self
            },
            None => Self {
                at: now + PAUSES.get(self.blind)?,
                blind: self.blind + 1,
                ..self
            },
        })
    }
}

/// The last reply of a thread ended because of a limit.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
struct Stopped {
    thread: Uuid,
    /// The question of that reply. With a newer one in the thread all this is over.
    question: Uuid,
    #[serde(default)]
    limit: Option<String>,
    #[serde(default)]
    resets_at: Option<u64>,
    #[serde(default)]
    plan: Option<Plan>,
    /// Asc tried as often as it may.
    #[serde(default)]
    gave_up: bool,
}

/// As the pages see it.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    limit: Option<String>,
    resets_at: Option<u64>,
    /// When Asc goes on with the thread.
    continues_at: Option<u64>,
    gave_up: bool,
}

type Threads = HashMap<Uuid, Stopped>;

#[derive(Default)]
struct State {
    threads: Threads,
    /// The plans behind the replies that run now.
    trying: HashMap<Uuid, Plan>,
}

pub struct Limits {
    path: PathBuf,
    state: Mutex<State>,
}

/// The question of the last reply, when that reply failed.
fn failed_question(thread: &Conversation) -> Option<Uuid> {
    let last = thread.messages.last()?;
    let mut messages = thread.messages.iter().rev();
    let question = messages.find(|message| message.role == "user")?;
    question.id.filter(|_| last.failed)
}

fn read_thread<T>(
    store: &Store,
    thread: Uuid,
    read: impl FnOnce(&Conversation) -> Option<T>,
) -> Option<T> {
    let found = store.view(|data| {
        let mut threads = data.conversations.iter();
        threads.find(|item| item.id == thread).and_then(read)
    });
    found.ok().flatten()
}

/// What goes on with a thread. A question that got nothing back is sent again. After a part of
/// a reply the model may have changed something on the computer, so it only gets to continue.
fn next_message(thread: &Conversation, prompt: &str) -> Option<Outgoing> {
    let last = thread.messages.last()?;
    let (id, text, image_ids, files) = match last.role == "user" {
        true => (
            last.id?,
            last.text.clone(),
            last.image_ids.clone(),
            last.files.clone(),
        ),
        false => (Uuid::new_v4(), prompt.to_owned(), Vec::new(), Vec::new()),
    };
    Some(Outgoing {
        id,
        provider: thread.provider,
        text,
        image_ids,
        files,
        model: thread.model.clone(),
        effort: thread.effort.clone(),
        access: thread.access,
        ..Default::default()
    })
}

impl Limits {
    /// Reads what waited when Asc closed.
    pub fn load(store: &Store) -> Result<Self, String> {
        let path = store.root().join(FILE);
        let saved: Vec<Stopped> = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).or_else(|error| {
                eprintln!("Asc could not read the threads that wait for a limit: {error}");
                let copy = store.root().join(format!("limits-damaged-{}.json", now()));
                fs::rename(&path, copy).map_err(|error| error.to_string())?;
                Ok::<_, String>(Vec::new())
            })?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error.to_string()),
        };
        // Asc can stop between the save of the thread and the save of this file, and an older
        // version can go on with a thread without knowing about it.
        let current = |item: &Stopped| {
            read_thread(store, item.thread, failed_question) == Some(item.question)
        };
        let threads = saved.into_iter().filter(current);
        let state = State {
            threads: threads.map(|item| (item.thread, item)).collect(),
            ..Default::default()
        };
        Ok(Self {
            path,
            state: Mutex::new(state),
        })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn save(&self, threads: &Threads) -> Result<(), String> {
        let folder = self.path.parent().ok_or("The limits have no folder.")?;
        let mut file =
            tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
        let saved: Vec<_> = threads.values().collect();
        let bytes = serde_json::to_vec(&saved).map_err(|error| error.to_string())?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|error| error.to_string())?;
        file.persist(&self.path)
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    /// For changes that already happened in the thread. The next start checks them again.
    fn keep(&self, threads: &Threads) {
        if let Err(error) = self.save(threads) {
            eprintln!("Asc could not save the threads that wait for a limit: {error}");
        }
    }

    /// The user wants Asc to go on with the thread after the reset, or at once when it is over.
    fn plan(&self, store: &Store, thread: Uuid, now: u64) -> Result<(), String> {
        const GONE: &str = "This thread no longer waits for a limit.";
        let mut state = self.lock();
        let mut threads = state.threads.clone();
        let item = threads.get_mut(&thread).ok_or(GONE)?;
        if read_thread(store, thread, failed_question) != Some(item.question) {
            return Err(GONE.into());
        }
        let resets_at = item.resets_at.ok_or(GONE)?;
        item.plan = Some(Plan {
            at: (resets_at + MARGIN).max(now),
            ..Default::default()
        });
        item.gave_up = false;
        self.save(&threads)?;
        state.threads = threads;
        Ok(())
    }

    fn cancel(&self, thread: Uuid) -> Result<(), String> {
        let mut state = self.lock();
        let mut threads = state.threads.clone();
        if let Some(item) = threads.get_mut(&thread) {
            item.plan = None;
        }
        self.save(&threads)?;
        state.threads = threads;
        Ok(())
    }

    /// The thread has a new question or is gone, so nothing waits in it.
    pub fn forget(&self, thread: Uuid) {
        let mut state = self.lock();
        if state.threads.remove(&thread).is_some() {
            self.keep(&state.threads);
        }
    }

    /// Ends a turn. `reached` is the limit that ended it. True when Asc tries again later, so
    /// the thread needs no mark.
    pub fn ended(
        &self,
        store: &Store,
        thread: Uuid,
        reached: Option<Reached>,
        stopped: bool,
        now: u64,
    ) -> bool {
        let failed = read_thread(store, thread, |item| {
            let refused = item.messages.last()?.role == "user";
            Some((failed_question(item)?, refused))
        });
        let mut state = self.lock();
        let tried = state.trying.remove(&thread);
        let (Some(reached), Some((question, refused))) = (reached, failed) else {
            // Without the message in the thread its plan would start over and over.
            if tried.is_some() || stopped {
                let item = state.threads.get_mut(&thread);
                if item.and_then(|item| item.plan.take()).is_some() {
                    self.keep(&state.threads);
                }
            }
            return false;
        };
        let resets_at = reached
            .resets_at
            .filter(|time| (now + 1..=now + LONGEST).contains(time));
        // After more work the user decides again. The next window is theirs too.
        let tried = tried.filter(|_| refused);
        let plan = tried.and_then(|plan| plan.again(resets_at, now));
        let item = Stopped {
            thread,
            question,
            limit: reached.limit,
            resets_at,
            plan,
            gave_up: tried.is_some() && plan.is_none(),
        };
        state.threads.insert(thread, item);
        self.keep(&state.threads);
        plan.is_some()
    }

    /// Takes the plans that are too old out, and gives the time when each was due.
    fn drop_late(&self, now: u64) -> Vec<(Uuid, u64)> {
        let mut state = self.lock();
        let mut late = Vec::new();
        for item in state.threads.values_mut() {
            if let Some(plan) = item.plan.take_if(|plan| plan.at + TOO_LATE < now) {
                late.push((item.thread, plan.at));
            }
        }
        if !late.is_empty() {
            self.keep(&state.threads);
        }
        late
    }

    /// The threads whose time has come, the longest wait first.
    fn due(&self, now: u64) -> Vec<Uuid> {
        let mut state = self.lock();
        let mut due = Vec::new();
        for item in state.threads.values_mut() {
            let Some(plan) = &mut item.plan else { continue };
            if item.resets_at.is_none() {
                // The clock went back after Asc chose this time.
                plan.at = plan.at.min(now + PAUSES[PAUSES.len() - 1]);
            }
            if plan.at <= now {
                due.push((plan.at, item.thread));
            }
        }
        due.sort();
        due.into_iter().map(|(_, thread)| thread).collect()
    }

    /// The message that goes on with a thread. Its place among the replies is already taken, so
    /// nobody else can send in between. The plan stays saved until the thread has the message.
    fn take(&self, store: &Store, thread: Uuid, prompt: &str, now: u64) -> Option<Outgoing> {
        let mut state = self.lock();
        let item = state.threads.get(&thread)?;
        let plan = item.plan.filter(|plan| plan.at <= now)?;
        let question = item.question;
        let message = read_thread(store, thread, |item| {
            next_message(item, prompt).filter(|_| failed_question(item) == Some(question))
        });
        if message.is_none() {
            state.threads.remove(&thread);
            self.keep(&state.threads);
            return None;
        }
        let sends = plan.sends + 1;
        state.trying.insert(thread, Plan { sends, ..plan });
        message
    }

    /// The threads that Asc goes on with by itself.
    pub fn waiting(&self) -> Vec<Uuid> {
        let state = self.lock();
        let items = state.threads.values().filter(|item| item.plan.is_some());
        items.map(|item| item.thread).collect()
    }

    pub fn list(&self) -> HashMap<Uuid, Shown> {
        let state = self.lock();
        let items = state.threads.iter().map(|(thread, item)| {
            let shown = Shown {
                limit: item.limit.clone(),
                resets_at: item.resets_at,
                continues_at: item.plan.map(|plan| plan.at),
                gave_up: item.gave_up,
            };
            (*thread, shown)
        });
        items.collect()
    }
}

/// Puts a thread to sleep until shortly after a reset.
fn sleep_until(store: &Store, thread: Uuid, reset: u64, now: u64) -> Result<(), String> {
    if reset + MARGIN <= now {
        return Err("This limit has already reset.".into());
    }
    if reset > now + LONGEST {
        return Err("Asc does not know when this limit resets.".into());
    }
    set_snooze(store, thread, |_| Some(reset + MARGIN))
}

fn set_snooze(
    store: &Store,
    thread: Uuid,
    change: impl FnOnce(Option<u64>) -> Option<u64>,
) -> Result<(), String> {
    store.update(|data| {
        let mut threads = data.conversations.iter_mut();
        let thread = threads
            .find(|item| item.id == thread)
            .ok_or("Conversation not found.")?;
        thread.snoozed_until = change(thread.snoozed_until);
        Ok(())
    })
}

/// The timer stood still for a while, so the computer slept.
fn has_slept(before: u64, now: u64) -> bool {
    now.saturating_sub(before) > CHECK_EVERY.as_secs() * 3
}

pub fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let mut before = now();
        loop {
            std::thread::sleep(CHECK_EVERY);
            let time = now();
            // The network needs a moment too, so the next check is early enough.
            if !has_slept(before, time) {
                check(&app, time);
            }
            before = time;
        }
    });
}

fn check(app: &AppHandle, now: u64) {
    let (limits, store, run) = (
        app.state::<Limits>(),
        app.state::<Store>(),
        app.state::<RunState>(),
    );
    let late = limits.drop_late(now);
    for (thread, at) in &late {
        // It comes back to the top of the list like after a snooze.
        if let Err(error) = set_snooze(&store, *thread, |time| time.or(Some(*at))) {
            eprintln!("Asc could not wake a thread: {error}");
        }
    }
    if !late.is_empty() {
        let _ = app.emit("asc:conversations-changed", ());
    }
    let due = limits.due(now);
    if due.is_empty() || !run.has_room() {
        return;
    }
    let Ok(settings) = store.settings() else {
        return;
    };
    let prompt = settings.language.texts().continue_reply;
    let started = due.into_iter().find_map(|thread| {
        let message = || limits.take(&store, thread, prompt, now);
        let begun = app.state::<Queues>().begin_waiting(&run, thread, message);
        begun.map(|(message, begun)| (thread, message, begun))
    });
    if let Some((thread, message, begun)) = started {
        chat::follow(app.clone(), thread, message, begun);
    }
}

#[tauri::command(async)]
pub fn continue_at_reset(window: WebviewWindow, conversation_id: Uuid) -> Result<(), String> {
    chat::require_chat(&window)?;
    let app = window.app_handle();
    let time = now();
    app.state::<Limits>()
        .plan(&app.state::<Store>(), conversation_id, time)?;
    // A question of the model belongs to the window that went on.
    app.state::<Overlay>().own(window.label(), conversation_id);
    check(app, time);
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

#[tauri::command(async)]
pub fn cancel_continue(window: WebviewWindow, conversation_id: Uuid) -> Result<(), String> {
    chat::require_chat(&window)?;
    let app = window.app_handle();
    app.state::<Limits>().cancel(conversation_id)?;
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

/// `reset` is the time that the page shows, in seconds.
#[tauri::command(async)]
pub fn snooze_until_reset(
    window: WebviewWindow,
    conversation_id: Uuid,
    reset: u64,
) -> Result<(), String> {
    chat::require_chat(&window)?;
    let app = window.app_handle();
    sleep_until(&app.state::<Store>(), conversation_id, reset, now())?;
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{access::Access, chat::Begun, store::Message};
    use serde_json::json;
    use tempfile::TempDir;

    const NOW: u64 = 1_798_000_000;
    const HOUR: u64 = 60 * 60;

    fn limit(label: &str, used_percent: f64, resets_at: Value) -> Limit {
        Limit {
            label: label.into(),
            used_percent,
            window_minutes: None,
            resets_at,
        }
    }

    fn reached(limit: &str, resets_at: u64) -> Option<Reached> {
        Some(Reached {
            limit: Some(limit.into()),
            resets_at: Some(resets_at),
        })
    }

    fn unknown() -> Option<Reached> {
        Some(Reached::default())
    }

    /// Asc with one thread, and a clock that the test moves.
    struct Desk {
        folder: TempDir,
        store: Store,
        run: RunState,
        queues: Queues,
        limits: Limits,
        thread: Uuid,
    }

    fn desk() -> Desk {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::load(folder.path().into()).unwrap();
        let thread = Uuid::new_v4();
        let conversation = Conversation {
            id: thread,
            provider: Provider::Claude,
            access: Access::Full,
            model: Some("opus".into()),
            updated_at: Some(1),
            ..Default::default()
        };
        store
            .update(|data| {
                data.conversations.push(conversation);
                Ok(())
            })
            .unwrap();
        Desk {
            queues: Queues::load(&store).unwrap(),
            limits: Limits::load(&store).unwrap(),
            folder,
            store,
            run: RunState::default(),
            thread,
        }
    }

    impl Desk {
        fn thread(&self) -> Conversation {
            self.store.read().unwrap().conversations.remove(0)
        }

        fn change(&self, change: impl FnOnce(&mut Conversation)) {
            let changed = self.store.update(|data| {
                change(&mut data.conversations[0]);
                Ok(())
            });
            changed.unwrap();
        }

        /// What `process_message` does with a question.
        fn store(&self, message: &Outgoing) {
            self.change(|thread| {
                thread.messages.retain(|item| item.id != Some(message.id));
                thread.messages.push(Message {
                    id: Some(message.id),
                    role: "user".into(),
                    text: message.text.clone(),
                    image_ids: message.image_ids.clone(),
                    ..Default::default()
                });
            });
            self.queues.sent(self.thread, message.id);
            self.limits.forget(self.thread);
        }

        /// Ends the turn. `said` is what the model wrote before that.
        fn end(&self, said: &str, reached: Option<Reached>, now: u64) -> bool {
            self.change(|thread| match said {
                "" => thread.messages.last_mut().unwrap().failed = true,
                _ => thread.messages.push(Message {
                    role: "assistant".into(),
                    text: said.into(),
                    failed: true,
                    ..Default::default()
                }),
            });
            self.limits
                .ended(&self.store, self.thread, reached, false, now)
        }

        fn fail(&self, text: &str, said: &str, reached: Option<Reached>) -> Outgoing {
            let message = Outgoing {
                id: Uuid::new_v4(),
                text: text.into(),
                image_ids: vec![Uuid::new_v4()],
                ..Default::default()
            };
            self.store(&message);
            assert!(!self.end(said, reached, NOW));
            message
        }

        fn plan(&self, now: u64) -> Result<(), String> {
            self.limits.plan(&self.store, self.thread, now)
        }

        fn start(&self, now: u64) -> Option<(Outgoing, Begun)> {
            let thread = *self.limits.due(now).first()?;
            let message = || self.limits.take(&self.store, thread, "Go on.", now);
            self.queues.begin_waiting(&self.run, thread, message)
        }

        fn shown(&self) -> Option<Shown> {
            self.limits.list().remove(&self.thread)
        }

        fn at(&self) -> Option<u64> {
            self.shown()?.continues_at
        }

        fn reopen(&mut self) {
            self.store = Store::load(self.folder.path().into()).unwrap();
            self.run = RunState::default();
            self.queues = Queues::load(&self.store).unwrap();
            self.limits = Limits::load(&self.store).unwrap();
        }
    }

    #[test]
    fn reads_the_times_of_both_providers() {
        let read = |time: Value| seconds(&time);
        assert_eq!(read(json!(1_797_981_116)), Some(1_797_981_116));
        for time in [
            "2026-12-23T01:50:00+00:00",
            "2026-12-23T01:50:00.123456+00:00",
            "2026-12-23T01:50:00Z",
            "2026-12-23T02:50:00+01:00",
            "2026-12-22T20:20:00-05:30",
        ] {
            assert_eq!(read(json!(time)), Some(1_797_990_600), "{time}");
        }
        assert_eq!(read(json!("2028-02-29T00:00:00Z")), Some(1_835_395_200));
        assert_eq!(read(json!("2028-03-01T00:00:00Z")), Some(1_835_481_600));
        for wrong in [
            json!(null),
            json!(0),
            json!(-5),
            json!(""),
            json!("soon"),
            json!("2026-12-23T01:50:00"),
            json!("2026-12-23T01:50:00ż+1"),
        ] {
            assert_eq!(read(wrong.clone()), None, "{wrong}");
        }
    }

    #[test]
    fn the_latest_reset_that_blocks_the_model_counts() {
        let limits = [
            limit("5 hours", 100., json!(NOW + HOUR)),
            limit("Weekly", 100., json!(NOW + 50 * HOUR)),
            limit("Weekly · Fable", 100., json!(NOW + 90 * HOUR)),
            limit("Monthly", 99., json!(NOW + 500 * HOUR)),
        ];
        let find = |limits: &[Limit], model| longest(Provider::Claude, limits, &[model], NOW);
        assert_eq!(find(&limits, "opus"), reached("Weekly", NOW + 50 * HOUR));
        assert_eq!(
            find(&limits, "claude-fable-5-2"),
            reached("Weekly · Fable", NOW + 90 * HOUR)
        );
        assert_eq!(find(&limits[2..], "opus"), None);
        // Without a name the model is not known to be blocked.
        assert_eq!(find(&limits[2..], ""), None);
        // The window has started again since the check.
        assert_eq!(find(&[limit("5 hours", 100., json!(NOW))], "opus"), None);
        assert_eq!(
            find(&[limit("5 hours", 100., json!(null))], "opus")
                .unwrap()
                .resets_at,
            None
        );
    }

    #[test]
    fn a_codex_model_with_its_own_limit_does_not_wait_for_the_general_one() {
        let limits = [
            limit("Weekly", 100., json!(NOW + 50 * HOUR)),
            limit("5 hours · GPT-6-Spark", 100., json!(NOW + HOUR)),
        ];
        let error = json!({"message": "Limit", "codexErrorInfo": "usageLimitExceeded"});
        let find = |model| from_codex(&error, &limits, model, NOW);
        assert_eq!(find("gpt-6.2-sol"), reached("Weekly", NOW + 50 * HOUR));
        assert_eq!(
            find("gpt-6-spark"),
            reached("5 hours · GPT-6-Spark", NOW + HOUR)
        );
    }

    #[test]
    fn codex_names_its_errors() {
        let used = [limit("5 hours", 100., json!(NOW + HOUR))];
        let free = [limit("5 hours", 40., json!(NOW + HOUR))];
        let read = |info: Value, limits: &[Limit]| {
            let error = json!({"message": "You've hit your usage limit.", "codexErrorInfo": info});
            may_be_codex(&error)
                .then(|| from_codex(&error, limits, "gpt-6-sol", NOW))
                .flatten()
        };
        let known = reached("5 hours", NOW + HOUR);
        assert_eq!(read(json!("usageLimitExceeded"), &used), known);
        assert_eq!(read(json!("usageLimitExceeded"), &free), unknown());
        assert_eq!(read(json!("usageLimitExceeded"), &[]), unknown());
        // Too many requests are only a limit when one is used up.
        let retries = json!({"responseTooManyFailedAttempts": {"httpStatusCode": 429}});
        for busy in [json!("rateLimitExceeded"), retries] {
            assert_eq!(read(busy.clone(), &used), known);
            assert_eq!(read(busy, &free), None);
        }
        for other in [
            json!(null),
            json!("other"),
            json!("serverOverloaded"),
            json!("contextWindowExceeded"),
            json!({"responseTooManyFailedAttempts": {"httpStatusCode": 500}}),
            json!({"responseStreamDisconnected": {"httpStatusCode": null}}),
        ] {
            assert_eq!(read(other, &used), None);
        }
    }

    fn event(info: Value) -> Value {
        json!({"type": "rate_limit_event", "rate_limit_info": info})
    }

    fn rejected(kind: &str, resets_at: u64) -> Value {
        event(json!({"status": "rejected", "rateLimitType": kind, "resetsAt": resets_at}))
    }

    fn watch(messages: &[Value]) -> Watch {
        let mut watch = Watch::default();
        messages.iter().for_each(|message| watch.note(message));
        watch
    }

    #[test]
    fn claude_code_reports_the_limit_before_the_error() {
        let result = json!({"type": "result", "subtype": "success", "is_error": true,
            "api_error_status": 429, "result": "You've hit your session limit"});
        let session = rejected("five_hour", NOW + HOUR);
        let one = watch(&[session.clone()]);
        assert!(one.may_be(&result));
        assert_eq!(
            one.reached(&[], &["opus"], NOW),
            reached("5 hours", NOW + HOUR)
        );
        // The rest of the plan can be used up for longer.
        let weekly = [limit("Weekly", 100., json!(NOW + 9 * HOUR))];
        assert_eq!(
            one.reached(&weekly, &["opus"], NOW),
            reached("Weekly", NOW + 9 * HOUR)
        );
        let both = watch(&[session.clone(), rejected("seven_day_opus", NOW + 30 * HOUR)]);
        assert_eq!(
            both.reached(&[], &["opus"], NOW),
            reached("Weekly · Opus", NOW + 30 * HOUR)
        );

        // The same information on the answer that the limit replaced.
        let blocked = json!({"type": "assistant", "parent_tool_use_id": null, "error": "rate_limit",
            "api_error_params": {"rate_limit_info": session["rate_limit_info"]}});
        assert!(!watch(&[blocked]).0.is_empty());
    }

    #[test]
    fn an_ordinary_claude_error_is_not_a_limit() {
        let result = |status: Value| json!({"type": "result", "is_error": true, "api_error_status": status, "result": "Limit"});
        let nothing = watch(&[event(json!({"status": "allowed"}))]);
        assert!(!nothing.may_be(&result(json!(500))));
        assert!(!nothing.may_be(&result(json!(null))));
        // Too many requests, with a plan that still has something left.
        assert!(nothing.may_be(&result(json!(429))));
        let left = [limit("5 hours", 60., json!(NOW + HOUR))];
        assert_eq!(nothing.reached(&left, &["opus"], NOW), None);

        let session = rejected("five_hour", NOW + HOUR);
        let answer = json!({"type": "assistant", "parent_tool_use_id": null, "message": {}});
        let allowed = event(json!({"status": "allowed", "rateLimitType": "five_hour"}));
        for later in [answer, allowed] {
            assert!(watch(&[session.clone(), later]).0.is_empty());
        }
        for info in [
            // Paid use goes on after the plan.
            json!({"status": "rejected", "rateLimitType": "five_hour", "overageStatus": "allowed"}),
            json!({"status": "rejected", "rateLimitType": "five_hour", "isUsingOverage": true}),
            // Waiting does not turn paid use on.
            json!({"status": "rejected", "errorCode": "credits_required"}),
            json!({"status": "rejected", "rateLimitType": "overage", "overageDisabledReason": "org_level_disabled"}),
        ] {
            assert!(watch(&[event(info.clone())]).0.is_empty(), "{info}");
        }
        let mut paid = result(json!(429));
        paid["api_error"] = json!("model_requires_usage_credits");
        assert!(!watch(&[session]).may_be(&paid));
    }

    #[test]
    fn claude_code_does_not_wait_for_a_limit_by_itself() {
        let mut retry = json!({"type": "system", "subtype": "api_retry", "attempt": 1,
            "usage_limit": {"rate_limit_type": "five_hour", "resets_at": NOW + HOUR}});
        assert_eq!(waits_in_claude(&retry), reached("5 hours", NOW + HOUR));
        retry.as_object_mut().unwrap().remove("usage_limit");
        assert_eq!(waits_in_claude(&retry), None);
    }

    #[test]
    fn a_question_without_a_reply_is_sent_again_once() {
        let desk = desk();
        let question = desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        assert_eq!(desk.at(), None);
        // Nothing happens until the user asks for it.
        assert!(desk.start(NOW + 5 * HOUR).is_none());
        desk.plan(NOW).unwrap();
        assert_eq!(desk.at(), Some(NOW + HOUR + MARGIN));
        assert!(desk.start(NOW + HOUR).is_none());

        let (message, begun) = desk.start(NOW + HOUR + MARGIN).unwrap();
        assert_eq!((message.id, message.text.as_str()), (question.id, "Why?"));
        assert_eq!(message.image_ids, question.image_ids);
        assert_eq!(message.provider, Provider::Claude);
        assert_eq!(message.model.as_deref(), Some("opus"));
        assert_eq!(message.access, Access::Full);
        assert!(desk.start(NOW + 2 * HOUR).is_none());
        desk.store(&message);
        // The thread does not show the question twice.
        assert_eq!(desk.thread().messages.len(), 1);
        assert_eq!(desk.shown(), None);
        drop(begun);
        assert!(!desk
            .limits
            .ended(&desk.store, desk.thread, None, false, NOW + 2 * HOUR));
        assert!(desk.start(NOW + 3 * HOUR).is_none());
    }

    #[test]
    fn interrupted_work_continues_and_is_not_repeated() {
        let desk = desk();
        let question = desk.fail(
            "Move the files.",
            "I moved two.",
            reached("5 hours", NOW + HOUR),
        );
        desk.plan(NOW).unwrap();
        let (message, _begun) = desk.start(NOW + 2 * HOUR).unwrap();
        assert_eq!(message.text, "Go on.");
        assert_ne!(message.id, question.id);
        assert!(message.image_ids.is_empty());
        desk.store(&message);
        assert_eq!(desk.thread().messages.len(), 3);

        // More work and another limit need another choice of the user.
        assert!(!desk.end(
            "Three more.",
            reached("5 hours", NOW + 7 * HOUR),
            NOW + 2 * HOUR
        ));
        assert_eq!(desk.at(), None);
        assert!(!desk.shown().unwrap().gave_up);
    }

    /// Starts the waiting thread, and the limit refuses it at once.
    fn refuse(desk: &Desk, now: u64, limit: Option<Reached>) -> bool {
        let (message, begun) = desk.start(now).unwrap();
        desk.store(&message);
        let waits = desk.end("", limit, now);
        drop(begun);
        waits
    }

    #[test]
    fn a_limit_that_is_still_used_up_gives_the_next_time() {
        let desk = desk();
        desk.fail("Work.", "Some of it.", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        let weekly = reached("Weekly", NOW + 40 * HOUR);
        assert!(refuse(&desk, NOW + 2 * HOUR, weekly));
        assert_eq!(desk.at(), Some(NOW + 40 * HOUR + MARGIN));
        assert_eq!(desk.shown().unwrap().limit.as_deref(), Some("Weekly"));

        // A reset in the past would start over at once, so it counts as unknown.
        let past = reached("Weekly", NOW + 40 * HOUR);
        assert!(refuse(&desk, NOW + 41 * HOUR, past));
        assert_eq!(desk.at(), Some(NOW + 41 * HOUR + PAUSES[0]));
        assert_eq!(desk.shown().unwrap().resets_at, None);
        // The message to continue is in the thread once, however often it was sent.
        let messages = desk.thread().messages;
        let sent = messages.iter().filter(|message| message.text == "Go on.");
        assert_eq!((messages.len(), sent.count()), (3, 1));
    }

    #[test]
    fn tries_without_a_time_get_rarer_and_end() {
        let desk = desk();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        let mut time = NOW + 2 * HOUR;
        for pause in PAUSES {
            assert!(refuse(&desk, time, unknown()));
            assert_eq!(desk.at(), Some(time + pause));
            assert!(desk.start(time + pause - 1).is_none());
            time += pause;
        }
        assert!(!refuse(&desk, time, unknown()));
        let shown = desk.shown().unwrap();
        assert!(shown.gave_up && shown.continues_at.is_none());
        assert!(desk.start(time + 10 * HOUR).is_none());
        // There is no time to wait for.
        assert!(desk.plan(time).is_err());
    }

    #[test]
    fn known_times_do_not_go_on_forever_either() {
        let desk = desk();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        let mut time = NOW;
        for send in 1..=MAX_SENDS {
            time += 2 * HOUR;
            let waits = refuse(&desk, time, reached("5 hours", time + HOUR));
            assert_eq!(waits, send < MAX_SENDS);
        }
        assert!(desk.shown().unwrap().gave_up);
        // The user can choose it again.
        desk.plan(time).unwrap();
        assert!(!desk.shown().unwrap().gave_up);
        assert_eq!(desk.at(), Some(time + HOUR + MARGIN));
    }

    #[test]
    fn the_user_can_call_it_off() {
        let limit = || reached("5 hours", NOW + HOUR);
        let later = NOW + 2 * HOUR;

        let desk = desk();
        desk.fail("One", "", limit());
        desk.plan(NOW).unwrap();
        desk.limits.cancel(desk.thread).unwrap();
        assert!(desk.start(later).is_none());
        assert_eq!(desk.shown().unwrap().resets_at, Some(NOW + HOUR));

        // A new message.
        desk.plan(NOW).unwrap();
        desk.fail("Two", "", None);
        assert_eq!(desk.shown(), None);
        assert!(desk.start(later).is_none());

        // Stop, before the thread had the message.
        desk.fail("Three", "", limit());
        desk.plan(NOW).unwrap();
        let begun = desk.start(later).unwrap();
        desk.run.cancel(desk.thread);
        assert!(!desk
            .limits
            .ended(&desk.store, desk.thread, None, true, later));
        drop(begun);
        assert!(desk.start(later).is_none());

        // The thread is gone.
        desk.plan(NOW).unwrap();
        desk.queues
            .delete_thread(&desk.run, &desk.store, desk.thread)
            .unwrap();
        assert!(desk.start(later).is_none());
        assert_eq!(desk.shown(), None);
        assert!(!desk.run.is_running(desk.thread));
    }

    #[test]
    fn another_failure_before_the_message_is_sent_ends_the_plan() {
        let desk = desk();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        // A sign-in is missing, for example.
        let begun = desk.start(NOW + 2 * HOUR).unwrap();
        let ended = |now| {
            desk.limits
                .ended(&desk.store, desk.thread, None, false, now)
        };
        assert!(!ended(NOW + 2 * HOUR));
        drop(begun);
        assert!(desk.start(NOW + 3 * HOUR).is_none());

        // One that the user sent, and that never got into the thread, changes nothing.
        desk.plan(NOW).unwrap();
        assert!(!ended(NOW));
        assert!(desk.at().is_some());
    }

    #[test]
    fn the_queue_goes_on_after_the_thread() {
        let desk = desk();
        let begun = desk.run.begin(desk.thread).unwrap();
        let queued = Outgoing {
            id: Uuid::new_v4(),
            text: "And then?".into(),
            ..Default::default()
        };
        assert!(desk.queues.begin(&desk.run, desk.thread).unwrap().is_none());
        desk.queues
            .join(&desk.run, &desk.store, desk.thread, Ok(queued.clone()))
            .unwrap();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        assert!(desk
            .queues
            .finish(&desk.run, &desk.store, begun.0, false)
            .is_none());
        desk.plan(NOW).unwrap();

        let (message, begun) = desk.start(NOW + 2 * HOUR).unwrap();
        assert_eq!(message.text, "Why?");
        desk.store(&message);
        let next = desk
            .queues
            .finish(&desk.run, &desk.store, begun.0, true)
            .unwrap();
        assert_eq!(next.0, queued);
    }

    #[test]
    fn a_plan_survives_a_restart_and_is_not_sent_twice() {
        let mut desk = desk();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        desk.reopen();
        assert_eq!(desk.at(), Some(NOW + HOUR + MARGIN));

        // Asc closed before the thread had the message.
        drop(desk.start(NOW + 2 * HOUR).unwrap());
        desk.reopen();
        let (message, begun) = desk.start(NOW + 2 * HOUR).unwrap();

        // It closed after that, and before it saved the plan.
        let before = fs::read(&desk.limits.path).unwrap();
        desk.store(&message);
        drop(begun);
        fs::write(&desk.limits.path, before).unwrap();
        desk.reopen();
        assert_eq!(desk.shown(), None);
        assert!(desk.start(NOW + 3 * HOUR).is_none());
    }

    #[test]
    fn a_reset_long_ago_only_wakes_the_thread() {
        let mut desk = desk();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        let due = NOW + HOUR + MARGIN;
        desk.reopen();
        assert!(desk.limits.drop_late(due + TOO_LATE).is_empty());
        assert_eq!(
            desk.limits.drop_late(due + TOO_LATE + 1),
            [(desk.thread, due)]
        );
        assert!(desk.start(due + TOO_LATE + 1).is_none());
        // The user can still go on with it, and then it starts at once.
        desk.plan(due + 2 * TOO_LATE).unwrap();
        assert!(desk.limits.drop_late(due + 2 * TOO_LATE).is_empty());
        assert!(desk.start(due + 2 * TOO_LATE).is_some());
    }

    #[test]
    fn a_clock_that_goes_back_does_not_stop_a_retry() {
        let desk = desk();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        assert!(refuse(&desk, NOW + 900 * HOUR, unknown()));
        let back = NOW + 2 * HOUR;
        assert!(desk.limits.due(back).is_empty());
        assert!(desk.start(back + PAUSES[2]).is_some());
    }

    #[test]
    fn only_a_pause_of_the_timer_is_a_sleep() {
        let every = CHECK_EVERY.as_secs();
        assert!(!has_slept(NOW, NOW + every));
        assert!(has_slept(NOW, NOW + HOUR));
        assert!(!has_slept(NOW, NOW - HOUR));
    }

    #[test]
    fn waiting_threads_leave_room_for_the_user() {
        let run = RunState::default();
        let mut others = Vec::new();
        while run.has_room() {
            others.push(run.begin(Uuid::new_v4()).unwrap());
        }
        assert_eq!(others.len(), 4);
        assert!(run.begin(Uuid::new_v4()).is_ok());
    }

    #[test]
    fn a_thread_without_a_free_place_waits_on() {
        let desk = desk();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        let mut others = Vec::new();
        while let Ok(begun) = desk.run.begin(Uuid::new_v4()) {
            others.push(begun);
        }
        assert!(desk.start(NOW + 2 * HOUR).is_none());
        others.pop();
        assert!(desk.start(NOW + 2 * HOUR).is_some());
    }

    #[test]
    fn an_old_thread_stays_while_it_waits() {
        let desk = desk();
        desk.fail("Why?", "", reached("5 hours", NOW + HOUR));
        desk.plan(NOW).unwrap();
        let delete = || {
            let kept = desk.limits.waiting();
            desk.queues
                .delete_old_threads(&desk.run, &desk.store, 100, &kept)
        };
        assert_eq!(delete(), Ok(0));
        desk.limits.cancel(desk.thread).unwrap();
        assert_eq!(delete(), Ok(1));
    }

    #[test]
    fn a_snooze_ends_shortly_after_the_reset() {
        let desk = desk();
        let sleep = |reset, now| sleep_until(&desk.store, desk.thread, reset, now);
        sleep(NOW + HOUR, NOW).unwrap();
        assert_eq!(desk.thread().snoozed_until, Some(NOW + HOUR + MARGIN));
        assert!(sleep(NOW - HOUR, NOW).is_err());
        assert!(sleep(NOW + LONGEST + 1, NOW).is_err());
        assert!(sleep_until(&desk.store, Uuid::new_v4(), NOW + HOUR, NOW).is_err());
    }

    #[test]
    fn old_and_damaged_files_do_not_stop_asc() {
        let mut desk = desk();
        assert!(desk.limits.list().is_empty());
        let question = desk.fail("Why?", "", None);
        // Only the names that the first version needs.
        let saved = json!([
            {"thread": desk.thread, "question": question.id},
            {"thread": Uuid::new_v4(), "question": question.id, "plan": {"at": 5}},
        ]);
        fs::write(&desk.limits.path, saved.to_string()).unwrap();
        desk.reopen();
        assert_eq!(desk.limits.list().len(), 1);
        assert_eq!(desk.shown().unwrap().continues_at, None);
        assert!(desk.plan(NOW).is_err());

        // An older version went on with the thread.
        desk.change(|thread| {
            thread.messages.push(Message {
                id: Some(Uuid::new_v4()),
                role: "user".into(),
                failed: true,
                ..Default::default()
            });
        });
        desk.reopen();
        assert!(desk.limits.list().is_empty());

        fs::write(&desk.limits.path, b"[{").unwrap();
        desk.reopen();
        assert!(desk.limits.list().is_empty());
        let mut names = fs::read_dir(desk.folder.path())
            .unwrap()
            .map(|file| file.unwrap().file_name().into_string().unwrap());
        assert!(names.any(|name| name.starts_with("limits-damaged-")));
    }
}
