/** The field where the user describes a theme and a model makes it. A part of theme-editor.js. */
import { t, told } from "./i18n.js";
import { canSend, icon, isChecking, node, providerName, providers } from "./providers.js";
import { packTheme, readReply, usedPictures } from "./theme-file.js";

const { core } = window.__TAURI__;
/** The limits of `theme_maker.rs`. */
const MAX_PICTURES = 4;
const MAX_LETTERS = 2_000;
const MAX_SIZE = 12 * 1024 * 1024;
/** Enough for a model to see the look, and for a background that stays sharp. */
const SIDE = 1600;
/** What all pictures of a theme can take, so that the CSS stays under its limit. */
const ROOM = 90_000;

const read = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = reject;
  reader.readAsDataURL(file);
});
const load = (address) => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve(image);
  image.onerror = reject;
  image.src = address;
});

/** The picture as `type`, or as JPEG where the system cannot write WebP. */
function draw(image, side, type = "image/webp", quality) {
  const share = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = node("canvas");
  [canvas.width, canvas.height] = [image.naturalWidth, image.naturalHeight].map((size) => Math.max(1, Math.round(size * share)));
  const pen = canvas.getContext("2d");
  pen.drawImage(image, 0, 0, canvas.width, canvas.height);
  const written = canvas.toDataURL(type, quality);
  if (written.startsWith(`data:${type}`)) return written;
  // JPEG has no transparency.
  pen.globalCompositeOperation = "destination-over";
  pen.fillRect(0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

/** The best version of the picture that fits. */
function squeeze(image, room) {
  let found;
  for (const side of [SIDE, 1280, 1024, 800, 560]) {
    for (const quality of [.82, .66, .5]) {
      found = draw(image, side, "image/webp", quality);
      if (found.length <= room) return found;
    }
  }
  return found;
}

/**
 * `page.draft()` gives the theme on the page, or nothing when the model starts from zero.
 * `page.take(theme, notes)` shows the new one, `page.importFile(fail, file)` opens a file as a theme.
 */
export function wishCard(page) {
  /** `{ image, sent }`: the decoded picture and what the model gets. */
  let pictures = [];
  /** The theme before each change of the model. */
  let before = [];
  /** A request must not leave without a picture that is still being read. */
  let reading = 0;
  /** The running request. */
  let running;

  const button = (label, className, onclick) => {
    const item = node("button", className, label);
    item.type = "button";
    item.onclick = onclick;
    return item;
  };
  const field = node("textarea", "wish-field");
  field.rows = 3;
  field.maxLength = MAX_LETTERS;
  field.setAttribute("aria-label", t("Describe your theme"));
  const thumbs = node("div", "wish-pictures");
  const result = node("p", "error-text small");
  result.setAttribute("role", "alert");
  const progress = node("p", "muted small wish-progress");
  progress.setAttribute("role", "status");
  const picker = node("input");
  picker.type = "file";
  picker.accept = "image/*";
  picker.multiple = true;
  picker.hidden = true;
  const add = button("", "button secondary", () => picker.click());
  add.append(icon("picture"), t("Add picture"));
  const importing = button("", "button secondary", () => importTheme());
  importing.append(icon("file"), t("Import a file"));
  importing.title = t("A theme from Asc or T3 Code, as a JSON file");
  const undo = button(t("Undo"), "button secondary", () => {
    page.take(before.pop());
    show();
    field.focus();
  });
  const model = node("select");
  model.setAttribute("aria-label", t("Model that makes the theme"));
  model.onchange = () => localStorage.setItem("themeProvider", model.value);
  const make = button("", "button primary", () => {
    if (!running) return void ask();
    stop();
    field.focus();
  });
  const card = node("div", "wish",
    node("div", "wish-box", field, thumbs, node("div", "wish-actions", add, importing, node("span", "spacer"), model, undo, make)), progress, result, picker);

  function show() {
    const ready = providers.filter(canSend);
    const last = model.value || localStorage.getItem("themeProvider");
    model.replaceChildren(...ready.map((key) => new Option(providerName(key), key)));
    model.value = ready.includes(last) ? last : ready.includes("claude") ? "claude" : ready[0] ?? "";
    model.hidden = ready.length < 2;
    const changes = !!page.draft();
    field.placeholder = changes ? t("What should change? For example: darker, with a purple accent.")
      : t("Describe your theme, for example: Kylo Ren, almost black with red accents. You can paste screenshots here.");
    make.textContent = running ? t("Stop") : changes ? t("Change theme") : t("Make theme");
    make.className = `button ${running ? "secondary" : "primary"}`;
    make.disabled = !running && (reading > 0 || !field.value.trim() && !pictures.length);
    add.disabled = !!running || pictures.length >= MAX_PICTURES;
    importing.hidden = page.saved();
    importing.disabled = undo.disabled = model.disabled = !!running;
    undo.hidden = !before.length;
    field.readOnly = !!running;
    progress.textContent = running ? t("Making the theme. This can take a minute.") : ready.length || isChecking() ? "" : t("Sign in to Codex or Claude Code in Settings → Models and limits, and a model can make the theme for you.");
    thumbs.replaceChildren(...pictures.map((picture, index) => {
      const view = node("img");
      view.src = picture.sent;
      view.alt = t("Picture {number}", { number: index + 1 });
      const remove = button(icon("close"), "icon-button", () => {
        pictures = pictures.filter((other) => other !== picture);
        show();
        field.focus();
      });
      remove.title = t("Remove picture");
      remove.setAttribute("aria-label", `${remove.title} ${index + 1}`);
      remove.disabled = !!running;
      return node("span", "wish-picture", view, remove);
    }));
  }

  /** Without a file the user picks one. */
  function importTheme(file) {
    result.textContent = "";
    page.importFile((error) => { result.textContent = error; }, file);
  }

  async function addPictures(files) {
    result.textContent = "";
    reading++;
    show();
    for (const file of files) {
      if (pictures.length >= MAX_PICTURES) {
        result.textContent = t("Add up to {count} pictures.", { count: MAX_PICTURES });
        break;
      }
      try {
        if (file.size > MAX_SIZE) throw 0;
        const sent = draw(await load(await read(file)), SIDE, "image/png");
        if (pictures.length < MAX_PICTURES) pictures.push({ image: await load(sent), sent });
      } catch {
        result.textContent = t("Asc could not open this image.");
      }
    }
    reading--;
    show();
  }

  async function ask() {
    if (running || make.disabled) return;
    result.textContent = "";
    if (!model.value) return void (result.textContent = t("Sign in to Codex or Claude Code first."));
    const request = running = {};
    const draft = page.draft();
    const { text, kept } = draft ? packTheme(draft) : {};
    show();
    try {
      const reply = await core.invoke("make_theme", { provider: model.value, wish: field.value, draft: text ?? null, pictures: pictures.map(({ sent }) => sent) });
      if (running !== request) return;
      const used = usedPictures(reply).filter((number) => pictures[number - 1]);
      const stay = Object.keys(kept ?? {}).filter((name) => reply.includes(`asc:${name}`));
      const room = ROOM - stay.reduce((sum, name) => sum + kept[name].length, 0);
      const drawn = used.map((number) => [`picture-${number}`, `url("${squeeze(pictures[number - 1].image, room / used.length)}")`]);
      const { theme, notes } = readReply(reply, { ...kept, ...Object.fromEntries(drawn) });
      before.push(page.current());
      field.value = "";
      pictures = [];
      page.take(theme, notes);
    } catch (error) {
      if (running !== request) return;
      result.textContent = typeof error === "string" ? told(error) : t("The model did not write a theme. Try again or describe it in another way.");
      if (typeof error !== "string") console.error(error);
    }
    running = undefined;
    show();
  }

  /** Ends the request. Its answer no longer counts, also when it is already here. */
  function stop() {
    if (!running) return;
    running = undefined;
    core.invoke("stop_theme").catch(console.error);
    show();
  }

  field.oninput = show;
  field.onkeydown = (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void ask();
  };
  field.onpaste = (event) => {
    if (running) return;
    const files = [...event.clipboardData?.files ?? []];
    const theme = files.find((file) => /\.json$/i.test(file.name));
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (!theme && !images.length) return;
    event.preventDefault();
    if (theme && !page.saved()) importTheme(theme);
    else void addPictures(images);
  };
  picker.onchange = () => {
    const files = [...picker.files];
    picker.value = "";
    void addPictures(files);
  };

  document.addEventListener("providers-changed", show);

  return {
    card, field, show, stop,
    /** Another theme is on the page. */
    clear() {
      stop();
      [pictures, before] = [[], []];
      field.value = result.textContent = "";
      show();
    },
  };
}
