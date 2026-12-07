/**
 * What a message that opens with `/skill:name` is sent as (this fork's choice).
 *
 * pi expands such a text into the whole skill file wrapped in an XML envelope
 * before the model sees it (`AgentSession._expandSkillCommand`), and that
 * expanded text is what the session file keeps: every later turn pays for it
 * again. This fork sends a one-line suggestion instead, and lets the model
 * load the skill itself — pi lists the skills it may invoke in the system
 * prompt (`formatSkillsForPrompt`) and tells it to read a skill's file when
 * the task matches its description.
 *
 * The rule mirrors pi's own parser, so a text pi would have passed through
 * unexpanded is left as typed: the text itself must start with `/skill:` (pi
 * does not trim), and the name runs to the first space, as pi reads it. A name
 * holding whitespace can never name a skill (`/skill:foo` followed by a
 * newline or a tab), and an empty one (`/skill: args`) is none either.
 *
 * Only the text on the wire changes: a failed send hands the draft back as it
 * was typed, and `stripSkillSuggestion()` turns the line back into the command
 * when a queued message is recalled into the composer.
 */

const SKILL_COMMAND = "/skill:";

/** The line the command becomes; a blank line, then the message's own text. */
export function skillSuggestionText(name: string): string {
  return `> 建议使用 skill: ${name} \n\n`;
}

/** A message as it goes to pi: a leading `/skill:name` becomes the suggestion. */
export function suggestSkillText(message: string): string {
  if (!message.startsWith(SKILL_COMMAND)) return message;
  const space = message.indexOf(" ");
  const name = message.slice(SKILL_COMMAND.length, space === -1 ? undefined : space);
  if (!name || /\s/.test(name)) return message;
  // pi trims what follows the name; the rest of the message stays the user's own.
  const args = space === -1 ? "" : message.slice(space + 1).trim();
  return `${skillSuggestionText(name)}${args}`;
}

const SUGGESTION_RE = /^> 建议使用 skill: (\S+) ?\n\n?([\s\S]*)$/;

/**
 * A recalled message as it was typed: the suggestion line becomes the command
 * again. Text that never had one comes back untouched, so it may be passed
 * through blind. The trailing space is optional, since a queued text may have
 * lost it on the way, and so is the second newline; the first is what makes it
 * a line, so a one-line quote of the same words is left alone.
 */
export function stripSkillSuggestion(text: string): string {
  const match = text.match(SUGGESTION_RE);
  if (!match) return text;
  const [, name, args] = match;
  return args ? `/skill:${name} ${args}` : `/skill:${name}`;
}
