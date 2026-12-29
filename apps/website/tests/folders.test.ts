import { describe, expect, test } from "bun:test";
import {
  branchName,
  draftFor,
  emptyDraft,
  folderLabels,
  folderName,
  groupState,
  lastAccess,
  removeGroup,
  shownGroups,
  startOf,
} from "../../desktop/ui/folders.js";

const shop = { folder: "C:\\work\\shop", path: "C:\\work\\shop", branch: "main", since: 100 };
const thread = (project?: object) => ({ id: "a", project });

describe("a new thread", () => {
  test("starts without a folder and with the last access, whatever another draft has", () => {
    const drafts = new Map([["button", emptyDraft({ provider: "claude", access: "ask", project: shop })]]);
    drafts.set("pending", emptyDraft({ provider: "codex", model: null }));
    const fresh = drafts.get("pending");
    expect(fresh.project).toBeUndefined();
    // Without a choice of its own it takes the last pick.
    expect(fresh.access).toBeUndefined();
    for (const access of ["ask", "auto", "full"]) expect(lastAccess(access)).toBe(access);
    for (const access of [null, "chat", "root"]) expect(lastAccess(access)).toBe("chat");
  });

  test("from a button is found again until it is sent", () => {
    const drafts = new Map([
      ["one", emptyDraft({ project: shop })],
      ["two", emptyDraft({ project: { ...shop, fresh: true } })],
      ["pending", emptyDraft({})],
    ]);
    expect(draftFor(drafts, shop, () => true)).toBe("one");
    expect(draftFor(drafts, { ...shop, fresh: true }, () => true)).toBe("two");
    expect(draftFor(drafts, { ...shop, fresh: true }, (id: string) => id !== "two")).toBeUndefined();
    expect(draftFor(drafts, { ...shop, path: "C:\\w\\shop-1" }, () => true)).toBeUndefined();
  });

  test("names only the folder, its worktree or the new branch", () => {
    expect(startOf(shop, "Fix it")).toEqual({ folder: shop.folder });
    expect(startOf({ ...shop, path: "C:\\w\\shop-1" }, "Fix it")).toEqual({ folder: shop.folder, worktree: "C:\\w\\shop-1" });
    expect(startOf({ ...shop, fresh: true }, "Fix the login")).toEqual({ folder: shop.folder, branch: "fix-the-login" });
  });

  test("goes to the folder in the list that has the other thread", () => {
    expect(startOf({ ...shop, folderId: "school" }, "Fix it")).toEqual({ folder: shop.folder, folderId: "school" });
    expect(startOf({ ...shop, fresh: true, folderId: "school" }, "Fix it")).toEqual({ folder: shop.folder, branch: "fix-it", folderId: "school" });
  });
});

describe("a branch name", () => {
  test("comes from the first words in plain letters", () => {
    expect(branchName("Popraw żółty łącznik na stronie głównej")).toBe("popraw-zolty-lacznik-na");
    expect(branchName("Größe ändern!")).toBe("grosse-andern");
    expect(branchName("--force /etc/passwd")).toBe("force-etc-passwd");
  });

  test("has no keys, and always something", () => {
    expect(branchName("use key 4f9a8b7c6d5e now")).toBe("use-key-now");
    for (const text of ["", "修正", "1 2 3", "…"]) expect(branchName(text)).toBe("work");
  });
});

describe("groups of folders", () => {
  test("have a short name that tells them apart", () => {
    expect(folderName("/home/me/shop/")).toBe("shop");
    expect(folderName("/")).toBe("/");
    const labels = folderLabels(["C:\\a\\web\\shop", "C:\\b\\web\\shop", "C:\\a\\blog", "C:\\a\\blog"]);
    expect([...labels.values()]).toEqual(["a/web/shop", "b/web/shop", "blog"]);
  });

  test("stay away once removed, until a thread chooses the folder again", () => {
    const old = thread(shop);
    const threads = [old, thread({ ...shop, folder: "/blog" }), thread()];
    expect([...shownGroups(threads, {})]).toEqual([shop.folder, "/blog"]);
    const removed = removeGroup(threads, { "/gone": 5 }, shop.folder, 150.7);
    expect(removed).toEqual({ [shop.folder]: 150 });
    expect([...shownGroups(threads, removed)]).toEqual(["/blog"]);
    const next = thread({ ...shop, since: 151 });
    // The older threads come back with it.
    expect([...shownGroups([next, ...threads], removed)]).toEqual([shop.folder, "/blog"]);
  });

  test("say what a folded thread needs", () => {
    const [asks, runs, failed, done] = [["running asks", "Question"], ["running", "Working"], ["running failed", "Failed"], ["running done", "Done"]];
    expect(groupState([done, runs, ["", "12:00"], asks])).toBe(asks);
    expect(groupState([done, failed])).toBe(failed);
    expect(groupState([["", "12:00"]])).toBeUndefined();
    expect(groupState([])).toBeUndefined();
  });
});
