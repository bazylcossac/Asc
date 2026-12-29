import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomProof, isProof } from "@asc/contracts";
import type { Image, Provider, Usage } from "./types.ts";

export interface StoredImage {
  id: string;
  type: Image["type"];
}

export interface Message {
  role: "user" | "assistant";
  text: string;
  images: StoredImage[];
  failed: boolean;
  model?: string | null;
  usage?: Usage;
}

export interface Thread {
  id: string;
  title: string;
  pinned: boolean;
  folderId?: string | null;
  provider: Provider;
  model: string | null;
  effort: string | null;
  updatedAt: number;
  snoozedUntil: number | null;
  /** The last reply ended and the user has not looked at the thread since. */
  unread?: boolean;
  /** The session of Claude Code or Codex. */
  session?: string;
  messages: Message[];
}

/** Seconds since 1970. */
export const now = () => Math.floor(Date.now() / 1000);

export function dataDir(): string {
  const { LOCALAPPDATA, XDG_DATA_HOME } = process.env;
  const base =
    process.platform === "win32"
      ? (LOCALAPPDATA ?? join(homedir(), "AppData/Local"))
      : process.platform === "darwin"
        ? join(homedir(), "Library/Application Support")
        : (XDG_DATA_HOME ?? join(homedir(), ".local/share"));
  return join(base, "com.asc.connector");
}

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

/** The same token after a restart keeps the browsers connected that already have it. */
export async function readToken(root: string): Promise<string> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const path = join(root, "token");
  const saved = await readFile(path, "utf8").catch(() => "");
  if (isProof(saved)) return saved;
  const token = randomProof();
  await writeFile(path, token, { mode: 0o600 });
  return token;
}

/** The threads of this computer, in one file next to their images. The latest used comes first. */
export async function openStore(root: string) {
  const file = join(root, "threads.json");
  const images = join(root, "images");
  const workspace = join(root, "workspace");
  for (const path of [images, workspace]) await mkdir(path, { recursive: true, mode: 0o700 });
  let threads: Thread[] = [];
  const folders: { id: string; name: string }[] = [];
  try {
    const saved = JSON.parse(await readFile(file, "utf8"));
    threads = saved.threads;
    if (!Array.isArray(threads)) throw new Error("threads.json has no threads.");
    if (Array.isArray(saved.folders)) folders.push(...saved.folders);
  } catch (error) {
    if (!missing(error)) {
      // The next save must not replace the only copy.
      const copy = join(root, `threads-damaged-${now()}.json`);
      await rename(file, copy);
      console.error(`Asc could not read your threads and starts a new list. The old file is ${copy}`);
    }
    threads = [];
  }

  let saving = Promise.resolve();
  /** Saves go one after another, each through a new file, so a crash leaves a whole one. */
  function save(): Promise<void> {
    const turn = saving.then(async () => {
      const next = `${file}.new`;
      await writeFile(next, JSON.stringify({ threads, folders }), { mode: 0o600 });
      await rename(next, file);
    });
    saving = turn.catch(() => {});
    return turn;
  }

  const imagePath = ({ id, type }: StoredImage) =>
    join(images, `${id}.${type === "image/png" ? "png" : "jpg"}`);

  return {
    workspace,
    save,
    imagePath,
    folders,
    threads: () => threads,
    find: (id: unknown) => threads.find((thread) => thread.id === id),
    /** Puts a new or just used thread on top. */
    use(thread: Thread) {
      threads = [thread, ...threads.filter((other) => other !== thread)];
    },
    async remove(thread: Thread) {
      threads = threads.filter((other) => other !== thread);
      await save();
      for (const image of thread.messages.flatMap((message) => message.images))
        await rm(imagePath(image), { force: true });
    },
    async addImage(source: string): Promise<StoredImage> {
      const [, type, data] = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+=*)$/.exec(source) ?? [];
      if (!type || !data) throw new Error("Attach a PNG or JPEG image.");
      const image = { id: crypto.randomUUID(), type: type as Image["type"] };
      await writeFile(imagePath(image), Buffer.from(data, "base64"), { mode: 0o600 });
      return image;
    },
    async readImage(id: unknown): Promise<string> {
      const image = threads
        .flatMap((thread) => thread.messages)
        .flatMap((message) => message.images)
        .find((image) => image.id === id);
      const data = image && (await readFile(imagePath(image), "base64").catch(() => ""));
      if (!data) throw new Error("Image is no longer available.");
      return `data:${image.type};base64,${data}`;
    },
  };
}
export type Store = Awaited<ReturnType<typeof openStore>>;
