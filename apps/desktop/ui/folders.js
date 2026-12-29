/** New threads and those that work in a folder. No part of the page is needed here, so the tests can use it. */

const parts = (path) => path.split(/[\\/]+/).filter(Boolean);
export const folderName = (path) => parts(path).at(-1) || path;

/** A name for each folder. Two with the same name also get the folders above them that differ. */
export function folderLabels(paths) {
  const all = [...new Set(paths)];
  const end = (path, count) => parts(path).slice(-count).join("/") || path;
  return new Map(all.map((path) => {
    const others = all.filter((other) => other !== path);
    let count = 1;
    while (count < parts(path).length && others.some((other) => end(other, count) === end(path, count))) count++;
    return [path, end(path, count)];
  }));
}

/**
 * The folders that have a group in the list. `removed` has the time when the user took one away.
 * It comes back when a thread chooses the folder after that.
 */
export function shownGroups(threads, removed) {
  const used = threads.filter(({ project }) => project && !(project.since <= removed[project.folder]));
  return new Set(used.map(({ project }) => project.folder));
}

/** Without the folders that no thread uses any more. */
export function removeGroup(threads, removed, folder, now) {
  const used = new Set(threads.map(({ project }) => project?.folder));
  return Object.fromEntries([...Object.entries(removed).filter(([other]) => used.has(other)), [folder, Math.floor(now)]]);
}

const URGENT = ["running asks", "running", "running failed", "running done"];
/** What a folded group says: the state of the thread that needs the user most. */
export const groupState = (states) => states.filter(([kind]) => kind).sort(([a], [b]) => URGENT.indexOf(a) - URGENT.indexOf(b))[0];

/** A branch named after the first words of the message, in letters that every system takes. */
export function branchName(text) {
  const plain = text.toLowerCase().replace(/ł/g, "l").replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "");
  // Longer pieces are often keys or addresses.
  const words = plain.split(/[^\p{L}\p{N}]+/u).filter((word) => /^[a-z]{2,14}$/.test(word));
  return words.slice(0, 4).join("-") || "work";
}

/** A message that nobody wrote yet. A new thread has no folder and no access of its own here. */
export const emptyDraft = (choice) => ({ text: "", images: [], files: [], ...choice });

/** The access that a new thread starts with, from what the user picked last. */
export const lastAccess = (saved) => ["ask", "auto", "full"].includes(saved) ? saved : "chat";

/** The unsent thread that the same button opened before. */
export function draftFor(drafts, { folder, path, fresh }, isUnsent) {
  const same = ({ project }) => project && project.folder === folder && project.path === path && !!project.fresh === !!fresh;
  return [...drafts].find(([id, draft]) => same(draft) && isUnsent(id))?.[0];
}

/** What Asc gets with the first message. A fresh worktree has its branch from the message. */
export function startOf({ folder, path, fresh, folderId }, text) {
  // The folder in the list of threads, where the thread with the button is too.
  const list = folderId && { folderId };
  if (fresh) return { folder, branch: branchName(text), ...list };
  return { folder, ...(path !== folder && { worktree: path }), ...list };
}
