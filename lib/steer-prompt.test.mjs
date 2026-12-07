import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { STEER_PREFIX, steerPromptText, stripSteerPrefix } = await jiti.import("./steer-prompt.ts");

test("a steer's text goes out under BTW: so the model reads a remark, not a new task", () => {
  assert.equal(STEER_PREFIX, "BTW:\n\n");
  assert.equal(steerPromptText("also check the tests"), "BTW:\n\nalso check the tests");
  assert.equal(steerPromptText("多行\n文本"), "BTW:\n\n多行\n文本");
  // Idempotent in effect: the user's own BTW reads once, under ours.
  assert.equal(steerPromptText("BTW: already"), "BTW:\n\nBTW: already");
});

test("an empty steer and a command keep their text", () => {
  // Images only: nothing to introduce.
  assert.equal(steerPromptText(""), "");
  assert.equal(steerPromptText("   "), "   ");
  // A command is read by its first character, so it is never introduced.
  assert.equal(steerPromptText("/compact"), "/compact");
  assert.equal(steerPromptText("!npm test"), "!npm test");
});

test("text going back into the composer loses the introduction", () => {
  // Every path that puts a steer's text back in the box: a failed send keeps the
  // typed text already, and these three read it from the transcript or the queue.
  assert.equal(stripSteerPrefix("BTW:\n\nalso check the tests"), "also check the tests");
  assert.equal(stripSteerPrefix("BTW:\n\n多行\n文本"), "多行\n文本");
  // Text that never had one comes back untouched: follow-ups, ordinary prompts,
  // commands, and a user's own "BTW:" further down the text.
  for (const text of ["", "  ", "also check", "/compact", "!npm test", "line\nBTW: not first"]) {
    assert.equal(stripSteerPrefix(text), text);
  }
  // Out and back is the text that was typed.
  for (const typed of ["also check the tests", "/compact", "!npm test", ""]) {
    assert.equal(stripSteerPrefix(steerPromptText(typed)), typed);
  }
});

test("every way back into the composer strips it", () => {
  const hook = readFileSync(new URL("../hooks/useAgentSession.ts", import.meta.url), "utf8");
  // Recall and Stop: the steering entries lose the prefix (a follow-up never
  // had one; the skill suggestion is stripped from both, lib/skill-suggestion.ts).
  assert.match(hook, /\.\.\.\(recalled\?\.steering \?\? \[\]\)\.map\(\(entry\) => stripSkillSuggestion\(stripSteerPrefix\(entry\)\)\),/);
  assert.match(hook, /\.\.\.\(recalled\?\.followUp \?\? \[\]\)\.map\(stripSkillSuggestion\),/);
  // The steer's own failed send hands back what was typed, never the wire text.
  assert.match(hook, /const restore = \(\) => restoreSubmission\(message, images, composerDraftKey\);/);

  const window = readFileSync(new URL("../components/ChatWindow.tsx", import.meta.url), "utf8");
  // Edit from here and the New session draft read the transcript, which holds
  // it; the skill suggestion is stripped there too (lib/skill-suggestion.ts).
  assert.match(window, /const typedText = \(message: UserMessage\) => stripSkillSuggestion\(stripSteerPrefix\(getUserMessageText\(message\)\)\);/);
  assert.match(window, /void handleFork\(entryId, \{ value: typedText\(message\), images:/);
  assert.match(window, /const typed = typedText\(message\);/);
  assert.match(window, /handleEditContent\(typed === text \? message : replaceUserMessageText\(message, typed\), entryId\);/);
});

test("only a steer is prefixed: a follow-up and a plain prompt send what was typed", () => {
  const source = readFileSync(new URL("../hooks/useAgentSession.ts", import.meta.url), "utf8");
  // One choke point: the shared streaming send, gated on the behavior (the skill
  // suggestion wraps it, lib/skill-suggestion.ts).
  const wiring = source.match(/steerPromptText\(message\) : message\)/g) ?? [];
  assert.equal(wiring.length, 1, "the prefix is applied once, at the shared send");
  // Steer and follow-up both come through it, and nothing else sends a steer.
  assert.match(source, /const handleSteer = useCallback[\s\S]{0,200}sendStreamingPrompt\(message, "steer", images\);/);
  assert.match(source, /const handleFollowUp = useCallback[\s\S]{0,200}sendStreamingPrompt\(message, "followUp", images\);/);
  assert.doesNotMatch(source, /behavior === "followUp" \? steerPromptText/);
});
