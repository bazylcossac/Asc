//! Asking an earlier question of a thread again, with another text.
//!
//! The new question waits next to the thread until the provider begins to answer. Only then it
//! takes the place of the old one, and everything after it goes away. So a question that cannot
//! be sent changes nothing.
//!
//! The model forgets the removed part, because the turn goes on in a branch of the session (see
//! `branch.rs`). Without a place for the branch a new session gets the earlier messages as text.

use crate::{
    access::{Action, Outcome},
    chat::{self, require_chat},
    files::{self, File},
    overlay::Overlay,
    store::{now, Conversation, Data, Message, Provider, Store},
    suggestions::Suggesting,
    titles,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};
use tauri::{Manager, WebviewWindow};
use uuid::Uuid;

const CHANGED: &str = "This thread has changed. Look at it again before you edit the question.";
/// The text of the earlier messages, in bytes. As much as the files of one message can have.
const MAX_TEXT: usize = 256 * 1024;
const MAX_IMAGES: usize = 8;
const MAX_DETAIL: usize = 300;

/// The question to replace, and what stays attached to it. The length of the thread and the name
/// of the question tell when the page shows an old state.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    index: usize,
    /// Messages of old versions have none.
    id: Option<Uuid>,
    count: usize,
    pub image_ids: Vec<Uuid>,
    pub files: Vec<Uuid>,
}

/// The thread up to the question, and the files that the question keeps.
pub struct Earlier {
    pub kept: Vec<Message>,
    pub files: Vec<File>,
}

/// Checks the place while no other turn can change the thread.
pub fn read(store: &Store, thread: Uuid, place: &Place) -> Result<Earlier, String> {
    let earlier = store.view(|data| {
        let mut threads = data.conversations.iter();
        let messages = &threads.find(|item| item.id == thread)?.messages;
        let old = messages.get(place.index)?;
        let same = old.role == "user" && old.id == place.id && messages.len() == place.count;
        let own = |id: &Uuid| old.image_ids.contains(id);
        if !same || !place.image_ids.iter().all(own) {
            return None;
        }
        let file = |id: &Uuid| old.files.iter().find(|file| file.id == *id).cloned();
        Some(Earlier {
            kept: messages[..place.index].to_vec(),
            files: place.files.iter().map(file).collect::<Option<_>>()?,
        })
    })?;
    let earlier = earlier.ok_or(CHANGED)?;
    let missing = |id: &&Uuid| !store.image_path(**id).is_file();
    if place.image_ids.iter().any(|id| missing(&id)) {
        return Err("Image is no longer available.".into());
    }
    Ok(earlier)
}

/// A question on its way to the place of an earlier one.
#[derive(Clone, Serialize)]
pub struct Edit {
    pub index: usize,
    pub question: Message,
    #[serde(skip)]
    pub model: Option<String>,
    #[serde(skip)]
    pub effort: Option<String>,
    /// A new session got the earlier messages as text, so their places mean nothing in it.
    #[serde(skip)]
    pub retold: bool,
    /// The question is in the thread.
    #[serde(skip)]
    pub accepted: bool,
}

/// The first question names a thread, unless the user did.
fn rename(thread: &mut Conversation, old: &Message, new: &Message) {
    if thread.messages.iter().any(|message| message.role == "user") {
        return;
    }
    if thread.model_title || thread.title == titles::from_message(&old.text, &old.files) {
        thread.title = titles::from_message(&new.text, &new.files);
        thread.model_title = false;
    }
}

impl Edit {
    /// Puts the question into its place. Returns the removed messages, only with those pictures
    /// and files that nothing else uses.
    pub fn apply(
        &self,
        data: &mut Data,
        thread: Uuid,
        session: Option<String>,
    ) -> Result<Vec<Message>, String> {
        let mut threads = data.conversations.iter();
        let place = threads.position(|item| item.id == thread);
        let mut item = data.conversations.remove(place.ok_or(CHANGED)?);
        if self.index >= item.messages.len() {
            return Err(CHANGED.into());
        }
        let mut removed = item.messages.split_off(self.index);
        rename(&mut item, &removed[0], &self.question);
        if self.retold {
            for message in &mut item.messages {
                message.position = None;
            }
        }
        item.messages.push(self.question.clone());
        item.set_session(session);
        item.model = self.model.clone();
        item.effort = self.effort.clone();
        item.updated_at = Some(now());
        item.snoozed_until = None;
        item.unread = false;
        data.conversations.insert(0, item);

        let messages = || data.conversations.iter().flat_map(|item| &item.messages);
        let images: HashSet<_> = messages().flat_map(|it| &it.image_ids).collect();
        let files: HashSet<_> = messages()
            .flat_map(|it| &it.files)
            .map(|it| it.id)
            .collect();
        for message in &mut removed {
            message.image_ids.retain(|id| !images.contains(id));
            message.files.retain(|file| !files.contains(&file.id));
        }
        Ok(removed)
    }
}

fn cut(text: &str) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match line.char_indices().nth(MAX_DETAIL) {
        Some((end, _)) => format!("{}…", &line[..end]),
        None => line,
    }
}

/// One message as the new session reads it. `pictures` are the attached ones, in their order.
fn tell(root: &Path, message: &Message, pictures: &[Uuid]) -> String {
    let user = message.role == "user";
    let mut lines = vec![String::from(if user { "User:" } else { "You:" })];
    for image in &message.image_ids {
        let number = pictures.iter().position(|id| id == image);
        lines.push(match number {
            Some(index) => format!("[Attached picture {}]", index + 1),
            None => "[A picture that is no longer attached]".into(),
        });
    }
    for answered in &message.answers {
        let answer = answered.answer.as_deref().unwrap_or("(no answer)");
        let (question, answer) = (&answered.question, cut(answer));
        lines.push(format!(
            "[You asked: {question} The user answered: {answer}]"
        ));
    }
    for step in &message.steps {
        let action = match step.action {
            Action::Command => "ran",
            Action::Change => "changed",
            Action::Read => "read",
            Action::Web => "looked up",
            Action::Tool => "used",
        };
        let outcome = match step.outcome {
            Outcome::Done => "",
            Outcome::Refused => " (the user did not allow it)",
            _ => " (it did not finish)",
        };
        lines.push(format!("[You {action}: {}{outcome}]", cut(&step.detail)));
    }
    if !message.files.is_empty() {
        // Codex gets every file as text, which is what is needed here.
        let whole = files::compose(root, Provider::Codex, &message.files, &message.text);
        lines.push(whole.map_or_else(
            |_| {
                let names: Vec<_> = message.files.iter().map(|file| cut(&file.name)).collect();
                let names = names.join(", ");
                format!(
                    "[Files that are no longer attached: {names}]\n{}",
                    message.text
                )
            },
            |(text, _)| text,
        ));
    } else {
        lines.push(message.text.clone());
    }
    if message.failed {
        lines.push(String::from(match user {
            true => "[This message got no reply]",
            false => "[This reply did not finish]",
        }));
    }
    lines.retain(|line| !line.is_empty());
    lines.join("\n")
}

/// The question with the earlier messages in front of it, for a session that has none of them,
/// and the pictures of both. What does not fit is left out, the oldest first.
pub fn retell(
    store: &Store,
    kept: &[Message],
    question: &str,
    images: &[PathBuf],
) -> (String, Vec<PathBuf>) {
    let pictures = kept.iter().flat_map(|message| &message.image_ids).copied();
    let mut pictures: Vec<_> = pictures
        .filter(|id| store.image_path(*id).is_file())
        .collect();
    pictures.drain(..pictures.len().saturating_sub(MAX_IMAGES));
    let mut room = MAX_TEXT;
    let mut told = Vec::new();
    for message in kept.iter().rev() {
        let text = tell(store.root(), message, &pictures);
        let Some(left) = room.checked_sub(text.len()) else {
            told.push("[Older messages are left out, because they are too long.]".into());
            break;
        };
        room = left;
        told.push(text);
    }
    told.reverse();
    let mark = format!("earlier-{}", Uuid::new_v4().simple());
    let mut prompt = String::from("This conversation goes on from another session. Its earlier messages follow as text. What you did in them is done already.");
    if !pictures.is_empty() {
        let count = pictures.len();
        prompt += &format!(" The first {count} attached pictures belong to them.");
    }
    prompt += &format!(
        "\n\n<{mark}>\n{}\n</{mark}>\n\nThe user goes on with this message:\n{question}",
        told.join("\n\n")
    );
    let paths = pictures.iter().map(|id| store.image_path(*id));
    (prompt, paths.chain(images.iter().cloned()).collect())
}

#[tauri::command]
pub async fn edit_message(
    window: WebviewWindow,
    conversation_id: Uuid,
    place: Place,
    text: String,
    model: Option<String>,
    effort: Option<String>,
) -> Result<(), String> {
    require_chat(&window)?;
    window
        .state::<Overlay>()
        .own(window.label(), conversation_id);
    window.state::<Suggesting>().stop(window.label());
    let app = window.app_handle();
    chat::ask_again(app, conversation_id, place, text, model, effort).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        access::{Origin, Step},
        chat::RunState,
        files::{Drafts, Kind},
        followup::Followups,
        limits::Limits,
        questions::Answered,
        queue::Queues,
    };
    use serde_json::json;
    use std::fs;
    use tempfile::TempDir;

    fn message(role: &str, text: &str, images: &[Uuid]) -> Message {
        Message {
            id: (role == "user").then(Uuid::new_v4),
            role: role.into(),
            text: text.into(),
            image_ids: images.to_vec(),
            position: Some(text.into()),
            ..Default::default()
        }
    }

    /// Asc with one thread of three questions. Its pictures are on the disk.
    fn desk(images: &[Uuid; 3]) -> (TempDir, Store, Uuid) {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::load(folder.path().into()).unwrap();
        let thread = Uuid::new_v4();
        for image in images {
            fs::write(store.image_path(*image), b"png").unwrap();
        }
        let messages = vec![
            message("user", "one", &images[..1]),
            message("assistant", "first", &[]),
            message("user", "two", &images[1..2]),
            message("assistant", "second", &[]),
            message("user", "three", &images[2..]),
            message("assistant", "third", &[]),
        ];
        let conversation = Conversation {
            id: thread,
            title: "one".into(),
            unread: true,
            codex_thread: Some("old".into()),
            messages,
            ..Default::default()
        };
        store
            .update(|data| {
                data.conversations = vec![Conversation::default(), conversation];
                Ok(())
            })
            .unwrap();
        (folder, store, thread)
    }

    fn place(store: &Store, thread: Uuid, index: usize) -> Place {
        let data = store.read().unwrap();
        let mut threads = data.conversations.iter();
        let messages = &threads.find(|item| item.id == thread).unwrap().messages;
        let old = &messages[index];
        Place {
            index,
            id: old.id,
            count: messages.len(),
            image_ids: old.image_ids.clone(),
            files: old.files.iter().map(|file| file.id).collect(),
        }
    }

    fn edit(index: usize, question: Message) -> Edit {
        Edit {
            index,
            question,
            model: Some("small".into()),
            effort: None,
            retold: false,
            accepted: false,
        }
    }

    #[test]
    fn an_edited_question_takes_the_rest_of_the_thread_away() {
        let images = [(); 3].map(|()| Uuid::new_v4());
        let (_folder, store, thread) = desk(&images);
        let question = message("user", "Two, again", &images[1..2]);
        let edit = edit(2, question);
        let apply = |data: &mut Data| edit.apply(data, thread, Some("new".into()));
        let messages = store.update(apply).unwrap();
        // The new question still shows the picture of the old one.
        let left: Vec<_> = messages.iter().flat_map(|it| &it.image_ids).collect();
        assert_eq!(left, [&images[2]]);

        let data = store.read().unwrap();
        let item = &data.conversations[0];
        assert_eq!(item.id, thread);
        let texts: Vec<_> = item.messages.iter().map(|it| it.text.as_str()).collect();
        assert_eq!(texts, ["one", "first", "Two, again"]);
        assert_eq!(item.messages[1].position.as_deref(), Some("first"));
        assert_eq!(item.codex_thread.as_deref(), Some("new"));
        assert_eq!((item.unread, item.model.as_deref()), (false, Some("small")));
        // Only the first question names the thread.
        assert_eq!(item.title, "one");
    }

    #[test]
    fn a_session_with_retold_messages_has_none_of_their_places() {
        let (_folder, store, thread) = desk(&[Uuid::nil(); 3]);
        let edit = Edit {
            retold: true,
            ..edit(4, message("user", "Three, again", &[]))
        };
        store
            .update(|data| edit.apply(data, thread, Some("new".into())))
            .unwrap();
        let data = store.read().unwrap();
        let kept = &data.conversations[0].messages[..4];
        assert!(kept.iter().all(|message| message.position.is_none()));
    }

    #[test]
    fn a_title_from_the_first_question_changes_with_it() {
        for (title, model_title, new) in [
            ("one", false, "ONE"),
            ("A model wrote this", true, "ONE"),
            ("Mine", false, "Mine"),
        ] {
            let (_folder, store, thread) = desk(&[Uuid::nil(); 3]);
            store
                .update(|data| {
                    data.conversations[1].title = title.into();
                    data.conversations[1].model_title = model_title;
                    Ok(())
                })
                .unwrap();
            let edit = edit(0, message("user", "ONE", &[]));
            store.update(|data| edit.apply(data, thread, None)).unwrap();
            let data = store.read().unwrap();
            assert_eq!(data.conversations[0].title, new);
            assert_eq!(data.conversations[0].messages.len(), 1);
            assert!(!data.conversations[0].model_title);
        }
    }

    #[test]
    fn a_page_with_an_old_state_changes_nothing() {
        let images = [(); 3].map(|()| Uuid::new_v4());
        let (_folder, store, thread) = desk(&images);
        let good = place(&store, thread, 2);
        let earlier = read(&store, thread, &good).unwrap();
        assert_eq!(earlier.kept.len(), 2);
        let refused = |change: &dyn Fn(&mut Place)| {
            let mut place = good.clone();
            change(&mut place);
            read(&store, thread, &place).is_err()
        };
        assert!(refused(&|it| it.count = 4));
        assert!(refused(&|it| it.id = None));
        assert!(refused(&|it| it.index = 3));
        assert!(refused(&|it| it.index = 9));
        // A page cannot attach a picture or a file of another message this way.
        assert!(refused(&|it| it.image_ids = images[..1].to_vec()));
        assert!(refused(&|it| it.files = vec![Uuid::new_v4()]));
        assert!(!refused(&|it| it.image_ids.clear()));
        fs::remove_file(store.image_path(images[1])).unwrap();
        assert!(refused(&|_| {}));
    }

    #[test]
    fn earlier_messages_are_told_with_what_belongs_to_them() {
        let images = [(); 3].map(|()| Uuid::new_v4());
        let (folder, store, _) = desk(&images);
        fs::remove_file(store.image_path(images[0])).unwrap();
        let file = File {
            id: Uuid::new_v4(),
            name: "notes.txt".into(),
            kind: Kind::Text,
            size: 5,
            text: 5,
            pages: None,
        };
        let path = folder.path().join("Files").join(format!("{}.txt", file.id));
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "PLUMS").unwrap();
        let step = Step::from_claude("1", "Bash", &json!({"command": "cargo\ntest"})).unwrap();
        let kept = [
            message("user", "Look", &images[..2]),
            Message {
                files: vec![file],
                ..message("user", "Read it", &[])
            },
            Message {
                failed: true,
                steps: vec![step],
                answers: vec![Answered {
                    question: "Tea?".into(),
                    answer: Some("Yes".into()),
                }],
                ..message("assistant", "Working", &[])
            },
        ];
        let own = [PathBuf::from("new.png")];
        let (prompt, pictures) = retell(&store, &kept, "Go on", &own);
        assert_eq!(pictures, [store.image_path(images[1]), own[0].clone()]);
        for part in [
            "The first 1 attached pictures belong to them.",
            "[A picture that is no longer attached]\n[Attached picture 1]\nLook",
            "PLUMS",
            "[You asked: Tea? The user answered: Yes]\n[You ran: cargo test (it did not finish)]\nWorking\n[This reply did not finish]",
        ] {
            assert!(prompt.contains(part), "{part}\n\n{prompt}");
        }
        assert!(prompt.ends_with("The user goes on with this message:\nGo on"));

        fs::remove_file(path).unwrap();
        let (prompt, _) = retell(&store, &kept, "Go on", &own);
        assert!(prompt.contains("[Files that are no longer attached: notes.txt]\nRead it"));
    }

    #[test]
    fn a_long_thread_leaves_out_its_oldest_messages() {
        let (_folder, store, _) = desk(&[Uuid::nil(); 3]);
        let long = "ż".repeat(MAX_TEXT / 5);
        let kept: Vec<_> = (0..4)
            .map(|index| message("user", &format!("{index}{long}"), &[]))
            .collect();
        let (prompt, _) = retell(&store, &kept, "Go on", &[]);
        assert!(prompt.len() < MAX_TEXT + 1_000);
        assert!(prompt.contains("Older messages are left out"));
        assert!(!prompt.contains("\n1ż") && prompt.contains("\n2ż") && prompt.contains("\n3ż"));
    }

    /// Runs whole turns in an app without windows.
    #[cfg(not(target_os = "macos"))]
    #[test]
    #[ignore = "requires both signed-in CLIs, sends short prompts and leaves sessions in their folders"]
    fn local_models_forget_what_was_removed() {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::load(folder.path().into()).unwrap();
        let app = tauri::Builder::default()
            .any_thread()
            .manage(RunState::default())
            .manage(Queues::load(&store).unwrap())
            .manage(Limits::load(&store).unwrap())
            .manage(Followups::default())
            .manage(Drafts::default())
            .manage(store)
            .build(crate::context())
            .unwrap();
        let app = app.handle();
        let store = app.state::<Store>();
        let talk = |provider: &'static str, model: &'static str| {
            let store = &store;
            async move {
                let id = Uuid::new_v4();
                store
                    .update(|data| {
                        // With a name no model has to write one.
                        data.conversations.push(Conversation {
                            id,
                            title: "Fruit".into(),
                            provider: serde_json::from_value(json!(provider)).unwrap(),
                            ..Default::default()
                        });
                        Ok(())
                    })
                    .unwrap();
                let thread = || {
                    let data = store.read().unwrap();
                    let mut threads = data.conversations.into_iter();
                    threads.find(|item| item.id == id).unwrap()
                };
                let say = |text: &'static str| async move {
                    let request = json!({"provider": provider, "text": text, "model": model, "effort": "low"});
                    let request = serde_json::from_value(request).unwrap();
                    chat::ask(app, id, request, Origin::App).await.unwrap();
                };
                let again = |index, model: &'static str| async move {
                    let question = "List every fruit I named so far, or say none.".to_owned();
                    let place = place(store, id, index);
                    let model = Some(model.to_owned());
                    chat::ask_again(app, id, place, question, model, Some("low".into())).await
                };
                let reply = || thread().messages.last().unwrap().text.to_lowercase();

                say("My first fruit is an apple. Reply with ok.").await;
                say("My second fruit is a banana. Reply with ok.").await;
                let before = serde_json::to_value(thread()).unwrap();
                let error = again(0, "no-such-model").await.unwrap_err();
                println!("{provider} refuses: {error}");
                assert_eq!(serde_json::to_value(thread()).unwrap(), before);

                let old = thread().session();
                again(2, model).await.unwrap();
                println!("{provider} in a branch: {}", reply());
                assert!(reply().contains("apple") && !reply().contains("banana"));
                assert_eq!(thread().messages.len(), 4);
                assert!(thread().session() != old && thread().session().is_some());
                assert!(thread().messages[1].position.is_some());

                // The next message goes on in the branch, which can be branched again.
                say("My next fruit is a cherry. Reply with ok.").await;
                again(4, model).await.unwrap();
                println!("{provider} in the second branch: {}", reply());
                assert!(reply().contains("apple") && !reply().contains("cherry"));

                // A thread from before Asc noted the places.
                say("My next fruit is a mango. Reply with ok.").await;
                store
                    .update(|data| {
                        let mut threads = data.conversations.iter_mut();
                        let thread = threads.find(|item| item.id == id).unwrap();
                        for message in &mut thread.messages {
                            message.position = None;
                        }
                        Ok(())
                    })
                    .unwrap();
                again(6, model).await.unwrap();
                println!("{provider} from text: {}", reply());
                assert!(reply().contains("apple") && !reply().contains("mango"));

                // A place that the provider does not know.
                store
                    .update(|data| {
                        let mut threads = data.conversations.iter_mut();
                        let thread = threads.find(|item| item.id == id).unwrap();
                        thread.messages[5].position = Some(Uuid::new_v4().to_string());
                        Ok(())
                    })
                    .unwrap();
                again(6, model).await.unwrap();
                println!("{provider} after a lost place: {}", reply());
                assert!(reply().contains("apple") && !reply().contains("mango"));

                again(0, model).await.unwrap();
                println!("{provider} from the start: {}", reply());
                assert!(!reply().contains("apple"));
                assert_eq!(thread().messages.len(), 2);
            }
        };
        tauri::async_runtime::block_on(async {
            tokio::join!(talk("claude", "haiku"), talk("codex", "gpt-6-luna"))
        });
    }
}
