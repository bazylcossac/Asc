import { hidePeek } from "./peek.js";
import { icon, node } from "./providers.js";

const find = (selector) => document.querySelector(selector);
const menu = find("#thread-menu");
const submenu = find("#thread-submenu");
const EDGE = 8;
let parent;
let timer;
let focusBack = () => {};

const isOpen = (panel) => panel.matches(":popover-open");
const clamp = (value, size, room) => Math.max(EDGE, Math.min(value, room - size - EDGE));

function put(panel, left, top) {
  panel.style.left = clamp(left, panel.offsetWidth, innerWidth) + "px";
  panel.style.top = clamp(top, panel.offsetHeight, innerHeight) + "px";
}

function closeSubmenu() {
  clearTimeout(timer);
  if (isOpen(submenu)) submenu.hidePopover();
  parent?.setAttribute("aria-expanded", "false");
  parent = undefined;
}

export function closeMenu() {
  closeSubmenu();
  if (isOpen(menu)) menu.hidePopover();
}

function openSubmenu(button, items, focus) {
  clearTimeout(timer);
  if (parent !== button) {
    closeSubmenu();
    parent = button;
    button.setAttribute("aria-expanded", "true");
    submenu.setAttribute("aria-label", button.textContent);
    submenu.replaceChildren(...items.map(row));
    submenu.showPopover();
    const box = button.getBoundingClientRect();
    const right = box.right + 8;
    const fits = right + submenu.offsetWidth + EDGE <= innerWidth;
    put(submenu, fits ? right : box.left - submenu.offsetWidth - 8, box.top - 6);
    submenu.style.transformOrigin = fits ? "top left" : "top right";
  }
  if (focus) submenu.querySelector("button").focus();
}

/** An item is a line or `{ icon, label, note, danger, disabled, run, items }`, where `items` open beside it. */
function row(item) {
  if (item === "line") return node("hr");
  const button = node("button", "option-main", ...(item.icon ? [icon(item.icon)] : []), node("span", "option-name", item.label));
  button.type = "button";
  button.setAttribute("role", "menuitem");
  button.disabled = !!item.disabled;
  button.classList.toggle("danger", !!item.danger);
  if (item.note) button.append(node("span", "option-note", item.note));
  if (item.items) {
    if (item.disabled) return button;
    button.append(icon("next"));
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.onpointerenter = () => openSubmenu(button, item.items);
    // A click from the keyboard has no detail.
    button.onclick = (event) => openSubmenu(button, item.items, !event.detail);
    button.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight") return;
      event.preventDefault();
      openSubmenu(button, item.items, true);
    });
  } else {
    button.onclick = () => {
      closeMenu();
      item.run();
    };
  }
  return button;
}

/** Opens at the pointer, or under `anchor` when the keyboard asked for it. */
export function openMenu(event, anchor, items, back) {
  event.preventDefault();
  hidePeek();
  closeMenu();
  focusBack = back;
  menu.replaceChildren(...items.map(row));
  menu.showPopover();
  const keyboard = event.pointerType === "" || (!event.clientX && !event.clientY);
  const box = anchor.getBoundingClientRect();
  put(menu, keyboard ? box.left + 12 : event.clientX, keyboard ? box.bottom : event.clientY);
  (keyboard ? menu.querySelector("button") : menu).focus({ preventScroll: true });
}

function onKey(event) {
  const panel = event.currentTarget;
  const buttons = [...panel.querySelectorAll("button:not(:disabled)")];
  const at = buttons.indexOf(document.activeElement);
  const move = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key];
  if (move !== undefined) {
    buttons.at(move % buttons.length)?.focus();
  } else if (panel === submenu && ["ArrowLeft", "Escape"].includes(event.key)) {
    const button = parent;
    closeSubmenu();
    button.focus();
  } else if (["Escape", "Tab"].includes(event.key)) {
    closeMenu();
    focusBack();
  } else {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
}
menu.addEventListener("keydown", onKey);
submenu.addEventListener("keydown", onKey);

// The pointer may cross another item on its way to the submenu.
menu.addEventListener("pointerover", (event) => {
  const button = event.target.closest("button");
  if (!parent || !button) return;
  clearTimeout(timer);
  if (button !== parent) timer = setTimeout(closeSubmenu, 220);
});
submenu.addEventListener("pointerenter", () => clearTimeout(timer));

// WebKit dismisses an automatic popover on the same right-button release that opens it.
document.addEventListener("pointerdown", (event) => {
  if (!menu.contains(event.target) && !submenu.contains(event.target)) closeMenu();
});
for (const panel of [menu, submenu]) panel.addEventListener("contextmenu", (event) => event.preventDefault());
find("#threads").addEventListener("scroll", closeMenu);
window.addEventListener("blur", closeMenu);
