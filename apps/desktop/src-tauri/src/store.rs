use crate::app_icon::AppIcon;
use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::PathBuf, sync::Mutex};
use uuid::Uuid;

pub const DEFAULT_SHORTCUT: &str = "CommandOrControl+Shift+9";

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub shortcut: String,
    #[serde(default)]
    pub app_icon: AppIcon,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            shortcut: DEFAULT_SHORTCUT.into(),
            app_icon: AppIcon::default(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub role: String,
    pub text: String,
    pub image_id: Option<Uuid>,
    pub failed: bool,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: Uuid,
    pub title: String,
    pub messages: Vec<Message>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub codex_thread: Option<String>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Data {
    pub settings: Settings,
    pub conversations: Vec<Conversation>,
}

pub struct Store {
    root: PathBuf,
    data: Mutex<Data>,
}

impl Store {
    pub fn load(root: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(root.join("images")).map_err(|error| error.to_string())?;
        let data = match fs::read(root.join("conversations.json")) {
            Ok(bytes) => serde_json::from_slice(&bytes)
                .map_err(|error| format!("Asc could not read its conversation history: {error}"))?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Data::default(),
            Err(error) => return Err(error.to_string()),
        };
        Ok(Self {
            root,
            data: Mutex::new(data),
        })
    }

    pub fn image_path(&self, id: Uuid) -> PathBuf {
        self.root.join("images").join(format!("{id}.png"))
    }

    pub fn workspace(&self) -> PathBuf {
        self.root.join("workspace")
    }

    pub fn read(&self) -> Result<Data, String> {
        self.data
            .lock()
            .map(|data| data.clone())
            .map_err(|error| error.to_string())
    }

    pub fn settings(&self) -> Result<Settings, String> {
        self.data
            .lock()
            .map(|data| data.settings.clone())
            .map_err(|error| error.to_string())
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
        serde_json::to_writer(&mut file, &next).map_err(|error| error.to_string())?;
        file.flush()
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
                        image_id: Some(Uuid::new_v4()),
                        failed: false,
                    }],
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
