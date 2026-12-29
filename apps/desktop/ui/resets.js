/** When a limit resets, in seconds. Codex gives a number and Claude Code a text. */
export function resetOf({ resetsAt }) {
  const time = typeof resetsAt === "number" ? resetsAt : Date.parse(resetsAt) / 1000;
  return time > 0 ? time : null;
}

const plain = (name) => String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The used up limit that keeps a model waiting the longest, among those with a known reset.
 * `names` are the names of the model. `longest` in limits.rs does the same.
 */
export function longestLimit(provider, limits, names, now) {
  // "Weekly · Opus" is only for Opus.
  const isOwn = ({ label }) => {
    const model = plain(label.split(" · ").slice(1).join(""));
    return model ? names.some((name) => plain(name).includes(model)) : undefined;
  };
  // A Codex model with a limit of its own does not use the general one.
  const apart = provider === "codex" && limits.some((limit) => isOwn(limit) === true);
  return limits
    .filter((limit) => limit.usedPercent >= 100 && resetOf(limit) > now && (isOwn(limit) ?? !apart))
    .sort((a, b) => resetOf(b) - resetOf(a))[0];
}
