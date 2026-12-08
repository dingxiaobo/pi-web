/**
 * A message's text as the user typed it, for every path that hands it back:
 * the composer (Edit from here, a New session draft, Recall / Stop) and the
 * Copy button of a user bubble.
 *
 * Two introductions this fork puts on the wire are dropped, the steer's first:
 * the `BTW:` prefix of a steer (`lib/steer-prompt.ts`) and a `/skill:name`
 * sent as its suggestion line (`lib/skill-suggestion.ts`). Only the session
 * text changes — the stored message keeps both, since that is what the model
 * read.
 *
 * A text carrying neither comes back unchanged, so the call is safe on any
 * message; pi's own skill envelope (`<skill …>`) is not this: `MessageView`
 * already folds that one into `/skill:name` for display.
 */

import { stripSkillSuggestion } from "./skill-suggestion";
import { stripSteerPrefix } from "./steer-prompt";

export function typedMessageText(text: string): string {
  return stripSkillSuggestion(stripSteerPrefix(text));
}