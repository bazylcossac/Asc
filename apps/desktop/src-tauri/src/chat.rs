use crate::{
    access::{resolve, Access, AutoOff, Origin, Outcome, Step, APP_ONLY},
    branch::{self, Start},
    capture, claude, codex,
    edit::{self, Edit, Place},
    files::{self, Document, Drafts},
    followup::{self, Followups},
    limits::{Limits, Reached},
    overlay,
    project::{self, Project},
    questions::{is_complete, Answered, Answers, Pending, Question},
    queue::{Outgoing, Queues},
    side::Side,
    store::{now, one_or_many, Conversation, FolderChange, Message, Provider, Store},
    suggestions::Suggesting,
    threads, titles,
    usage::{Status, Usage},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    env, fs,
    future::Future,
    path::{Path, PathBuf},
    pin::Pin,
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::{process::Command, sync::oneshot};
use uuid::Uuid;

const MAX_PROMPT: usize = 32_000;
/// The page has the same limit.
const MAX_IMAGES: usize = 8;
const REPLY_SECONDS: u32 = 240;
/// Work on the computer, such as a build, takes longer than an answer.
const WORK_SECONDS: u32 = 60 * 60;

/// Every reply is a program of its own. A page could otherwise start them without an end.
const MAX_RUNS: usize = 8;

/// The reply that one thread is waiting for.
struct Run {
    /// Tells the turns of one thread apart.
    id: Uuid,
    access: Access,
    cancel: Option<oneshot::Sender<()>>,
    question: Option<(Pending, oneshot::Sender<Answers>)>,
    answered: Vec<Answered>,
    steps: Vec<Step>,
    notice: Option<String>,
    text: String,
    /// The session of the CLI, known before the reply ends.
    session: Option<String>,
    /// The last place in that session that belongs to this turn. See `branch.rs`.
    position: Option<String>,
    /// The question of this turn, when it takes the place of an earlier one.
    edit: Option<Edit>,
    /// The limit that ended the reply.
    limit: Option<Reached>,
}

#[derive(Default)]
struct Runs {
    /// Threads answer side by side, and each one has a single reply at a time.
    active: HashMap<Uuid, Run>,
    /// Replies to side questions, which belong to no thread. See `side.rs`.
    asides: usize,
    /// Asc is about to restart, so no reply may start.
    closed: bool,
}

/// A running reply as the pages see it.
#[derive(Clone, Serialize)]
pub struct Running {
    thread: Uuid,
    run: Uuid,
    /// The part received so far, for a window opened in the middle of it.
    text: String,
    /// The question waiting for the user.
    question: Option<Pending>,
    /// The questions already answered.
    answered: Vec<Answered>,
    /// What the model did on the computer so far.
    steps: Vec<Step>,
    /// Why Auto asks about every action.
    notice: Option<String>,
    /// The thread looks like this while its edited question is answered.
    edit: Option<Edit>,
}

#[derive(Default)]
pub struct RunState(Arc<Mutex<Runs>>);

/// A turn that has begun, and the request to stop it.
pub type Begun = (RunGuard, oneshot::Receiver<()>);

impl RunState {
    /// Refuses new replies until `open`. Fails while one is running.
    pub fn close(&self) -> Result<(), String> {
        let mut runs = self.0.lock().map_err(|error| error.to_string())?;
        if runs.count() > 0 {
            return Err("Asc is still answering. Restart after the reply.".into());
        }
        runs.closed = true;
        Ok(())
    }

    pub fn open(&self) {
        if let Ok(mut runs) = self.0.lock() {
            runs.closed = false;
        }
    }

    /// Reads or changes the reply of a thread, if it has one.
    fn with<T>(&self, thread: Uuid, change: impl FnOnce(&mut Run) -> T) -> Option<T> {
        self.0.lock().ok()?.active.get_mut(&thread).map(change)
    }

    pub fn is_running(&self, thread: Uuid) -> bool {
        self.with(thread, |_| ()).is_some()
    }

    /// The user stopped the reply, also when it ended before it noticed.
    pub fn is_stopped(&self, thread: Uuid) -> bool {
        self.with(thread, |run| run.cancel.is_none()) == Some(true)
    }

    fn is_idle(&self) -> bool {
        self.0.lock().is_ok_and(|runs| runs.count() == 0)
    }

    /// Whether a thread that waited for a limit may start. Half of the places stay for the user.
    pub fn has_room(&self) -> bool {
        self.0.lock().is_ok_and(|runs| runs.count() < MAX_RUNS / 2)
    }

    /// Known once the thread was read, before the model starts.
    fn set_access(&self, thread: Uuid, access: Access) {
        self.with(thread, |run| run.access = access);
    }

    /// True while a model that can work on the computer answers here. Only the app controls it.
    pub fn acts(&self, thread: Uuid) -> bool {
        self.with(thread, |run| run.access.acts()) == Some(true)
    }

    /// What the model may do now. When Auto does not work, Asc asks about everything.
    pub fn access(&self, thread: Uuid) -> Option<Access> {
        self.with(thread, |run| match run.access {
            Access::Auto if run.notice.is_some() => Access::Ask,
            access => access,
        })
    }

    /// What the pages show. A page in the browser may not answer a model that can act.
    pub fn list(&self, in_browser: bool) -> Vec<Running> {
        let Ok(runs) = self.0.lock() else {
            return Vec::new();
        };
        let runs = runs.active.iter().map(|(thread, run)| {
            let question = run.question.as_ref().map(|(question, _)| question);
            let hidden = in_browser && run.access.acts();
            Running {
                thread: *thread,
                run: run.id,
                text: run.text.clone(),
                question: question.filter(|_| !hidden).cloned(),
                answered: run.answered.clone(),
                edit: run.edit.clone(),
                steps: if hidden {
                    Vec::new()
                } else {
                    run.steps.clone()
                },
                notice: run.notice.clone(),
            }
        });
        runs.collect()
    }

    pub fn begin(&self, thread: Uuid) -> Result<Begun, String> {
        let mut runs = self.0.lock().map_err(|error| error.to_string())?;
        if runs.active.contains_key(&thread) {
            return Err("A response is already running.".into());
        }
        runs.check_room()?;
        let (run, receiver) = Run::new();
        runs.active.insert(thread, run);
        Ok((RunGuard(self.0.clone(), thread), receiver))
    }

    /// The place of a side question. It runs a program too, but no page lists it as a reply.
    pub fn begin_aside(&self) -> Result<AsideGuard, String> {
        let mut runs = self.0.lock().map_err(|error| error.to_string())?;
        runs.check_room()?;
        runs.asides += 1;
        Ok(AsideGuard(self.0.clone()))
    }

    /// The next turn takes over the place of the one that ends.
    pub fn renew(&self, active: &RunGuard) -> Result<oneshot::Receiver<()>, String> {
        let mut runs = self.0.lock().map_err(|error| error.to_string())?;
        if runs.closed {
            return Err("Asc is closing.".into());
        }
        let (run, receiver) = Run::new();
        runs.active.insert(active.1, run);
        Ok(receiver)
    }

    fn asks(&self, thread: Uuid) -> bool {
        self.with(thread, |run| run.question.is_some()) == Some(true)
    }

    pub fn opened(&self, thread: Uuid, session: Option<String>) {
        self.with(thread, |run| run.session = session);
    }

    pub fn reached(&self, thread: Uuid, position: &str) {
        self.with(thread, |run| run.position = Some(position.to_owned()));
    }

    /// The question of this turn waits until the provider answers it.
    pub fn is_edit_waiting(&self, thread: Uuid) -> bool {
        let waits = |run: &mut Run| run.edit.as_ref().is_some_and(|edit| !edit.accepted);
        self.with(thread, waits) == Some(true)
    }

    fn has_edited(&self, thread: Uuid) -> bool {
        let accepted = |run: &mut Run| run.edit.as_ref().is_some_and(|edit| edit.accepted);
        self.with(thread, accepted) == Some(true)
    }

    pub fn limited(&self, thread: Uuid, limit: Option<Reached>) {
        self.with(thread, |run| run.limit = limit);
    }

    /// What a reply leaves behind, also when it did not finish.
    fn kept(&self, thread: Uuid) -> Message {
        let kept = self.with(thread, |run| {
            let mut steps = run.steps.clone();
            for step in &mut steps {
                if step.outcome == Outcome::Running {
                    step.outcome = Outcome::Stopped;
                }
            }
            Message {
                role: "assistant".into(),
                text: run.text.clone(),
                answers: run.answered.clone(),
                steps,
                position: run.position.clone(),
                notice: run.notice.clone(),
                ..Default::default()
            }
        });
        kept.unwrap_or_default()
    }

    pub fn ask(
        &self,
        thread: Uuid,
        questions: Vec<Question>,
    ) -> Result<oneshot::Receiver<Answers>, String> {
        let (sender, receiver) = oneshot::channel();
        let question = Pending {
            id: Uuid::new_v4(),
            conversation_id: thread,
            questions,
        };
        self.with(thread, |run| run.question = Some((question, sender)))
            .ok_or("The reply has ended.")?;
        Ok(receiver)
    }

    /// The thread of a waiting question.
    pub fn asked_in(&self, question: Uuid) -> Option<Uuid> {
        let runs = self.0.lock().ok()?;
        let mut runs = runs.active.iter();
        let is_it = |run: &Run| matches!(&run.question, Some((asked, _)) if asked.id == question);
        runs.find(|(_, run)| is_it(run)).map(|(thread, _)| *thread)
    }

    /// True while this question waits for a folder.
    pub fn asks_for_folder(&self, id: Uuid) -> bool {
        let Ok(runs) = self.0.lock() else {
            return false;
        };
        let mut asked = runs.active.values().filter_map(|run| run.question.as_ref());
        asked.any(|(asked, _)| asked.id == id && asked.questions.iter().any(|it| it.folder))
    }

    pub fn answer(&self, id: Uuid, answers: Answers) -> Result<(), String> {
        let thread = self.asked_in(id).ok_or("This question has expired.")?;
        self.with(thread, |run| run.answer(id, answers))
            .ok_or("This question has expired.")?
    }

    pub fn cancel(&self, thread: Uuid) {
        self.with(thread, Run::cancel);
    }

    /// Asc is quitting. Without a moment to stop, a model would leave its commands running.
    pub fn stop_before_exit(&self) {
        if self.is_idle() {
            return;
        }
        if let Ok(mut runs) = self.0.lock() {
            // A queued message must not follow the stopped replies.
            runs.closed = true;
            runs.active.values_mut().for_each(Run::cancel);
        }
        let started = Instant::now();
        while !self.is_idle() && started.elapsed() < Duration::from_secs(1) {
            std::thread::sleep(Duration::from_millis(10));
        }
        // The programs have to receive the request to stop.
        std::thread::sleep(Duration::from_millis(200));
    }
}

impl Runs {
    fn count(&self) -> usize {
        self.active.len() + self.asides
    }

    fn check_room(&self) -> Result<(), String> {
        if self.closed {
            return Err("Asc is restarting to update. Try again in a moment.".into());
        }
        if self.count() >= MAX_RUNS {
            return Err(format!(
                "Asc can answer in up to {MAX_RUNS} threads at once. Wait for one of them or stop it."
            ));
        }
        Ok(())
    }
}

impl Run {
    fn new() -> (Self, oneshot::Receiver<()>) {
        let (sender, receiver) = oneshot::channel();
        let run = Self {
            id: Uuid::new_v4(),
            access: Access::Chat,
            cancel: Some(sender),
            question: None,
            answered: Vec::new(),
            steps: Vec::new(),
            notice: None,
            text: String::new(),
            session: None,
            position: None,
            edit: None,
            limit: None,
        };
        (run, receiver)
    }

    /// Adds a step or brings a known one up to date, and gives its place in the list.
    fn note(&mut self, step: Step) -> usize {
        let place = self.steps.iter().position(|known| known.id == step.id);
        match place {
            Some(index) => {
                // The provider reports a refused action as a failed one.
                let known = std::mem::replace(&mut self.steps[index], step);
                if known.outcome == Outcome::Refused {
                    self.steps[index].outcome = Outcome::Refused;
                    self.steps[index].reason = known.reason;
                }
                index
            }
            None => {
                self.steps.push(step);
                self.steps.len() - 1
            }
        }
    }

    fn cancel(&mut self) {
        if let Some(sender) = self.cancel.take() {
            let _ = sender.send(());
        }
    }

    fn answer(&mut self, id: Uuid, answers: Answers) -> Result<(), String> {
        let (question, sender) = self
            .question
            .take_if(|(question, _)| {
                question.id == id
                    && answers
                        .as_ref()
                        .is_none_or(|answers| is_complete(&question.questions, answers))
            })
            .ok_or("This question has expired or needs a complete answer.")?;
        for (index, question) in question.questions.into_iter().enumerate() {
            // The step itself says whether the user allowed it.
            if question.approval.is_some() {
                continue;
            }
            let answer = answers.as_ref().map(|answers| &answers[index]);
            self.answered.push(Answered {
                answer: match answer {
                    Some(_) if question.secret => Some("Saved privately".into()),
                    // A page in the browser can read the thread, so it keeps no path.
                    Some(answer) if question.folder => Some(project::name(&answer.join(", "))),
                    Some(answer) => Some(answer.join(", ")),
                    None => None,
                },
                question: if question.secret {
                    question.header
                } else {
                    question.question
                },
            });
        }
        let _ = sender.send(answers);
        Ok(())
    }
}

/// Keeps the place of a thread among the running ones until the turn ends.
pub struct RunGuard(Arc<Mutex<Runs>>, Uuid);

impl RunGuard {
    pub fn thread(&self) -> Uuid {
        self.1
    }
}

impl Drop for RunGuard {
    fn drop(&mut self) {
        if let Ok(mut runs) = self.0.lock() {
            runs.active.remove(&self.1);
        }
    }
}

pub struct AsideGuard(Arc<Mutex<Runs>>);

impl Drop for AsideGuard {
    fn drop(&mut self) {
        if let Ok(mut runs) = self.0.lock() {
            runs.asides -= 1;
        }
    }
}

pub fn path_dirs() -> Vec<PathBuf> {
    let mut directories = env::var_os("PATH")
        .map(|path| env::split_paths(&path).collect::<Vec<_>>())
        .unwrap_or_default();
    #[cfg(not(target_os = "windows"))]
    {
        directories.extend(["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"].map(PathBuf::from));
        if let Some(home) = env::var_os("HOME").map(PathBuf::from) {
            directories.push(home.join(".local/bin"));
            directories.push(home.join(".bun/bin"));
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(home) = env::var_os("USERPROFILE") {
            directories.push(PathBuf::from(home).join(".local/bin"));
        }
        if let Some(path) = env::var_os("APPDATA") {
            directories.push(PathBuf::from(path).join("npm"));
        }
        if let Some(path) = env::var_os("LOCALAPPDATA") {
            let path = PathBuf::from(path);
            directories.push(path.join("Programs/OpenAI/Codex/bin"));
            directories.push(path.join("Microsoft/WindowsApps"));
        }
    }
    directories.retain(|path| path.is_absolute());
    directories
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Delta<'a> {
    conversation_id: Uuid,
    run: Uuid,
    text: &'a str,
}

/// Sends the next part of a reply to every open chat.
pub fn stream(app: &AppHandle, conversation_id: Uuid, text: &str) {
    let run = app.state::<RunState>().with(conversation_id, |run| {
        run.text.push_str(text);
        run.id
    });
    let Some(run) = run else { return };
    let delta = Delta {
        conversation_id,
        run,
        text,
    };
    let _ = app.emit("asc:delta", delta);
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Noted {
    conversation_id: Uuid,
    run: Uuid,
    index: usize,
    step: Step,
}

/// Keeps one action of the model and shows it in every open chat of Asc.
pub fn note(app: &AppHandle, conversation_id: Uuid, step: Step) {
    let noted = app.state::<RunState>().with(conversation_id, |run| {
        let index = run.note(step);
        (run.id, index, run.steps[index].clone())
    });
    if let Some((run, index, step)) = noted {
        let noted = Noted {
            conversation_id,
            run,
            index,
            step,
        };
        let _ = app.emit("asc:step", noted);
    }
}

/// Says how an action ended.
pub fn settle(app: &AppHandle, conversation_id: Uuid, id: &str, outcome: Outcome) {
    let known = app.state::<RunState>().with(conversation_id, |run| {
        run.steps.iter().find(|step| step.id == id).cloned()
    });
    if let Some(step) = known.flatten() {
        note(app, conversation_id, Step { outcome, ..step });
    }
}

/// The provider blocked an action without a question to the user.
pub fn refuse(app: &AppHandle, conversation_id: Uuid, id: &str, reason: Option<&str>) {
    let known = app.state::<RunState>().with(conversation_id, |run| {
        run.steps.iter().find(|step| step.id == id).cloned()
    });
    if let Some(mut step) = known.flatten() {
        step.refuse(reason);
        note(app, conversation_id, step);
    }
}

/// Tells the user in the thread that Auto does not work and Asc asks about every action.
pub fn auto_is_off(app: &AppHandle, conversation_id: Uuid, off: AutoOff) {
    app.state::<RunState>().with(conversation_id, |run| {
        run.notice = Some(off.code().into());
    });
    let _ = app.emit("asc:conversations-changed", ());
}

/// The desktop window and the overlay show the same chats. Other windows get nothing.
pub fn require_chat(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" || overlay::is_card(window.label()) {
        Ok(())
    } else {
        Err("Chat window required.".into())
    }
}

#[derive(Deserialize)]
pub struct Request {
    pub provider: Provider,
    text: String,
    /// The browser extension sends a single `image`.
    #[serde(default, alias = "image", deserialize_with = "one_or_many")]
    images: Vec<String>,
    /// Files that already wait in Asc. Only its own windows have them.
    #[serde(default)]
    files: Vec<Uuid>,
    pub model: Option<String>,
    pub effort: Option<String>,
    /// The choice for a new thread. A saved thread keeps its own.
    #[serde(default)]
    access: Access,
    /// The folder of a new thread. Only the buttons for it send one.
    #[serde(default)]
    project: Option<project::Start>,
}

impl Request {
    /// `attached` says that the message already has pictures or files.
    fn check(self, root: &Path, drafts: &Drafts, attached: bool) -> Result<Outgoing, String> {
        let text = self.text.trim().to_owned();
        if [&self.model, &self.effort]
            .into_iter()
            .flatten()
            .any(|name| !is_choice(name))
        {
            return Err("Choose a model from the list.".into());
        }
        let nothing = text.is_empty() && self.images.is_empty() && self.files.is_empty();
        if (nothing && !attached) || text.len() > MAX_PROMPT {
            return Err(
                "Enter a question or attach an image. Questions can contain up to 32 KB of text."
                    .into(),
            );
        }
        if self.images.len() > MAX_IMAGES {
            return Err(format!("Attach up to {MAX_IMAGES} images."));
        }
        let files = drafts.find(&self.files)?;
        files::check(self.provider, &files)?;
        let folder_id = self.project.as_ref().and_then(|start| start.folder_id);
        let project = self.project.map(|start| Project::begin(root, start));
        Ok(Outgoing {
            id: Uuid::new_v4(),
            provider: self.provider,
            text,
            image_ids: self.images.iter().map(|_| Uuid::new_v4()).collect(),
            images: self.images,
            files,
            model: self.model,
            effort: self.effort,
            access: self.access,
            replaces: None,
            project: project.transpose()?,
            folder_id,
        })
    }
}

/// One question for a provider, with its choices already validated.
#[derive(Clone)]
pub struct Turn<'a> {
    pub conversation_id: Uuid,
    pub prompt: &'a str,
    pub image_paths: &'a [PathBuf],
    /// PDFs for Claude Code. Everything else is in the prompt.
    pub documents: &'a [Document],
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
    pub workspace: &'a Path,
    pub access: Access,
    pub start: Start,
    /// What the model has to know about the folder of the thread.
    pub folder: Option<String>,
}

impl Turn<'_> {
    pub fn with_folder(&self, instructions: String) -> String {
        match &self.folder {
            Some(folder) => format!("{instructions} {folder}"),
            None => instructions,
        }
    }
}

pub struct Reply {
    pub text: String,
    pub claude_session: Option<Uuid>,
    pub model: Option<String>,
    pub usage: Usage,
}

/// Model and effort names become CLI arguments, so they must not look like flags.
pub fn is_choice(name: &str) -> bool {
    name.len() <= 80
        && name.starts_with(|first: char| first.is_ascii_alphanumeric())
        && name
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || "-._:/[]".contains(letter))
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Connection {
    Missing,
    SignedOut,
    OtherAuth,
    Unavailable,
    Connected { plan: Option<String> },
}

impl Connection {
    pub fn connected(value: &serde_json::Value) -> Self {
        let plan = value
            .as_str()
            .filter(|s| !s.is_empty() && *s != "unknown" && s.len() <= 40)
            .map(str::to_owned);
        Self::Connected { plan }
    }
}

pub fn program(provider: Provider) -> Option<PathBuf> {
    match provider {
        Provider::Codex => codex::find_program(),
        Provider::Claude => claude::find_program(),
    }
}

#[tauri::command]
pub async fn provider_status(window: WebviewWindow, provider: Provider) -> Result<Status, String> {
    require_chat(&window)?;
    check(window.app_handle(), provider).await
}

pub async fn check(app: &AppHandle, provider: Provider) -> Result<Status, String> {
    if program(provider).is_none() {
        return Ok(Connection::Missing.into());
    }
    let workspace = app.state::<Store>().workspace();
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    let check = async {
        match provider {
            Provider::Codex => codex::details(&workspace).await,
            Provider::Claude => claude::details(&workspace).await,
        }
    };
    Ok(tokio::time::timeout(Duration::from_secs(12), check)
        .await
        .ok()
        .and_then(Result::ok)
        .unwrap_or(Connection::Unavailable.into()))
}

#[tauri::command]
pub async fn sign_in(window: WebviewWindow, provider: Provider) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Chat window required.".into());
    }
    log_in(window.app_handle(), provider).await
}

pub async fn log_in(app: &AppHandle, provider: Provider) -> Result<(), String> {
    let workspace = app.state::<Store>().workspace();
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    let mut command = Command::new(program(provider).ok_or("Install the official CLI first.")?);
    #[cfg(target_os = "windows")]
    command.creation_flags(0x0800_0000);
    match provider {
        Provider::Codex => command.arg("login"),
        Provider::Claude => command.args(["auth", "login", "--claudeai"]),
    };
    let login = command
        .current_dir(workspace)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .status();
    let result = tokio::time::timeout(Duration::from_secs(180), login).await;
    if matches!(result, Ok(Ok(status)) if status.success()) {
        if provider == Provider::Codex {
            codex::close_ready().await;
        }
        Ok(())
    } else {
        Err("Sign-in did not finish. Run the command in your terminal, then refresh.".into())
    }
}

#[tauri::command(async)]
pub fn edit_thread(
    window: WebviewWindow,
    id: Uuid,
    title: Option<String>,
    pinned: Option<bool>,
    snooze_hours: Option<u64>,
) -> Result<(), String> {
    require_chat(&window)?;
    change(window.app_handle(), id, title, pinned, snooze_hours)
}

pub fn change(
    app: &AppHandle,
    id: Uuid,
    title: Option<String>,
    pinned: Option<bool>,
    snooze_hours: Option<u64>,
) -> Result<(), String> {
    app.state::<Store>()
        .edit_thread(id, title, pinned, snooze_hours)?;
    // The desktop window, the overlay and the dashboard list the same threads.
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

/// A page shows the thread to the user.
#[tauri::command(async)]
pub fn mark_read(window: WebviewWindow, id: Uuid) -> Result<(), String> {
    require_chat(&window)?;
    read(window.app_handle(), id)
}

pub fn read(app: &AppHandle, id: Uuid) -> Result<(), String> {
    if app.state::<Store>().mark_read(id)? {
        let _ = app.emit("asc:conversations-changed", ());
    }
    Ok(())
}

#[tauri::command(async)]
pub fn edit_folder(window: WebviewWindow, change: FolderChange) -> Result<(), String> {
    require_chat(&window)?;
    organize(window.app_handle(), change)
}

pub fn organize(app: &AppHandle, change: FolderChange) -> Result<(), String> {
    app.state::<Store>().update(|data| data.organize(change))?;
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

/// `clean_worktrees` also removes the worktrees that have nothing to lose.
#[tauri::command]
pub async fn delete_thread(
    window: WebviewWindow,
    id: Uuid,
    clean_worktrees: Option<bool>,
) -> Result<(), String> {
    require_chat(&window)?;
    let worktrees = match clean_worktrees {
        Some(true) => project::left_behind(&window.state::<Store>(), id)?,
        _ => Vec::new(),
    };
    remove(window.app_handle(), id)?;
    project::clean_up(worktrees).await
}

pub fn remove(app: &AppHandle, id: Uuid) -> Result<(), String> {
    let deleted =
        app.state::<Queues>()
            .delete_thread(&app.state::<RunState>(), &app.state::<Store>(), id);
    if deleted.is_ok() {
        app.state::<Limits>().forget(id);
        app.state::<Side>().forget(id);
    }
    let _ = app.emit("asc:conversations-changed", ());
    deleted
}

#[tauri::command]
pub async fn send_message(
    window: WebviewWindow,
    conversation_id: Uuid,
    request: Request,
) -> Result<(), String> {
    require_chat(&window)?;
    window
        .state::<overlay::Overlay>()
        .own(window.label(), conversation_id);
    window.state::<Suggesting>().stop(window.label());
    send(window.app_handle(), conversation_id, request).await
}

/// Sends a message from a window of Asc, or queues it while the thread answers.
async fn send(app: &AppHandle, conversation_id: Uuid, request: Request) -> Result<(), String> {
    let drafts = app.state::<Drafts>();
    let mut message = request.check(app.state::<Store>().root(), &drafts, false)?;
    let (run, queues, store) = (
        app.state::<RunState>(),
        app.state::<Queues>(),
        app.state::<Store>(),
    );
    let order = queues.order().await;
    if let Some(begun) = queues.begin(&run, conversation_id)? {
        drop(order);
        // The page reads the thread when it changes.
        return take_turn(app.clone(), conversation_id, message, Origin::App, begun)
            .await
            .map(|_| ());
    }
    let paths: Vec<_> = message
        .image_ids
        .iter()
        .map(|id| store.image_path(*id))
        .collect();
    let files = message.files.clone();
    let saved = write_images(std::mem::take(&mut message.images), &paths).await;
    let next = queues.join(&run, &store, conversation_id, saved.map(|()| message));
    drop(order);
    match next {
        Ok(Some((message, begun))) => follow(app.clone(), conversation_id, message, begun),
        Ok(None) => {}
        Err(error) => {
            remove_images(&paths);
            return Err(error);
        }
    }
    drafts.sent(&files);
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

/// Asks an earlier question of a thread again. Unlike a new message it never waits in a queue.
pub async fn ask_again(
    app: &AppHandle,
    conversation_id: Uuid,
    place: Place,
    text: String,
    model: Option<String>,
    effort: Option<String>,
) -> Result<(), String> {
    let provider = app.state::<Store>().view(|data| {
        let mut threads = data.conversations.iter();
        let thread = threads.find(|thread| thread.id == conversation_id);
        thread.map(|thread| thread.provider)
    })?;
    let request = Request {
        provider: provider.ok_or("Conversation not found.")?,
        text,
        images: Vec::new(),
        files: Vec::new(),
        model,
        effort,
        access: Access::default(),
        project: None,
    };
    let attached = !place.image_ids.is_empty() || !place.files.is_empty();
    let mut message = request.check(
        app.state::<Store>().root(),
        &app.state::<Drafts>(),
        attached,
    )?;
    message.image_ids = place.image_ids.clone();
    message.replaces = Some(place);
    let begun = app
        .state::<Queues>()
        .begin_edit(&app.state::<RunState>(), conversation_id)?;
    take_turn(app.clone(), conversation_id, message, Origin::App, begun)
        .await
        .map(|_| ())
}

/// The provider answers, so an edited question takes its place in the thread. Does nothing for
/// other turns.
pub fn accept(app: &AppHandle, conversation_id: Uuid) -> Result<(), String> {
    let state = app.state::<RunState>();
    if !state.is_edit_waiting(conversation_id) {
        return Ok(());
    }
    let run = state.with(conversation_id, |run| {
        Some((run.edit.clone()?, run.session.clone()))
    });
    let Some((edit, session)) = run.flatten() else {
        return Ok(());
    };
    let store = app.state::<Store>();
    let messages = store.update(|data| edit.apply(data, conversation_id, session))?;
    state.with(conversation_id, |run| {
        if let Some(edit) = &mut run.edit {
            edit.accepted = true;
        }
    });
    let removed = Conversation {
        messages,
        ..Default::default()
    };
    if let Err(error) = store.remove_attachments(&[removed]) {
        eprintln!("Asc could not delete everything of the removed messages: {error}");
    }
    app.state::<Limits>().forget(conversation_id);
    let _ = app.emit("asc:conversations-changed", ());
    Ok(())
}

/// Answers one question from the browser extension or the dashboard. It never waits in a queue.
pub async fn ask(
    app: &AppHandle,
    conversation_id: Uuid,
    request: Request,
    origin: Origin,
) -> Result<Conversation, String> {
    if !request.files.is_empty() {
        return Err("Attach files in Asc Desktop.".into());
    }
    if request.project.is_some() {
        return Err(APP_ONLY.into());
    }
    let message = request.check(app.state::<Store>().root(), &app.state::<Drafts>(), false)?;
    let begun = app.state::<RunState>().begin(conversation_id)?;
    take_turn(app.clone(), conversation_id, message, origin, begun).await
}

/// One turn of a thread, from its question to the end of the reply. Every turn runs here, and
/// the next message of the queue follows on its own.
fn take_turn(
    app: AppHandle,
    conversation_id: Uuid,
    message: Outgoing,
    origin: Origin,
    (active, mut cancelled): Begun,
) -> Pin<Box<dyn Future<Output = Result<Conversation, String>> + Send>> {
    Box::pin(async move {
        app.state::<Followups>().stop(conversation_id);
        let edits = message.replaces.is_some();
        let result = process_message(&app, conversation_id, message, origin, &mut cancelled).await;
        let stopped = app.state::<RunState>().is_stopped(conversation_id);
        // Nothing changed in the thread, so it goes on waiting for a limit as before.
        let refused = edits && !app.state::<RunState>().has_edited(conversation_id);
        let limit = app
            .state::<RunState>()
            .with(conversation_id, |run| run.limit.take())
            .flatten()
            .filter(|_| result.is_err() && !stopped && origin == Origin::App);
        let waits = !refused
            && app.state::<Limits>().ended(
                &app.state::<Store>(),
                conversation_id,
                limit,
                stopped,
                now(),
            );
        if waits {
            // Nothing for the user to look at: Asc tries again by itself.
            let _ = app.state::<Store>().mark_read(conversation_id);
        }
        let next = app.state::<Queues>().finish(
            &app.state::<RunState>(),
            &app.state::<Store>(),
            active,
            result.is_ok(),
        );
        // A window reopened during sign-in or image validation must also see an early failure.
        let _ = app.emit("asc:conversations-changed", ());
        if let Ok(thread) = &result {
            titles::name(&app, thread);
            if next.is_none() {
                followup::offer(&app, thread, stopped, origin);
            }
        }
        if let Some((message, begun)) = next {
            follow(app, conversation_id, message, begun);
        }
        result
    })
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Failure {
    conversation_id: Uuid,
    error: String,
}

/// Takes the turn of a queued message. No page waits for it, so an error goes to all of them.
pub fn follow(app: AppHandle, conversation_id: Uuid, message: Outgoing, begun: Begun) {
    tauri::async_runtime::spawn(async move {
        let turn = take_turn(app.clone(), conversation_id, message, Origin::App, begun);
        if let Err(error) = turn.await {
            let failure = Failure {
                conversation_id,
                error,
            };
            let _ = app.emit("asc:reply-failed", failure);
        }
    });
}

async fn write_images(images: Vec<String>, paths: &[PathBuf]) -> Result<(), String> {
    let paths = paths.to_vec();
    tauri::async_runtime::spawn_blocking(move || capture::write_attachments(&images, &paths))
        .await
        .unwrap_or_else(|error| Err(error.to_string()))
}

fn remove_images(paths: &[PathBuf]) {
    for path in paths {
        let _ = fs::remove_file(path);
    }
}

async fn answer(app: &AppHandle, provider: Provider, turn: Turn<'_>) -> Result<Reply, String> {
    match provider {
        Provider::Codex => codex::run_turn(app, turn).await,
        Provider::Claude => claude::run_turn(app, turn).await,
    }
}

fn is_lost(reply: &Result<Reply, String>) -> bool {
    matches!(reply, Err(error) if error == branch::LOST)
}

async fn process_message(
    app: &AppHandle,
    conversation_id: Uuid,
    message: Outgoing,
    origin: Origin,
    mut cancelled: &mut oneshot::Receiver<()>,
) -> Result<Conversation, String> {
    let Outgoing {
        id,
        provider,
        text,
        image_ids,
        images,
        mut files,
        model,
        effort,
        access,
        replaces,
        project,
        folder_id,
    } = message;
    let store = app.state::<Store>();
    let existing = store.view(|data| {
        let mut threads = data.conversations.iter();
        let thread = threads.find(|thread| thread.id == conversation_id)?;
        let known = (thread.provider, thread.session(), thread.access);
        Some((known, thread.project.clone()))
    })?;
    let (existing, used) = existing.unzip();
    let access = resolve(existing.as_ref().map(|it| it.2), access, origin)?;
    let project = project::of_turn(used, project, access);
    app.state::<RunState>().set_access(conversation_id, access);
    let workspace = match access {
        Access::Chat => store.workspace(),
        Access::Auto if provider == Provider::Claude => store.auto_workspace(),
        _ => app.path().home_dir().map_err(|error| error.to_string())?,
    };
    fs::create_dir_all(&workspace).map_err(|error| error.to_string())?;
    if program(provider).is_none() {
        return Err("Install the selected CLI and sign in first.".into());
    }
    if existing.as_ref().is_some_and(|it| it.0 != provider) {
        return Err("Start a new thread to change providers.".into());
    }
    let is_new = existing.is_none();
    let session = existing.and_then(|(_, session, _)| session);
    let read = |place| edit::read(&store, conversation_id, place);
    let earlier = replaces.as_ref().map(read).transpose()?;
    let start = match &earlier {
        Some(earlier) => Start::after(session, &earlier.kept),
        None => Some(session.map_or(Start::New, Start::Resume)),
    };
    if let Some(earlier) = &earlier {
        files.clone_from(&earlier.files);
    }
    let asked = Message {
        id: Some(id),
        role: "user".into(),
        text: text.clone(),
        image_ids,
        files: files.clone(),
        ..Default::default()
    };
    if let Some(earlier) = &earlier {
        // Every window shows it from now on, also during the checks below.
        let edit = Edit {
            index: earlier.kept.len(),
            question: asked.clone(),
            model: model.clone(),
            effort: effort.clone(),
            retold: false,
            accepted: false,
        };
        let state = app.state::<RunState>();
        state.with(conversation_id, |run| run.edit = Some(edit));
        let _ = app.emit("asc:conversations-changed", ());
    }
    if provider == Provider::Claude {
        tokio::select! {
            _ = &mut cancelled => return Err("Response cancelled.".into()),
            result = tokio::time::timeout(Duration::from_secs(12), claude::signed_in(&workspace)) => {
                if !matches!(result, Ok(true)) {
                    return Err("Sign in to Claude Code with your Claude account (claude auth login), then refresh connections.".into());
                }
            }
        }
    }
    let pictures = asked.image_ids.iter();
    let image_paths: Vec<_> = pictures.map(|id| store.image_path(*id)).collect();
    let question = match text.as_str() {
        "" => files::request(image_paths.len(), files.len()),
        text => text,
    };
    // Before the thread gets the message, so a missing file leaves it in the draft or the queue.
    let (prompt, documents) = files::compose(store.root(), provider, &files, question)?;
    // The worktree of a new thread is made now, when the user really starts it. Stop waits until
    // Git is done, so no half of a worktree stays behind.
    let begins = is_new || project.as_ref().is_some_and(Project::is_waiting);
    let project = match project {
        Some(project) if begins => Some(project.ready(store.root()).await?),
        project => project,
    };
    // A queued message has its pictures on the disk, and keeps them for another try.
    let new_images = !images.is_empty();
    let saved = write_images(images, &image_paths).await;
    let written = saved.and_then(|()| {
        // The thread gets an edited question in `accept`.
        if earlier.is_some() {
            return Ok(());
        }
        store.update(|data| {
            // The user may have deleted it while the message was written.
            let folder_id = folder_id.filter(|id| data.has_folder(*id));
            let index = data
                .conversations
                .iter()
                .position(|item| item.id == conversation_id);
            let mut conversation = index
                .map(|index| data.conversations.remove(index))
                .unwrap_or_else(|| Conversation {
                    id: conversation_id,
                    title: titles::from_message(&text, &files),
                    provider,
                    access,
                    from_browser: origin == Origin::Browser,
                    folder_id,
                    ..Default::default()
                });
            conversation.model = model.clone();
            conversation.effort = effort.clone();
            conversation.updated_at = Some(now());
            conversation.snoozed_until = None;
            conversation.unread = false;
            if begins {
                conversation.project = project.clone();
            }
            // A question sent again after a limit takes the place of the failed one.
            conversation.messages.retain(|item| item.id != Some(id));
            conversation.messages.push(asked);
            data.conversations.insert(0, conversation);
            Ok(())
        })
    });
    if let Err(error) = written {
        if new_images {
            remove_images(&image_paths);
        }
        return Err(error);
    }
    app.state::<Drafts>().sent(&files);
    app.state::<Queues>().sent(conversation_id, id);
    if earlier.is_none() {
        app.state::<Limits>().forget(conversation_id);
    }
    let _ = app.emit("asc:conversations-changed", ());
    let turn = Turn {
        conversation_id,
        prompt: &prompt,
        image_paths: &image_paths,
        documents: &documents,
        model: model.as_deref(),
        effort: effort.as_deref(),
        workspace: &workspace,
        access,
        start: start.clone().unwrap_or_default(),
        folder: project.as_ref().map(Project::note),
    };
    let state = app.state::<RunState>();
    let turn = async {
        let reply = match start {
            Some(_) => answer(app, provider, turn.clone()).await,
            None => Err(branch::LOST.into()),
        };
        let Some(earlier) = earlier.as_ref().filter(|_| is_lost(&reply)) else {
            return reply;
        };
        // The model may not keep the removed part, so it gets the rest in a new session.
        state.with(conversation_id, |run| {
            (run.session, run.position, run.notice) = (None, None, None);
            if let Some(edit) = &mut run.edit {
                edit.retold = true;
            }
        });
        let (prompt, image_paths) = edit::retell(&store, &earlier.kept, &prompt, &image_paths);
        let turn = Turn {
            prompt: &prompt,
            image_paths: &image_paths,
            start: Start::New,
            ..turn
        };
        answer(app, provider, turn).await
    };
    let started = Instant::now();
    let mut waited = Duration::ZERO;
    // Time the user takes to answer a question counts neither as a timeout nor as reply time.
    let deadline = async {
        let mut left = match access.acts() {
            false => REPLY_SECONDS,
            true => WORK_SECONDS,
        };
        while left > 0 {
            let tick = Instant::now();
            tokio::time::sleep(Duration::from_secs(1)).await;
            if state.asks(conversation_id) {
                waited += tick.elapsed();
            } else {
                left -= 1;
            }
        }
    };
    let response = tokio::select! {
        _ = &mut cancelled => Err("Response cancelled.".into()),
        _ = deadline => Err("The response timed out.".into()),
        result = turn => result,
    };
    let response = response.and_then(|reply| accept(app, conversation_id).map(|()| reply));
    let duration = started.elapsed().saturating_sub(waited);
    if provider == Provider::Claude && response.is_err() {
        // The account may be the reason.
        claude::forget_account();
    }
    if state.is_edit_waiting(conversation_id) {
        let error = response.err();
        return Err(error.unwrap_or_else(|| "The question was not sent.".into()));
    }
    let kept = state.kept(conversation_id);
    // The user already knows how a reply that they stopped has ended.
    let unread = !state.is_stopped(conversation_id);
    let stored = store.update(|data| {
        let item = data
            .conversations
            .iter_mut()
            .find(|item| item.id == conversation_id)
            .ok_or("Conversation was removed.")?;
        item.unread = unread;
        match &response {
            Ok(reply) => {
                item.claude_session = reply.claude_session;
                item.messages.push(Message {
                    text: reply.text.clone(),
                    model: reply.model.clone(),
                    usage: Some(Usage {
                        duration_ms: u64::try_from(duration.as_millis()).ok(),
                        ..reply.usage.clone()
                    }),
                    ..kept
                });
            }
            // What the model already did stays done, so the thread has to show it.
            Err(_) if !kept.steps.is_empty() || !kept.text.trim().is_empty() => {
                // The model has to know it too when the thread goes on.
                let session = state.with(conversation_id, |run| run.session.clone());
                if let Some(session) = session.flatten() {
                    item.set_session(Some(session));
                }
                item.messages.push(Message {
                    failed: true,
                    ..kept
                });
            }
            Err(_) => {
                if let Some(last) = item.messages.last_mut() {
                    last.failed = true;
                    last.position = kept.position;
                }
            }
        }
        Ok(item.clone())
    });
    response.and(stored)
}

#[tauri::command]
pub fn cancel_message(state: tauri::State<'_, RunState>, conversation_id: Uuid) {
    state.cancel(conversation_id);
}

#[tauri::command(async)]
pub fn read_thread(window: WebviewWindow, id: Uuid) -> Result<Vec<Message>, String> {
    require_chat(&window)?;
    messages(window.app_handle(), id)
}

pub fn messages(app: &AppHandle, id: Uuid) -> Result<Vec<Message>, String> {
    let messages = app.state::<Store>().view(|data| {
        let thread = data.conversations.iter().find(|item| item.id == id);
        thread.map(|thread| thread.messages.clone())
    })?;
    messages.ok_or_else(|| "Conversation not found.".into())
}

#[tauri::command(async)]
pub fn search_threads(window: WebviewWindow, query: String) -> Result<Vec<threads::Hit>, String> {
    require_chat(&window)?;
    search(window.app_handle(), &query)
}

pub fn search(app: &AppHandle, query: &str) -> Result<Vec<threads::Hit>, String> {
    app.state::<Store>()
        .view(|data| threads::search(data, query))
}

#[tauri::command(async)]
pub fn read_image(window: WebviewWindow, id: Uuid) -> Result<String, String> {
    require_chat(&window)?;
    image(window.app_handle(), id)
}

pub fn image(app: &AppHandle, id: Uuid) -> Result<String, String> {
    let store = app.state::<Store>();
    let bytes = fs::read(store.image_path(id)).map_err(|_| "Image is no longer available.")?;
    Ok(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
}

/// The pictures of all threads that are still on the disk, the newest first.
#[tauri::command(async)]
pub fn list_screenshots(window: WebviewWindow) -> Result<Vec<threads::Shot>, String> {
    require_chat(&window)?;
    let store = window.state::<Store>();
    let mut shots = store.view(threads::shots)?;
    shots.retain_mut(|shot| {
        let saved = fs::metadata(store.image_path(shot.id)).and_then(|file| file.modified());
        let Ok(saved) = saved else { return false };
        shot.saved_at = saved
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |time| time.as_secs());
        true
    });
    shots.sort_by_key(|shot| std::cmp::Reverse(shot.saved_at));
    Ok(shots)
}

/// Shows the pictures in the file manager.
#[tauri::command(async)]
pub fn open_screenshots(window: WebviewWindow) -> Result<(), String> {
    require_chat(&window)?;
    let folder = window.state::<Store>().screenshots();
    tauri_plugin_opener::open_path(folder, None::<&str>).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::access::Approval;

    #[test]
    fn a_thread_from_the_git_bar_goes_to_the_same_folder_in_the_list() {
        let root = tempfile::tempdir().unwrap();
        let id = Uuid::new_v4();
        let check = |project: serde_json::Value| {
            let request =
                serde_json::json!({"provider": "claude", "text": "Hi", "project": project});
            let request: Request = serde_json::from_value(request).unwrap();
            request
                .check(root.path(), &Drafts::default(), false)
                .unwrap()
        };
        let place = root.path();
        let sent = check(serde_json::json!({"folder": place, "folderId": id}));
        assert!(sent.project.is_some());
        assert_eq!(sent.folder_id, Some(id));
        assert_eq!(check(serde_json::json!({"folder": place})).folder_id, None);
    }

    #[test]
    fn cancel_does_not_unlock_the_thread_before_cleanup() {
        let state = RunState::default();
        let id = Uuid::new_v4();
        let (guard, mut receiver) = state.begin(id).unwrap();
        state.cancel(id);
        assert!(receiver.try_recv().is_ok());
        assert!(state.is_running(id));
        assert!(state.begin(id).is_err());
        drop(guard);
        assert!(!state.is_running(id));
        assert!(state.begin(id).is_ok());
    }

    #[test]
    fn threads_answer_side_by_side() {
        let state = RunState::default();
        let (one, two) = (Uuid::new_v4(), Uuid::new_v4());
        let (first, mut first_cancel) = state.begin(one).unwrap();
        let (_second, mut second_cancel) = state.begin(two).unwrap();
        state.with(one, |run| run.text.push_str("one"));
        state.with(two, |run| run.text.push_str("two"));
        let _answer = state.ask(two, vec![Question::default()]).unwrap();
        for run in state.list(false) {
            let (text, asks) = if run.thread == one {
                ("one", false)
            } else {
                ("two", true)
            };
            assert_eq!((run.text.as_str(), run.question.is_some()), (text, asks));
        }

        // Stopping or ending one of them leaves the other alone.
        state.cancel(one);
        assert!(first_cancel.try_recv().is_ok());
        assert!(second_cancel.try_recv().is_err());
        drop(first);
        assert!(!state.is_running(one) && state.is_running(two));
        assert!(state.asks(two));
    }

    #[test]
    fn the_number_of_replies_has_a_limit() {
        let state = RunState::default();
        let mut guards: Vec<_> = (0..MAX_RUNS)
            .map(|_| state.begin(Uuid::new_v4()).unwrap())
            .collect();
        assert!(state.begin(Uuid::new_v4()).is_err());
        assert!(state.begin_aside().is_err());
        guards.pop();
        assert!(state.begin(Uuid::new_v4()).is_ok());

        // A side question takes one of the places, and no page sees it as a reply.
        let aside = state.begin_aside().unwrap();
        assert!(state.begin(Uuid::new_v4()).is_err());
        assert_eq!(state.list(false).len(), MAX_RUNS - 1);
        guards.clear();
        assert!(state.close().is_err());
        drop(aside);
        state.close().unwrap();
        assert!(state.begin_aside().is_err());
    }

    #[test]
    fn a_page_in_the_browser_sees_no_question_of_a_model_that_can_act() {
        let state = RunState::default();
        let (chat, work) = (Uuid::new_v4(), Uuid::new_v4());
        let _guards = [state.begin(chat).unwrap(), state.begin(work).unwrap()];
        for access in [Access::Ask, Access::Auto, Access::Full] {
            state.set_access(work, access);
            assert!(state.acts(work));
        }
        assert!(state.acts(work) && !state.acts(chat));
        let _answers = [chat, work].map(|id| state.ask(id, vec![Question::default()]).unwrap());
        let asked = |in_browser| {
            let runs = state.list(in_browser).into_iter();
            let asked = runs.filter(|run| run.question.is_some());
            asked.map(|run| run.thread).collect::<Vec<_>>()
        };
        assert_eq!(asked(true), [chat]);
        assert_eq!(asked(false).len(), 2);
    }

    #[test]
    fn a_restart_waits_for_every_reply_and_then_blocks_new_ones() {
        let state = RunState::default();
        let (first, _cancel) = state.begin(Uuid::new_v4()).unwrap();
        let (second, _cancel) = state.begin(Uuid::new_v4()).unwrap();
        assert!(state.close().is_err());
        drop(first);
        assert!(state.close().is_err());
        drop(second);
        state.close().unwrap();
        assert!(state.begin(Uuid::new_v4()).is_err());
        state.open();
        assert!(state.begin(Uuid::new_v4()).is_ok());
    }

    #[test]
    fn a_question_accepts_one_complete_answer_and_forgets_private_values() {
        let state = RunState::default();
        let thread = Uuid::new_v4();
        assert!(state.ask(thread, Vec::new()).is_err());
        let (guard, _cancel) = state.begin(thread).unwrap();
        let secret = Question {
            header: "API token".into(),
            secret: true,
            ..Default::default()
        };
        let mut receiver = state.ask(thread, vec![secret]).unwrap();
        let id = state.list(false)[0].question.as_ref().unwrap().id;
        assert_eq!(state.asked_in(id), Some(thread));
        let answer = Some(vec![vec!["hunter2".to_owned()]]);
        assert!(state.answer(Uuid::new_v4(), answer.clone()).is_err());
        assert!(state.answer(id, Some(Vec::new())).is_err());
        assert!(receiver.try_recv().is_err());
        state.answer(id, answer.clone()).unwrap();
        assert_eq!(receiver.try_recv().unwrap(), answer);
        assert!(state.answer(id, None).is_err());
        assert!(!state.asks(thread));
        let answered = state.kept(thread).answers;
        assert_eq!(answered[0].question, "API token");
        assert_eq!(answered[0].answer.as_deref(), Some("Saved privately"));

        // Stopping the reply ends the wait.
        let mut receiver = state.ask(thread, vec![Question::default()]).unwrap();
        drop(guard);
        assert_eq!(
            receiver.try_recv(),
            Err(oneshot::error::TryRecvError::Closed)
        );
        assert!(!state.asks(thread));
    }

    #[test]
    fn a_reply_keeps_its_steps_and_not_the_questions_about_them() {
        let state = RunState::default();
        let thread = Uuid::new_v4();
        let (_guard, _cancel) = state.begin(thread).unwrap();
        let step = |id: &str| {
            let command = serde_json::json!({"command": id});
            Step::from_claude(id, "Bash", &command).unwrap()
        };
        let note = |step: Step| state.with(thread, |run| run.note(step)).unwrap();
        let ended = |id, outcome| Step {
            outcome,
            ..step(id)
        };
        assert_eq!([note(step("one")), note(step("two"))], [0, 1]);
        assert_eq!(note(ended("one", Outcome::Done)), 0);

        let command = serde_json::json!({"command": "two"});
        let approval = Approval::from_claude("Bash", &command);
        let _receiver = state.ask(thread, vec![approval.into()]).unwrap();
        let id = state.list(false)[0].question.as_ref().unwrap().id;
        state.answer(id, None).unwrap();
        // The provider then reports the refused action as failed.
        note(ended("two", Outcome::Refused));
        note(ended("two", Outcome::Failed));
        note(step("three"));

        let kept = state.kept(thread);
        assert!(kept.answers.is_empty());
        let outcomes: Vec<_> = kept.steps.iter().map(|step| step.outcome).collect();
        assert_eq!(
            outcomes,
            [Outcome::Done, Outcome::Refused, Outcome::Stopped]
        );

        // The reason of the reviewer stays when the provider reports the end.
        let mut refused = step("four");
        refused.refuse(Some(" Too risky. "));
        note(refused);
        note(ended("four", Outcome::Failed));
        let last = state.kept(thread).steps.pop().unwrap();
        assert_eq!(last.outcome, Outcome::Refused);
        assert_eq!(last.reason.as_deref(), Some("Too risky."));

        // A page in the browser does not follow a model that can act.
        state.set_access(thread, Access::Full);
        assert!(state.list(true)[0].steps.is_empty());
        assert_eq!(state.list(false)[0].steps.len(), 4);
    }

    #[test]
    fn a_request_without_a_choice_only_chats() {
        let read = |request| serde_json::from_value::<Request>(request).unwrap().access;
        let text = serde_json::json!({"provider": "claude", "text": "Hi"});
        assert_eq!(read(text), Access::Chat);
        let ask = serde_json::json!({"provider": "claude", "text": "Hi", "access": "ask"});
        assert_eq!(read(ask), Access::Ask);
    }

    #[test]
    fn a_request_has_several_images_or_the_one_of_the_extension() {
        let read = |request| serde_json::from_value::<Request>(request).unwrap().images;
        let ask = |key: &str, value: serde_json::Value| {
            read(serde_json::json!({"provider": "claude", "text": "Hi", key: value}))
        };
        assert_eq!(ask("images", serde_json::json!(["a", "b"])), ["a", "b"]);
        assert_eq!(ask("image", "a".into()), ["a"]);
        assert!(ask("image", serde_json::Value::Null).is_empty());
        assert!(read(serde_json::json!({"provider": "codex", "text": "Hi"})).is_empty());
    }

    #[test]
    fn choices_cannot_be_read_as_cli_flags() {
        for name in ["opus", "claude-opus-5-6[1m]", "gpt-6.1-terra", "xhigh"] {
            assert!(is_choice(name), "{name}");
        }
        for name in ["", "--dangerously-skip-permissions", "a b", "a;b", "a\n"] {
            assert!(!is_choice(name), "{name}");
        }
    }

    #[tokio::test]
    #[ignore = "requires installed CLIs, reads local sign-in state without sending a prompt"]
    async fn local_cli_status() {
        let root = tempfile::tempdir().unwrap();
        for provider in [Provider::Codex, Provider::Claude] {
            let status = tokio::time::timeout(Duration::from_secs(12), async {
                match provider {
                    Provider::Codex => codex::details(root.path()).await,
                    Provider::Claude => claude::details(root.path()).await,
                }
            })
            .await
            .unwrap()
            .unwrap();
            assert_ne!(status.connection, Connection::Unavailable);
            if matches!(status.connection, Connection::Connected { .. }) {
                assert!(status.models.iter().any(|model| model.is_default));
                assert!(status.limits.is_some_and(|limits| !limits.is_empty()));
            }
            println!("{provider:?}: {:?}", status.connection);
        }
    }
}
