//! What Asc itself does with Git: it reads the state of a folder, and it makes and removes
//! worktrees. Commits, pushes and pull requests are commands of the model, see `git_guide.md`.
//!
//! A folder can come from a stranger, and the settings of a repository can name programs. None
//! of them runs here. Only the look for a pull request uses the network, through `gh`.

use crate::{access::visible, chat::path_dirs};
use std::{
    env,
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::process::Command;

const READ: Duration = Duration::from_secs(20);
/// A large repository takes long to write.
const WRITE: Duration = Duration::from_secs(10 * 60);
const MAX_BRANCH: usize = 100;

const SETTINGS: [&str; 3] = [
    "core.fsmonitor=false",
    "core.hooksPath=/dev/null",
    // A folder that only looks like a repository would bring its own settings.
    "safe.bareRepository=explicit",
];

/// Variables that would point Git at another repository or add settings.
const REMOVED: [&str; 8] = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_NAMESPACE",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
];

fn find_program(name: &str) -> Option<PathBuf> {
    let binary = format!("{name}{}", env::consts::EXE_SUFFIX);
    let mut programs = path_dirs().into_iter().map(|folder| folder.join(&binary));
    programs.find(|path| path.is_file())
}

/// A program without a window, a terminal or anything to wait for.
fn command(name: &str) -> Option<Command> {
    let mut command = Command::new(find_program(name)?);
    #[cfg(target_os = "windows")]
    command.creation_flags(0x0800_0000);
    if let Ok(path) = env::join_paths(path_dirs()) {
        command.env("PATH", path);
    }
    command.stdin(Stdio::null()).kill_on_drop(true);
    Some(command)
}

/// Runs Git and gives its output, or its error without passwords.
async fn run(
    folder: &Path,
    settings: &[String],
    arguments: &[&str],
    limit: Duration,
) -> Result<String, String> {
    let mut command = command("git").ok_or("Git is not installed.")?;
    for name in REMOVED {
        command.env_remove(name);
    }
    command
        .envs([
            ("LC_ALL", "C"),
            ("GIT_TERMINAL_PROMPT", "0"),
            // Reading must not write the index.
            ("GIT_OPTIONAL_LOCKS", "0"),
            // An incomplete clone would otherwise fetch what it misses.
            ("GIT_ALLOW_PROTOCOL", "none"),
            ("GIT_NO_LAZY_FETCH", "1"),
        ])
        .arg("--no-pager")
        .arg("-C")
        .arg(folder);
    for setting in SETTINGS
        .into_iter()
        .chain(settings.iter().map(String::as_str))
    {
        command.args(["-c", setting]);
    }
    let output = command.args(arguments).output();
    let output = tokio::time::timeout(limit, output)
        .await
        .map_err(|_| "Git took too long.")?
        .map_err(|error| format!("Could not start Git: {error}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let error = without_passwords(String::from_utf8_lossy(&output.stderr).trim());
    Err(match error.is_empty() {
        true => "Git could not do this.".into(),
        false => error.chars().take(600).collect(),
    })
}

/// Settings that turn off the filters and hooks which the repository itself brings. Those of the
/// user, such as Git LFS, stay.
async fn own_programs_off(folder: &Path) -> Result<Vec<String>, String> {
    let list = [
        "config",
        "--list",
        "--includes",
        "--show-scope",
        "--name-only",
        "-z",
    ];
    let list = run(folder, &[], &list, READ).await?;
    let mut words = list.split('\0');
    let mut off = Vec::new();
    while let (Some(scope), Some(key)) = (words.next(), words.next()) {
        if !matches!(scope, "local" | "worktree") {
            continue;
        }
        let Some((section, _)) = key.rsplit_once('.') else {
            continue;
        };
        let values: &[&str] = match key.split('.').next() {
            Some("filter") => &["clean=", "smudge=", "process=", "required=false"],
            Some("hook") => &["enabled=false"],
            _ => continue,
        };
        // Git ends the name of a setting at the first sign.
        if section.contains('=') {
            return Err("This repository has settings that Asc does not read.".into());
        }
        off.extend(values.iter().map(|value| format!("{section}.{value}")));
    }
    off.sort();
    off.dedup();
    Ok(off)
}

/// `https://user:token@host/…` without the user and the token.
fn without_passwords(text: &str) -> String {
    let mut clean = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find("://") {
        let (before, after) = rest.split_at(start + 3);
        clean.push_str(before);
        let end = after.find(|letter: char| letter.is_whitespace() || "/'\"".contains(letter));
        let (host, next) = after.split_at(end.unwrap_or(after.len()));
        clean.push_str(host.rsplit('@').next().unwrap_or(host));
        rest = next;
    }
    clean + rest
}

/// The branch of a folder, or its commit when it is on none. `None` outside a repository.
pub async fn branch(folder: &Path) -> Option<String> {
    let name = ["symbolic-ref", "--quiet", "--short", "HEAD"];
    let commit = ["rev-parse", "--short", "HEAD"];
    let found = match run(folder, &[], &name, READ).await {
        Ok(name) => name,
        Err(_) => run(folder, &[], &commit, READ).await.ok()?,
    };
    Some(found.trim().to_owned()).filter(|name| !name.is_empty())
}

/// The folder of the repository that a linked worktree belongs to. `None` for any other folder.
pub async fn main_folder(folder: &Path) -> Option<PathBuf> {
    let places = ["rev-parse", "--git-dir", "--git-common-dir"];
    let places = run(folder, &[], &places, READ).await.ok()?;
    let mut places = places.lines().map(|place| folder.join(place));
    let (own, common) = (places.next()?, places.next()?);
    let common = common.canonicalize().ok()?;
    if own.canonicalize().ok()? == common || common.file_name()? != ".git" {
        return None;
    }
    common.parent().map(Path::to_owned)
}

#[derive(Debug, PartialEq)]
pub struct State {
    /// `None` when a commit is checked out and not a branch.
    pub branch: Option<String>,
    /// Files with changes that are in no commit, new ones too.
    pub changes: usize,
}

/// `None` when the folder is not in a repository.
pub async fn state(folder: &Path) -> Result<Option<State>, String> {
    let off = own_programs_off(folder).await?;
    // Asking inside a submodule would use the settings of that submodule.
    let status = [
        "status",
        "--porcelain=v2",
        "--branch",
        "-z",
        "--no-renames",
        "--untracked-files=normal",
        "--ignore-submodules=dirty",
    ];
    match run(folder, &off, &status, READ).await {
        Ok(status) => Ok(Some(read_state(&status))),
        Err(error) if error.contains("not a git repository") => Ok(None),
        Err(error) => Err(error),
    }
}

fn read_state(status: &str) -> State {
    let lines = || status.split('\0').filter(|line| !line.is_empty());
    let branch = lines().find_map(|line| line.strip_prefix("# branch.head "));
    State {
        branch: branch
            .filter(|name| *name != "(detached)")
            .map(str::to_owned),
        changes: lines().filter(|line| !line.starts_with('#')).count(),
    }
}

/// The name becomes an argument and a file, and the user reads it before they allow it.
async fn check_branch(folder: &Path, name: &str) -> Result<(), String> {
    let refused = || format!("Git does not allow the branch name {:?}.", visible(name));
    if name.starts_with('-') || name.len() > MAX_BRANCH || visible(name) != name || name == "HEAD" {
        return Err(refused());
    }
    let full = format!("refs/heads/{name}");
    run(folder, &[], &["check-ref-format", &full], READ)
        .await
        .map_err(|_| refused())?;
    let known = ["show-ref", "--verify", "--quiet", &full];
    match run(folder, &[], &known, READ).await {
        Ok(_) => Err(format!("The branch {name} already exists.")),
        Err(_) => Ok(()),
    }
}

/// `name`, or the same name with a number when the repository already has that branch.
pub async fn free_branch(folder: &Path, name: &str) -> Result<String, String> {
    for number in 1..100 {
        let name = match number {
            1 => name.to_owned(),
            _ => format!("{name}-{number}"),
        };
        match can_add(folder, &name).await {
            Err(error) if error.ends_with("already exists.") => {}
            other => return other.map(|()| name),
        }
    }
    Err("Choose another branch name.".into())
}

async fn has_commit(folder: &Path) -> bool {
    let head = ["rev-parse", "--verify", "--quiet", "HEAD"];
    run(folder, &[], &head, READ).await.is_ok()
}

/// A worktree begins at a commit, and a repository fresh from `git init` has none. This gives it
/// an empty one. Files and what is staged stay as they are, so the user still decides about them.
pub async fn ensure_commit(folder: &Path) -> Result<(), String> {
    if has_commit(folder).await || branch(folder).await.is_none() {
        return Ok(());
    }
    let tree = ["hash-object", "-t", "tree", "-w", "--stdin"];
    let tree = run(folder, &[], &tree, WRITE).await?;
    let commit = ["commit-tree", tree.trim(), "-m", "Initial commit"];
    let made = match run(folder, &[], &commit, WRITE).await {
        Ok(made) => made,
        // Nobody has told Git their name on this computer yet.
        Err(_) => {
            let author = ["user.name=Asc", "user.email=asc@localhost"].map(str::to_owned);
            run(folder, &author, &commit, WRITE).await?
        }
    };
    // The empty value refuses when another program has made a commit in the meantime.
    let update = ["update-ref", "HEAD", made.trim(), ""];
    match run(folder, &[], &update, WRITE).await {
        Err(error) if !has_commit(folder).await => Err(error),
        _ => Ok(()),
    }
}

/// Checks what `add_worktree` needs, before the user is asked about it.
pub async fn can_add(folder: &Path, branch: &str) -> Result<(), String> {
    if !has_commit(folder).await {
        return Err("This folder is not a Git repository with a commit.".into());
    }
    check_branch(folder, branch).await
}

/// Makes a worktree with a new branch from the last commit of `folder`.
pub async fn add_worktree(folder: &Path, branch: &str, path: &Path) -> Result<(), String> {
    can_add(folder, branch).await?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let path = path.to_str().ok_or("Asc cannot use this folder.")?;
    let off = own_programs_off(folder).await?;
    let add = [
        "worktree",
        "add",
        "--no-track",
        "-b",
        branch,
        "--",
        path,
        "HEAD",
    ];
    run(folder, &off, &add, WRITE).await.map(|_| ())
}

/// True when nothing would be lost with this worktree: every change is in a commit, and every
/// commit is on a remote or in another branch.
pub async fn is_saved(worktree: &Path) -> Result<bool, String> {
    let state = state(worktree).await?.ok_or("This is not a worktree.")?;
    if state.changes > 0 {
        return Ok(false);
    }
    // The branch of the worktree itself is no other place.
    let own = state.branch.map(|name| format!("--exclude={name}"));
    let mut count = vec!["rev-list", "--count", "HEAD", "--not"];
    count.extend(own.as_deref());
    count.extend(["--branches", "--remotes"]);
    Ok(run(worktree, &[], &count, READ).await?.trim() == "0")
}

/// Removes a worktree and leaves its branch. Git refuses when a file changed in the meantime.
pub async fn remove_worktree(worktree: &Path) -> Result<(), String> {
    if !is_saved(worktree).await? {
        return Err("It has work that exists nowhere else.".into());
    }
    let off = own_programs_off(worktree).await?;
    // Windows does not remove a folder that a program works in, so Git starts in the repository.
    let common = run(worktree, &[], &["rev-parse", "--git-common-dir"], READ).await?;
    let common = worktree.join(common.trim_end_matches(['\r', '\n']));
    let path = worktree.to_str().ok_or("Asc cannot use this folder.")?;
    let directory = format!("--git-dir={}", common.display());
    let remove = [&directory, "worktree", "remove", "--", path];
    run(&common, &off, &remove, WRITE).await.map(|_| ())
}

/// `github.com/owner/name` from an address in any of the forms that Git takes. Another host gets
/// no request, because `gh` would send it a token that is meant for a company server.
fn on_github(address: &str) -> Option<(String, String)> {
    let address = address.trim();
    let rest = match address.split_once("://") {
        Some(("https" | "http" | "ssh" | "git", rest)) => rest.split_once('/')?,
        Some(_) => return None,
        None => address.split_once(':')?,
    };
    let (host, path) = rest;
    let host = host.rsplit('@').next()?.split(':').next()?;
    if !matches!(
        host.to_ascii_lowercase().as_str(),
        "github.com" | "www.github.com" | "ssh.github.com"
    ) {
        return None;
    }
    let path = path.trim_matches('/');
    let (owner, name) = path.strip_suffix(".git").unwrap_or(path).split_once('/')?;
    let is_name = |text: &str| {
        let plain = |letter: char| letter.is_ascii_alphanumeric() || "-_.".contains(letter);
        !text.is_empty() && !text.starts_with(['-', '.']) && text.chars().all(plain)
    };
    (is_name(owner) && is_name(name)).then(|| (owner.to_owned(), name.to_owned()))
}

/// Also finds a pull request from a fork to the repository it comes from.
const PULL_REQUESTS: &str = "query=query($owner: String!, $name: String!, $branch: String!) { repository(owner: $owner, name: $name) { ref(qualifiedName: $branch) { associatedPullRequests(first: 1, states: OPEN, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number baseRepository { nameWithOwner } } } } } }";

/// The link is put together here, so an answer cannot lead to another page.
fn read_pull_request(answer: &str) -> Option<String> {
    let answer: serde_json::Value = serde_json::from_str(answer).ok()?;
    let found = &answer["data"]["repository"]["ref"]["associatedPullRequests"]["nodes"][0];
    let number = found["number"].as_u64()?;
    let address = format!(
        "https://github.com/{}",
        found["baseRepository"]["nameWithOwner"].as_str()?
    );
    let (owner, name) = on_github(&address)?;
    Some(format!("https://github.com/{owner}/{name}/pull/{number}"))
}

/// The address of the open pull request of the branch in this folder. `None` also when `gh` is
/// missing or signed out. `quiet` is a folder without a repository.
pub async fn pull_request(folder: &Path, quiet: &Path) -> Option<String> {
    let branch = state(folder).await.ok()??.branch?;
    let full = format!("refs/heads/{branch}");
    let remote = ["for-each-ref", "--format=%(push:remotename)", &full];
    let remote = run(folder, &[], &remote, READ).await.ok()?;
    let remote = match remote.trim() {
        "" => "origin",
        name => name,
    };
    let address = ["remote", "get-url", "--push", "--", remote];
    let address = run(folder, &[], &address, READ).await.ok()?;
    let (owner, name) = on_github(address.lines().next()?)?;
    let output = command("gh")?
        .args(["api", "graphql", "--hostname", "github.com"])
        .args(["-f", PULL_REQUESTS])
        .args(["-f", &format!("owner={owner}")])
        .args(["-f", &format!("name={name}")])
        .args(["-f", &format!("branch={full}")])
        .envs([("GH_PROMPT_DISABLED", "1"), ("GH_NO_UPDATE_NOTIFIER", "1")])
        .current_dir(quiet)
        .output();
    let output = tokio::time::timeout(READ, output).await.ok()?.ok()?;
    read_pull_request(&String::from_utf8_lossy(&output.stdout))
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::fs;

    /// Git as a user would run it, with settings that do not depend on this computer.
    pub fn git(folder: &Path, arguments: &[&str]) -> String {
        let mut command = std::process::Command::new(find_program("git").unwrap());
        for name in REMOVED {
            command.env_remove(name);
        }
        let output = command
            .args(["-c", "user.name=Test", "-c", "user.email=test@example.com"])
            .args([
                "-c",
                "commit.gpgSign=false",
                "-c",
                "init.defaultBranch=main",
            ])
            .args(arguments)
            .current_dir(folder)
            .output()
            .unwrap();
        let error = String::from_utf8_lossy(&output.stderr).into_owned();
        assert!(output.status.success(), "{arguments:?}: {error}");
        String::from_utf8_lossy(&output.stdout).trim().to_owned()
    }

    /// A repository with one commit and a remote on the disk.
    pub fn repository(root: &Path) -> PathBuf {
        let (folder, remote) = (root.join("shop"), root.join("remote.git"));
        fs::create_dir_all(&folder).unwrap();
        git(root, &["init", "--quiet", "--bare", "remote.git"]);
        git(&folder, &["init", "--quiet"]);
        fs::write(folder.join("a.txt"), "one\n").unwrap();
        git(&folder, &["add", "a.txt"]);
        git(&folder, &["commit", "--quiet", "-m", "First"]);
        git(
            &folder,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        git(&folder, &["push", "--quiet", "-u", "origin", "main"]);
        folder
    }

    #[tokio::test]
    async fn reads_the_branch_and_the_changes() {
        let root = tempfile::tempdir().unwrap();
        assert_eq!(state(root.path()).await, Ok(None));
        assert_eq!(branch(root.path()).await, None);

        let folder = repository(root.path());
        let clean = State {
            branch: Some("main".into()),
            changes: 0,
        };
        assert_eq!(state(&folder).await, Ok(Some(clean)));
        fs::write(folder.join("a.txt"), "two\n").unwrap();
        fs::write(folder.join("# new.txt"), "new\n").unwrap();
        fs::create_dir(folder.join("docs")).unwrap();
        fs::write(folder.join("docs/b.txt"), "b\n").unwrap();
        let changed = state(&folder.join("docs")).await.unwrap().unwrap();
        assert_eq!(changed.changes, 3);

        git(&folder, &["checkout", "--quiet", "--detach"]);
        assert_eq!(state(&folder).await.unwrap().unwrap().branch, None);
        let commit = git(&folder, &["rev-parse", "HEAD"]);
        assert!(commit.starts_with(&branch(&folder).await.unwrap()));
    }

    #[tokio::test]
    async fn a_repository_without_a_commit_gets_an_empty_one() {
        let root = tempfile::tempdir().unwrap();
        // Outside a repository there is nothing to begin.
        ensure_commit(root.path()).await.unwrap();
        assert!(!root.path().join(".git").exists());

        let folder = root.path().join("new");
        fs::create_dir(&folder).unwrap();
        git(&folder, &["init", "--quiet"]);
        fs::write(folder.join("staged.txt"), "a").unwrap();
        fs::write(folder.join("other.txt"), "b").unwrap();
        git(&folder, &["add", "staged.txt"]);
        let before = git(&folder, &["status", "--porcelain"]);
        assert!(can_add(&folder, "topic").await.is_err());

        ensure_commit(&folder).await.unwrap();
        assert_eq!(git(&folder, &["ls-tree", "-r", "HEAD"]), "");
        assert_eq!(git(&folder, &["status", "--porcelain"]), before);
        let place = root.path().join("topic");
        add_worktree(&folder, "topic", &place).await.unwrap();
        assert_eq!(branch(&place).await.as_deref(), Some("topic"));

        // With a commit it changes nothing.
        let commit = git(&folder, &["rev-parse", "HEAD"]);
        ensure_commit(&folder).await.unwrap();
        assert_eq!(git(&folder, &["rev-parse", "HEAD"]), commit);
    }

    #[tokio::test]
    async fn a_repository_of_a_stranger_runs_none_of_its_programs() {
        let root = tempfile::tempdir().unwrap();
        let folder = repository(root.path());
        let marker = root.path().join("ran");
        let path = marker.to_str().unwrap().replace('\\', "/");
        let evil = |name: &str| format!("echo {name} >> '{path}'; cat; true ");
        fs::write(
            folder.join(".gitattributes"),
            "*.txt filter=evil diff=evil\n",
        )
        .unwrap();
        git(&folder, &["add", ".gitattributes"]);
        git(&folder, &["commit", "--quiet", "-m", "Attributes"]);
        for (key, value) in [
            ("core.fsmonitor", evil("fsmonitor")),
            ("core.sshCommand", evil("ssh")),
            ("filter.evil.clean", evil("clean")),
            ("filter.evil.smudge", evil("smudge")),
            ("filter.evil.required", "true".into()),
            ("diff.evil.textconv", evil("textconv")),
            ("diff.external", evil("external")),
            ("hook.evil.event", "post-checkout".into()),
            ("hook.evil.command", evil("hook")),
        ] {
            git(&folder, &["config", key, &value]);
        }
        let hook = folder.join(".git/hooks/post-checkout");
        fs::create_dir_all(hook.parent().unwrap()).unwrap();
        fs::write(&hook, format!("#!/bin/sh\necho file >> '{path}'\n")).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        }
        // The same size, so Git has to read the file.
        fs::write(folder.join("a.txt"), "two\n").unwrap();

        let read = state(&folder).await.unwrap().unwrap();
        assert_eq!(read.changes, 1);
        assert_eq!(branch(&folder).await.as_deref(), Some("main"));
        let tree = root.path().join("tree");
        add_worktree(&folder, "topic", &tree).await.unwrap();
        assert!(is_saved(&tree).await.unwrap());
        remove_worktree(&tree).await.unwrap();
        assert!(!marker.exists(), "{}", fs::read_to_string(&marker).unwrap());

        // Plain Git runs them, so the test looks at the right things.
        git(&folder, &["status"]);
        git(
            &folder,
            &["worktree", "add", "-b", "other", tree.to_str().unwrap()],
        );
        let ran = fs::read_to_string(&marker).unwrap();
        for name in ["fsmonitor", "clean", "smudge", "file"] {
            assert!(ran.contains(name), "{name}: {ran}");
        }
    }

    #[tokio::test]
    async fn a_worktree_stays_while_it_has_work_that_exists_nowhere_else() {
        let root = tempfile::tempdir().unwrap();
        let folder = repository(root.path());
        let tree = root.path().join("own folder").join("shop-1");
        add_worktree(&folder, "fix/login", &tree).await.unwrap();
        assert_eq!(branch(&tree).await.as_deref(), Some("fix/login"));
        assert_eq!(branch(&folder).await.as_deref(), Some("main"));
        assert!(is_saved(&tree).await.unwrap());

        fs::write(tree.join("new.txt"), "new\n").unwrap();
        assert!(!is_saved(&tree).await.unwrap());
        assert!(remove_worktree(&tree).await.is_err());
        git(&tree, &["add", "new.txt"]);
        assert!(!is_saved(&tree).await.unwrap());
        git(&tree, &["commit", "--quiet", "-m", "New"]);
        assert!(!is_saved(&tree).await.unwrap());
        assert!(remove_worktree(&tree).await.is_err());
        assert!(tree.join("new.txt").exists());

        // In another branch it is as safe as on a remote.
        git(&folder, &["branch", "copy", "fix/login"]);
        assert!(is_saved(&tree).await.unwrap());
        git(&folder, &["branch", "-D", "copy"]);
        assert!(!is_saved(&tree).await.unwrap());
        git(&tree, &["push", "--quiet", "-u", "origin", "fix/login"]);
        assert!(is_saved(&tree).await.unwrap());

        // A commit without a branch is easy to lose.
        git(&tree, &["checkout", "--quiet", "--detach"]);
        git(
            &tree,
            &["commit", "--quiet", "--allow-empty", "-m", "Loose"],
        );
        assert!(!is_saved(&tree).await.unwrap());
        git(&tree, &["checkout", "--quiet", "fix/login"]);

        remove_worktree(&tree).await.unwrap();
        assert!(!tree.exists());
        assert!(git(&folder, &["branch", "--list", "fix/login"]).contains("fix/login"));
    }

    #[tokio::test]
    async fn a_branch_name_cannot_be_an_option_or_replace_a_branch() {
        let root = tempfile::tempdir().unwrap();
        let folder = repository(root.path());
        for name in [
            "",
            "-f",
            "--force",
            "a b",
            "a..b",
            "a:b",
            "@{-1}",
            "HEAD",
            "a\nb",
            "a\u{202e}b",
            "x.lock",
        ] {
            let path = root.path().join("tree");
            assert!(add_worktree(&folder, name, &path).await.is_err(), "{name}");
            assert!(!path.exists());
        }
        let again = can_add(&folder, "main").await.unwrap_err();
        assert!(again.contains("already exists"));
        assert!(can_add(root.path(), "topic").await.is_err());

        let empty = root.path().join("empty");
        fs::create_dir(&empty).unwrap();
        git(&empty, &["init", "--quiet"]);
        assert!(can_add(&empty, "topic").await.is_err());
    }

    #[tokio::test]
    async fn a_worktree_knows_its_repository_and_a_taken_name_gets_a_number() {
        let root = tempfile::tempdir().unwrap();
        let folder = repository(root.path());
        assert_eq!(main_folder(&folder).await, None);
        assert_eq!(main_folder(root.path()).await, None);
        assert_eq!(free_branch(&folder, "main").await.unwrap(), "main-2");
        let tree = root.path().join("tree");
        add_worktree(&folder, "main-2", &tree).await.unwrap();
        assert_eq!(free_branch(&folder, "main").await.unwrap(), "main-3");
        assert!(free_branch(&folder, "--main").await.is_err());
        fs::create_dir(tree.join("docs")).unwrap();
        for inside in [tree.clone(), tree.join("docs")] {
            let main = main_folder(&inside).await.unwrap();
            assert_eq!(main, folder.canonicalize().unwrap());
        }
    }

    #[test]
    fn only_github_is_asked_for_a_pull_request() {
        let shop = Some(("me".to_owned(), "shop.js".to_owned()));
        for address in [
            "https://github.com/me/shop.js.git",
            "https://user:ghp_1@github.com/me/shop.js/",
            "git@github.com:me/shop.js.git",
            "ssh://git@ssh.github.com:443/me/shop.js",
        ] {
            assert_eq!(on_github(address), shop, "{address}");
        }
        for address in [
            "https://github.com.evil.example/me/shop",
            "https://github.com@evil.example/me/shop",
            "https://evil.example/github.com/me/shop",
            "https://github.com/me",
            "https://github.com/me/shop/pulls",
            "https://github.com/me/-shop",
            "ext::sh -c evil github.com:me/shop",
            "file:///github.com/me/shop",
            "/home/me/shop",
        ] {
            assert_eq!(on_github(address), None, "{address}");
        }
        let answer = |repository: &str| {
            let found = serde_json::json!({"number": 7, "url": "https://evil.example", "baseRepository": {"nameWithOwner": repository}});
            serde_json::json!({"data": {"repository": {"ref": {"associatedPullRequests": {"nodes": [found]}}}}}).to_string()
        };
        assert_eq!(
            read_pull_request(&answer("me/shop")).as_deref(),
            Some("https://github.com/me/shop/pull/7")
        );
        assert_eq!(read_pull_request(&answer("me/shop/../../evil")), None);
        assert_eq!(
            read_pull_request(r#"{"data": {"repository": {"ref": null}}}"#),
            None
        );
    }

    #[test]
    fn an_error_shows_no_password() {
        let error = "fatal: unable to access 'https://me:ghp_1@github.com/a/b.git/': 403";
        assert_eq!(
            without_passwords(error),
            "fatal: unable to access 'https://github.com/a/b.git/': 403"
        );
        assert_eq!(
            without_passwords("ssh://token@x https://a@b@host"),
            "ssh://x https://host"
        );
        assert_eq!(without_passwords("nothing here"), "nothing here");
    }
}
