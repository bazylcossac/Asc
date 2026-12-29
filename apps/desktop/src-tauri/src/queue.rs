//! Messages that wait until the reply of their thread ends.
//!
//! They are kept here and not in a page, because two windows can show the same thread and each
//! of them can close while a reply runs. The lock of `Queues` is held whenever a turn from Asc
//! begins or any turn ends, so a message starts once and none is left behind.

use crate::{
    access::Access,
    chat::{self, Begun, RunGuard, RunState},
    edit::Place,
    files::{self, Drafts, File},
    overlay::Overlay,
    project::Project,
    store::{now, Conversation, Data, Provider, Store},
    titles,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::PathBuf,
    sync::{Mutex, MutexGuard, PoisonError},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use uuid::Uuid;

/// A file of its own. Versions before the queue would drop it from the history they save.
const FILE: &str = "queue.json";

/// A message on its way to a thread.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outgoing {
    pub id: Uuid,
    pub provider: Provider,
    pub text: String,
    #[serde(default)]
    pub image_ids: Vec<Uuid>,
    /// The pictures of `image_ids` until they are on the disk.
    #[serde(skip)]
    pub images: Vec<String>,
    #[serde(default)]
    pub files: Vec<File>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    /// The choice for a new thread. A saved thread keeps its own.
    #[serde(flatten, with = "crate::access::saved")]
    pub access: Access,
    /// The earlier question that this one replaces. Such a message never waits in a queue.
    #[serde(skip)]
    pub replaces: Option<Place>,
    /// The folder for a new thread. A saved thread keeps its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project: Option<Project>,
    /// The folder in the list for a new thread. The user can move a saved one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<Uuid>,
}

#[derive(Clone, Default)]
struct Queue {
    messages: Vec<Outgoing>,
    /// Only the user lets it go on.
    paused: bool,
    /// The first message begins its turn. It stays in the list until the thread has it.
    starting: bool,
    /// A message is about to join, once its pictures are saved.
    expects: bool,
}

type Threads = HashMap<Uuid, Queue>;

#[derive(Serialize, Deserialize)]
struct Saved {
    thread: Uuid,
    messages: Vec<Outgoing>,
}

/// A queue as the pages see it.
#[derive(Serialize)]
pub struct Shown {
    paused: bool,
    messages: Vec<Item>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    id: Uuid,
    text: String,
    image_ids: Vec<Uuid>,
    files: Vec<File>,
    model: Option<String>,
    starting: bool,
}

pub struct Queues {
    path: PathBuf,
    threads: Mutex<Threads>,
    /// Messages join in the order they were sent, also when the first one has large pictures.
    order: tokio::sync::Mutex<()>,
}

fn has_thread(data: &Data, thread: Uuid) -> bool {
    data.conversations.iter().any(|item| item.id == thread)
}

/// Gives a queue its thread when the first message of that thread never got into it.
fn adopt(store: &Store, thread: Uuid, message: &Outgoing) -> Result<(), String> {
    if store.view(|data| has_thread(data, thread))? {
        return Ok(());
    }
    let mut conversation = Conversation {
        id: thread,
        title: titles::from_message(&message.text, &message.files),
        provider: message.provider,
        access: message.access,
        model: message.model.clone(),
        effort: message.effort.clone(),
        updated_at: Some(now()),
        project: message.project.clone(),
        ..Default::default()
    };
    store.update(|data| {
        // The user may have deleted it while the message waited.
        conversation.folder_id = message.folder_id.filter(|id| data.has_folder(*id));
        data.conversations.insert(0, conversation);
        Ok(())
    })
}

fn keep_thread(store: &Store, thread: Uuid, message: &Outgoing) {
    if let Err(error) = adopt(store, thread, message) {
        eprintln!("Asc could not save the thread of a queue: {error}");
    }
}

fn delete_images(store: &Store, ids: &[Uuid]) {
    for id in ids {
        let _ = fs::remove_file(store.image_path(*id));
    }
}

fn delete_attachments(store: &Store, message: &Outgoing) {
    delete_images(store, &message.image_ids);
    for file in &message.files {
        let _ = files::remove(store.root(), file.id);
    }
}

/// Starts the first message of a queue in a thread without a reply.
fn start_first(
    queue: &mut Queue,
    run: &RunState,
    thread: Uuid,
) -> Result<Option<(Outgoing, Begun)>, String> {
    if queue.paused || run.is_running(thread) {
        return Ok(None);
    }
    let Some(first) = queue.messages.first().cloned() else {
        return Ok(None);
    };
    match run.begin(thread) {
        Ok(begun) => {
            queue.starting = true;
            Ok(Some((first, begun)))
        }
        Err(error) => {
            // A page in the browser can begin a turn in between, and the queue follows it.
            queue.paused = !run.is_running(thread);
            Err(error)
        }
    }
}

impl Queues {
    /// Reads what waited when Asc closed. It stays paused until the user goes on with it.
    pub fn load(store: &Store) -> Result<Self, String> {
        let path = store.root().join(FILE);
        let saved: Vec<Saved> = match fs::read(&path) {
            Ok(bytes) => serde_json::from_slice(&bytes).or_else(|error| {
                eprintln!("Asc could not read the queued messages: {error}");
                let copy = store.root().join(format!("queue-damaged-{}.json", now()));
                fs::rename(&path, copy).map_err(|error| error.to_string())?;
                Ok::<_, String>(Vec::new())
            })?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error.to_string()),
        };
        let mut threads = Threads::new();
        for Saved {
            thread,
            mut messages,
        } in saved
        {
            // Asc can stop between the save of the thread and the save of its queue.
            let sent = store.view(|data| {
                let known = data.conversations.iter().find(|item| item.id == thread);
                let messages = known.into_iter().flat_map(|item| &item.messages);
                messages.filter_map(|item| item.id).collect::<Vec<_>>()
            })?;
            messages.retain(|message| !sent.contains(&message.id));
            if let Some(first) = messages.first() {
                adopt(store, thread, first)?;
                let queue = Queue {
                    messages,
                    paused: true,
                    ..Default::default()
                };
                threads.insert(thread, queue);
            }
        }
        Ok(Self {
            path,
            threads: Mutex::new(threads),
            order: tokio::sync::Mutex::default(),
        })
    }

    fn lock(&self) -> MutexGuard<'_, Threads> {
        self.threads.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub async fn order(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.order.lock().await
    }

    /// Changes which messages wait. Without a saved file nothing changes.
    fn update<T>(
        &self,
        threads: &mut Threads,
        change: impl FnOnce(&mut Threads) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut next = threads.clone();
        let result = change(&mut next)?;
        next.retain(|_, queue| !queue.messages.is_empty() || queue.expects);
        let saved: Vec<_> = next
            .iter()
            .filter(|(_, queue)| !queue.messages.is_empty())
            .map(|(thread, queue)| Saved {
                thread: *thread,
                messages: queue.messages.clone(),
            })
            .collect();
        let folder = self.path.parent().ok_or("The queue has no folder.")?;
        let mut file =
            tempfile::NamedTempFile::new_in(folder).map_err(|error| error.to_string())?;
        let bytes = serde_json::to_vec(&saved).map_err(|error| error.to_string())?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|error| error.to_string())?;
        file.persist(&self.path)
            .map_err(|error| error.to_string())?;
        *threads = next;
        Ok(result)
    }

    /// Begins a turn for a new message. `None` when the thread answers, and then the message has
    /// to `join` the queue. A paused queue does not hold up what the user sends now.
    pub fn begin(&self, run: &RunState, thread: Uuid) -> Result<Option<Begun>, String> {
        let mut threads = self.lock();
        if run.is_running(thread) {
            threads.entry(thread).or_default().expects = true;
            return Ok(None);
        }
        run.begin(thread).map(Some)
    }

    /// Begins the turn of an edited question. A message that waits was written for the thread as
    /// it is, so nothing may wait in it.
    pub fn begin_edit(&self, run: &RunState, thread: Uuid) -> Result<Begun, String> {
        let threads = self.lock();
        if threads.contains_key(&thread) {
            return Err("Send or remove the queued messages before you edit a question.".into());
        }
        run.begin(thread)
    }

    /// Adds a message after `begin`, or gives up its place when it could not be saved. Returns
    /// the turn to take when the reply has ended in the meantime.
    pub fn join(
        &self,
        run: &RunState,
        store: &Store,
        thread: Uuid,
        message: Result<Outgoing, String>,
    ) -> Result<Option<(Outgoing, Begun)>, String> {
        let mut threads = self.lock();
        if let Some(queue) = threads.get_mut(&thread) {
            queue.expects = false;
        }
        let joined = message.and_then(|message| {
            self.update(&mut threads, |threads| {
                threads.entry(thread).or_default().messages.push(message);
                Ok(())
            })
        });
        if joined.is_err() {
            // A pause must not wait here for messages of a later reply.
            threads.retain(|_, queue| !queue.messages.is_empty());
        }
        joined?;
        let queue = threads.get_mut(&thread).ok_or("The queue is empty.")?;
        // The message is safe in the queue, so a turn that cannot start is no error here.
        let next = start_first(queue, run, thread).unwrap_or_default();
        if next.is_none() && !run.is_running(thread) {
            keep_thread(store, thread, &queue.messages[0]);
        }
        Ok(next)
    }

    /// The thread has the message now, so it leaves the queue.
    pub fn sent(&self, thread: Uuid, id: Uuid) {
        let mut threads = self.lock();
        let waits = |queue: &Queue| queue.messages.iter().any(|item| item.id == id);
        if !threads.get(&thread).is_some_and(waits) {
            return;
        }
        let saved = self.update(&mut threads, |threads| {
            if let Some(queue) = threads.get_mut(&thread) {
                queue.messages.retain(|item| item.id != id);
                queue.starting = false;
            }
            Ok(())
        });
        if let Err(error) = saved {
            eprintln!("Asc could not save the queue: {error}");
            // The next start of Asc finds the message in the thread and drops it from the file.
            if let Some(queue) = threads.get_mut(&thread) {
                queue.messages.retain(|item| item.id != id);
                queue.starting = false;
            }
        }
    }

    /// Ends a turn. The next message takes it over, unless the reply failed or was stopped.
    pub fn finish(
        &self,
        run: &RunState,
        store: &Store,
        active: RunGuard,
        ended_well: bool,
    ) -> Option<(Outgoing, Begun)> {
        let mut threads = self.lock();
        let thread = active.thread();
        let queue = threads.get_mut(&thread)?;
        queue.starting = false;
        // Stop can come after the last word of a reply.
        queue.paused |= !ended_well || run.is_stopped(thread);
        let first = queue.messages.first()?.clone();
        if queue.paused {
            keep_thread(store, thread, &first);
            return None;
        }
        // Without a gap no other thread can take the place of this one.
        match run.renew(&active) {
            Ok(cancelled) => {
                queue.starting = true;
                Some((first, (active, cancelled)))
            }
            Err(_) => {
                queue.paused = true;
                None
            }
        }
    }

    /// Lets a paused queue go on: now, or after the reply that runs.
    pub fn resume(
        &self,
        run: &RunState,
        thread: Uuid,
    ) -> Result<Option<(Outgoing, Begun)>, String> {
        let mut threads = self.lock();
        let Some(queue) = threads.get_mut(&thread) else {
            return Ok(None);
        };
        queue.paused = false;
        start_first(queue, run, thread)
    }

    /// Begins the turn of a thread that waited for a limit. The queue, which the limit had
    /// paused, goes on after it.
    pub fn begin_waiting(
        &self,
        run: &RunState,
        thread: Uuid,
        message: impl FnOnce() -> Option<Outgoing>,
    ) -> Option<(Outgoing, Begun)> {
        let mut threads = self.lock();
        let begun = run.begin(thread).ok()?;
        let message = message()?;
        if let Some(queue) = threads.get_mut(&thread) {
            queue.paused = false;
        }
        Some((message, begun))
    }

    /// Takes a message out before it is sent.
    pub fn remove(&self, thread: Uuid, id: Uuid) -> Result<Outgoing, String> {
        self.update(&mut self.lock(), |threads| {
            let queue = threads.get_mut(&thread);
            let queue = queue.ok_or("This message has already been sent.")?;
            let index = queue.messages.iter().position(|item| item.id == id);
            match index {
                Some(index) if index > 0 || !queue.starting => Ok(queue.messages.remove(index)),
                _ => Err("This message has already been sent.".into()),
            }
        })
    }

    /// Deletes a thread with everything that waits in it.
    pub fn delete_thread(&self, run: &RunState, store: &Store, thread: Uuid) -> Result<(), String> {
        let mut threads = self.lock();
        if run.is_running(thread) {
            return Err("Stop the reply before you delete this thread.".into());
        }
        let deleted = store.delete_thread(thread);
        // A picture can stay on the disk after the thread is gone.
        if store.view(|data| has_thread(data, thread))? {
            return deleted;
        }
        if threads.contains_key(&thread) {
            let queue = self.update(&mut threads, |threads| Ok(threads.remove(&thread)))?;
            for message in queue.into_iter().flat_map(|queue| queue.messages) {
                delete_attachments(store, &message);
            }
        }
        deleted
    }

    /// Removes old threads. One with a message that waits stays, like one that answers and those
    /// in `kept`.
    pub fn delete_old_threads(
        &self,
        run: &RunState,
        store: &Store,
        before: u64,
        kept: &[Uuid],
    ) -> Result<usize, String> {
        let threads = self.lock();
        store.delete_old_threads(before, |id| {
            run.is_running(id) || threads.contains_key(&id) || kept.contains(&id)
        })
    }

    /// The files of the messages that wait.
    pub fn files(&self) -> Vec<Uuid> {
        let threads = self.lock();
        let messages = threads.values().flat_map(|queue| &queue.messages);
        let files = messages.flat_map(|message| &message.files);
        files.map(|file| file.id).collect()
    }

    /// The threads that have a message waiting.
    pub fn waiting(&self) -> Vec<Uuid> {
        self.lock().keys().copied().collect()
    }

    pub fn list(&self, run: &RunState) -> HashMap<Uuid, Shown> {
        let threads = self.lock();
        let shown = threads
            .iter()
            .filter(|(_, queue)| !queue.messages.is_empty());
        let shown = shown.map(|(thread, queue)| {
            let messages = queue.messages.iter().enumerate();
            let messages = messages.map(|(index, message)| Item {
                id: message.id,
                text: message.text.clone(),
                image_ids: message.image_ids.clone(),
                files: message.files.clone(),
                model: message.model.clone(),
                starting: queue.starting && index == 0,
            });
            let shown = Shown {
                // Without a reply nothing would start it, so the user needs the button.
                paused: queue.paused || !run.is_running(*thread),
                messages: messages.collect(),
            };
            (*thread, shown)
        });
        shown.collect()
    }
}

/// A queued message that goes back to the message field.
#[derive(Serialize)]
pub struct Returned {
    text: String,
    images: Vec<String>,
    files: Vec<File>,
    model: Option<String>,
    effort: Option<String>,
}

#[tauri::command(async)]
pub fn edit_queued(
    window: WebviewWindow,
    conversation_id: Uuid,
    id: Uuid,
) -> Result<Returned, String> {
    chat::require_chat(&window)?;
    let app = window.app_handle();
    let message = app.state::<Queues>().remove(conversation_id, id)?;
    let pictures = message.image_ids.iter();
    let images = pictures.filter_map(|id| chat::image(app, *id).ok());
    // They go on waiting on the disk, now for the draft.
    app.state::<Drafts>().put(&message.files);
    let returned = Returned {
        images: images.collect(),
        files: message.files,
        text: message.text,
        model: message.model,
        effort: message.effort,
    };
    delete_images(&app.state::<Store>(), &message.image_ids);
    let _ = app.emit("asc:conversations-changed", ());
    Ok(returned)
}

#[tauri::command(async)]
pub fn remove_queued(window: WebviewWindow, conversation_id: Uuid, id: Uuid) -> Result<(), String> {
    chat::require_chat(&window)?;
    let app = window.app_handle();
    let message = app.state::<Queues>().remove(conversation_id, id)?;
    delete_attachments(&app.state::<Store>(), &message);
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

#[tauri::command(async)]
pub fn resume_queue(window: WebviewWindow, conversation_id: Uuid) -> Result<(), String> {
    chat::require_chat(&window)?;
    let app: &AppHandle = window.app_handle();
    let next = app
        .state::<Queues>()
        .resume(&app.state::<RunState>(), conversation_id)?;
    // A question of the model belongs to the window that went on.
    app.state::<Overlay>().own(window.label(), conversation_id);
    if let Some((message, begun)) = next {
        chat::follow(app.clone(), conversation_id, message, begun);
    }
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Message;
    use tempfile::TempDir;

    struct Desk {
        folder: TempDir,
        store: Store,
        run: RunState,
        queues: Queues,
        thread: Uuid,
    }

    /// Asc with one thread that already exists.
    fn desk() -> Desk {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::load(folder.path().into()).unwrap();
        let thread = Uuid::new_v4();
        store
            .update(|data| {
                data.conversations.push(Conversation {
                    id: thread,
                    ..Default::default()
                });
                Ok(())
            })
            .unwrap();
        let queues = Queues::load(&store).unwrap();
        Desk {
            folder,
            store,
            run: RunState::default(),
            queues,
            thread,
        }
    }

    fn message(text: &str) -> Outgoing {
        Outgoing {
            id: Uuid::new_v4(),
            text: text.into(),
            ..Default::default()
        }
    }

    impl Desk {
        /// Sends like a window does. A message either begins a turn or waits.
        fn send(&self, message: Outgoing) -> Option<Begun> {
            let begun = self.queues.begin(&self.run, self.thread).unwrap();
            if begun.is_none() {
                let next = self
                    .queues
                    .join(&self.run, &self.store, self.thread, Ok(message));
                assert!(next.unwrap().is_none());
            }
            begun
        }

        fn finish(&self, begun: Begun, ended_well: bool) -> Option<(Outgoing, Begun)> {
            self.queues
                .finish(&self.run, &self.store, begun.0, ended_well)
        }

        /// What a turn does once its question is in the thread.
        fn store(&self, message: &Outgoing) {
            self.store
                .update(|data| {
                    data.conversations[0].messages.push(Message {
                        id: Some(message.id),
                        text: message.text.clone(),
                        ..Default::default()
                    });
                    Ok(())
                })
                .unwrap();
            self.queues.sent(self.thread, message.id);
        }

        fn waiting(&self) -> Vec<String> {
            let list = self.queues.list(&self.run);
            let messages = list.get(&self.thread).into_iter();
            let messages = messages.flat_map(|queue| &queue.messages);
            messages.map(|message| message.text.clone()).collect()
        }

        fn paused(&self) -> bool {
            self.queues.list(&self.run)[&self.thread].paused
        }
    }

    #[test]
    fn messages_follow_one_after_another() {
        let desk = desk();
        let first = desk.send(message("one")).unwrap();
        assert!(desk.send(message("two")).is_none());
        assert!(desk.send(message("three")).is_none());
        assert_eq!(desk.waiting(), ["two", "three"]);
        assert!(!desk.paused());

        let (two, begun) = desk.finish(first, true).unwrap();
        assert_eq!(two.text, "two");
        // It stays visible until the thread has it.
        assert_eq!(desk.waiting(), ["two", "three"]);
        desk.store(&two);
        assert_eq!(desk.waiting(), ["three"]);
        // One sent now goes to the end.
        assert!(desk.send(message("four")).is_none());

        let (three, begun) = desk.finish(begun, true).unwrap();
        assert_eq!(three.text, "three");
        desk.store(&three);
        let (four, begun) = desk.finish(begun, true).unwrap();
        assert_eq!(four.text, "four");
        desk.store(&four);
        assert!(desk.finish(begun, true).is_none());
        assert!(!desk.run.is_running(desk.thread));
        assert!(desk.waiting().is_empty());
    }

    #[test]
    fn a_failed_or_stopped_reply_pauses_the_queue() {
        let desk = desk();
        let begun = desk.send(message("one")).unwrap();
        desk.send(message("two"));
        desk.send(message("three"));
        assert!(desk.finish(begun, false).is_none());
        assert!(!desk.run.is_running(desk.thread));
        assert!(desk.paused());

        // A new message goes first, and the queue still waits for the user.
        let begun = desk.send(message("now")).unwrap();
        assert!(desk.send(message("four")).is_none());
        assert!(desk.finish(begun, true).is_none());
        assert_eq!(desk.waiting(), ["two", "three", "four"]);
        assert!(desk.paused());

        let resume = || desk.queues.resume(&desk.run, desk.thread).unwrap();
        let (two, begun) = resume().unwrap();
        assert_eq!(two.text, "two");
        desk.store(&two);
        // Stop came after the end of the reply and before its save.
        desk.run.cancel(desk.thread);
        assert!(desk.finish(begun, true).is_none());
        assert!(desk.paused());

        let (three, begun) = resume().unwrap();
        desk.store(&three);
        assert_eq!(desk.finish(begun, true).unwrap().0.text, "four");
    }

    #[test]
    fn an_old_thread_stays_while_a_message_waits_in_it() {
        let desk = desk();
        let begun = desk.send(message("one")).unwrap();
        desk.send(message("two"));
        desk.finish(begun, false);
        desk.store
            .update(|data| {
                data.conversations[0].updated_at = Some(1);
                Ok(())
            })
            .unwrap();
        let delete = || {
            desk.queues
                .delete_old_threads(&desk.run, &desk.store, 100, &[])
        };
        assert_eq!(desk.queues.waiting(), [desk.thread]);
        assert_eq!(delete(), Ok(0));

        let two = desk.queues.list(&desk.run)[&desk.thread].messages[0].id;
        desk.queues.remove(desk.thread, two).unwrap();
        assert_eq!(delete(), Ok(1));
    }

    #[test]
    fn a_queue_goes_on_after_the_reply_that_runs() {
        let desk = desk();
        let begun = desk.send(message("one")).unwrap();
        desk.send(message("two"));
        desk.finish(begun, false);
        let begun = desk.send(message("now")).unwrap();
        assert!(desk.paused());
        assert!(desk
            .queues
            .resume(&desk.run, desk.thread)
            .unwrap()
            .is_none());
        assert!(!desk.paused());
        assert_eq!(desk.finish(begun, true).unwrap().0.text, "two");
    }

    #[test]
    fn a_message_is_sent_once() {
        let desk = desk();
        let begun = desk.send(message("one")).unwrap();
        desk.send(message("two"));
        desk.finish(begun, false);
        let resume = || desk.queues.resume(&desk.run, desk.thread).unwrap();
        // Two windows can show the same button.
        let (two, begun) = resume().unwrap();
        assert!(resume().is_none());
        // A message that is on its way can be neither edited nor removed.
        assert!(desk.queues.remove(desk.thread, two.id).is_err());
        desk.store(&two);
        assert!(desk.queues.remove(desk.thread, two.id).is_err());
        assert!(desk.finish(begun, true).is_none());
        assert!(resume().is_none());

        // A turn that ended before it saved its question leaves the message in the queue.
        let begun = desk.send(message("three")).unwrap();
        desk.send(message("four"));
        let (_, begun) = desk.finish(begun, true).unwrap();
        assert!(desk.finish(begun, false).is_none());
        assert_eq!(desk.waiting(), ["four"]);
        assert_eq!(resume().unwrap().0.text, "four");
    }

    #[test]
    fn a_reply_that_ends_while_pictures_are_saved_loses_no_message() {
        for ended_well in [true, false] {
            let desk = desk();
            let begun = desk.send(message("one")).unwrap();
            let join = |message| {
                desk.queues
                    .join(&desk.run, &desk.store, desk.thread, message)
            };
            assert!(desk.queues.begin(&desk.run, desk.thread).unwrap().is_none());
            assert!(desk.finish(begun, ended_well).is_none());
            // After Stop the message must not start by itself.
            let next = join(Ok(message("two"))).unwrap();
            assert_eq!(next.is_some(), ended_well);
            assert_eq!(desk.waiting(), ["two"]);
            assert_eq!(desk.paused(), !ended_well);
        }

        // A picture that cannot be saved gives the place up, together with the pause.
        let desk = desk();
        let begun = desk.send(message("one")).unwrap();
        desk.queues.begin(&desk.run, desk.thread).unwrap();
        assert!(desk.finish(begun, false).is_none());
        let refused = Err("This image is too large.".into());
        assert!(desk
            .queues
            .join(&desk.run, &desk.store, desk.thread, refused)
            .is_err());
        assert!(desk.waiting().is_empty());
        let begun = desk.send(message("two")).unwrap();
        desk.send(message("three"));
        assert_eq!(desk.finish(begun, true).unwrap().0.text, "three");
    }

    #[test]
    fn the_next_message_needs_no_free_place() {
        let desk = desk();
        let begun = desk.send(message("one")).unwrap();
        desk.send(message("two"));
        let mut others = Vec::new();
        while let Ok(begun) = desk.run.begin(Uuid::new_v4()) {
            others.push(begun);
        }
        let (two, begun) = desk.finish(begun, true).unwrap();
        desk.store(&two);
        desk.send(message("three"));
        desk.finish(begun, false);

        // A paused queue does need one, and stays as it is without it.
        others.push(desk.run.begin(Uuid::new_v4()).unwrap());
        assert!(desk.queues.resume(&desk.run, desk.thread).is_err());
        assert!(desk.paused());
        others.pop();
        let next = desk.queues.resume(&desk.run, desk.thread).unwrap();
        assert_eq!(next.unwrap().0.text, "three");
    }

    #[test]
    fn a_quit_starts_nothing_more() {
        let desk = desk();
        let begun = desk.send(message("one")).unwrap();
        desk.send(message("two"));
        desk.run.stop_before_exit();
        assert!(desk.finish(begun, true).is_none());
        assert_eq!(desk.waiting(), ["two"]);
        assert!(desk.queues.resume(&desk.run, desk.thread).is_err());
    }

    #[test]
    fn a_queue_comes_back_paused() {
        let desk = desk();
        let image = Uuid::new_v4();
        let two = Outgoing {
            image_ids: vec![image],
            model: Some("opus".into()),
            effort: Some("high".into()),
            access: Access::Auto,
            ..message("two")
        };
        let begun = desk.send(message("one")).unwrap();
        desk.send(two.clone());
        desk.send(message("three"));

        // Asc stopped after it saved the message in the thread, and before the queue.
        let before = fs::read(&desk.queues.path).unwrap();
        let (sent, begun) = desk.finish(begun, true).unwrap();
        desk.store(&sent);
        fs::write(&desk.queues.path, &before).unwrap();
        let queues = Queues::load(&desk.store).unwrap();
        let list = queues.list(&desk.run);
        assert_eq!(list[&desk.thread].messages.len(), 1);
        assert_eq!(list[&desk.thread].messages[0].text, "three");
        drop(begun);

        // It stopped earlier, so the message is only in the queue.
        desk.store
            .update(|data| {
                data.conversations[0].messages.clear();
                Ok(())
            })
            .unwrap();
        let run = RunState::default();
        let store = Store::load(desk.folder.path().into()).unwrap();
        let queues = Queues::load(&store).unwrap();
        assert!(queues.list(&run)[&desk.thread].paused);
        let (first, _begun) = queues.resume(&run, desk.thread).unwrap().unwrap();
        assert_eq!(first, two);
    }

    #[test]
    fn a_queue_without_its_thread_gets_one() {
        let desk = desk();
        // The first message of a new thread fails before it is saved, as without a sign-in.
        let thread = Uuid::new_v4();
        let begun = desk.queues.begin(&desk.run, thread).unwrap().unwrap();
        desk.queues.begin(&desk.run, thread).unwrap();
        let next = Outgoing {
            provider: Provider::Claude,
            access: Access::Auto,
            ..message("What is this?")
        };
        // Its reply can end first.
        desk.finish(begun, false);
        let join = desk.queues.join(&desk.run, &desk.store, thread, Ok(next));
        assert!(join.unwrap().is_none());
        let find = |store: &Store| {
            let data = store.read().unwrap();
            let mut threads = data.conversations.into_iter();
            threads.find(|item| item.id == thread)
        };
        let made = find(&desk.store).unwrap();
        assert_eq!(made.title, "What is this?");
        assert_eq!(
            (made.provider, made.access),
            (Provider::Claude, Access::Auto)
        );

        // The history was damaged and set aside, and the queue is still there.
        desk.store
            .update(|data| {
                data.conversations.clear();
                Ok(())
            })
            .unwrap();
        let queues = Queues::load(&desk.store).unwrap();
        assert!(find(&desk.store).is_some());
        assert_eq!(queues.list(&desk.run)[&thread].messages.len(), 1);
    }

    #[test]
    fn a_thread_made_for_a_queue_is_in_its_folder() {
        let desk = desk();
        desk.store
            .update(|data| {
                data.organize(crate::store::FolderChange::Create {
                    name: "Work".into(),
                    thread: None,
                })
            })
            .unwrap();
        let folder = desk.store.read().unwrap().folders[0].id;
        for (chosen, expected) in [(folder, Some(folder)), (Uuid::new_v4(), None)] {
            let thread = Uuid::new_v4();
            let waits = Outgoing {
                folder_id: Some(chosen),
                ..message("What is this?")
            };
            adopt(&desk.store, thread, &waits).unwrap();
            let data = desk.store.read().unwrap();
            let mut threads = data.conversations.iter();
            let made = threads.find(|item| item.id == thread).unwrap();
            assert_eq!(made.folder_id, expected);
        }
    }

    #[test]
    fn a_damaged_queue_is_set_aside() {
        let desk = desk();
        fs::write(&desk.queues.path, b"[{").unwrap();
        let queues = Queues::load(&desk.store).unwrap();
        assert!(queues.list(&desk.run).is_empty());
        let kept = fs::read_dir(desk.folder.path()).unwrap();
        let mut names = kept.map(|file| file.unwrap().file_name().into_string().unwrap());
        assert!(names.any(|name| name.starts_with("queue-damaged-")));
    }

    #[test]
    fn the_last_removed_message_ends_the_pause() {
        let desk = desk();
        let begun = desk.send(message("one")).unwrap();
        let two = message("two");
        desk.send(two.clone());
        desk.finish(begun, false);
        assert_eq!(desk.queues.remove(desk.thread, two.id).unwrap(), two);
        assert!(desk.waiting().is_empty());

        let begun = desk.send(message("three")).unwrap();
        desk.send(message("four"));
        assert!(!desk.paused());
        assert_eq!(desk.finish(begun, true).unwrap().0.text, "four");
    }

    #[test]
    fn a_question_is_edited_only_when_nothing_runs_or_waits() {
        let desk = desk();
        let edit = || desk.queues.begin_edit(&desk.run, desk.thread);
        let begun = desk.send(message("one")).unwrap();
        assert!(edit().is_err());
        let two = message("two");
        desk.send(two.clone());
        desk.finish(begun, false);
        // The reply has ended, but a message still waits.
        assert!(edit().is_err());
        desk.queues.remove(desk.thread, two.id).unwrap();
        let begun = edit().unwrap();
        // A new message waits for the edited question like for any other.
        assert!(desk.send(message("three")).is_none());
        assert_eq!(desk.finish(begun, true).unwrap().0.text, "three");
    }

    #[test]
    fn a_deleted_thread_takes_its_queue_along() {
        let desk = desk();
        let image = Uuid::new_v4();
        fs::write(desk.store.image_path(image), b"png").unwrap();
        let begun = desk.send(message("one")).unwrap();
        desk.send(Outgoing {
            image_ids: vec![image],
            ..message("two")
        });
        let delete = || {
            desk.queues
                .delete_thread(&desk.run, &desk.store, desk.thread)
        };
        assert!(delete().is_err());
        assert_eq!(desk.waiting(), ["two"]);
        desk.finish(begun, false);
        delete().unwrap();
        assert!(!desk.store.image_path(image).exists());
        assert!(desk.waiting().is_empty());
        let queues = Queues::load(&desk.store).unwrap();
        assert!(queues.list(&desk.run).is_empty());
        assert!(desk.store.read().unwrap().conversations.is_empty());
    }
}
