/** Two sources report the same steps, and either can be a moment behind. */
export function mergeSteps(known = [], fresh = []) {
  const newer = known.length > fresh.length ? known : fresh;
  return newer.map((step, index) => known[index] && known[index].outcome !== "running" ? known[index] : fresh[index] ?? step);
}

/**
 * Takes over from a snapshot which replies are running. The text that already arrived here
 * stays, and so do the replies that this page asked for (`sending`).
 */
export function takeReplies(replies, state) {
  // Asc from before replies ran side by side reports its single one like this.
  const { runningThread: thread, runningText: text, question, answered } = state;
  const running = state.running || (thread ? [{ thread, text, question, answered }] : []);
  for (const [id, { sending }] of replies) {
    if (!sending && !running.some((run) => run.thread === id)) replies.delete(id);
  }
  for (const { thread: id, run, text, question, answered, steps, notice, edit } of running) {
    const known = replies.get(id);
    // The next message of a queue follows at once, and its reply is a new one.
    if (!known || (known.run && known.run !== run)) replies.set(id, { id, text });
    const live = replies.get(id);
    Object.assign(live, { run, question, answered: answered || [], steps: mergeSteps(live.steps, steps), notice, edit: edit || live.edit });
  }
}

/** The messages of a thread as they are while an edited question is answered. */
export const withEdit = (messages, edit) => edit ? [...messages.slice(0, edit.index), edit.question] : messages;
