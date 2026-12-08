import assert from "node:assert/strict";
import test from "node:test";
import { createJiti } from "jiti";

const jiti = createJiti(import.meta.url, {
  interopDefault: true,
  moduleCache: false,
});
const {
  findSessionReferences,
  expandSessionReferences,
  buildReferenceTag,
  resolveSessionReferenceForSend,
} = await jiti.import("./session-reference.ts");

const UUID = "01a1d03f-83b1-7311-b88e-4fa7a73ace2f";
const TOKEN = `[运行pi-web](#session:${UUID})`;

const fakeSession = {
  id: UUID,
  path: "/Users/me/.pi/agent/sessions/--p-pi-web--/2026-11-14T02-00-00Z_01a1.jsonl",
  title: "运行pi-web",
};

test("findSessionReferences finds tokens and marks code or escaped ones protected", () => {
  assert.equal(findSessionReferences(TOKEN).length, 1);
  assert.deepEqual(findSessionReferences(TOKEN).map((r) => r.protected), [false]);

  // Fenced code block.
  assert.deepEqual(findSessionReferences(`\`\`\`\n${TOKEN}\n\`\`\``).map((r) => r.protected), [true]);
  // 4-space indented code.
  assert.deepEqual(findSessionReferences(`    ${TOKEN}`).map((r) => r.protected), [true]);
  // Inline backticks.
  assert.deepEqual(findSessionReferences(`看 \`${TOKEN}\` 这个`).map((r) => r.protected), [true]);
  // Escaped with a backslash.
  assert.deepEqual(findSessionReferences(`\\${TOKEN}`).map((r) => r.protected), [true]);

  // Two tokens, one protected (in a fence), one live.
  const mixed = findSessionReferences(`引用 ${TOKEN}\n\n\`\`\`\n${TOKEN}\n\`\`\``);
  assert.deepEqual(mixed.map((r) => r.protected), [false, true]);
  assert.equal(mixed[0].id, UUID);
});

test("buildReferenceTag writes one self-closing tag naming the session", () => {
  assert.equal(
    buildReferenceTag(fakeSession, "ignored"),
    `<session-reference title="运行pi-web" id="${UUID}" path="${fakeSession.path}"/>`,
  );
});

test("buildReferenceTag records the project and the last change", () => {
  const tag = buildReferenceTag({
    ...fakeSession,
    cwd: "/Users/me/projects/pi-web",
    modified: "2026-11-22T09:00:00.000Z",
  }, "ignored");
  assert.match(tag, /cwd="\/Users\/me\/projects\/pi-web"/);
  assert.match(tag, /modified="2026-11-22T09:00:00.000Z"/);
});

test("buildReferenceTag escapes the attributes and falls back to the token title", () => {
  const quoted = buildReferenceTag({ ...fakeSession, title: 'a "b" <c> & d\nnext' }, "ignored");
  assert.match(quoted, /title="a &quot;b&quot; &lt;c&gt; &amp; d next"/);

  const unnamed = buildReferenceTag({ ...fakeSession, title: undefined }, "备用标题");
  assert.match(unnamed, /title="备用标题"/);

  const both = buildReferenceTag({ ...fakeSession, title: "  " }, "");
  assert.match(both, /title="\(untitled session\)"/);
});

test("expandSessionReferences replaces live tokens, keeps protected ones, reports unavailable", async () => {
  const resolver = async (id) => (id === UUID ? fakeSession : null);
  const expanded = await expandSessionReferences(`先看 ${TOKEN} 的结论`, resolver);
  assert.equal(expanded, `先看 <session-reference title="运行pi-web" id="${UUID}" path="${fakeSession.path}"/> 的结论`);
  assert.doesNotMatch(expanded, /#session:/);

  const protected_ = await expandSessionReferences(`\`\`\`\n${TOKEN}\n\`\`\``, resolver);
  assert.match(protected_, /#session:/);
  assert.doesNotMatch(protected_, /<session-reference /);

  const missing = await expandSessionReferences(`引用 ${TOKEN} 吧`, async () => null);
  assert.match(missing, /\(A referenced session could not be read: 运行pi-web\.\)/);
  assert.doesNotMatch(missing, /#session:/);

  // No tokens: the text is returned untouched.
  assert.equal(await expandSessionReferences("普通消息", resolver), "普通消息");
});

test("expandSessionReferences resolves each session once", async () => {
  let calls = 0;
  const resolver = async () => { calls += 1; return fakeSession; };
  const expanded = await expandSessionReferences(`${TOKEN} 和 ${TOKEN}`, resolver);
  assert.equal(calls, 1);
  assert.equal(expanded.match(/<session-reference /g).length, 2);
});

test("resolveSessionReferenceForSend names the file without reading its messages", async () => {
  // Only these two reads: the tag carries the session's name, folder and file
  // time, never the branch (no getEntries / getLeafId on the manager).
  const reference = await resolveSessionReferenceForSend(UUID, {
    resolveSessionPath: async () => "/tmp/sess.jsonl",
    openSessionManager: () => ({
      getSessionName: () => "标题",
      getHeader: () => ({ cwd: "/Users/me/projects/pi-web", timestamp: "2026-11-14T00:00:00Z" }),
    }),
    modifiedAt: async () => "2026-11-22T09:00:00.000Z",
  });
  assert.deepEqual(reference, {
    id: UUID,
    path: "/tmp/sess.jsonl",
    title: "标题",
    cwd: "/Users/me/projects/pi-web",
    modified: "2026-11-22T09:00:00.000Z",
  });
});

test("resolveSessionReferenceForSend reads a session without a header or a file time", async () => {
  const reference = await resolveSessionReferenceForSend(UUID, {
    resolveSessionPath: async () => "/tmp/sess.jsonl",
    openSessionManager: () => ({
      getSessionName: () => undefined,
      getHeader: () => null,
    }),
    modifiedAt: async () => { throw new Error("gone"); },
  });
  assert.equal(reference.title, undefined);
  assert.equal(reference.cwd, undefined);
  assert.equal(reference.modified, undefined);
});

test("resolveSessionReferenceForSend answers null for a session whose file is gone", async () => {
  assert.equal(await resolveSessionReferenceForSend(UUID, {
    resolveSessionPath: async () => null,
    openSessionManager: () => { throw new Error("never opened"); },
  }), null);
});