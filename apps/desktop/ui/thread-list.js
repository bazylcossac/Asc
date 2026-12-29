import { canMove } from "./appearance.js";

// A pin or a new message can replace the whole row. Match by ID, including
// across sections, and measure the old position before touching the DOM.
export function updateList(nav, items, animate) {
  const previous = [...nav.children];
  // Keep the focus and motion of unchanged headings across snapshots.
  const headings = new Map(previous.filter((item) => !item.classList.contains("thread-row"))
    .map((item) => [item.dataset.key, item]));
  items = items.map((item) => {
    const heading = headings.get(item.dataset.key);
    return heading?.isEqualNode(item) ? heading : item;
  });
  const changed = previous.length !== items.length ||
    items.some((item, index) => item.dataset.key !== previous[index].dataset.key);
  const moving = animate && changed && canMove() && previous.length && nav.clientHeight;
  const before = new Map();
  if (moving) {
    for (const item of previous) {
      before.set(item.dataset.key, { item, box: item.getBoundingClientRect() });
    }
    for (const item of previous) for (const animation of item.getAnimations()) animation.cancel();
  }

  // Keep focus on unchanged rows. A second snapshot can arrive mid-animation.
  const stays = new Set(items);
  for (const child of previous) if (!stays.has(child)) child.remove();
  for (const [index, item] of items.entries()) {
    if (nav.children[index] !== item) nav.insertBefore(item, nav.children[index] || null);
  }
  if (!moving) return;

  const area = nav.getBoundingClientRect();
  const visible = (box) => box && box.bottom > area.top && box.top < area.bottom;
  const after = items.map((item) => item.getBoundingClientRect());
  const timing = { duration: 290, easing: "cubic-bezier(.22,.75,.22,1)" };
  for (const [index, item] of items.entries()) {
    const old = before.get(item.dataset.key);
    before.delete(item.dataset.key);
    const box = after[index];
    if (!visible(box) && !visible(old?.box)) continue;
    if (!old) {
      item.animate([{ opacity: 0, transform: "translateY(-5px)" }, { opacity: 1, transform: "none" }], timing);
      continue;
    }
    const dx = old.box.left - box.left;
    const dy = old.box.top - box.top;
    if (!dx && !dy) continue;
    // The thread being edited is replaced. Its neighbours only shift to make room.
    const lifted = item.classList.contains("thread-row") && old.item !== item;
    const start = "translate(" + dx + "px," + dy + "px)";
    item.animate({
      transform: [start, "none"],
      ...(lifted ? { zIndex: [2, 2], backgroundColor: ["var(--sidebar)", "var(--panel)", "transparent"] } : {}),
    }, timing);
  }

  // A disappearing row no longer takes up space. Keep its last frame outside
  // the scrolling list so even deleting the last row cannot grow the scrollbar.
  const top = nav.offsetTop - area.top;
  for (const { item, box } of before.values()) {
    if (!visible(box)) continue;
    item.inert = true;
    item.classList.add("thread-exit");
    item.style.top = top + box.top + "px";
    item.style.width = box.width + "px";
    nav.parentElement.append(item);
    const exit = item.animate([
      { opacity: 1, transform: "none" },
      { opacity: 0, transform: "translateX(14px) scale(.96)" },
    ], { duration: 155, easing: "ease-out" });
    exit.onfinish = exit.oncancel = () => item.remove();
  }
}
