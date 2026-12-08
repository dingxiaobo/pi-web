// The composer's # session reference: `[title](#session:<uuid>)` tokens that the
// server expands at send time into a self-closing `<session-reference … />` tag
// naming the referenced session and its file. The prompt carries the reference,
// never the session's transcript: the agent opens that file with its own tools
// when it needs the conversation, so quoting a long session costs one tag
// instead of a copy of it. A token inside fenced code, indented code, inline
// backticks or escaped with a backslash stays as text, so a pasted example or a
// doc showing the syntax never expands (the same protection rules
// pi-session-mentions uses for its @session tokens).
//
// The tag is written into the session file as it is sent, not as a token the
// web client expands later (#1716): a refresh, a fork, an export and pi's own
// resume all read the same text, and the collapsed line the transcript shows
// reads its title, id and file time from the tag's attributes.
//
// The one prose it may write is the failure note (below), English like every
// other message the app writes into a prompt (`SIDE_BOUNDARY_TEXT` in
// lib/side-session.ts): it is model input, and the app has no locale there. UI
// copy stays in lib/i18n.

export const SESSION_REFERENCE_TOKEN_RE =
  /\[([^\]\r\n]*)\]\(#session:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\)/g;

/** The element name the reference is written as. */
export const SESSION_REFERENCE_TAG = "session-reference";

export interface SessionReference {
  start: number;
  end: number;
  title: string;
  id: string;
  /** Inside code or escaped: must be left as text. */
  protected: boolean;
}

/** The range of the text that Markdown treats as code: fenced blocks, lines
 *  indented 4 spaces or a tab, and inline backtick spans. */
function codeRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let fence: { char: string; length: number; start: number } | undefined;
  let offset = 0;
  for (const line of text.split("\n")) {
    if (!fence && /^(?: {4}|\t)/.test(line)) {
      ranges.push([offset, offset + line.length]);
    }
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (match) {
      if (!fence && (match[1][0] !== "`" || !match[2].includes("`"))) {
        fence = { char: match[1][0], length: match[1].length, start: offset };
      } else if (fence && match[1][0] === fence.char && match[1].length >= fence.length && !match[2].trim()) {
        ranges.push([fence.start, offset + line.length]);
        fence = undefined;
      }
    }
    offset += line.length + 1;
  }
  if (fence) ranges.push([fence.start, text.length]);

  const ticks = /`+/g;
  for (let open = ticks.exec(text); open; open = ticks.exec(text)) {
    if (ranges.some(([a, b]) => open.index >= a && open.index < b)) continue;
    const closeTicks = /`+/g;
    closeTicks.lastIndex = ticks.lastIndex;
    for (let close = closeTicks.exec(text); close; close = closeTicks.exec(text)) {
      if (ranges.some(([a, b]) => close.index >= a && close.index < b)) break;
      if (close[0].length !== open[0].length) continue;
      ranges.push([open.index, closeTicks.lastIndex]);
      ticks.lastIndex = closeTicks.lastIndex;
      break;
    }
  }
  return ranges;
}

export function findSessionReferences(text: string): SessionReference[] {
  const ranges = codeRanges(text);
  const isProtected = (start: number) => ranges.some(([a, b]) => start >= a && start < b);
  const isEscaped = (start: number) => {
    let count = 0;
    while (start > 0 && text[--start] === "\\") count++;
    return count % 2 === 1;
  };
  const references: SessionReference[] = [];
  for (const match of text.matchAll(SESSION_REFERENCE_TOKEN_RE)) {
    references.push({
      start: match.index,
      end: match.index + match[0].length,
      title: match[1],
      id: match[2],
      protected: isProtected(match.index) || isEscaped(match.index),
    });
  }
  return references;
}

export interface ReferenceSession {
  id: string;
  /** The session file the reference names: the agent can `read` it for detail. */
  path: string;
  title?: string;
  /** The session's project folder, for the block's tooltip. */
  cwd?: string;
  /** When the session file last changed, ISO, for the block's tooltip. */
  modified?: string;
}

/** A value inside a double-quoted attribute: no markup, no line breaks. */
function attribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

/** The tag one token becomes: the session it names and where that session's
 *  file is, so the chat can label and open it and the agent can `read` it for
 *  the conversation. Self-closing: the transcript is never copied into the
 *  prompt. */
export function buildReferenceTag(ref: ReferenceSession, tokenTitle: string): string {
  const title = (ref.title || tokenTitle || "").trim() || "(untitled session)";
  const attributes = [
    `title="${attribute(title)}"`,
    `id="${attribute(ref.id)}"`,
    `path="${attribute(ref.path)}"`,
    ...(ref.cwd ? [`cwd="${attribute(ref.cwd)}"`] : []),
    ...(ref.modified ? [`modified="${attribute(ref.modified)}"`] : []),
  ].join(" ");
  return `<${SESSION_REFERENCE_TAG} ${attributes}/>`;
}

/** Replace every unprotected # session reference in `text` with its tag. A
 *  reference whose session cannot be resolved becomes an explicit unavailable
 *  note instead of a dead token; protected ones are left untouched. */
export async function expandSessionReferences(
  text: string,
  resolve: (id: string) => Promise<ReferenceSession | null>,
): Promise<string> {
  const references = findSessionReferences(text);
  if (!references.length) return text;
  const resolved = new Map<string, ReferenceSession | null>();
  let result = "";
  let position = 0;
  for (const reference of references) {
    result += text.slice(position, reference.start);
    position = reference.end;
    if (reference.protected) {
      result += text.slice(reference.start, reference.end);
      continue;
    }
    if (!resolved.has(reference.id)) {
      try {
        resolved.set(reference.id, await resolve(reference.id));
      } catch {
        resolved.set(reference.id, null);
      }
    }
    const session = resolved.get(reference.id);
    result += session
      ? buildReferenceTag(session, reference.title)
      : `(A referenced session could not be read: ${reference.title || reference.id}.)`;
  }
  result += text.slice(position);
  return result;
}

/** The minimal SessionManager surface the send-time resolver needs: the tag
 *  carries the session's name, its folder and its file, never its messages. */
export interface SessionManagerLike {
  getSessionName(): string | undefined;
  getHeader(): { cwd?: string; timestamp?: string } | null | undefined;
}

/** What the send-time resolver reads besides the reference itself. Injected so
 *  this module stays free of node imports: lib/session-reference-block.ts (and
 *  so the chat) imports its tag name. */
export interface SessionReferenceSendDeps {
  openSessionManager: (filePath: string, options?: { mutable?: boolean }) => SessionManagerLike;
  resolveSessionPath: (id: string) => Promise<string | null>;
  /** The session file's last change, ISO, for the block's tooltip; unknown is fine. */
  modifiedAt?: (filePath: string) => Promise<string | undefined>;
}

/** The send-time resolver for pi-web: name the referenced session file from
 *  disk — its own name, its folder, its last change — without reading a single
 *  message out of it. Never starts a wrapper; a file that vanished answers
 *  null. */
export async function resolveSessionReferenceForSend(
  id: string,
  deps: SessionReferenceSendDeps,
): Promise<ReferenceSession | null> {
  const filePath = await deps.resolveSessionPath(id);
  if (!filePath) return null;
  const sm = deps.openSessionManager(filePath);
  const header = sm.getHeader?.();
  let modified: string | undefined;
  try {
    modified = await deps.modifiedAt?.(filePath);
  } catch {
    modified = undefined;
  }
  return {
    id,
    path: filePath,
    title: sm.getSessionName() ?? undefined,
    cwd: header?.cwd || undefined,
    modified,
  };
}