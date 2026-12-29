use crate::{
    access::{Access, Step},
    app_icon::AppIcon,
    files::{self, File},
    language::Language,
    project::Project,
    questions::Answered,
    synced::Synced,
    usage::Usage,
};
use serde::{Deserialize, Deserializer, Serialize};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub const DEFAULT_SHORTCUT: &str = "CommandOrControl+Shift+9";
fn default_hold_keys() -> String {
    if cfg!(target_os = "macos") {
        "Super"
    } else {
        "Ctrl"
    }
    .into()
}

const fn default_hold_delay() -> u64 {
    1000
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    #[default]
    Codex,
    Claude,
}

/// What a new capture does while a chat is open over other apps.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NextCapture {
    /// It joins the message in the open chat.
    #[default]
    Add,
    /// It opens another chat window.
    Window,
}

/// Reads a list, a single value or null. A message used to have at most one image.
pub fn one_or_many<'de, D, T>(source: D) -> Result<Vec<T>, D::Error>
where
    D: Deserializer<'de>,
    T: Deserialize<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Values<T> {
        Many(Vec<T>),
        One(T),
        Nothing,
    }
    Ok(match Values::deserialize(source)? {
        Values::Many(values) => values,
        Values::One(value) => vec![value],
        Values::Nothing => Vec::new(),
    })
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub shortcut: String,
    #[serde(default = "default_hold_keys")]
    pub hold_keys: String,
    /// How long the selected keys must be held, in milliseconds. Zero is off.
    #[serde(default = "default_hold_delay")]
    pub hold_delay: u64,
    /// The choice of versions before it followed the account. `synced` has the current one.
    #[serde(default)]
    pub next_capture: NextCapture,
    /// The last icon recognized by older versions of Asc.
    #[serde(default)]
    pub app_icon: AppIcon,
    /// Keep Dark and Light separate so older versions can still read app_icon.
    #[serde(default)]
    pub plain_icon: Option<AppIcon>,
    /// Threads without a message for this many days are deleted. Zero keeps them.
    #[serde(default)]
    pub keep_days: u64,
    /// The language of the last page, so the menu has it before a page loads.
    #[serde(default)]
    pub language: Language,
    /// Autostart was turned on once. Later the choice belongs to the user.
    #[serde(default)]
    pub autostart_offered: bool,
    #[serde(default)]
    pub synced: Synced,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            shortcut: DEFAULT_SHORTCUT.into(),
            hold_keys: default_hold_keys(),
            hold_delay: default_hold_delay(),
            next_capture: NextCapture::default(),
            app_icon: AppIcon::default(),
            plain_icon: None,
            keep_days: 0,
            language: Language::default(),
            autostart_offered: false,
            synced: Synced::default(),
        }
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    /// The name of a question, so a message from the queue is not sent twice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<Uuid>,
    pub role: String,
    pub text: String,
    #[serde(default, alias = "imageId", deserialize_with = "one_or_many")]
    pub image_ids: Vec<Uuid>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<File>,
    pub failed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub usage: Option<Usage>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub answers: Vec<Answered>,
    /// What the model did on the computer for this reply.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<Step>,
    /// Why Auto asked about every action. A word that this version does not know is fine.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice: Option<String>,
    /// Where this message ends in the session of the CLI. See `branch.rs`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<String>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: Uuid,
    pub title: String,
    /// A model wrote the title, so it may change with the first question.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub model_title: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<Uuid>,
    #[serde(default)]
    pub provider: Provider,
    /// Threads from before this choice only chat.
    #[serde(flatten, with = "crate::access::saved")]
    pub access: Access,
    /// It began in the browser extension or the dashboard.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub from_browser: bool,
    /// A message came from there, also in a thread that began in the app. A web page could have
    /// written it, so no model that can act may read this thread.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub browser_wrote: bool,
    /// The choice for the next message. `None` follows the provider's default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
    #[serde(default)]
    pub updated_at: Option<u64>,
    /// When the thread returns to the list, in seconds. A past time says it has come back.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snoozed_until: Option<u64>,
    /// The last reply ended and the user has not looked at the thread since.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub unread: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub claude_session: Option<Uuid>,
    pub messages: Vec<Message>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub codex_thread: Option<String>,
    /// The folder that the user chose for the work. Most threads have none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<Project>,
}

impl Conversation {
    /// Whether a side question here may work on the computer. See `browser_wrote`.
    pub fn may_act_aside(&self) -> bool {
        !self.from_browser && !self.browser_wrote
    }

    /// The session of its provider.
    pub fn session(&self) -> Option<String> {
        match self.provider {
            Provider::Codex => self.codex_thread.clone(),
            Provider::Claude => self.claude_session.map(|id| id.to_string()),
        }
    }

    pub fn set_session(&mut self, session: Option<String>) {
        match self.provider {
            Provider::Codex => self.codex_thread = session,
            Provider::Claude => {
                self.claude_session = session.and_then(|id| Uuid::parse_str(&id).ok());
            }
        }
    }

    /// Nothing happened in it since `before`. A thread of an old version has no time, so it stays,
    /// and so does one with a worktree that can have work in it.
    pub fn is_old(&self, before: u64) -> bool {
        !self.pinned
            && self.updated_at.is_some_and(|time| time < before)
            && self.snoozed_until.is_none_or(|time| time < before)
            && !self.project.as_ref().is_some_and(Project::has_worktree)
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Data {
    pub settings: Settings,
    pub conversations: Vec<Conversation>,
    pub folders: Vec<Folder>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Folder {
    pub id: Uuid,
    name: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum FolderChange {
    Create { name: String, thread: Option<Uuid> },
    Rename { id: Uuid, name: String },
    Delete { id: Uuid },
    Move { thread: Uuid, folder: Option<Uuid> },
}

impl Data {
    fn folder_name(&self, name: &str, except: Option<Uuid>) -> Result<String, String> {
        let name = name.trim();
        if name.is_empty() || name.chars().count() > 60 {
            return Err("Enter a folder name of 1–60 characters.".into());
        }
        let key = name.to_lowercase();
        if self
            .folders
            .iter()
            .any(|folder| Some(folder.id) != except && folder.name.to_lowercase() == key)
        {
            return Err("A folder with this name already exists.".into());
        }
        Ok(name.to_owned())
    }

    pub fn has_folder(&self, id: Uuid) -> bool {
        self.folders.iter().any(|item| item.id == id)
    }

    fn move_thread(&mut self, thread: Uuid, folder: Option<Uuid>) -> Result<(), String> {
        if folder.is_some_and(|id| !self.has_folder(id)) {
            return Err("Folder not found.".into());
        }
        self.conversations
            .iter_mut()
            .find(|item| item.id == thread)
            .ok_or("Conversation not found.")?
            .folder_id = folder;
        Ok(())
    }

    pub fn organize(&mut self, change: FolderChange) -> Result<(), String> {
        match change {
            FolderChange::Create { name, thread } => {
                let name = self.folder_name(&name, None)?;
                let id = Uuid::new_v4();
                self.folders.push(Folder { id, name });
                if let Some(thread) = thread {
                    self.move_thread(thread, Some(id))?;
                }
            }
            FolderChange::Rename { id, name } => {
                let name = self.folder_name(&name, Some(id))?;
                self.folders
                    .iter_mut()
                    .find(|item| item.id == id)
                    .ok_or("Folder not found.")?
                    .name = name;
            }
            FolderChange::Delete { id } => {
                self.folders.retain(|folder| folder.id != id);
                for thread in &mut self.conversations {
                    if thread.folder_id == Some(id) {
                        thread.folder_id = None;
                    }
                }
            }
            FolderChange::Move { thread, folder } => self.move_thread(thread, folder)?,
        }
        Ok(())
    }
}

const MAX_SNOOZE_HOURS: u64 = 7 * 24;
/// The user can open this folder, so it has a readable name.
const SCREENSHOTS: &str = "Screenshots";
/// Its name up to version 0.8.0.
const OLD_SCREENSHOTS: &str = "images";

/// Seconds since 1970.
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_secs())
}

/// Moves the pictures one by one, because an older version that ran in between can leave some
/// in both folders. What fails stays for the next start.
fn move_old_screenshots(root: &Path) -> std::io::Result<()> {
    let old = root.join(OLD_SCREENSHOTS);
    let files = match fs::read_dir(&old) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        files => files?,
    };
    for file in files {
        let file = file?;
        let target = root.join(SCREENSHOTS).join(file.file_name());
        if !target.exists() {
            fs::rename(file.path(), target)?;
        }
    }
    // Only an empty folder goes away.
    fs::remove_dir(old)
}

pub struct Store {
    root: PathBuf,
    data: Mutex<Data>,
    /// Why the history starts empty, until the user has seen it.
    notice: Mutex<Option<String>>,
}

impl Store {
    pub fn load(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(root.join(SCREENSHOTS)).map_err(|error| error.to_string())?;
        if let Err(error) = move_old_screenshots(&root) {
            eprintln!("Asc could not move every screenshot to its new folder: {error}");
        }
        let path = root.join("conversations.json");
        let mut notice = None;
        let data = match fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice(&bytes) {
                Ok(data) => data,
                Err(error) => {
                    // The app has to start, and the next save must not replace the only copy.
                    let copy = format!("conversations-damaged-{}.json", now());
                    fs::rename(&path, root.join(&copy)).map_err(|error| error.to_string())?;
                    eprintln!("Asc could not read its conversation history: {error}");
                    notice = Some(format!(
                        "Asc could not read your history and started a new one. The old file is kept as {}.",
                        root.join(copy).display()
                    ));
                    let mut data = Data::default();
                    // This is not a first start, so the user's choice in the system stays.
                    data.settings.autostart_offered = true;
                    data
                }
            },
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Data::default(),
            Err(error) => return Err(error.to_string()),
        };
        Ok(Self {
            root,
            data: Mutex::new(data),
            notice: Mutex::new(notice),
        })
    }

    pub fn take_notice(&self) -> Option<String> {
        self.notice.lock().ok()?.take()
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn image_path(&self, id: Uuid) -> PathBuf {
        self.screenshots().join(format!("{id}.png"))
    }

    pub fn screenshots(&self) -> PathBuf {
        self.root.join(SCREENSHOTS)
    }

    pub fn workspace(&self) -> PathBuf {
        self.root.join("workspace")
    }

    /// Where Claude Code starts in Auto. It changes files in its first folder without a review,
    /// so that one has nothing of the user, and no other thread reads what is left there.
    pub fn auto_workspace(&self) -> PathBuf {
        self.root.join("auto")
    }

    pub fn edit_thread(
        &self,
        id: Uuid,
        title: Option<String>,
        pinned: Option<bool>,
        snooze_hours: Option<u64>,
    ) -> Result<(), String> {
        self.update(|data| {
            let thread = data
                .conversations
                .iter_mut()
                .find(|item| item.id == id)
                .ok_or("Conversation not found.")?;
            if let Some(title) = title {
                let title = title.trim();
                if title.is_empty() || title.chars().count() > 120 {
                    return Err("Enter a title of 1–120 characters.".into());
                }
                thread.title = title.to_owned();
                thread.model_title = false;
            }
            if let Some(pinned) = pinned {
                thread.pinned = pinned;
            }
            // Zero wakes the thread at once.
            match snooze_hours {
                Some(0) => thread.snoozed_until = None,
                Some(hours @ 1..=MAX_SNOOZE_HOURS) => {
                    thread.snoozed_until = Some(now() + hours * 3600)
                }
                Some(_) => return Err("Snooze a thread for up to 7 days.".into()),
                None => {}
            }
            Ok(())
        })
    }

    /// Tells whether the thread was still marked. The file stays as it is when it was not.
    pub fn mark_read(&self, id: Uuid) -> Result<bool, String> {
        let marked = |data: &Data| {
            let mut threads = data.conversations.iter();
            threads.any(|thread| thread.id == id && thread.unread)
        };
        if !self.view(marked)? {
            return Ok(false);
        }
        self.update(|data| {
            let mut threads = data.conversations.iter_mut();
            if let Some(thread) = threads.find(|thread| thread.id == id) {
                thread.unread = false;
            }
            Ok(true)
        })
    }

    /// Removes a thread together with its screenshots and files.
    pub fn delete_thread(&self, id: Uuid) -> Result<(), String> {
        let thread = self.update(|data| {
            let index = data
                .conversations
                .iter()
                .position(|item| item.id == id)
                .ok_or("Conversation not found.")?;
            Ok(data.conversations.remove(index))
        })?;
        self.remove_attachments(&[thread])
    }

    /// Removes the threads that are old and not busy, and says how many there were.
    pub fn delete_old_threads(
        &self,
        before: u64,
        busy: impl Fn(Uuid) -> bool,
    ) -> Result<usize, String> {
        let old = |thread: &Conversation| thread.is_old(before) && !busy(thread.id);
        // Without them there is no reason to write the whole history again.
        if !self.view(|data| data.conversations.iter().any(old))? {
            return Ok(0);
        }
        let threads = self.update(|data| {
            let (threads, kept) = std::mem::take(&mut data.conversations)
                .into_iter()
                .partition::<Vec<_>, _>(old);
            data.conversations = kept;
            Ok(threads)
        })?;
        self.remove_attachments(&threads)?;
        Ok(threads.len())
    }

    /// One that cannot be removed does not keep the others.
    pub fn remove_attachments(&self, threads: &[Conversation]) -> Result<(), String> {
        let mut result = Ok(());
        let messages = || threads.iter().flat_map(|thread| &thread.messages);
        for file in messages().flat_map(|item| &item.files) {
            if let Err(error) = files::remove(&self.root, file.id) {
                result = Err(format!(
                    "The thread is deleted, but a file stayed on the disk: {error}"
                ));
            }
        }
        for image in messages().flat_map(|item| &item.image_ids) {
            match fs::remove_file(self.image_path(*image)) {
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    result = Err(format!(
                        "The thread is deleted, but a screenshot stayed on the disk: {error}"
                    ));
                }
                _ => {}
            }
        }
        result
    }

    /// Reads a part of the data. A copy of the whole history would be large.
    pub fn view<T>(&self, read: impl FnOnce(&Data) -> T) -> Result<T, String> {
        self.data
            .lock()
            .map(|data| read(&data))
            .map_err(|error| error.to_string())
    }

    #[cfg(test)]
    pub fn read(&self) -> Result<Data, String> {
        self.view(Data::clone)
    }

    pub fn settings(&self) -> Result<Settings, String> {
        self.view(|data| data.settings.clone())
    }

    pub fn update<T>(
        &self,
        change: impl FnOnce(&mut Data) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut current = self.data.lock().map_err(|error| error.to_string())?;
        let mut next = current.clone();
        let result = change(&mut next)?;
        let mut file =
            tempfile::NamedTempFile::new_in(&self.root).map_err(|error| error.to_string())?;
        // Writing straight from serde makes a system call for every piece of the text.
        let bytes = serde_json::to_vec(&next).map_err(|error| error.to_string())?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|error| error.to_string())?;
        file.persist(self.root.join("conversations.json"))
            .map_err(|error| error.to_string())?;
        *current = next;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn existing_settings_get_the_default_icon_and_keep_a_new_choice_on_reopen() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        fs::write(
            root.join("conversations.json"),
            br#"{"settings":{"shortcut":"Ctrl+Shift+7"}}"#,
        )
        .unwrap();
        let store = Store::load(root.into()).unwrap();

        assert_eq!(store.settings().unwrap().app_icon, AppIcon::Meadow);
        store
            .update(|data| {
                data.settings.app_icon = AppIcon::Glacier;
                Ok(())
            })
            .unwrap();
        drop(store);

        let settings = Store::load(root.into()).unwrap().settings().unwrap();
        assert_eq!(settings.app_icon, AppIcon::Glacier);
        assert_eq!(settings.shortcut, "Ctrl+Shift+7");
        assert_eq!(settings.hold_keys, default_hold_keys());
        assert_eq!(settings.hold_delay, 1000);
        assert_eq!(settings.next_capture, NextCapture::Add);
    }

    #[test]
    fn changing_the_hold_keeps_the_shortcut_and_existing_delay() {
        let mut settings: Settings =
            serde_json::from_str(r#"{"shortcut":"Ctrl+Shift+7","holdDelay":300}"#).unwrap();
        assert_eq!(
            settings.hold_keys,
            if cfg!(target_os = "macos") {
                "Super"
            } else {
                "Ctrl"
            }
        );
        settings.hold_keys = "Alt+Shift".into();
        let saved = serde_json::to_value(&settings).unwrap();
        assert_eq!(saved["holdKeys"], "Alt+Shift");
        let reopened: Settings = serde_json::from_value(saved).unwrap();
        assert_eq!(reopened.hold_keys, "Alt+Shift");
        assert_eq!(reopened.hold_delay, 300);
        assert_eq!(reopened.shortcut, "Ctrl+Shift+7");
    }

    #[test]
    fn a_damaged_history_is_set_aside_and_the_app_still_starts() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        fs::write(root.join("conversations.json"), b"{\"conversations\": [").unwrap();
        let store = Store::load(root.into()).unwrap();
        assert!(store.read().unwrap().conversations.is_empty());
        assert!(store
            .take_notice()
            .unwrap()
            .contains("conversations-damaged-"));
        assert!(store.take_notice().is_none());
        store.update(|_| Ok(())).unwrap();
        let kept = fs::read_dir(root)
            .unwrap()
            .filter_map(|file| fs::read(file.unwrap().path()).ok())
            .any(|bytes| bytes == b"{\"conversations\": [");
        assert!(kept);
        assert!(Store::load(root.into()).unwrap().take_notice().is_none());
    }

    #[test]
    fn a_thread_in_auto_keeps_the_history_readable_for_older_versions() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::load(directory.path().into()).unwrap();
        store
            .update(|data| {
                data.conversations.push(Conversation {
                    access: Access::Auto,
                    ..Default::default()
                });
                Ok(())
            })
            .unwrap();
        let path = directory.path().join("conversations.json");
        let mut saved: serde_json::Value =
            serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let thread = &mut saved["conversations"][0];
        assert_eq!(
            (&thread["access"], &thread["auto"]),
            (&"ask".into(), &true.into())
        );
        let access = || {
            let store = Store::load(directory.path().into()).unwrap();
            assert!(store.take_notice().is_none());
            store.read().unwrap().conversations[0].access
        };
        assert_eq!(access(), Access::Auto);
        // An older version drops the field that it does not know when it saves.
        thread.as_object_mut().unwrap().remove("auto");
        fs::write(&path, saved.to_string()).unwrap();
        assert_eq!(access(), Access::Ask);
    }

    #[test]
    fn messages_from_before_several_images_keep_theirs() {
        let id = Uuid::new_v4();
        let read = |fields: serde_json::Value| {
            let mut message = serde_json::json!({"role": "user", "text": "", "failed": false});
            message
                .as_object_mut()
                .unwrap()
                .extend(fields.as_object().unwrap().clone());
            serde_json::from_value::<Message>(message).unwrap()
        };
        assert_eq!(read(serde_json::json!({"imageId": id})).image_ids, [id]);
        for empty in [
            serde_json::json!({"imageId": null}),
            serde_json::json!({"imageIds": []}),
            serde_json::json!({}),
        ] {
            assert!(read(empty).image_ids.is_empty());
        }
        let message = read(serde_json::json!({"imageIds": [id, Uuid::nil()]}));
        let saved = serde_json::to_value(&message).unwrap();
        assert_eq!(saved["imageIds"], serde_json::json!([id, Uuid::nil()]));
        assert_eq!(
            serde_json::from_value::<Message>(saved).unwrap().image_ids,
            [id, Uuid::nil()]
        );
    }

    #[test]
    fn old_threads_keep_codex_and_can_be_pinned_and_renamed() {
        let directory = tempfile::tempdir().unwrap();
        let id = Uuid::new_v4();
        fs::write(directory.path().join("conversations.json"), serde_json::json!({
            "conversations": [{"id": id, "title":"Old", "messages": [], "codexThread":"existing"}]
        }).to_string()).unwrap();
        let store = Store::load(directory.path().into()).unwrap();
        assert!(store
            .edit_thread(id, Some("  ".into()), None, None)
            .is_err());
        store
            .edit_thread(id, Some("  New  ".into()), Some(true), None)
            .unwrap();
        let data = Store::load(directory.path().into())
            .unwrap()
            .read()
            .unwrap();
        let item = &data.conversations[0];
        assert_eq!(item.provider, Provider::Codex);
        assert_eq!(item.codex_thread.as_deref(), Some("existing"));
        assert!(item.pinned);
        assert_eq!(item.title, "New");
    }

    #[test]
    fn folders_survive_reopening_and_removing_one_keeps_its_threads() {
        use FolderChange::*;
        let directory = tempfile::tempdir().unwrap();
        let store = Store::load(directory.path().into()).unwrap();
        let thread = Uuid::new_v4();
        store
            .update(|data| {
                data.conversations.push(Conversation {
                    id: thread,
                    pinned: true,
                    ..Default::default()
                });
                data.organize(Create {
                    name: "  Work  ".into(),
                    thread: Some(thread),
                })
            })
            .unwrap();
        let store = Store::load(directory.path().into()).unwrap();
        let data = store.read().unwrap();
        let id = data.folders[0].id;
        assert_eq!(data.folders[0].name, "Work");
        assert_eq!(data.conversations[0].folder_id, Some(id));
        let change = |action| store.update(|data| data.organize(action));
        assert!(change(Create {
            name: "work".into(),
            thread: None
        })
        .is_err());
        assert!(change(Create {
            name: "Unused".into(),
            thread: Some(Uuid::new_v4())
        })
        .is_err());
        change(Rename {
            id,
            name: "Personal".into(),
        })
        .unwrap();
        change(Move {
            thread,
            folder: None,
        })
        .unwrap();
        assert_eq!(store.read().unwrap().conversations[0].folder_id, None);
        change(Move {
            thread,
            folder: Some(id),
        })
        .unwrap();
        change(Delete { id }).unwrap();
        assert!(change(Move {
            thread,
            folder: Some(id)
        })
        .is_err());
        let data = store.read().unwrap();
        assert!(data.folders.is_empty());
        assert_eq!(data.conversations[0].folder_id, None);
        assert!(data.conversations[0].pinned);
    }

    #[test]
    fn a_snooze_survives_a_reopen_and_ends_early_on_request() {
        let directory = tempfile::tempdir().unwrap();
        let id = Uuid::new_v4();
        let store = Store::load(directory.path().into()).unwrap();
        store
            .update(|data| {
                data.conversations.push(Conversation {
                    id,
                    ..Default::default()
                });
                Ok(())
            })
            .unwrap();
        let before = now();
        store.edit_thread(id, None, None, Some(3)).unwrap();
        assert!(store.edit_thread(id, None, None, Some(169)).is_err());

        let store = Store::load(directory.path().into()).unwrap();
        let until = store.read().unwrap().conversations[0]
            .snoozed_until
            .unwrap();
        assert!((before + 3 * 3600..=now() + 3 * 3600).contains(&until));
        // Another change leaves the snooze alone.
        store.edit_thread(id, None, Some(true), None).unwrap();
        assert_eq!(
            store.read().unwrap().conversations[0].snoozed_until,
            Some(until)
        );
        store.edit_thread(id, None, None, Some(0)).unwrap();
        assert_eq!(store.read().unwrap().conversations[0].snoozed_until, None);
    }

    #[test]
    fn a_reply_stays_unread_after_a_reopen_until_the_user_looks() {
        let directory = tempfile::tempdir().unwrap();
        let (id, other) = (Uuid::new_v4(), Uuid::new_v4());
        let store = Store::load(directory.path().into()).unwrap();
        store
            .update(|data| {
                data.conversations = [id, other]
                    .map(|id| Conversation {
                        id,
                        unread: true,
                        ..Default::default()
                    })
                    .into();
                Ok(())
            })
            .unwrap();

        let store = Store::load(directory.path().into()).unwrap();
        assert!(store.mark_read(id).unwrap());
        assert!(!store.mark_read(id).unwrap());
        assert!(!store.mark_read(Uuid::new_v4()).unwrap());
        let marks = store.view(|data| {
            let threads = data.conversations.iter();
            threads.map(|thread| thread.unread).collect::<Vec<_>>()
        });
        assert_eq!(marks.unwrap(), [false, true]);
    }

    #[test]
    fn screenshots_of_older_versions_move_to_the_new_folder() {
        let directory = tempfile::tempdir().unwrap();
        let old = directory.path().join(OLD_SCREENSHOTS);
        let [first, second] = [Uuid::new_v4(), Uuid::new_v4()];
        // The second start follows an older version that made its folder again.
        for id in [first, second] {
            fs::create_dir_all(&old).unwrap();
            fs::write(old.join(format!("{id}.png")), b"png").unwrap();
            let store = Store::load(directory.path().into()).unwrap();
            assert_eq!(fs::read(store.image_path(id)).unwrap(), b"png");
            assert!(store.image_path(first).exists());
            assert!(!old.exists());
        }
    }

    #[test]
    fn a_deleted_thread_takes_only_its_own_screenshots() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::load(directory.path().into()).unwrap();
        let [removed, kept] = [Uuid::new_v4(), Uuid::new_v4()];
        let [image, lost, other] = [Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4()];
        for id in [image, other] {
            fs::write(store.image_path(id), b"png").unwrap();
        }
        let thread = |id, images: &[Uuid]| Conversation {
            id,
            messages: vec![Message {
                image_ids: images.to_vec(),
                ..Default::default()
            }],
            ..Default::default()
        };
        store
            .update(|data| {
                // One screenshot is already missing from the disk.
                data.conversations = vec![thread(removed, &[lost, image]), thread(kept, &[other])];
                Ok(())
            })
            .unwrap();

        store.delete_thread(removed).unwrap();
        assert!(!store.image_path(image).exists());
        assert!(store.image_path(other).exists());
        assert!(store.delete_thread(removed).is_err());
        let data = Store::load(directory.path().into())
            .unwrap()
            .read()
            .unwrap();
        assert_eq!(data.conversations.len(), 1);
        assert_eq!(data.conversations[0].id, kept);
    }

    #[test]
    fn only_old_threads_without_a_reason_to_stay_are_deleted() {
        let directory = tempfile::tempdir().unwrap();
        let store = Store::load(directory.path().into()).unwrap();
        assert_eq!(store.settings().unwrap().keep_days, 0);
        let thread = |updated_at, pinned, snoozed_until| Conversation {
            id: Uuid::new_v4(),
            updated_at,
            pinned,
            snoozed_until,
            messages: vec![Message {
                image_ids: vec![Uuid::new_v4()],
                ..Default::default()
            }],
            ..Default::default()
        };
        let threads = [
            thread(Some(99), false, None),
            thread(Some(100), false, None),
            thread(Some(1), true, None),
            thread(Some(1), false, Some(200)),
            thread(None, false, None),
            thread(Some(1), false, None),
            thread(Some(1), false, Some(50)),
        ];
        let image = |index: usize| store.image_path(threads[index].messages[0].image_ids[0]);
        for index in 0..threads.len() {
            fs::write(image(index), b"png").unwrap();
        }
        store
            .update(|data| {
                data.conversations = threads.to_vec();
                Ok(())
            })
            .unwrap();

        let busy = threads[5].id;
        assert_eq!(store.delete_old_threads(100, |id| id == busy), Ok(2));
        assert_eq!(store.delete_old_threads(100, |id| id == busy), Ok(0));
        let left = Store::load(directory.path().into())
            .unwrap()
            .read()
            .unwrap()
            .conversations;
        let ids: Vec<_> = left.iter().map(|item| item.id).collect();
        assert_eq!(ids, [1, 2, 3, 4, 5].map(|index| threads[index].id));
        for (index, thread) in threads.iter().enumerate() {
            assert_eq!(image(index).exists(), ids.contains(&thread.id));
        }
    }

    #[test]
    fn claude_thread_round_trips_without_codex_session() {
        let directory = tempfile::tempdir().unwrap();
        let session = Uuid::new_v4();
        let store = Store::load(directory.path().into()).unwrap();
        store
            .update(|data| {
                data.conversations.push(Conversation {
                    id: Uuid::new_v4(),
                    title: "Diagram".into(),
                    pinned: true,
                    provider: Provider::Claude,
                    model: Some("opus".into()),
                    updated_at: Some(123),
                    claude_session: Some(session),
                    messages: vec![Message {
                        usage: Some(Usage {
                            output_tokens: 7,
                            cost_usd: Some(0.02),
                            ..Default::default()
                        }),
                        ..Default::default()
                    }],
                    ..Default::default()
                });
                Ok(())
            })
            .unwrap();
        let data = Store::load(directory.path().into())
            .unwrap()
            .read()
            .unwrap();
        let thread = &data.conversations[0];
        assert_eq!(thread.provider, Provider::Claude);
        assert_eq!(thread.claude_session, Some(session));
        assert_eq!(thread.updated_at, Some(123));
        assert_eq!(thread.model.as_deref(), Some("opus"));
        let usage = thread.messages[0].usage.as_ref().unwrap();
        assert_eq!((usage.output_tokens, usage.cost_usd), (7, Some(0.02)));
        assert_eq!(thread.codex_thread, None);
    }

    #[test]
    fn saves_conversations_and_codex_session_across_reopens() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path().to_path_buf();
        let id = Uuid::new_v4();
        let store = Store::load(root.clone()).unwrap();

        store
            .update(|data| {
                data.conversations.push(Conversation {
                    id,
                    title: "Rendering error".into(),
                    codex_thread: Some("example-session".into()),
                    messages: vec![Message {
                        role: "user".into(),
                        text: "What does this say?".into(),
                        image_ids: vec![Uuid::new_v4()],
                        ..Default::default()
                    }],
                    ..Default::default()
                });
                Ok(())
            })
            .unwrap();
        assert!(store
            .update::<()>(|data| {
                data.conversations.clear();
                Err("cancel write".into())
            })
            .is_err());
        drop(store);

        let data = Store::load(root).unwrap().read().unwrap();
        assert_eq!(data.conversations[0].id, id);
        assert_eq!(
            data.conversations[0].codex_thread.as_deref(),
            Some("example-session")
        );
        assert_eq!(
            data.conversations[0].messages[0].text,
            "What does this say?"
        );
    }
}
