/**
 * What a steer's text is sent as (this fork's choice), and how it comes back.
 *
 * A steer joins the run already in progress, so the model reads it in the
 * middle of its own work. The words below say so: the text is a remark about
 * that work ("by the way"), not a new task that replaces it. Only the text on
 * the wire carries them — the composer never shows them, so every path that
 * puts a steer's text back in it goes through `stripSteerPrefix()`: a failed
 * send (`restoreSubmission` keeps the typed text), Recall and Stop, Edit from
 * here, and the New session draft.
 *
 * Left alone on the way out: an empty steer (images only) and a command, which
 * pi and Pi Web read by their first character — `/…` (a slash command steered
 * into the run) and `!…` (a shell command, which never steers anyway).
 */

export const STEER_PREFIX = "BTW:\n\n";

/** A steer's text as it goes to the model: prefixed when it is plain text. */
export function steerPromptText(message: string): string {
  if (!message.trim()) return message;
  if (message.startsWith("/") || message.startsWith("!")) return message;
  return `${STEER_PREFIX}${message}`;
}

/**
 * A steer's text as it goes back into the composer: the introduction removed.
 * Text that never had one is returned as it is, so a follow-up, an ordinary
 * prompt or a command may be passed through blind.
 */
export function stripSteerPrefix(text: string): string {
  return text.startsWith(STEER_PREFIX) ? text.slice(STEER_PREFIX.length) : text;
}
