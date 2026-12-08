import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const { typedMessageText } = await jiti.import("./typed-message.ts");
const { steerPromptText } = await jiti.import("./steer-prompt.ts");
const { suggestSkillText } = await jiti.import("./skill-suggestion.ts");

test("a message comes back as it was typed, through both introductions", () => {
  // A steer: the BTW: prefix goes.
  assert.equal(typedMessageText("BTW:\n\nalso check the tests"), "also check the tests");
  // A skill command: the suggestion line becomes the command again.
  assert.equal(
    typedMessageText("> 建议 skill: deploy-pi-web \n\nbuild and ship"),
    "/skill:deploy-pi-web build and ship",
  );
  assert.equal(typedMessageText("> 建议 skill: datax-maintainer \n\n"), "/skill:datax-maintainer");
  // Out and back, for every text each rule accepts.
  for (const typed of ["also check", "多行\n文本"]) {
    assert.equal(typedMessageText(steerPromptText(typed)), typed);
  }
  for (const typed of ["/skill:datax-maintainer", "/skill:deploy-pi-web build\nthen ship"]) {
    assert.equal(typedMessageText(suggestSkillText(typed)), typed);
  }
});

test("a message carrying neither comes back unchanged", () => {
  for (const text of ["", "hello", "BTW: mid-text stays", "/compact", "!npm test", "<session-reference id=\"x\"/>"]) {
    assert.equal(typedMessageText(text), text);
  }
});

test("copy, edit and the New session draft all hand back the typed text", () => {
  const view = readFileSync(new URL("../components/MessageView.tsx", import.meta.url), "utf8");
  // The user bubble's Copy button takes the typed text, not the stored one.
  assert.match(view, /const copyTarget = commandText \?\? typedMessageText\(content\);/);

  const window = readFileSync(new URL("../components/ChatWindow.tsx", import.meta.url), "utf8");
  // Edit from here and the New session draft read the transcript, so they go
  // through the same helper.
  assert.match(window, /const typedText = \(message: UserMessage\) => typedMessageText\(getUserMessageText\(message\)\);/);
  assert.match(window, /void handleFork\(entryId, \{ value: typedText\(message\), images:/);
  assert.match(window, /const typed = typedText\(message\);/);
});