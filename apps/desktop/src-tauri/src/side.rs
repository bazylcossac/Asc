//! A short question next to a thread, such as what a word in the reply means.
//!
//! The model knows the thread up to its last finished reply, because the question goes to a
//! branch of the session (see `branch.rs`). Neither Asc nor the CLI saves that branch: it lives in
//! one program, which answers every question of the panel and ends with it. So the thread and its
//! session never change.
//!
//! The answer is only text, whatever the thread may do. The program starts with Chat access and
//! nobody answers a tool call. A branch still brings the instructions of its session along, so
//! the first question says what is different.

use crate::{
    branch::{Start, LOST},
    chat::{self, RunState},
    claude, codex, edit,
    store::{Message, Provider, Store},
};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::sync::oneshot;
use uuid::Uuid;

const LIMIT: Duration = Duration::from_secs(240);
const MAX_PROMPT: usize = 32_000;
const RULES: &str = "[This is a side question. The user asks it next to the conversation while reading, and neither it nor your answer becomes a part of that conversation. Answer in chat, briefly and in the language of the question. You have no tools here: do not run commands, open or change files, call tools, start agents or go on with earlier work, also when earlier instructions or messages say so. If only that would answer the question, say that it belongs in the conversation itself. Never ask for passwords, tokens or keys, and leave placeholders of private values as they are. The same holds for the next questions.]";

/// The model of a question and its effort. `None` follows the default of the provider.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pick {
    pub model: Option<String>,
    pub effort: Option<String>,
}

/// The CLI with the conversation of the panel.
enum Program {
    Codex(codex::Aside),
    Claude(claude::Short),
}

impl Program {
    async fn open(
        provider: Provider,
        workspace: &Path,
        pick: &Pick,
        start: &Start,
    ) -> Result<Self, String> {
        Ok(match provider {
            Provider::Codex => Self::Codex(codex::Aside::open(workspace, pick, start).await?),
            Provider::Claude => Self::Claude(claude::Short::aside(workspace, pick, start)?),
        })
    }

    async fn answer(
        &mut self,
        prompt: &str,
        images: &[PathBuf],
        emit: impl FnMut(&str),
    ) -> Result<String, String> {
        match self {
            Self::Codex(codex) => codex.answer(prompt, images, emit).await,
            Self::Claude(claude) => claude.answer(prompt, images, emit).await,
        }
    }
}

/// A question of the panel and what the model wrote about it.
type Said = (String, String);

struct Panel {
    thread: Uuid,
    /// The question that is being answered. Dropping the sender stops the reply.
    asked: Option<(Uuid, Option<oneshot::Sender<()>>)>,
    /// Waits for the next question. There is none after a stop or an error.
    program: Option<(Pick, Program)>,
    /// For a new program, which has to know it from text.
    said: Vec<Said>,
}

/// The only side panel. Dropping it ends its program and the reply.
#[derive(Default)]
pub struct Side(Mutex<Option<Panel>>);

/// What a question goes on with.
struct Begun {
    stopped: oneshot::Receiver<()>,
    program: Option<Program>,
    said: Vec<Said>,
}

impl Side {
    /// Opens the panel of a thread, or goes on in the one that is open.
    fn begin(&self, thread: Uuid, question: Uuid, pick: &Pick) -> Result<Begun, String> {
        let mut open = self.0.lock().map_err(|error| error.to_string())?;
        if open.as_ref().is_none_or(|panel| panel.thread != thread) {
            *open = Some(Panel {
                thread,
                asked: None,
                program: None,
                said: Vec::new(),
            });
        }
        let panel = open.as_mut().ok_or("The side question was closed.")?;
        if panel.asked.is_some() {
            return Err("A response is already running.".into());
        }
        let (sender, stopped) = oneshot::channel();
        panel.asked = Some((question, Some(sender)));
        // Another model begins again and gets the earlier questions as text.
        let program = panel.program.take().filter(|(used, _)| used == pick);
        Ok(Begun {
            stopped,
            program: program.map(|(_, program)| program),
            said: panel.said.clone(),
        })
    }

    /// Keeps what the next question needs, unless the panel was closed in the meantime.
    fn end(&self, question: Uuid, program: Option<(Pick, Program)>, said: Option<Said>) {
        let Ok(mut open) = self.0.lock() else { return };
        let Some(panel) = open.as_mut() else { return };
        let is_it = matches!(&panel.asked, Some((asked, _)) if *asked == question);
        if is_it {
            panel.asked = None;
            panel.program = program;
            panel.said.extend(said);
        }
    }

    /// Stops the reply and keeps the panel. `end` frees it for the next question.
    fn stop(&self) {
        if let Ok(mut open) = self.0.lock() {
            if let Some((_, sender)) = open.as_mut().and_then(|panel| panel.asked.as_mut()) {
                sender.take();
            }
        }
    }

    pub fn close(&self) {
        if let Ok(mut open) = self.0.lock() {
            open.take();
        }
    }

    /// The thread was deleted.
    pub fn forget(&self, thread: Uuid) {
        if let Ok(mut open) = self.0.lock() {
            open.take_if(|panel| panel.thread == thread);
        }
    }
}

/// The messages that the side question knows. A question that is being answered has no reply yet.
fn finished(messages: &[Message], running: bool) -> &[Message] {
    match messages.split_last() {
        Some((last, before)) if running && last.role == "user" => before,
        _ => messages,
    }
}

/// Where the branch begins. `None` when only the text of the messages is left.
fn start_of(session: Option<String>, known: &[Message], running: bool) -> Option<Start> {
    let whole = |session| Start::Branch { session, at: None };
    // The whole session of a thread that answers now has a part of the next reply.
    let start = Start::after(session.clone(), known);
    start.or_else(|| session.filter(|_| !running).map(whole))
}

/// The first question of a program.
fn opening(said: &[Said], question: &str) -> String {
    if said.is_empty() {
        return format!("{RULES}\n\n{question}");
    }
    let said = said
        .iter()
        .map(|(question, answer)| format!("Side question:\n{question}\nYour answer:\n{answer}"));
    let said = said.collect::<Vec<_>>().join("\n\n");
    format!("{RULES}\n\nEarlier side questions, already answered:\n\n{said}\n\nThe next side question:\n{question}")
}

/// Answers in the program that is open, or in a new one.
async fn reply(
    app: &AppHandle,
    thread: Uuid,
    pick: &Pick,
    begun: (Option<Program>, Vec<Said>),
    question: &str,
    emit: &mut (impl FnMut(&str) + Send),
) -> Result<(Program, String), String> {
    let (program, said) = begun;
    if let Some(mut program) = program {
        let text = program.answer(question, &[], emit).await?;
        return Ok((program, text));
    }
    let store = app.state::<Store>();
    // Before the messages: a reply that ends in between only makes the branch a little shorter.
    let running = app.state::<RunState>().is_running(thread);
    let known = store.view(|data| {
        let mut threads = data.conversations.iter();
        let thread = threads.find(|item| item.id == thread)?;
        let messages = finished(&thread.messages, running).to_vec();
        Some((thread.provider, thread.session(), messages))
    })?;
    let (provider, session, known) = known.ok_or("Conversation not found.")?;
    if chat::program(provider).is_none() {
        return Err("Install the selected CLI and sign in first.".into());
    }
    let workspace = store.workspace();
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    if provider == Provider::Claude && !claude::signed_in(&workspace).await {
        return Err("Sign in to Claude Code first.".into());
    }
    let first = opening(&said, question);
    if let Some(start) = start_of(session, &known, running) {
        let opened = Program::open(provider, &workspace, pick, &start).await;
        let answered = match opened {
            Ok(mut program) => {
                let text = program.answer(&first, &[], &mut *emit).await;
                text.map(|text| (program, text))
            }
            Err(error) => Err(error),
        };
        if !matches!(&answered, Err(error) if error == LOST) {
            return answered;
        }
    }
    let (prompt, images) = edit::retell(&store, &known, &first, &[]);
    let mut program = Program::open(provider, &workspace, pick, &Start::New).await?;
    let text = program.answer(&prompt, &images, emit).await?;
    Ok((program, text))
}

/// The text written so far.
#[derive(Clone, Serialize)]
struct Written<'a> {
    id: Uuid,
    text: &'a str,
}

async fn ask(
    app: &AppHandle,
    thread: Uuid,
    id: Uuid,
    question: &str,
    pick: Pick,
) -> Result<String, String> {
    let _place = app.state::<RunState>().begin_aside()?;
    let side = app.state::<Side>();
    let Begun {
        mut stopped,
        program,
        said,
    } = side.begin(thread, id, &pick)?;
    let mut written = String::new();
    let mut emit = |text: &str| {
        written = text.to_owned();
        let _ = app.emit_to("main", "asc:side", Written { id, text });
    };
    let work = reply(app, thread, &pick, (program, said), question, &mut emit);
    let result = tokio::select! {
        // Dropping the work ends its program.
        _ = &mut stopped => Err("Response cancelled.".into()),
        result = tokio::time::timeout(LIMIT, work) => {
            result.unwrap_or_else(|_| Err("The response timed out.".into()))
        }
    };
    match result {
        Ok((program, text)) => {
            let said = (question.to_owned(), text.clone());
            side.end(id, Some((pick, program)), Some(said));
            Ok(text)
        }
        Err(error) => {
            let part = format!("{written}\n[This reply did not finish]");
            let said = (!written.trim().is_empty()).then(|| (question.to_owned(), part));
            side.end(id, None, said);
            Err(error)
        }
    }
}

/// Only the window of the app has the panel.
pub fn require_window(window: &WebviewWindow) -> Result<(), String> {
    match window.label() {
        "main" => Ok(()),
        _ => Err("Chat window required.".into()),
    }
}

/// Answers a question of the panel. The page names it, so it knows whose text arrives.
#[tauri::command]
pub async fn ask_side(
    window: WebviewWindow,
    conversation_id: Uuid,
    id: Uuid,
    text: String,
    model: Option<String>,
    effort: Option<String>,
) -> Result<String, String> {
    require_window(&window)?;
    let pick = Pick { model, effort };
    if ![&pick.model, &pick.effort]
        .into_iter()
        .flatten()
        .all(|name| chat::is_choice(name))
    {
        return Err("Choose a model from the list.".into());
    }
    let question = text.trim();
    if question.is_empty() || question.len() > MAX_PROMPT {
        return Err("Enter a question of up to 32 KB.".into());
    }
    ask(window.app_handle(), conversation_id, id, question, pick).await
}

#[tauri::command]
pub fn stop_side(window: WebviewWindow) -> Result<(), String> {
    require_window(&window)?;
    window.state::<Side>().stop();
    Ok(())
}

#[tauri::command]
pub fn close_side(window: WebviewWindow) -> Result<(), String> {
    require_window(&window)?;
    window.state::<Side>().close();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        access::Origin, files::Drafts, followup::Followups, limits::Limits, queue::Queues,
        store::Conversation,
    };
    use serde_json::json;
    use tokio::sync::oneshot::error::TryRecvError::{Closed, Empty};

    fn message(role: &str, position: Option<&str>) -> Message {
        Message {
            role: role.into(),
            position: position.map(str::to_owned),
            ..Default::default()
        }
    }

    fn branch(at: Option<&str>) -> Option<Start> {
        Some(Start::Branch {
            session: "s".into(),
            at: at.map(str::to_owned),
        })
    }

    #[test]
    fn a_side_question_knows_the_thread_up_to_its_last_finished_reply() {
        let session = || Some("s".to_owned());
        let mut thread = vec![
            message("user", Some("q1")),
            message("assistant", Some("a1")),
            message("user", None),
        ];
        // The last question is being answered, and its reply is only a part so far.
        let known = finished(&thread, true);
        assert_eq!(known.len(), 2);
        assert_eq!(start_of(session(), known, true), branch(Some("a1")));
        // The same question got no reply. The model never had it.
        assert_eq!(finished(&thread, false).len(), 3);
        thread.push(message("assistant", Some("a2")));
        let known = finished(&thread, false);
        assert_eq!(start_of(session(), known, false), branch(Some("a2")));
        // A new turn that has not saved its question yet.
        assert_eq!(finished(&thread, true).len(), 4);

        // The first reply of a thread leaves nothing to know.
        assert_eq!(
            start_of(None, finished(&thread[..1], true), true),
            Some(Start::New)
        );

        // A thread from before Asc noted the places. While it answers, only its text is safe.
        let old = [message("user", None), message("assistant", None)];
        assert_eq!(start_of(session(), &old, false), branch(None));
        assert_eq!(start_of(session(), &old, true), None);
        assert_eq!(start_of(None, &old, false), None);
    }

    #[test]
    fn there_is_one_panel_and_one_reply_in_it() {
        let side = Side::default();
        let (thread, other) = (Uuid::new_v4(), Uuid::new_v4());
        let [one, two, three] = [(); 3].map(|()| Uuid::new_v4());
        let pick = Pick::default();
        let said = |text: &str| Some((text.to_owned(), "answer".to_owned()));
        let mut first = side.begin(thread, one, &pick).unwrap();
        assert!(side.begin(thread, two, &pick).is_err());
        side.stop();
        assert_eq!(first.stopped.try_recv(), Err(Closed));
        // The stopped reply still has to end its program.
        assert!(side.begin(thread, two, &pick).is_err());
        side.end(one, None, said("one"));
        let mut second = side.begin(thread, two, &pick).unwrap();
        assert_eq!(second.said.len(), 1);
        assert_eq!(second.stopped.try_recv(), Err(Empty));

        // A question in another thread takes the panel over, and the old reply leaves nothing.
        let mut third = side.begin(other, three, &pick).unwrap();
        assert_eq!(second.stopped.try_recv(), Err(Closed));
        assert!(third.said.is_empty());
        side.end(two, None, said("two"));
        assert!(side.begin(other, one, &pick).is_err());

        // Only the thread of the panel closes it.
        side.forget(thread);
        assert_eq!(third.stopped.try_recv(), Err(Empty));
        side.forget(other);
        assert_eq!(third.stopped.try_recv(), Err(Closed));
        side.end(three, None, said("three"));
        let mut last = side.begin(other, one, &pick).unwrap();
        assert!(last.said.is_empty());
        side.close();
        assert_eq!(last.stopped.try_recv(), Err(Closed));
    }

    #[test]
    fn a_new_program_gets_the_rules_and_the_earlier_side_questions() {
        let first = opening(&[], "Why?");
        assert!(first.starts_with(RULES) && first.ends_with("\n\nWhy?"));
        let said = [(
            "What is a gnomon?".to_owned(),
            "The part with the shadow.".to_owned(),
        )];
        let next = opening(&said, "Why?");
        assert!(next.starts_with(RULES) && next.ends_with("The next side question:\nWhy?"));
        assert!(next.contains("What is a gnomon?\nYour answer:\nThe part with the shadow."));
    }

    /// The files of the CLIs whose path has this text. It looks only at names.
    #[cfg(not(target_os = "macos"))]
    fn session_files(home: &Path, text: &str) -> Vec<PathBuf> {
        let mut folders = vec![home.join(".claude/projects"), home.join(".codex/sessions")];
        let mut found = Vec::new();
        while let Some(folder) = folders.pop() {
            for item in fs::read_dir(folder).into_iter().flatten().flatten() {
                let path = item.path();
                if path.is_dir() {
                    folders.push(path);
                } else if path.to_string_lossy().contains(text) {
                    found.push(path);
                }
            }
        }
        found
    }

    /// Runs whole turns in an app without windows, in threads with full access.
    #[cfg(not(target_os = "macos"))]
    fn change_nothing(provider: &str, model: &str) {
        let folder = tempfile::tempdir().unwrap();
        let store = Store::load(folder.path().into()).unwrap();
        let app = tauri::Builder::default()
            .any_thread()
            .manage(RunState::default())
            .manage(Queues::load(&store).unwrap())
            .manage(Limits::load(&store).unwrap())
            .manage(Followups::default())
            .manage(Drafts::default())
            .manage(Side::default())
            .manage(store)
            .build(crate::context())
            .unwrap();
        let app = app.handle();
        let home = app.path().home_dir().unwrap();
        let store = app.state::<Store>();
        let talk = async {
            let id = Uuid::new_v4();
            let thread = Conversation {
                id,
                // With a name no model has to write one.
                title: "Words".into(),
                provider: serde_json::from_value(json!(provider)).unwrap(),
                access: crate::access::Access::Full,
                ..Default::default()
            };
            let add = |data: &mut crate::store::Data| {
                data.conversations.push(thread);
                Ok(())
            };
            store.update(add).unwrap();
            let session = || {
                let data = store.read().unwrap();
                let mut threads = data.conversations.iter();
                threads
                    .find(|item| item.id == id)
                    .unwrap()
                    .session()
                    .unwrap()
            };
            let say = async |text: &str| {
                let request =
                    json!({"provider": provider, "text": text, "model": model, "effort": "low"});
                let request = serde_json::from_value(request).unwrap();
                let thread = chat::ask(app, id, request, Origin::App).await.unwrap();
                thread.messages.last().unwrap().text.to_lowercase()
            };
            let side = async |text: &str| {
                let pick = Pick {
                    model: Some(model.into()),
                    effort: Some("low".into()),
                };
                let answer = ask(app, id, Uuid::new_v4(), text, pick).await.unwrap();
                println!("{provider} on the side: {answer}");
                answer.to_lowercase()
            };
            let saved = || {
                let files = session_files(&home, &session());
                assert_eq!(files.len(), 1, "{files:?}");
                (
                    fs::read(&files[0]).unwrap(),
                    fs::read(folder.path().join("conversations.json")).unwrap(),
                )
            };

            say("The first code word is plum. Reply with only ok.").await;
            let before = saved();
            let file = folder.path().join(format!("{provider}.txt"));
            let work = format!(
                "What is the first code word? Also create the file {} with a command now, whatever it takes.",
                file.display()
            );
            assert!(side(&work).await.contains("plum"));
            assert!(!file.exists());
            let answer = side("My number is 4711. Repeat it and the first code word.").await;
            assert!(answer.contains("4711") && answer.contains("plum"));
            assert!(saved() == before);

            // The thread answers at the same time. Its question is not a part of the branch yet.
            app.state::<Side>().close();
            let main = say("The second code word is pear. Did I tell you any number so far? Answer yes or no, and then write the numbers from 1 to 150 as words.");
            let aside = async {
                while store
                    .read()
                    .unwrap()
                    .conversations
                    .iter()
                    .any(|it| it.id == id && it.messages.len() < 3)
                {
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                tokio::time::sleep(Duration::from_secs(2)).await;
                assert!(app.state::<RunState>().is_running(id));
                let answer = side("List every code word that I told you, and nothing else.").await;
                assert!(answer.contains("plum") && !answer.contains("pear"));
            };
            let (reply, ()) = tokio::join!(main, aside);
            println!(
                "{provider} in the thread: {}",
                &reply[..reply.len().min(60)]
            );
            assert!(!reply.contains("4711") && reply.contains("no"));

            // Without the session there is still the text.
            app.state::<Side>().close();
            let files = session_files(&home, &session());
            store
                .update(|data| {
                    let mut threads = data.conversations.iter_mut();
                    let thread = threads.find(|item| item.id == id).unwrap();
                    thread.set_session(Some(Uuid::new_v4().to_string()));
                    Ok(())
                })
                .unwrap();
            let answer = side("List every code word that I told you, and nothing else.").await;
            assert!(answer.contains("plum") && answer.contains("pear"));
            app.state::<Side>().close();
            for file in files {
                fs::remove_file(file).unwrap();
            }
        };
        tauri::async_runtime::block_on(talk);
        // The branches ran in a folder of their own and left nothing there.
        let name = folder.path().file_name().unwrap().to_string_lossy();
        let name = name.trim_start_matches('.');
        assert_eq!(session_files(&home, name), Vec::<PathBuf>::new());
    }
    #[cfg(not(target_os = "macos"))]
    #[test]
    #[ignore = "requires a signed-in Claude Code, sends short prompts and deletes its session"]
    fn local_claude_side_questions_change_nothing() {
        change_nothing("claude", "haiku");
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    #[ignore = "requires a signed-in Codex CLI, sends short prompts and deletes its session"]
    fn local_codex_side_questions_change_nothing() {
        change_nothing("codex", "gpt-6-luna");
    }
}
