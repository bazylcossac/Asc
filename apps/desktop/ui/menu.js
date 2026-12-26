import { t } from "./i18n.js";
import { fit, menuArea, overlay, roomOver } from "./overlay.js";
import { hidePeek } from "./peek.js";
import { icon, logo, node, providers } from "./providers.js";

const find = (selector) => document.querySelector(selector);
const menu = find("#thread-menu");
const submenu = find("#thread-submenu");
/** A longer list scrolls. */
const LIST_HEIGHT = 320;
let parent;
let timer;
let focusBack = () => {};
/** The button that the menu belongs to, when it works as a select. */
let opener;

const isOpen = (panel) => panel.matches(":popover-open");
const clamp = (value, size, start, end) => Math.max(start, Math.min(value, end - size));

function put(panel, left, top) {
  const area = menuArea();
  panel.style.left = clamp(left, panel.offsetWidth, area.left, area.right) + "px";
  panel.style.top = clamp(top, panel.offsetHeight, area.top, area.bottom) + "px";
}

/** Puts the list of a select under its button, or over it when there is more room. */
function putList(anchor) {
  const height = Math.min(menu.offsetHeight, LIST_HEIGHT);
  const under = menuArea().bottom - anchor.getBoundingClientRect().bottom - 4;
  const down = under >= height || (!overlay && under >= roomOver(anchor, 4, height));
  menu.style.maxHeight = Math.min(LIST_HEIGHT, down ? under : roomOver(anchor, 4, height)) + "px";
  // A small card may have moved the button to make room.
  const box = anchor.getBoundingClientRect();
  const area = menuArea();
  // The settings have their buttons at the right edge.
  const start = !anchor.closest(".setting");
  menu.style.left = clamp(start ? box.left : box.right - menu.offsetWidth, menu.offsetWidth, area.left, area.right) + "px";
  menu.style.top = (down ? box.bottom + 4 : box.top - menu.offsetHeight - 4) + "px";
  menu.style.transformOrigin = `${down ? "top" : "bottom"} ${start ? "left" : "right"}`;
  fit();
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
  opener?.setAttribute("aria-expanded", "false");
  opener = undefined;
}

const firstOf = (panel) => panel.querySelector("[aria-checked=true]") || panel.querySelector("button");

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
    const fits = right + submenu.offsetWidth <= menuArea().right;
    put(submenu, fits ? right : box.left - submenu.offsetWidth - 8, box.top - 6);
    submenu.style.transformOrigin = fits ? "top left" : "top right";
  }
  if (focus) firstOf(submenu).focus();
}

/** An item is a line or `{ icon, label, note, checked, danger, disabled, run, items }`, where `items` open beside it. */
function row(item) {
  if (item === "line") return node("hr");
  const button = node("button", "option-main", ...(item.icon ? [providers.includes(item.icon) ? logo(item.icon) : icon(item.icon)] : []), node("span", "option-name", item.label));
  button.type = "button";
  button.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemradio");
  button.disabled = !!item.disabled;
  button.classList.toggle("danger", !!item.danger);
  if (item.note) button.append(node("span", "option-note", item.note));
  if (item.checked !== undefined) button.setAttribute("aria-checked", String(item.checked));
  if (item.checked) button.append(icon("check", "icon option-check"));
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

/** Opens at the pointer, or under `anchor` when the keyboard asked for it. With a `label` it is the list of a select. */
export function openMenu(event, anchor, items, back, label) {
  event.preventDefault();
  hidePeek();
  const again = opener === anchor;
  closeMenu();
  if (again) return;
  focusBack = back;
  menu.setAttribute("aria-label", label || t("Thread options"));
  menu.style.minWidth = label ? anchor.offsetWidth + "px" : "";
  menu.style.maxHeight = "";
  menu.style.transformOrigin = "";
  menu.replaceChildren(...items.map(row));
  menu.showPopover();
  if (label) {
    opener = anchor;
    anchor.setAttribute("aria-expanded", "true");
    putList(anchor);
    menu.scrollTop = 0;
    menu.querySelector("[aria-checked=true]")?.scrollIntoView({ block: "nearest" });
    // A click from the keyboard has no detail.
    return (event.detail ? menu : firstOf(menu)).focus({ preventScroll: true });
  }
  const keyboard = event.pointerType === "" || (!event.clientX && !event.clientY);
  const box = anchor.getBoundingClientRect();
  put(menu, keyboard ? box.left + 12 : event.clientX, keyboard ? box.bottom : event.clientY);
  (keyboard ? menu.querySelector("button") : menu).focus({ preventScroll: true });
}

/** A select keeps its value and its events, but its list is a menu of Asc and not of the system. */
function openSelect(event, select) {
  const items = [...select.options].filter((option) => option.value || !option.disabled).map(({ value, text, selected, disabled, dataset }) => ({
    icon: dataset.icon, label: text, checked: selected, disabled,
    run() {
      select.focus();
      if (select.value === value) return;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    },
  }));
  openMenu(event, select, items, () => select.focus(), select.getAttribute("aria-label") || select.labels[0]?.querySelector("strong")?.textContent || select.labels[0]?.textContent);
}
document.addEventListener("mousedown", (event) => {
  if (event.button === 0 && event.target.matches("select:enabled")) openSelect(event, event.target);
});
document.addEventListener("keydown", (event) => {
  if (event.target.matches("select:enabled") && [" ", "Enter", "ArrowDown", "ArrowUp"].includes(event.key)) openSelect(event, event.target);
});

function onKey(event) {
  const panel = event.currentTarget;
  const buttons = [...panel.querySelectorAll("button:not(:disabled)")];
  const at = buttons.indexOf(document.activeElement);
  const move = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key];
  if (move !== undefined) {
    buttons.at(move % buttons.length)?.focus();
  } else if (opener && /^[^\s]$/u.test(event.key) && !event.ctrlKey && !event.metaKey && !event.altKey) {
    // A letter goes to the next item that starts with it, as in a select of the system.
    const starts = (button) => button.textContent.trim().toLowerCase().startsWith(event.key.toLowerCase());
    [...buttons.slice(at + 1), ...buttons.slice(0, at + 1)].find(starts)?.focus();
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
  if (![menu, submenu, opener].some((part) => part?.contains(event.target))) closeMenu();
});
for (const panel of [menu, submenu]) panel.addEventListener("contextmenu", (event) => event.preventDefault());
for (const list of ["#threads", "#settings-view"]) find(list).addEventListener("scroll", closeMenu);
menu.addEventListener("scroll", closeSubmenu);
window.addEventListener("blur", closeMenu);
