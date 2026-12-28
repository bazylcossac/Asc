import { t } from "./i18n.js";
import { icon, node } from "./providers.js";

/** The picture and the name of each kind of action. */
const kinds = {
  command: ["terminal", t("Command")],
  change: ["rename", t("File change")],
  read: ["search", t("Reading")],
  web: ["open", t("Web")],
  tool: ["settings", t("Tool")],
};
const outcomes = { failed: t("Failed"), refused: t("Not allowed"), stopped: t("Stopped") };

function row({ action, detail, outcome, reason }) {
  const [symbol, name] = kinds[action];
  const picture = node("span", "step-kind", icon(symbol));
  picture.title = name;
  picture.setAttribute("role", "img");
  picture.setAttribute("aria-label", name);
  const item = node("li", outcome, picture, node("code", "", detail || name));
  if (outcomes[outcome]) item.append(node("small", "", outcomes[outcome]));
  if (reason) item.append(node("p", "", t("The reviewer says: {reason}", { reason })));
  return item;
}

/** What the model did on the computer. While it works, the line shows what it does now. */
export function stepList(steps, live) {
  const now = live && steps.findLast(({ outcome }) => outcome === "running");
  const missed = steps.filter(({ outcome }) => outcomes[outcome]).length;
  const line = node("summary", "", icon("terminal"), node("span", "", t("{count} actions", { count: steps.length })));
  if (now) line.append(node("code", "", now.detail.split("\n")[0]));
  else if (missed) line.append(node("small", "", t("{count} not completed", { count: missed })));
  line.append(icon("down"));
  return node("details", "steps", line, node("ol", "", ...steps.map(row)));
}
