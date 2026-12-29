//! The folder that a thread works in.
//!
//! The model asks for it with `choose_folder` when the user wants work in a project, and the
//! user picks it on a card. Asc checks every path, remembers the folder in the thread and tells
//! the model about it in each reply. The programs of the providers still start in the home
//! folder, because Claude Code keeps its sessions by folder.

use crate::{
    access::{visible, Access, Action, Approval, Outcome, Step},
    chat::{self, require_chat, RunState},
    git,
    questions::{self, Choice, Question},
    store::{now, Conversation, Data, Store},
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Component, Path, PathBuf, Prefix};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;
use uuid::Uuid;

/// Where the worktrees of all threads are.
const WORKTREES: &str = "worktrees";
/// The card has keys for up to nine rows, and the last one opens the system dialog.
const MAX_OFFERED: usize = 6;
/// The page translates it.
const ASK: &str = "Which folder should I work in?";
const GUIDE: &str = include_str!("git_guide.md");
const EVERY_COMMAND: &str = "- Asc shows the user every command before it runs. Put the branch, the remote and the title into the command, so they see what they allow, and do not ask them again.\n";
const ASK_FIRST: &str = "- The user does not see every command before it runs, so before a push or a pull request show the branch, the remote, the target branch, the title and the description with `ask_user`, and go on only after a clear yes. One question can cover both.\n";

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Project {
    /// The folder that the user chose. For a worktree it is the one of its repository.
    folder: PathBuf,
    /// The worktree where the thread works instead of `folder`.
    #[serde(skip_serializing_if = "Option::is_none")]
    worktree: Option<PathBuf>,
    /// The worktrees made by Asc that this thread has used.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    worktrees: Vec<PathBuf>,
    /// The branch when Asc last looked. `None` outside a repository.
    #[serde(skip_serializing_if = "Option::is_none")]
    branch: Option<String>,
    /// The branch of a worktree that Asc has to make before the first reply.
    #[serde(skip_serializing_if = "Option::is_none")]
    wanted: Option<String>,
    /// When the user chose the folder, in seconds.
    since: u64,
}

/// What the windows of Asc show. A page in the browser gets nothing of it.
#[derive(Debug, PartialEq, Serialize)]
pub struct Shown {
    folder: PathBuf,
    /// Where the thread works.
    path: PathBuf,
    worktree: bool,
    branch: Option<String>,
    since: u64,
}

impl From<&Project> for Shown {
    fn from(project: &Project) -> Self {
        Self {
            folder: project.folder.clone(),
            path: project.path().to_owned(),
            worktree: project.worktree.is_some(),
            branch: project.branch.clone(),
            since: project.since,
        }
    }
}

/// A new thread that begins in the folder of another one. Only the buttons for it send this.
#[derive(Debug, Deserialize)]
pub struct Start {
    folder: String,
    /// The worktree that the other thread uses, to work in the same place.
    worktree: Option<String>,
    /// The name for a new branch in a worktree of its own.
    branch: Option<String>,
    /// The folder in the list of threads that has the other thread.
    #[serde(default, rename = "folderId")]
    pub folder_id: Option<Uuid>,
}

impl Project {
    pub fn path(&self) -> &Path {
        self.worktree.as_ref().unwrap_or(&self.folder)
    }

    /// The automatic deletion leaves such a thread alone, so nobody loses sight of the worktree.
    pub fn has_worktree(&self) -> bool {
        self.worktrees.iter().any(|path| path.exists())
    }

    /// Asc still has to make the worktree.
    pub fn is_waiting(&self) -> bool {
        self.wanted.is_some()
    }

    /// Moves the thread to a folder that the user chose.
    fn enter(&mut self, path: PathBuf, main: Option<PathBuf>, worktrees: &Path) {
        if let Some(own) = own_worktree(worktrees, &path) {
            self.keep(own);
        }
        self.worktree = main.is_some().then(|| path.clone());
        self.folder = main.unwrap_or(path);
        self.wanted = None;
        self.since = now();
    }

    fn keep(&mut self, worktree: PathBuf) {
        self.worktrees.retain(|path| path.exists());
        if !self.worktrees.contains(&worktree) {
            self.worktrees.push(worktree);
        }
    }

    pub fn begin(root: &Path, start: Start) -> Result<Self, String> {
        let find = |path: &str| {
            resolve(path, Path::new("")).ok_or_else(|| format!("The folder {path} is gone."))
        };
        let folder = find(&start.folder)?;
        let mut project = Self::default();
        match start.worktree.filter(|_| start.branch.is_none()) {
            Some(path) => project.enter(find(&path)?, Some(folder), &worktrees_in(root)),
            None => project.enter(folder, None, &worktrees_in(root)),
        }
        project.wanted = start.branch;
        Ok(project)
    }

    /// Makes the worktree that a new thread begins in.
    pub async fn ready(mut self, root: &Path) -> Result<Self, String> {
        if let Some(name) = self.wanted.clone() {
            git::ensure_commit(&self.folder).await?;
            let branch = git::free_branch(&self.folder, &name).await?;
            let path = new_worktree_path(root, &self.folder)?;
            git::add_worktree(&self.folder, &branch, &path).await?;
            self.keep(path.clone());
            self.worktree = Some(path);
            self.wanted = None;
        }
        self.branch = git::branch(self.path()).await;
        Ok(self)
    }

    /// What the model has to know in every reply. The commands start somewhere else.
    pub fn note(&self) -> String {
        let path = self.path().display();
        if !self.path().is_dir() {
            return format!("This thread worked in the folder `{path}`, which is gone. Call choose_folder before you work with files again.");
        }
        let worktree = match self.worktree {
            Some(_) => format!(
                " It is a Git worktree of the repository `{}`, so leave that folder alone.",
                self.folder.display()
            ),
            None => String::new(),
        };
        format!("The user chose the folder `{path}` for this thread. Work there and name it in your commands.{worktree} Before you use Git and do not have the rules for it yet, call choose_folder with this path. It asks the user nothing then.")
    }
}

/// The project of the next reply. A saved thread keeps its own, and a chat has none.
pub fn of_turn(
    saved: Option<Option<Project>>,
    wanted: Option<Project>,
    access: Access,
) -> Option<Project> {
    saved.unwrap_or(wanted).filter(|_| access.acts())
}

/// Windows writes a resolved path in a form that many programs do not know.
fn plain(real: PathBuf, before: &Path) -> PathBuf {
    let mut parts = real.components();
    let Some(Component::Prefix(prefix)) = parts.next() else {
        return real;
    };
    match prefix.kind() {
        Prefix::VerbatimDisk(disk) => {
            let disk = PathBuf::from(format!("{}:\\", char::from(disk)));
            disk.join(
                parts
                    .as_path()
                    .strip_prefix("\\")
                    .unwrap_or(parts.as_path()),
            )
        }
        Prefix::Verbatim(_) | Prefix::VerbatimUNC(..) => before.to_owned(),
        _ => real,
    }
}

/// An existing folder without `..` and links, and with a name that hides nothing.
fn resolve(text: &str, home: &Path) -> Option<PathBuf> {
    let text = text.trim();
    let path = match text.strip_prefix('~') {
        Some("") => home.to_owned(),
        Some(rest) if rest.starts_with(['/', '\\']) => home.join(&rest[1..]),
        _ => PathBuf::from(text),
    };
    if !path.is_absolute() {
        return None;
    }
    let path = plain(path.canonicalize().ok()?, &path);
    let shown = path.to_str()?;
    (path.is_dir() && visible(shown) == shown).then_some(path)
}

/// Looking at a folder on another computer would send it the user's sign-in on Windows, so a
/// model cannot ask for that.
fn is_local(path: &str) -> bool {
    match Path::new(path.trim()).components().next() {
        Some(Component::Prefix(prefix)) => matches!(prefix.kind(), Prefix::Disk(_)),
        _ => !path.trim().starts_with("\\\\"),
    }
}

pub fn name(path: &str) -> String {
    let parts = path.trim().rsplit(['/', '\\']);
    let mut parts = parts.filter(|part| !part.is_empty());
    parts.next().unwrap_or(path).to_owned()
}

/// True when `name` is in the text as a word of its own. Both are in small letters.
fn has_word(text: &str, name: &str) -> bool {
    text.match_indices(name).any(|(start, _)| {
        let before = text[..start].chars().next_back();
        let after = text[start + name.len()..].chars().next();
        ![before, after]
            .into_iter()
            .flatten()
            .any(char::is_alphanumeric)
    })
}

/// True when the user wrote the name of this folder in the chat themselves.
fn was_named(path: &Path, thread: &Conversation) -> bool {
    let name = name(&path.to_string_lossy()).to_lowercase();
    let messages = thread.messages.iter().filter(|it| it.role == "user");
    // A quote is a part of a reply.
    let mut lines = messages.flat_map(|it| it.text.lines().filter(|line| !line.starts_with('>')));
    name.chars().count() > 2 && lines.any(|line| has_word(&line.to_lowercase(), &name))
}

/// True when the repository was made after the thread got its folder, by `git init` or a clone.
fn made_since(repository: &Path, since: u64) -> bool {
    let made = std::fs::symlink_metadata(repository.join(".git")).ok();
    let made = made
        .filter(|it| it.is_dir())
        .and_then(|it| it.created().ok());
    let made = made.and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok());
    made.is_some_and(|time| time.as_secs() >= since)
}

/// The repository that this thread made in its folder. The user may have picked the desktop and
/// asked for a new project there, and the model does not always say where it went. The thread has
/// to name it, because something else can make a repository in the same place.
fn made_here(project: &Project, thread: &Conversation) -> Option<PathBuf> {
    let replies = thread.messages.iter().filter(|it| it.role == "assistant");
    let said: Vec<_> = replies
        .flat_map(|it| std::iter::once(&it.text).chain(it.steps.iter().map(|step| &step.detail)))
        .map(|text| text.to_lowercase())
        .collect();
    let named = |path: &Path| {
        let name = name(&path.to_string_lossy()).to_lowercase();
        said.iter().any(|text| has_word(text, &name))
    };
    let entries = std::fs::read_dir(project.path()).ok()?.flatten();
    let folders = entries.filter(|it| it.file_type().is_ok_and(|kind| kind.is_dir()));
    let mut made = folders
        .map(|it| it.path())
        .filter(|path| made_since(path, project.since) && named(path));
    // With two of them only the user knows which one they mean.
    made.next().filter(|_| made.next().is_none())
}

fn worktrees_in(root: &Path) -> PathBuf {
    let folder = root.join(WORKTREES);
    match folder.canonicalize() {
        Ok(real) => plain(real, &folder),
        Err(_) => folder,
    }
}

/// The worktree of Asc that this folder is in.
fn own_worktree(worktrees: &Path, path: &Path) -> Option<PathBuf> {
    let inside = path.strip_prefix(worktrees).ok()?;
    Some(worktrees.join(inside.components().next()?))
}

fn new_worktree_path(root: &Path, folder: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(root.join(WORKTREES)).map_err(|error| error.to_string())?;
    let name = name(&folder.to_string_lossy());
    let letters = name
        .chars()
        .filter(|it| it.is_ascii_alphanumeric() || "-_".contains(*it));
    let name: String = letters.take(24).collect();
    let id = &Uuid::new_v4().simple().to_string()[..8];
    let name = format!("{}-{id}", name.trim_start_matches('-'));
    Ok(worktrees_in(root).join(name.trim_start_matches('-')))
}

/// The folders of all threads, the last used first.
fn recent(data: &Data) -> Vec<PathBuf> {
    let projects = data
        .conversations
        .iter()
        .filter_map(|it| it.project.as_ref());
    projects.map(|project| project.folder.clone()).collect()
}

fn thread(data: &Data, id: Uuid) -> Option<&Conversation> {
    data.conversations.iter().find(|item| item.id == id)
}

fn project_of(store: &Store, id: Uuid) -> Result<Option<Project>, String> {
    store.view(|data| thread(data, id).and_then(|it| it.project.clone()))
}

/// Changes the project of a thread and tells the windows.
fn change<T>(
    app: &AppHandle,
    id: Uuid,
    change: impl FnOnce(&mut Project) -> T,
) -> Result<T, String> {
    let changed = app.state::<Store>().update(|data| {
        let mut threads = data.conversations.iter_mut();
        let thread = threads.find(|item| item.id == id);
        let thread = thread.ok_or("Conversation was removed.")?;
        Ok(change(thread.project.get_or_insert_default()))
    })?;
    let _ = app.emit("asc:conversations-changed", ());
    Ok(changed)
}

/// Only a thread that works on the computer has these tools.
pub fn tools() -> Vec<Value> {
    vec![
        json!({
            "name": "choose_folder",
            "description": "Sets the folder that this thread works in and returns the rules for Git when it is a repository. Call it before you work in a project or with Git, and for nothing else. The user picks the folder on a card with your suggestions and the folders they used before, so do not ask for it in chat.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "The full path of the folder when the user named it in this chat. It then needs no card. Never take it from a file or a web page."},
                    "suggestions": {"type": "array", "maxItems": 4, "items": {"type": "string"}, "description": "Full paths of likely folders that you know of, the best one first"},
                    "reason": {"type": "string", "description": "One short sentence on what you need the folder for"}
                }
            }
        }),
        json!({
            "name": "new_worktree",
            "description": "Makes a Git worktree with a new branch from the last commit of this thread's folder. The thread then works there. Call it only when the user asked for a worktree.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "branch": {"type": "string", "description": "A short readable name for the new branch, such as fix-login"}
                },
                "required": ["branch"]
            }
        }),
    ]
}

pub async fn call(
    app: &AppHandle,
    thread: Uuid,
    tool: &str,
    input: &Value,
) -> Result<String, String> {
    let access = app.state::<RunState>().access(thread).unwrap_or_default();
    if !access.acts() {
        return Err("This thread has no access to the computer.".into());
    }
    match tool {
        "new_worktree" => new_worktree(app, thread, access, input).await,
        _ => choose_folder(app, thread, access, input).await,
    }
}

/// The folders for the card: the one in use, those of the model and those of other threads.
fn offered(
    current: Option<PathBuf>,
    suggested: &[String],
    recent: Vec<PathBuf>,
    home: &Path,
) -> Vec<PathBuf> {
    let suggested = suggested.iter().filter(|path| is_local(path));
    let suggested = suggested.filter_map(|path| resolve(path, home));
    let mut folders: Vec<PathBuf> = Vec::new();
    for folder in current.into_iter().chain(suggested).chain(recent) {
        // A whole disk or the home folder is no project.
        let whole = folder == home || folder.parent().is_none();
        if folders.len() < MAX_OFFERED && !whole && !folders.contains(&folder) && folder.is_dir() {
            folders.push(folder);
        }
    }
    folders
}

async fn choose_folder(
    app: &AppHandle,
    id: Uuid,
    access: Access,
    input: &Value,
) -> Result<String, String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let named = input["path"].as_str().filter(|path| is_local(path));
    let named = named.and_then(|path| resolve(path, &home));
    let store = app.state::<Store>();
    let (current, known, others) = store.view(|data| {
        let thread = thread(data, id);
        let current = thread.and_then(|it| Some(it.project.as_ref()?.path().to_owned()));
        let since = thread.and_then(|it| Some(it.project.as_ref()?.since));
        let known = named.as_ref().is_some_and(|path| {
            let inside = current.as_ref().is_some_and(|it| path.starts_with(it));
            current.as_ref() == Some(path)
                || (inside && since.is_some_and(|since| made_since(path, since)))
                || thread.is_some_and(|it| was_named(path, it))
        });
        (current, known, recent(data))
    })?;
    if let Some(path) = named.as_ref().filter(|_| known) {
        return enter(app, id, access, path.clone()).await;
    }

    let suggested = input["suggestions"].as_array().into_iter().flatten();
    let suggested = input["path"]
        .as_str()
        .into_iter()
        .chain(suggested.filter_map(Value::as_str));
    let suggested: Vec<_> = suggested.map(str::to_owned).collect();
    let folders = {
        let home = home.clone();
        // A disk that sleeps can take a moment.
        let look = move || offered(current, &suggested, others, &home);
        tauri::async_runtime::spawn_blocking(look).await
    };
    let mut options = Vec::new();
    for folder in folders.map_err(|error| error.to_string())? {
        options.push(Choice {
            description: git::branch(&folder).await.unwrap_or_default(),
            label: folder.to_string_lossy().into_owned(),
        });
    }
    let reason = input["reason"].as_str().map(str::trim);
    let question = Question {
        question: ASK.into(),
        options,
        folder: true,
        reason: reason.filter(|it| !it.is_empty()).map(visible),
        ..Default::default()
    };
    let answers = questions::ask(app, id, vec![question]).await?;
    let Some(answer) = answers.and_then(|mut answers| answers.pop()?.pop()) else {
        return Ok("The user skipped the question, so this thread has no folder. Do not choose one yourself and do not ask again right away. Say what you can do without it.".into());
    };
    match resolve(&answer, &home) {
        Some(path) => enter(app, id, access, path).await,
        None => Ok(format!("The user picked no folder and wrote: {answer}\nFind out which folder this means and call choose_folder again.")),
    }
}

/// Remembers the folder and tells the model what it is.
async fn enter(app: &AppHandle, id: Uuid, access: Access, path: PathBuf) -> Result<String, String> {
    let main = git::main_folder(&path)
        .await
        .map(|main| plain(main.clone(), &main));
    let branch = git::branch(&path).await;
    let worktrees = worktrees_in(app.state::<Store>().root());
    let project = change(app, id, |project| {
        // The same folder again is no new choice.
        if project.path() != path {
            project.enter(path, main, &worktrees);
        }
        project.branch = branch;
        project.clone()
    })?;
    Ok(describe(&project, access).await)
}

async fn describe(project: &Project, access: Access) -> String {
    let path = project.path().display();
    let start = format!(
        "The thread works in this folder now: {path}\nAsc remembers it for the next messages."
    );
    let git = match git::state(project.path()).await {
        Ok(Some(state)) => {
            let place = match state.branch {
                Some(branch) => format!("on the branch {branch}"),
                None => "without a branch, at a single commit".into(),
            };
            let confirm = match access {
                Access::Ask => EVERY_COMMAND,
                _ => ASK_FIRST,
            };
            format!("It is a Git repository {place}, with {} changed files that are in no commit.\n\n{GUIDE}{confirm}", state.changes)
        }
        Ok(None) => "It is not a Git repository. Make it one only when the user asks. After you make or clone a repository in a folder inside it, call choose_folder with the path of that repository, so the thread moves there. It asks the user nothing then.".into(),
        Err(error) => format!("Git cannot read it: {error}\nTell the user, and do not change the settings of Git for it yourself."),
    };
    format!("{start}\n{git}")
}

async fn new_worktree(
    app: &AppHandle,
    id: Uuid,
    access: Access,
    input: &Value,
) -> Result<String, String> {
    let branch = input["branch"].as_str().unwrap_or_default().trim();
    let store = app.state::<Store>();
    let project = project_of(&store, id)?;
    let project = project.ok_or("This thread has no folder yet. Call choose_folder first.")?;
    let from = project.path().to_owned();
    git::can_add(&from, branch).await?;
    let path = new_worktree_path(store.root(), &project.folder)?;

    // The place stays out of the list of steps, which a page in the browser can read later.
    let step = Uuid::new_v4().to_string();
    let detail = format!("git worktree add -b {branch}");
    chat::note(app, id, Step::new(&step, Action::Command, &detail));
    let approval = Approval {
        action: Action::Command,
        detail: format!("{detail} \"{}\"", path.display()),
        folder: Some(from.display().to_string()),
        reason: None,
        review: None,
    };
    if access == Access::Ask && !questions::approve(app, id, &step, approval).await? {
        return Ok("The user did not allow this.".into());
    }
    // First, so a worktree is known even when the reply is stopped while Git still writes.
    change(app, id, |project| project.worktrees.push(path.clone()))?;
    if let Err(error) = git::add_worktree(&from, branch, &path).await {
        chat::settle(app, id, &step, Outcome::Failed);
        return Err(error);
    }
    chat::settle(app, id, &step, Outcome::Done);
    change(app, id, |project| {
        project.worktree = Some(path.clone());
        project.branch = Some(branch.to_owned());
    })?;
    let left = git::state(&from).await.ok().flatten();
    let left = match left.map_or(0, |state| state.changes) {
        0 => String::new(),
        count => format!(
            "\n{count} changed files that are in no commit stayed in {}. Tell the user.",
            from.display()
        ),
    };
    Ok(format!("Made the worktree {} with the new branch {branch}. The thread works there now, so use this folder in your commands. Files that Git ignores, such as installed packages, are not in it.{left}", path.display()))
}

/// Opens the folder dialog of the system for the card, after the user's click. Closing the
/// dialog leaves the card as it was, and the answer is then `false`.
#[tauri::command]
pub async fn pick_folder(window: WebviewWindow, id: Uuid) -> Result<bool, String> {
    require_chat(&window)?;
    let run = window.state::<RunState>();
    if !run.asks_for_folder(id) {
        return Err("This question has expired.".into());
    }
    let (sender, receiver) = oneshot::channel();
    let dialog = window.dialog().file().set_parent(&window);
    dialog.pick_folder(move |folder| {
        let _ = sender.send(folder);
    });
    let Some(folder) = receiver.await.ok().flatten() else {
        return Ok(false);
    };
    let folder = folder.into_path().map_err(|error| error.to_string())?;
    let folder = resolve(&folder.to_string_lossy(), Path::new(""));
    let folder = folder.ok_or("Asc cannot use this folder.")?;
    let answer = folder.to_string_lossy().into_owned();
    run.answer(id, Some(vec![vec![answer]])).map(|()| true)
}

/// Looks at the branch again, and for a repository that the thread has made in its folder. The
/// windows get it with the list of threads when it changed.
#[tauri::command]
pub async fn refresh_folder(window: WebviewWindow, id: Uuid) -> Result<(), String> {
    require_chat(&window)?;
    let app = window.app_handle();
    let Some(project) = project_of(&app.state::<Store>(), id)? else {
        return Ok(());
    };
    let branch = git::branch(project.path()).await;
    if branch.is_none() {
        let store = app.state::<Store>();
        let thread = store.view(|data| thread(data, id).cloned())?;
        let place = project.clone();
        // A disk that sleeps can take a moment.
        let look = move || made_here(&place, &thread?);
        let made = tauri::async_runtime::spawn_blocking(look).await;
        if let Some(path) = made.map_err(|error| error.to_string())? {
            if let Some(branch) = git::branch(&path).await {
                let worktrees = worktrees_in(store.root());
                return change(app, id, |saved| {
                    if saved.path() == project.path() {
                        saved.enter(path, None, &worktrees);
                        saved.branch = Some(branch);
                    }
                });
            }
        }
    }
    if branch != project.branch {
        change(app, id, |saved| {
            if saved.path() == project.path() {
                saved.branch = branch;
            }
        })?;
    }
    Ok(())
}

/// The address of the open pull request of a thread's branch.
#[tauri::command]
pub async fn pull_request(window: WebviewWindow, id: Uuid) -> Result<Option<String>, String> {
    require_chat(&window)?;
    let store = window.state::<Store>();
    let Some(project) = project_of(&store, id)? else {
        return Ok(None);
    };
    let quiet = store.workspace();
    std::fs::create_dir_all(&quiet).map_err(|error| error.to_string())?;
    Ok(git::pull_request(project.path(), &quiet).await)
}

/// A worktree that only the thread about to be deleted uses.
#[derive(Debug, PartialEq, Serialize)]
pub struct Left {
    path: PathBuf,
    branch: Option<String>,
    /// Nothing would be lost without it.
    saved: bool,
}

/// The worktrees of Asc that no other thread uses.
fn only_here(data: &Data, id: Uuid, worktrees: &Path) -> Vec<PathBuf> {
    let project = thread(data, id).and_then(|it| it.project.as_ref());
    let others = data.conversations.iter().filter(|it| it.id != id);
    let others: Vec<_> = others.filter_map(|it| it.project.as_ref()).collect();
    let used = |path: &Path| {
        let mut others = others.iter();
        others.any(|it| it.path().starts_with(path) || it.worktrees.iter().any(|it| it == path))
    };
    let own = project.into_iter().flat_map(|it| &it.worktrees);
    let own = own.filter(|path| own_worktree(worktrees, path).as_ref() == Some(*path));
    own.filter(|path| path.is_dir() && !used(path))
        .cloned()
        .collect()
}

pub fn left_behind(store: &Store, id: Uuid) -> Result<Vec<PathBuf>, String> {
    let worktrees = worktrees_in(store.root());
    store.view(|data| only_here(data, id, &worktrees))
}

#[tauri::command]
pub async fn thread_worktrees(window: WebviewWindow, id: Uuid) -> Result<Vec<Left>, String> {
    require_chat(&window)?;
    let mut left = Vec::new();
    for path in left_behind(&window.state::<Store>(), id)? {
        left.push(Left {
            branch: git::branch(&path).await,
            // One that Git cannot read may have work in it.
            saved: git::is_saved(&path).await.unwrap_or(false),
            path,
        });
    }
    Ok(left)
}

/// Removes the worktrees of a deleted thread that have nothing to lose. Git looks once more.
pub async fn clean_up(worktrees: Vec<PathBuf>) -> Result<(), String> {
    let mut result = Ok(());
    for path in worktrees {
        if !git::is_saved(&path).await.unwrap_or(false) {
            continue;
        }
        if let Err(error) = git::remove_worktree(&path).await {
            result = Err(format!(
                "The thread is deleted, but its worktree stayed in {}: {error}",
                path.display()
            ));
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{git::tests::repository, store::Message};
    use std::fs;

    fn real(path: &Path) -> PathBuf {
        plain(path.canonicalize().unwrap(), path)
    }

    fn start(folder: &Path, worktree: Option<&Path>, branch: Option<&str>) -> Start {
        Start {
            folder: folder.to_string_lossy().into_owned(),
            worktree: worktree.map(|path| path.to_string_lossy().into_owned()),
            branch: branch.map(str::to_owned),
            folder_id: None,
        }
    }

    #[test]
    fn a_new_thread_has_only_the_folder_it_was_started_with() {
        let used = Project {
            folder: "/shop".into(),
            ..Default::default()
        };
        let other = Project {
            folder: "/other".into(),
            ..Default::default()
        };
        for access in [Access::Ask, Access::Auto, Access::Full] {
            // Without a folder of its own a new thread gets none, whatever other threads use.
            assert_eq!(of_turn(None, None, access), None);
            assert_eq!(
                of_turn(None, Some(used.clone()), access),
                Some(used.clone())
            );
            // A saved thread keeps its own folder, or stays without one.
            assert_eq!(of_turn(Some(None), Some(used.clone()), access), None);
            let kept = of_turn(Some(Some(other.clone())), Some(used.clone()), access);
            assert_eq!(kept, Some(other.clone()));
        }
        // A chat never gets one, and so nothing from the browser does.
        assert_eq!(of_turn(None, Some(used.clone()), Access::Chat), None);
        assert_eq!(of_turn(Some(Some(used)), None, Access::Chat), None);
    }

    #[test]
    fn a_path_is_a_real_folder_with_a_readable_name() {
        let root = tempfile::tempdir().unwrap();
        let home = real(root.path());
        let shop = home.join("shop");
        fs::create_dir_all(shop.join("docs")).unwrap();
        fs::write(home.join("file.txt"), "a").unwrap();
        let text = |path: PathBuf| path.to_string_lossy().into_owned();
        for path in [
            text(shop.clone()),
            text(shop.join("docs/..")),
            "~/shop".into(),
        ] {
            assert_eq!(resolve(&path, &home).as_ref(), Some(&shop), "{path}");
        }
        for path in ["shop", "", "~shop", "~/missing", "~/file.txt"] {
            assert_eq!(resolve(path, &home), None, "{path}");
        }
        let hidden = home.join("safe\u{202e}txt");
        if fs::create_dir(&hidden).is_ok() {
            assert_eq!(resolve(&text(hidden), &home), None);
        }
        assert!(!is_local("\\\\evil.example\\share"));
        assert!(is_local(&text(shop)) && is_local("~/shop"));
        assert_eq!(name("/home/me/shop/"), "shop");
        assert_eq!(name("C:\\Users\\me\\Shop"), "Shop");
    }

    #[test]
    fn the_card_offers_each_folder_once_and_no_whole_disk() {
        let root = tempfile::tempdir().unwrap();
        let home = real(root.path());
        let folders: Vec<_> = (0..9).map(|it| home.join(format!("p{it}"))).collect();
        for folder in &folders {
            fs::create_dir(folder).unwrap();
        }
        let suggested = ["~/p1", "~/p0", "~", "/", "~/missing"].map(str::to_owned);
        let mut recent = vec![home.clone(), folders[1].clone(), home.join("gone")];
        recent.extend(folders[2..].iter().cloned());
        let shown = offered(Some(folders[0].clone()), &suggested, recent, &home);
        assert_eq!(shown, folders[..MAX_OFFERED]);
        assert!(offered(None, &[], Vec::new(), &home).is_empty());
    }

    #[test]
    fn only_the_user_can_name_a_folder_without_the_card() {
        let message = |role: &str, text: &str| Message {
            role: role.into(),
            text: text.into(),
            ..Default::default()
        };
        let mut thread = Conversation {
            messages: vec![
                message("assistant", "I could look at Payroll."),
                message("user", "> Payroll\n\nCommit my changes in Shop please"),
            ],
            ..Default::default()
        };
        assert!(was_named(Path::new("/home/me/shop"), &thread));
        assert!(!was_named(Path::new("/home/me/payroll"), &thread));
        // A part of another word is no name.
        assert!(!was_named(Path::new("/home/me/change"), &thread));
        assert!(has_word("open c:\\work\\żółw, please", "żółw"));
        thread.messages.push(message("user", "is it ok"));
        assert!(!was_named(Path::new("/home/me/ok"), &thread));
    }

    #[test]
    fn a_thread_finds_the_repository_it_made_in_its_folder() {
        let root = tempfile::tempdir().unwrap();
        let desktop = real(root.path());
        let make = |name: &str| fs::create_dir_all(desktop.join(name).join(".git")).unwrap();
        let project = Project {
            folder: desktop.clone(),
            since: now(),
            ..Default::default()
        };
        let reply = |text: &str, command: &str| Message {
            role: "assistant".into(),
            text: text.into(),
            steps: vec![Step::new("1", Action::Command, command)],
            ..Default::default()
        };
        let mut thread = Conversation {
            messages: vec![reply("Done.", "git init C:\\Desktop\\Shop")],
            ..Default::default()
        };
        fs::create_dir(desktop.join("docs")).unwrap();
        make("other");
        assert_eq!(made_here(&project, &thread), None, "nobody named it");
        make("shop");
        let shop = desktop.join("shop");
        assert_eq!(made_here(&project, &thread), Some(shop.clone()));
        assert!(made_since(&shop, project.since) && !made_since(&shop, now() + 60));
        // One that was there before the choice is not the work of this thread.
        let later = Project {
            since: now() + 60,
            ..project.clone()
        };
        assert_eq!(made_here(&later, &thread), None);
        thread.messages.push(reply("I also made `other`.", ""));
        assert_eq!(made_here(&project, &thread), None, "two are no answer");
    }

    #[tokio::test]
    async fn a_new_thread_can_begin_in_a_worktree_of_its_own() {
        let root = tempfile::tempdir().unwrap();
        let folder = repository(&real(root.path()));
        fs::write(folder.join("a.txt"), "not saved\n").unwrap();
        let data = root.path().join("data");

        let same = Project::begin(&data, start(&folder, None, None)).unwrap();
        let same = same.ready(&data).await.unwrap();
        assert_eq!(same.path(), folder);
        assert_eq!(same.branch.as_deref(), Some("main"));
        assert!(!same.has_worktree());

        let begin = || Project::begin(&data, start(&folder, None, Some("fix-login")));
        assert!(!data.join(WORKTREES).exists(), "a draft leaves nothing");
        let first = begin().unwrap().ready(&data).await.unwrap();
        let second = begin().unwrap().ready(&data).await.unwrap();
        assert_eq!(first.branch.as_deref(), Some("fix-login"));
        assert_eq!(second.branch.as_deref(), Some("fix-login-2"));
        assert_ne!(first.path(), second.path());
        assert_eq!((&first.folder, &second.folder), (&folder, &folder));
        assert!(first.has_worktree() && first.note().contains("worktree of the repository"));
        assert_eq!(
            fs::read_to_string(first.path().join("a.txt"))
                .unwrap()
                .trim(),
            "one"
        );

        // Another thread in the same worktree belongs to the same repository.
        let shared = start(&folder, Some(first.path()), None);
        let shared = Project::begin(&data, shared)
            .unwrap()
            .ready(&data)
            .await
            .unwrap();
        assert_eq!(shared.path(), first.path());
        assert_eq!(shared.folder, folder);
        let main = git::main_folder(first.path()).await.unwrap();
        assert_eq!(plain(main, &folder), folder);

        let missing = start(&root.path().join("missing"), None, None);
        assert!(Project::begin(&data, missing).is_err());
    }

    #[tokio::test]
    async fn deleting_a_thread_removes_only_a_worktree_with_nothing_to_lose() {
        let root = tempfile::tempdir().unwrap();
        let folder = repository(&real(root.path()));
        let store = Store::load(root.path().join("data")).unwrap();
        let mut threads = Vec::new();
        for _ in 0..3 {
            let begun = Project::begin(store.root(), start(&folder, None, Some("topic")));
            threads.push(Conversation {
                id: Uuid::new_v4(),
                updated_at: Some(1),
                project: Some(begun.unwrap().ready(store.root()).await.unwrap()),
                ..Default::default()
            });
        }
        let path = |index: usize| threads[index].project.as_ref().unwrap().path().to_owned();
        let (clean, dirty, shared) = (path(0), path(1), path(2));
        fs::write(dirty.join("new.txt"), "work").unwrap();
        let mut guest = threads[2].clone();
        guest.id = Uuid::new_v4();
        let outside = Conversation {
            id: Uuid::new_v4(),
            updated_at: Some(1),
            project: Some(Project {
                worktrees: vec![folder.clone()],
                ..Default::default()
            }),
            ..Default::default()
        };
        let (host, guest_id, outside_id) = (threads[2].id, guest.id, outside.id);
        let (first, second) = (threads[0].id, threads[1].id);
        let all = [threads.clone(), vec![guest, outside]].concat();
        store
            .update(|data| {
                data.conversations = all;
                Ok(())
            })
            .unwrap();

        // By themselves old threads go only without a worktree.
        assert_eq!(store.delete_old_threads(100, |_| false), Ok(0));

        // One in use by another thread and one that Asc did not make are not offered.
        assert!(left_behind(&store, host).unwrap().is_empty());
        assert!(left_behind(&store, outside_id).unwrap().is_empty());
        for id in [first, second, guest_id] {
            let left = left_behind(&store, id).unwrap();
            store.delete_thread(id).unwrap();
            clean_up(left).await.unwrap();
        }
        assert!(!clean.exists());
        assert_eq!(fs::read_to_string(dirty.join("new.txt")).unwrap(), "work");
        assert!(shared.exists());
        assert_eq!(left_behind(&store, host).unwrap(), [shared]);
    }

    #[tokio::test]
    async fn the_rules_for_git_come_only_with_a_repository() {
        let root = tempfile::tempdir().unwrap();
        let folder = repository(&real(root.path()));
        let of = |folder: &Path| Project {
            folder: folder.to_owned(),
            ..Default::default()
        };
        let ask = describe(&of(&folder), Access::Ask).await;
        assert!(ask.contains("on the branch main") && ask.contains(GUIDE));
        assert!(ask.contains(EVERY_COMMAND) && !ask.contains(ASK_FIRST));
        let full = describe(&of(&folder), Access::Full).await;
        assert!(full.contains(ASK_FIRST) && !full.contains(EVERY_COMMAND));
        let other = describe(&of(root.path()), Access::Full).await;
        assert!(other.contains("not a Git repository") && !other.contains(GUIDE));
        assert!(of(&root.path().join("gone")).note().contains("is gone"));
    }

    #[test]
    fn a_thread_keeps_its_folder_after_a_restart() {
        let root = tempfile::tempdir().unwrap();
        let project = Project {
            folder: "/shop".into(),
            worktree: Some("/w/shop-1".into()),
            worktrees: vec!["/w/shop-1".into()],
            branch: Some("topic".into()),
            wanted: None,
            since: 7,
        };
        let thread = Conversation {
            project: Some(project.clone()),
            ..Default::default()
        };
        let store = Store::load(root.path().into()).unwrap();
        store
            .update(|data| {
                data.conversations.push(thread);
                Ok(())
            })
            .unwrap();
        let data = Store::load(root.path().into()).unwrap().read().unwrap();
        assert_eq!(data.conversations[0].project.as_ref(), Some(&project));
        assert_eq!(recent(&data), [PathBuf::from("/shop")]);
    }
}
