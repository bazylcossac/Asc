import { t, told } from "./i18n.js";
import "./translate.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { label } = window.__TAURI__.window.getCurrentWindow();
const find = (selector) => document.querySelector(selector);
const card = find("#stand-in");
const bar = find("#bar");
const isBar = label === "place-bar";

document.documentElement.dataset.theme = localStorage.getItem("theme") || "dark";
bar.hidden = !isBar;
card.hidden = isBar;

function show({ cards, add }) {
  const several = cards.length > 1;
  const name = t("Chat {number}", { number: cards.indexOf(label) + 1 });
  find("#stand-in-name").textContent = several ? name : t("New chat");
  card.setAttribute("aria-label", several ? name : t("New chat"));
  find("#remove").hidden = !several;
  find("#add").hidden = !add;
  find("#bar-hint").textContent = several
    ? t("Drag each chat to where it should open. New chats take these places in order.")
    : t("Drag the chat to where it should open.");
}

const fail = (error) => { find("#bar-error").textContent = told(error); };
const run = (command, values) => invoke(command, values).catch(fail);
const finish = (save) => run("finish_placing", { save });

find("#done").onclick = () => finish(true);
find("#cancel").onclick = () => finish(false);
find("#add").onclick = () => run("add_place");
find("#remove").onclick = () => run("remove_place");

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
document.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key === "Escape") return void finish(false);
  if (event.target.closest("button")) return;
  if (event.key === "Enter") return void finish(true);
  if (isBar) return;
  if (["Delete", "Backspace"].includes(event.key)) return void run("remove_place");
  const arrow = ARROWS[event.key];
  if (!arrow) return;
  event.preventDefault();
  const step = event.shiftKey ? 1 : 20;
  void run("nudge_place", { right: arrow[0] * step, down: arrow[1] * step });
});

await listen("asc:placing", ({ payload }) => show(payload));
try {
  show(await invoke("placing_ready"));
  (isBar ? find("#done") : card).focus();
} catch (error) {
  fail(error);
}
