import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, { tsconfigPaths: true });
const {
  MIN_ASSISTANT_TURNS,
  SUGGESTION_MAX_LENGTH,
  buildSuggestionTranscript,
  countAssistantTurns,
  filterSuggestion,
} = await jiti.import("./followup-suggestion.ts");

test("a suggestion is one short sentence, or nothing", () => {
  assert.equal(filterSuggestion("Run the tests for the sidebar."), "Run the tests for the sidebar.");
  assert.equal(filterSuggestion("  修一下这个测试 "), "修一下这个测试");
  // A clear answer is not the user's next message.
  assert.equal(filterSuggestion("none"), null);
  assert.equal(filterSuggestion("N/A"), null);
  assert.equal(filterSuggestion("No sensible next step."), null);
});

test("anything that is not the user's own voice is dropped", () => {
  // Escapes and control characters, which would also hide text after a CR.
  assert.equal(filterSuggestion("\u001b[31mred\u001b[0m"), "red");
  assert.equal(filterSuggestion("ok\r\nand more"), "ok and more");
  // Error echoes and tool noise.
  assert.equal(filterSuggestion("Error: rate limit exceeded"), null);
  assert.equal(filterSuggestion("HTTP 500 from the gateway"), null);
  assert.equal(filterSuggestion('{"error":"nope"}'), null);
  // Meta commentary and AI framing.
  assert.equal(filterSuggestion("(no follow-up needed)"), null);
  assert.equal(filterSuggestion("I cannot suggest anything here."), null);
  assert.equal(filterSuggestion("Let me know if you want more."), null);
  assert.equal(filterSuggestion("Suggestion: check the tests"), null);
  // Two sentences means the model explained instead of speaking as the user.
  assert.equal(filterSuggestion("Check the tests. Then run lint."), null);
  // Nothing to show at all.
  assert.equal(filterSuggestion(""), null);
  assert.equal(filterSuggestion("   \n  "), null);
  // Punctuation alone says nothing; "2" answering a numbered question does.
  assert.equal(filterSuggestion("..."), null);
  assert.equal(filterSuggestion("2"), "2");
});

test("a suggestion longer than the composer can show is dropped, not cut", () => {
  const justFits = "a".repeat(SUGGESTION_MAX_LENGTH);
  assert.equal(filterSuggestion(justFits), justFits);
  assert.equal(filterSuggestion("a".repeat(SUGGESTION_MAX_LENGTH + 1)), null);
});

function turn(role, text) {
  return { role, content: [{ type: "text", text }], timestamp: 1 };
}

test("the transcript keeps the latest turns and drops the oldest, bounded", () => {
  const messages = [
    turn("user", "first question"),
    turn("assistant", "first answer"),
    turn("user", "second question"),
    turn("assistant", "second answer"),
  ];
  const transcript = buildSuggestionTranscript(messages);
  assert.match(transcript, /User: second question/);
  assert.match(transcript, /Assistant: second answer/);
  assert.match(transcript, /User: first question/);
  // Newest last, so the model reads the conversation in order.
  assert.ok(transcript.indexOf("second question") > transcript.indexOf("first question"));

  // Tool results and system notes are not conversation.
  const withNoise = [turn("user", "q"), turn("toolResult", "x".repeat(50)), turn("assistant", "a")];
  assert.doesNotMatch(buildSuggestionTranscript(withNoise), /toolResult/);

  // Bounded from the end: a long session keeps where it is, not where it began.
  const long = [];
  for (let index = 0; index < 40; index++) {
    long.push(turn("user", `question ${index} ${"z".repeat(500)}`));
    long.push(turn("assistant", `answer ${index} ${"z".repeat(500)}`));
  }
  const bounded = buildSuggestionTranscript(long);
  assert.ok(bounded.length <= 4000, `bounded to the budget, got ${bounded.length}`);
  assert.match(bounded, /question 39/);
  assert.doesNotMatch(bounded, /question 0 /);
});

test("a session needs a couple of replies before it is worth guessing one", () => {
  assert.equal(MIN_ASSISTANT_TURNS, 2);
  assert.equal(countAssistantTurns([turn("user", "q")]), 0);
  assert.equal(countAssistantTurns([turn("user", "q"), turn("assistant", ""), turn("assistant", "a")]), 1);
  assert.equal(countAssistantTurns([turn("user", "q"), turn("assistant", "a"), turn("user", "q2"), turn("assistant", "a2")]), 2);
});

test("the route and the composer each do their part", () => {
  const route = readFileSync(new URL("../app/api/agent/[id]/suggestion/route.ts", import.meta.url), "utf8");
  // Nothing is started for a guess: only a wrapper the server already holds.
  assert.match(route, /const wrapper = getRpcSession\(id\);/);
  assert.doesNotMatch(route, /startRpcSession/);
  // A run that started meanwhile answers 409, never a guess for a stale turn.
  assert.match(route, /wrapper\.isRunning\(\)/);
  assert.match(route, /status: 409/);

  const hook = readFileSync(new URL("../hooks/useAgentSession.ts", import.meta.url), "utf8");
  // Asked once per finished turn, never for a stopped one or one still working.
  assert.match(hook, /if \(sid && !aborted && !subagentsActive\) requestFollowupSuggestion\(sid\);/);
  // Nobody looking, nobody to suggest to; the setting is off by default.
  assert.match(hook, /if \(!getPiWebSettingsSnapshot\(\)\.followupSuggestion\) return;/);
  assert.match(hook, /if \(!isPageAttended\(\)\) return;/);

  const input = readFileSync(new URL("../components/ChatInput.tsx", import.meta.url), "utf8");
  // The empty box's placeholder, and Tab / → to take it.
  assert.match(input, /: followupSuggestion \?\? t\("chat\.messagePlaceholder"\)/);
  assert.match(input, /e\.key === "Tab" \|\| e\.key === "ArrowRight"/);
  assert.match(input, /onFollowupSuggestionDismiss\?\.\(\);/);
});
