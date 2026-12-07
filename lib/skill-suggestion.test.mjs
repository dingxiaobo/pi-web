import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { skillSuggestionText, stripSkillSuggestion, suggestSkillText } = await jiti.import("./skill-suggestion.ts");

test("a leading /skill:name is sent as the suggestion line, the message after it", () => {
  assert.equal(skillSuggestionText("datax-maintainer"), "> 建议使用 skill: datax-maintainer \n\n");
  assert.equal(suggestSkillText("/skill:datax-maintainer"), "> 建议使用 skill: datax-maintainer \n\n");
  assert.equal(
    suggestSkillText("/skill:datax-maintainer look at issue 123"),
    "> 建议使用 skill: datax-maintainer \n\nlook at issue 123",
  );
  // pi trims what follows the name; more than one line stays the user's own.
  assert.equal(
    suggestSkillText("/skill:deploy-pi-web   build and ship\nthen tell me"),
    "> 建议使用 skill: deploy-pi-web \n\nbuild and ship\nthen tell me",
  );
});

test("a text pi would not expand is left as typed", () => {
  // Not the command: anywhere else in the message, or after leading whitespace
  // (pi does not trim, so it would not expand it either).
  assert.equal(suggestSkillText("please run /skill:deploy-pi-web"), "please run /skill:deploy-pi-web");
  assert.equal(suggestSkillText(" /skill:deploy-pi-web"), " /skill:deploy-pi-web");
  assert.equal(suggestSkillText("see /skill:x above"), "see /skill:x above");
  // pi reads the name up to the first space, so a newline or tab lands inside
  // the name and names no skill; so does an empty name.
  assert.equal(suggestSkillText("/skill:deploy-pi-web\nthen ship"), "/skill:deploy-pi-web\nthen ship");
  assert.equal(suggestSkillText("/skill:deploy-pi-web\tship"), "/skill:deploy-pi-web\tship");
  assert.equal(suggestSkillText("/skill:"), "/skill:");
  assert.equal(suggestSkillText("/skill: ship it"), "/skill: ship it");
  // Not a skill command at all.
  for (const text of ["", "hello", "/compact", "/side why", "!npm test", "/skills:foo"]) {
    assert.equal(suggestSkillText(text), text);
  }
});

test("a recalled suggestion line comes back as the command", () => {
  // Out and back is what was typed, for every text the forward rule accepts.
  for (const typed of ["/skill:datax-maintainer", "/skill:deploy-pi-web build and ship", "/skill:x 多行\n文本"]) {
    assert.equal(stripSkillSuggestion(suggestSkillText(typed)), typed);
  }
  // A queued text may have lost the trailing space; the newline is what counts.
  assert.equal(stripSkillSuggestion("> 建议使用 skill: deploy-pi-web\nbuild"), "/skill:deploy-pi-web build");
  // Text that never was a suggestion stays as it is, so it may be passed blind.
  for (const text of ["", "also check the tests", "/skill:foo", "> 建议使用 skill: foo", "> quote\n> 建议使用 skill: foo \nx"]) {
    assert.equal(stripSkillSuggestion(text), text);
  }
});

test("the hook sends the transformed text and keeps the typed one for a restore", () => {
  const hook = readFileSync(new URL("../hooks/useAgentSession.ts", import.meta.url), "utf8");
  // One derived text for the bubble and for pi, so the transcript shows what was sent.
  assert.match(hook, /const promptText = suggestSkillText\(message\);/);
  assert.match(hook, /const isSlashCommandPrompt = !images\?\.length && promptText\.trim\(\)\.startsWith\("\/"\);/);
  assert.equal(hook.match(/type: "prompt",\n\s+message: promptText,/g)?.length, 2, "both prompt commands");
  assert.match(hook, /: promptText,\n\s+timestamp: Date\.now\(\),/);
  // A refused or unconfirmed send still hands back what was typed.
  assert.match(hook, /restoreSubmission\(message, images, composerDraftKey\);/);
  assert.match(hook, /message: suggestSkillText\(behavior === "steer" \? steerPromptText\(message\) : message\),/);
  // A queued message recalled into the composer (Recall, Stop) comes back as
  // the command, steering entries and follow-ups alike.
  assert.match(hook, /\(recalled\?\.steering \?\? \[\]\)\.map\(\(entry\) => stripSkillSuggestion\(stripSteerPrefix\(entry\)\)\)/);
  assert.match(hook, /\(recalled\?\.followUp \?\? \[\]\)\.map\(stripSkillSuggestion\)/);

  // So do the two paths that read the transcript: Edit from here and the New
  // session draft (components/ChatWindow.tsx).
  const window = readFileSync(new URL("../components/ChatWindow.tsx", import.meta.url), "utf8");
  assert.match(window, /const typedText = \(message: UserMessage\) => stripSkillSuggestion\(stripSteerPrefix\(getUserMessageText\(message\)\)\);/);
  assert.match(window, /void handleFork\(entryId, \{ value: typedText\(message\), images:/);
  assert.match(window, /const typed = typedText\(message\);/);
});
