//! What the chat windows know about threads that are not open.
//!
//! A history can hold thousands of messages, so the pages get a short entry for each
//! thread and the messages of the open one only.

use crate::{
    access::Access,
    project,
    store::{Conversation, Data, Folder, Message, Provider, Settings},
};
use serde::Serialize;
use uuid::Uuid;

/// The card next to the list shows this many pictures.
const PICTURES: usize = 5;
const FIRST_LETTERS: usize = 240;
const SNIPPET_LETTERS: usize = 100;
/// Letters of a snippet in front of the text that was found.
const SNIPPET_LEAD: usize = 16;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    id: Uuid,
    title: String,
    pinned: bool,
    folder_id: Option<Uuid>,
    provider: Provider,
    access: Access,
    /// A side question can get full access.
    may_act_aside: bool,
    model: Option<String>,
    effort: Option<String>,
    updated_at: Option<u64>,
    snoozed_until: Option<u64>,
    /// The beginning of the first question.
    first: String,
    /// The first few pictures out of `image_count`.
    images: Vec<Uuid>,
    image_count: usize,
    file_count: usize,
    /// The last question got no reply.
    failed: bool,
    unread: bool,
    /// The folder it works in. Only the windows of Asc get it.
    #[serde(skip_serializing_if = "Option::is_none")]
    project: Option<project::Shown>,
}

impl From<&Conversation> for Entry {
    fn from(thread: &Conversation) -> Self {
        let images = || {
            thread
                .messages
                .iter()
                .flat_map(|message| &message.image_ids)
        };
        let first = thread
            .messages
            .iter()
            .find(|message| message.role == "user");
        Self {
            id: thread.id,
            title: thread.title.clone(),
            pinned: thread.pinned,
            folder_id: thread.folder_id,
            provider: thread.provider,
            access: thread.access,
            may_act_aside: thread.may_act_aside(),
            model: thread.model.clone(),
            effort: thread.effort.clone(),
            updated_at: thread.updated_at,
            snoozed_until: thread.snoozed_until,
            first: first.map_or_else(String::new, |message| {
                message.text.trim().chars().take(FIRST_LETTERS).collect()
            }),
            images: images().take(PICTURES).copied().collect(),
            image_count: images().count(),
            file_count: thread.messages.iter().map(|it| it.files.len()).sum(),
            failed: thread.messages.last().is_some_and(|message| message.failed),
            unread: thread.unread,
            project: None,
        }
    }
}

/// What the saved replies of one provider add up to.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Totals {
    replies: u64,
    tokens: u64,
    cost: f64,
    /// Some replies have no known price.
    unpriced: bool,
}

impl Totals {
    fn add(&mut self, message: &Message) {
        if message.role != "assistant" {
            return;
        }
        self.replies += 1;
        if let Some(usage) = &message.usage {
            self.tokens += usage.input_tokens + usage.output_tokens;
            self.cost += usage.cost_usd.unwrap_or_default();
            self.unpriced |= usage.cost_usd.is_none();
        }
    }
}

#[derive(Default, Serialize)]
pub struct Usage {
    codex: Totals,
    claude: Totals,
}

#[derive(Serialize)]
pub struct Overview {
    settings: Settings,
    conversations: Vec<Entry>,
    folders: Vec<Folder>,
    usage: Usage,
}

impl Overview {
    /// A page in the browser never learns the folders of the user.
    pub fn of(data: &Data, with_folders: bool) -> Self {
        let mut usage = Usage::default();
        for thread in &data.conversations {
            let totals = match thread.provider {
                Provider::Codex => &mut usage.codex,
                Provider::Claude => &mut usage.claude,
            };
            for message in &thread.messages {
                totals.add(message);
            }
        }
        let entries = data.conversations.iter().map(|thread| Entry {
            project: thread
                .project
                .as_ref()
                .filter(|_| with_folders)
                .map(project::Shown::from),
            ..Entry::from(thread)
        });
        Self {
            settings: data.settings.clone(),
            folders: data.folders.clone(),
            conversations: entries.collect(),
            usage,
        }
    }
}

/// The first message of a thread with the text the user looks for.
#[derive(Debug, PartialEq, Serialize)]
pub struct Hit {
    id: Uuid,
    index: usize,
    snippet: String,
}

pub fn search(data: &Data, query: &str) -> Vec<Hit> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Vec::new();
    }
    let find = |thread: &Conversation| {
        let mut messages = thread.messages.iter().enumerate();
        messages.find_map(|(index, message)| {
            let lower = message.text.to_lowercase();
            let start = lower[..lower.find(&query)?].chars().count();
            let start = start.saturating_sub(SNIPPET_LEAD);
            let text = message.text.chars().skip(start).take(SNIPPET_LETTERS);
            Some(Hit {
                id: thread.id,
                index,
                snippet: (start > 0).then_some('…').into_iter().chain(text).collect(),
            })
        })
    };
    data.conversations.iter().filter_map(find).collect()
}

/// A picture from any thread, for the page with all of them.
#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shot {
    pub id: Uuid,
    thread: Uuid,
    title: String,
    /// The message with the picture.
    index: usize,
    /// In seconds. The messages do not have it, so it comes from the file.
    pub saved_at: u64,
}

pub fn shots(data: &Data) -> Vec<Shot> {
    let of_thread = |thread: &Conversation| {
        let messages = thread.messages.iter().enumerate();
        let ids = messages
            .flat_map(|(index, message)| message.image_ids.iter().map(move |id| (index, *id)));
        ids.map(|(index, id)| Shot {
            id,
            thread: thread.id,
            title: thread.title.clone(),
            index,
            saved_at: 0,
        })
        .collect::<Vec<_>>()
    };
    data.conversations.iter().flat_map(of_thread).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::usage;

    fn message(role: &str, text: &str, images: usize) -> Message {
        Message {
            role: role.into(),
            text: text.into(),
            image_ids: (0..images).map(|_| Uuid::new_v4()).collect(),
            ..Default::default()
        }
    }

    fn data() -> Data {
        let mut reply = message("assistant", "Restart the build server first.", 0);
        reply.usage = Some(usage::Usage {
            input_tokens: 100,
            output_tokens: 20,
            cost_usd: Some(0.5),
            ..Default::default()
        });
        let mut failed = message("user", "Again?", 3);
        failed.failed = true;
        let thread = |provider, messages| Conversation {
            id: Uuid::new_v4(),
            provider,
            messages,
            ..Default::default()
        };
        Data {
            conversations: vec![
                thread(
                    Provider::Claude,
                    vec![message("user", "  Why does it fail?", 4), reply, failed],
                ),
                thread(Provider::Codex, vec![message("assistant", "Żółw", 0)]),
            ],
            ..Default::default()
        }
    }

    #[test]
    fn a_thread_in_the_list_carries_no_messages() {
        let overview = Overview::of(&data(), true);
        let entry = &overview.conversations[0];
        assert_eq!(entry.first, "Why does it fail?");
        assert_eq!((entry.images.len(), entry.image_count), (PICTURES, 7));
        assert!(entry.failed);
        assert!(!overview.conversations[1].failed);
        let totals = Totals {
            replies: 1,
            tokens: 120,
            cost: 0.5,
            unpriced: false,
        };
        assert_eq!(overview.usage.claude, totals);
        assert_eq!(overview.usage.codex.replies, 1);
        assert!(!serde_json::to_string(&overview)
            .unwrap()
            .contains("Restart"));
    }

    #[test]
    fn a_page_in_the_browser_learns_no_folder() {
        let mut data = data();
        data.conversations[0].project = Some(Default::default());
        let text = |with_folders| {
            let overview = Overview::of(&data, with_folders);
            serde_json::to_string(&overview).unwrap()
        };
        assert!(text(true).contains("\"folder\""));
        assert!(!text(false).contains("\"folder\"") && !text(false).contains("project"));
    }

    #[test]
    fn every_picture_knows_its_message() {
        let data = data();
        let shots = shots(&data);
        let thread = &data.conversations[0];
        assert!(shots.iter().all(|shot| shot.thread == thread.id));
        assert_eq!(
            shots.iter().map(|shot| shot.index).collect::<Vec<_>>(),
            [0, 0, 0, 0, 2, 2, 2]
        );
        assert_eq!(shots[4].id, thread.messages[2].image_ids[0]);
    }

    #[test]
    fn search_finds_the_first_message_and_cuts_it_around_the_match() {
        let data = data();
        let hits = search(&data, " SERVER ");
        assert_eq!(hits.len(), 1);
        assert_eq!((hits[0].id, hits[0].index), (data.conversations[0].id, 1));
        assert_eq!(hits[0].snippet, "…start the build server first.");
        assert_eq!(search(&data, "żół")[0].snippet, "Żółw");
        assert!(search(&data, " ").is_empty());
        assert!(search(&data, "missing").is_empty());
    }
}
