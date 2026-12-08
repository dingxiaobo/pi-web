// Reading a sent message's `<session-reference>` tags back: the server writes
// one into the text for every # reference (lib/session-reference.ts), so a
// message that mentioned other sessions carries the tag naming each of them.
// The chat shows it as one line — its title, a link to that session — and never
// as the raw syntax.
//
// Two shapes read back: the self-closing tag the server writes now
// (`<session-reference … />`, no body) and the block an older message carries
// (`<session-reference …>` … `</session-reference>`, the referenced session's
// transcript). A block's body is plain text, so the whole message stays one
// string on disk and a nested block (a quoted message that quoted another
// session) reads back as body text inside the outer one.

import { SESSION_REFERENCE_TAG } from "./session-reference";

export interface SessionReferenceView {
  kind: "reference";
  title: string;
  id: string;
  /** The referenced session file, as the block recorded it. */
  path: string;
  /** Its project folder, as the block recorded it; empty when it recorded none. */
  cwd: string;
  /** When the session file last changed, ISO; empty when the block recorded none. */
  modified: string;
  /** Messages on the referenced branch; null when the tag records no count
   *  (every tag the server writes now: it no longer quotes the branch). */
  messages: number | null;
  /** Messages the transcript left out of its middle; 0 when it kept them all. */
  omitted: number;
  /** What the model read, for a block that quoted a transcript; empty for the
   *  self-closing tag, which carries no body. */
  body: string;
  /** The tag as stored, for a copy that keeps the message whole. */
  raw: string;
}

export interface MessageTextSegment {
  kind: "text";
  text: string;
}

export type MessageSegment = MessageTextSegment | SessionReferenceView;

// Only a tag carrying attributes counts: the server always writes `title`, `id`
// and `path` (lib/session-reference.ts), while a conversation *about* this
// feature writes the bare name in prose. Reading a bare `<session-reference>`
// as an opening tag would swallow the message.
const ATTRIBUTES = String.raw`(?:\s+[a-zA-Z-]+="[^"]*")+`;
// `/` before `>`: the self-closing tag the server writes now.
const OPEN_TAG_RE = () => new RegExp(`<${SESSION_REFERENCE_TAG}${ATTRIBUTES}\\s*(/?)>`, "g");
const ANY_TAG_RE = () => new RegExp(`<${SESSION_REFERENCE_TAG}${ATTRIBUTES}\\s*(/?)>|</${SESSION_REFERENCE_TAG}>`, "g");

function unescapeAttribute(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

function attributesOf(source: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const match of source.matchAll(/([a-zA-Z-]+)="([^"]*)"/g)) {
    attributes.set(match[1], unescapeAttribute(match[2]));
  }
  return attributes;
}

/** The index of the `</session-reference>` that closes the block opened before
 *  `from`, counting the blocks nested inside it. A self-closing tag opens
 *  nothing, so it never changes the depth. The fallback covers a body that
 *  carries a complete block written by hand but no closing tag of its own
 *  (a conversation about this feature); -1 when no tag closes it. */
function closingTagIndex(text: string, from: number): number {
  const tags = ANY_TAG_RE();
  tags.lastIndex = from;
  let depth = 1;
  let firstClose = -1;
  for (let match = tags.exec(text); match; match = tags.exec(text)) {
    if (match[0].startsWith("</")) {
      if (firstClose === -1) firstClose = match.index;
      depth -= 1;
      if (depth === 0) return match.index;
    } else if (match[1] !== "/") {
      depth += 1;
    }
  }
  return firstClose;
}

/** A message's text as a label reads it (a session's first message in the
 *  sidebar, the # picker, a chip's title): each referenced session as `#title`,
 *  not its tag. A message that quoted other sessions holds their transcripts,
 *  tags included, which would otherwise make up the label. */
export function sessionReferencesAsMentions(text: string): string {
  if (!text.includes(`<${SESSION_REFERENCE_TAG} `)) return text;
  const segments = splitSessionReferences(text);
  if (!segments.some((segment) => segment.kind === "reference")) return text;
  return segments
    .map((segment) => segment.kind === "text"
      ? segment.text
      : `#${segment.title.trim() || segment.id.slice(0, 8)}`)
    .join("\n\n");
}

/** Split a message's text at its reference tags: what the user typed around
 *  them, and one segment per reference, in order. A self-closing tag is a
 *  reference with no body; an opening tag is a reference whose body runs to its
 *  closing tag. An unclosed tag is left as text, so a message that only
 *  mentions the syntax never loses its tail. */
export function splitSessionReferences(text: string): MessageSegment[] {
  const segments: MessageSegment[] = [];
  const pushText = (value: string) => {
    const trimmed = value.replace(/^\n+/, "").replace(/\s+$/, "");
    if (trimmed) segments.push({ kind: "text", text: trimmed });
  };
  const openTags = OPEN_TAG_RE();
  let cursor = 0;
  for (let open = openTags.exec(text); open; open = openTags.exec(text)) {
    if (open.index < cursor) continue;
    const attributes = attributesOf(open[0]);
    const count = Number.parseInt(attributes.get("messages") ?? "", 10);
    const omitted = Number.parseInt(attributes.get("omitted") ?? "", 10);
    if (open[1] === "/") {
      pushText(text.slice(cursor, open.index));
      segments.push({
        kind: "reference",
        title: attributes.get("title") ?? "",
        id: attributes.get("id") ?? "",
        path: attributes.get("path") ?? "",
        cwd: attributes.get("cwd") ?? "",
        modified: attributes.get("modified") ?? "",
        messages: Number.isFinite(count) ? count : null,
        omitted: Number.isFinite(omitted) && omitted > 0 ? omitted : 0,
        body: "",
        raw: open[0],
      });
      cursor = open.index + open[0].length;
      continue;
    }
    const bodyStart = open.index + open[0].length;
    const closeAt = closingTagIndex(text, bodyStart);
    if (closeAt === -1) break;
    pushText(text.slice(cursor, open.index));
    segments.push({
      kind: "reference",
      title: attributes.get("title") ?? "",
      id: attributes.get("id") ?? "",
      path: attributes.get("path") ?? "",
      cwd: attributes.get("cwd") ?? "",
      modified: attributes.get("modified") ?? "",
      messages: Number.isFinite(count) ? count : null,
      omitted: Number.isFinite(omitted) && omitted > 0 ? omitted : 0,
      body: text.slice(bodyStart, closeAt).replace(/^\n+/, "").replace(/\n+$/, ""),
      raw: text.slice(open.index, closeAt + `</${SESSION_REFERENCE_TAG}>`.length),
    });
    cursor = closeAt + `</${SESSION_REFERENCE_TAG}>`.length;
    openTags.lastIndex = cursor;
  }
  pushText(text.slice(cursor));
  return segments;
}