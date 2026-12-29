import * as claude from "./claude.ts";
import * as codex from "./codex.ts";
import { findProgram, output } from "./programs.ts";
import { now, type Message, type Store, type StoredImage, type Thread } from "./store.ts";
import { status, type Provider, type Reply, type Status, type Turn } from "./types.ts";

const MAX_PROMPT = 32_000;
/** The page has the same limit. */
const MAX_IMAGES = 8;
const REPLY_MS = 240_000;
/** Every reply is a program of its own. The page could otherwise start them without an end. */
const MAX_RUNS = 8;
const MAX_SNOOZE_HOURS = 7 * 24;

export type Emit = (event: "asc:delta" | "asc:conversations-changed", payload: unknown) => void;
type Args = Record<string, unknown>;

export interface Clis {
  answer: (provider: Provider, turn: Turn) => Promise<Reply>;
  status: (provider: Provider, workspace: string) => Promise<Status>;
  signIn: (provider: Provider, workspace: string) => Promise<boolean>;
}

const programs = { claude, codex };
export const clis: Clis = {
  answer: (provider, turn) => programs[provider].answer(turn),
  async status(provider, workspace) {
    if (!(await findProgram(provider))) return status("missing");
    return programs[provider].details(workspace).catch(() => status("unavailable"));
  },
  async signIn(provider, workspace) {
    const args = provider === "codex" ? ["login"] : ["auth", "login", "--claudeai"];
    return (await output(provider, args, workspace, 180_000)).ok;
  },
};

function readProvider(value: unknown): Provider {
  if (value !== "codex" && value !== "claude") throw new Error("Unknown provider.");
  return value;
}

/** Model and effort names become CLI arguments, so they must not look like flags. */
export function readChoice(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9\-._:/[\]]{0,79}$/.test(value))
    throw new Error("Choose a model from the list.");
  return value;
}

const wire = ({ images, ...message }: Message) => ({
  ...message,
  imageIds: images.map(({ id }) => id),
});

/** What the list shows. The messages come only with the open thread. */
function entry({ messages, session: _, ...thread }: Thread) {
  const images = messages.flatMap((message) => message.images);
  return {
    ...thread,
    first: messages.find(({ role }) => role === "user")?.text.trim().slice(0, 240) ?? "",
    images: images.slice(0, 5).map(({ id }) => id),
    imageCount: images.length,
    failed: messages.at(-1)?.failed ?? false,
  };
}

function totals(threads: Thread[], provider: Provider) {
  const replies = threads
    .filter((thread) => thread.provider === provider)
    .flatMap((thread) => thread.messages)
    .filter((message) => message.role === "assistant");
  const sum = (read: (message: Message) => number) =>
    replies.reduce((all, message) => all + read(message), 0);
  return {
    replies: replies.length,
    tokens: sum(({ usage }) => (usage ? usage.inputTokens + usage.outputTokens : 0)),
    cost: sum(({ usage }) => usage?.costUsd ?? 0),
    unpriced: replies.some(({ usage }) => usage?.costUsd == null),
  };
}

function findText(threads: Thread[], query: string) {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  return threads.flatMap(({ id, messages }) => {
    const index = messages.findIndex(({ text }) => text.toLowerCase().includes(wanted));
    if (index < 0) return [];
    const { text } = messages[index]!;
    const start = Math.max(0, text.toLowerCase().indexOf(wanted) - 16);
    return [{ id, index, snippet: (start ? "…" : "") + text.slice(start, start + 100) }];
  });
}

/** The commands of the dashboard that make sense without Asc Desktop. */
export function createChat(store: Store, version: string, emit: Emit, run: Clis = clis) {
  /** Threads answer side by side, and each one has a single reply at a time. */
  const running = new Map<string, { text: string; stop: AbortController }>();
  const changed = () => emit("asc:conversations-changed", null);

  function thread(id: unknown): Thread {
    const found = store.find(id);
    if (!found) throw new Error("Conversation not found.");
    return found;
  }

  async function send({ conversationId, request }: Args): Promise<null> {
    const { provider: name, text: raw, images: sources = [], ...choice } = (request ?? {}) as Args;
    const provider = readProvider(name);
    const model = readChoice(choice.model);
    const effort = readChoice(choice.effort);
    const text = typeof raw === "string" ? raw.trim() : "";
    if (typeof conversationId !== "string" || !/^[0-9a-f-]{36}$/i.test(conversationId))
      throw new Error("Conversation not found.");
    if (!Array.isArray(sources) || sources.length > MAX_IMAGES)
      throw new Error(`Attach up to ${MAX_IMAGES} images.`);
    if ((!text && !sources.length) || text.length > MAX_PROMPT)
      throw new Error(
        "Enter a question or attach an image. Questions can contain up to 32 KB of text.",
      );
    if (running.has(conversationId)) throw new Error("A response is already running.");
    if (running.size >= MAX_RUNS)
      throw new Error(
        `Asc can answer in up to ${MAX_RUNS} threads at once. Wait for one of them or stop it.`,
      );
    const known = store.find(conversationId);
    if (known && known.provider !== provider)
      throw new Error("Start a new thread to change providers.");
    const stop = new AbortController();
    const current = { text: "", stop };
    running.set(conversationId, current);
    try {
      const images: StoredImage[] = [];
      for (const source of sources) images.push(await store.addImage(String(source)));
      const item: Thread = known ?? {
        id: conversationId,
        title: text ? text.split(/\s+/).join(" ").slice(0, 72) : "Screenshot",
        pinned: false,
        provider,
        model,
        effort,
        updatedAt: now(),
        snoozedUntil: null,
        messages: [],
      };
      Object.assign(item, { model, effort, updatedAt: now(), snoozedUntil: null, unread: false });
      const question: Message = { role: "user", text, images, failed: false };
      item.messages.push(question);
      store.use(item);
      await store.save();
      changed();
      const started = Date.now();
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(REPLY_MS)]);
      try {
        // The user may have stopped it while the question was being saved.
        signal.throwIfAborted();
        const reply = await run.answer(provider, {
          prompt:
            text || `Describe the attached screenshot${images.length > 1 ? "s" : ""}.`,
          images: images.map((image) => ({ path: store.imagePath(image), type: image.type })),
          model,
          effort,
          session: item.session,
          workspace: store.workspace,
          signal,
          emit(part) {
            current.text += part;
            emit("asc:delta", { conversationId, text: part });
          },
          opened: (session) => void (item.session = session),
        });
        item.messages.push({
          role: "assistant",
          text: reply.text,
          images: [],
          failed: false,
          model: reply.model,
          usage: { ...reply.usage, durationMs: Date.now() - started },
        });
      } catch (error) {
        question.failed = true;
        // The account may be the reason.
        if (provider === "claude") claude.forgetAccount();
        if (stop.signal.aborted) throw new Error("Response cancelled.");
        if (signal.aborted) throw new Error("The response timed out.");
        throw error;
      } finally {
        // The user already knows how a reply that they stopped has ended.
        item.unread = !stop.signal.aborted;
        await store.save();
      }
      return null;
    } finally {
      running.delete(conversationId);
      changed();
    }
  }

  async function edit({ id, title, pinned, snoozeHours }: Args): Promise<null> {
    const item = thread(id);
    const name = typeof title === "string" ? title.trim() : undefined;
    if (name !== undefined && (!name || name.length > 120))
      throw new Error("Enter a title of 1–120 characters.");
    const hours = typeof snoozeHours === "number" ? snoozeHours : undefined;
    if (hours !== undefined && !(hours >= 0 && hours <= MAX_SNOOZE_HOURS))
      throw new Error("Snooze a thread for up to 7 days.");
    if (name) item.title = name;
    if (typeof pinned === "boolean") item.pinned = pinned;
    // Zero wakes the thread at once.
    if (hours !== undefined) item.snoozedUntil = hours ? now() + hours * 3600 : null;
    await store.save();
    changed();
    return null;
  }

  async function organize({ change }: Args): Promise<null> {
    const { kind, id, name, thread: target, folder } = (change ?? {}) as Args;
    const folders = store.folders;
    const findFolder = (key: unknown) => {
      const item = folders.find((item) => item.id === key);
      if (!item) throw new Error("Folder not found.");
      return item;
    };
    if (kind === "create" || kind === "rename") {
      const title = typeof name === "string" ? name.trim() : "";
      if (!title || [...title].length > 60)
        throw new Error("Enter a folder name of 1–60 characters.");
      const current = kind === "rename" ? findFolder(id) : null;
      if (folders.some((item) => item !== current && item.name.toLowerCase() === title.toLowerCase()))
        throw new Error("A folder with this name already exists.");
      if (current) current.name = title;
      else {
        const item = target == null ? null : thread(target);
        const created = { id: crypto.randomUUID(), name: title };
        folders.push(created);
        if (item) item.folderId = created.id;
      }
    } else if (kind === "move") {
      thread(target).folderId = folder == null ? null : findFolder(folder).id;
    } else if (kind === "delete") {
      folders.splice(folders.indexOf(findFolder(id)), 1);
      for (const item of store.threads()) if (item.folderId === id) item.folderId = null;
    } else throw new Error("Unknown folder action.");
    await store.save();
    changed();
    return null;
  }

  const commands: Record<string, (args: Args) => unknown> = {
    snapshot: ({ thread: open }) => ({
      version,
      data: {
        // The page keeps the settings in the website account itself, so `accountSyncs` is set.
        settings: { shortcut: "", holdDelay: 0, nextCapture: "add", synced: { values: {}, pending: [] } },
        folders: store.folders,
        conversations: store.threads().map(entry),
        usage: {
          codex: totals(store.threads(), "codex"),
          claude: totals(store.threads(), "claude"),
        },
      },
      messages: store.find(open)?.messages.map(wire) ?? null,
      notice: null,
      autostart: false,
      running: [...running].map(([thread, { text }]) => ({ thread, text, question: null, answered: [] })),
      shortcutError: null,
      canHold: false,
      canDictate: false,
      glass: false,
      accountSyncs: true,
    }),
    read_thread: ({ id }) => thread(id).messages.map(wire),
    search_threads: ({ query }) => findText(store.threads(), String(query ?? "")),
    read_image: ({ id }) => store.readImage(id),
    edit_thread: edit,
    edit_folder: organize,
    async mark_read({ id }) {
      const item = thread(id);
      if (!item.unread) return null;
      item.unread = false;
      await store.save();
      changed();
      return null;
    },
    async delete_thread({ id }) {
      const item = thread(id);
      if (running.has(String(id)))
        throw new Error("Stop the reply before you delete this thread.");
      await store.remove(item);
      changed();
      return null;
    },
    provider_status: ({ provider }) => run.status(readProvider(provider), store.workspace),
    async sign_in({ provider }) {
      if (await run.signIn(readProvider(provider), store.workspace)) return null;
      throw new Error("Sign-in did not finish. Run the command in your terminal, then refresh.");
    },
    send_message: send,
    cancel_message({ conversationId }) {
      running.get(String(conversationId))?.stop.abort();
      return null;
    },
    take_capture: () => null,
    take_capture_error: () => null,
  };

  return {
    async run(command: string, args: Args = {}): Promise<unknown> {
      if (!Object.hasOwn(commands, command)) throw new Error("This needs Asc Desktop.");
      return commands[command]!(args);
    },
    stop: () => running.forEach(({ stop }) => stop.abort()),
  };
}
export type Chat = ReturnType<typeof createChat>;
