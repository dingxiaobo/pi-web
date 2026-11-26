/**
 * Follow-up suggestions (Settings › General › Chat, off by default): after a
 * finished turn, one small model call guesses what the user would type next,
 * and the empty composer shows it as its placeholder. A suggestion the user
 * sends is their own message — nothing here runs ahead of them.
 *
 * The request is the same shape as a session title's (`lib/session-title.ts`):
 * a short system prompt, one user turn of plain text, no tools, a fresh
 * session id, `cacheRetention: "none"`. It is asked once per finished turn, so
 * it must stay cheap: the transcript is capped hard, the reply is capped, and
 * the caller skips it while nobody is looking at the page.
 *
 * Its output is model text headed for the composer, so `filterSuggestion()` is
 * the only thing standing between a reply and an input box: anything with
 * escapes, meta commentary, error echoes, AI framing or more than one sentence
 * is thrown away rather than shown.
 */

import { randomUUID } from "node:crypto";
import type { Agent, AgentMessage } from "@earendil-works/pi-agent-core";
import { normalizeContext, type Api, type Context, type Model, type SimpleStreamOptions } from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { stripAnsi } from "./ansi";

const SUGGESTION_TIMEOUT_MS = 45_000;
/** One short line: the composer shows it in a box that is one row tall while empty. */
const SUGGESTION_MAX_TOKENS = 200;
/** Characters shown at most; the composer cuts what does not fit anyway. */
export const SUGGESTION_MAX_LENGTH = 160;
/** Below this many finished replies a session has no rhythm to guess from. */
export const MIN_ASSISTANT_TURNS = 2;

// Transcript caps, in characters. The last user turn and the last reply carry
// the intent; a couple more turns give the rhythm; tool calls say nothing.
const LAST_USER_CHARS = 1200;
const LAST_REPLY_CHARS = 1800;
const EARLIER_TURN_CHARS = 400;
const TRANSCRIPT_CHARS = 4000;

const SUGGESTION_SYSTEM_PROMPT =
  "You predict what a developer will type next in a chat with a coding agent. Reply with that text only.";

const SUGGESTION_PROMPT = `Write the message the user is most likely to send next, as they would type it.

Requirements:
- One short sentence, at most about 20 words. No greeting, no preamble.
- Match the language the user writes in.
- Make it a concrete next step for this conversation: a follow-up question, a refinement, or the next task.
- Never address the assistant, never mention that you are predicting anything, never explain.
- If there is no sensible next step, reply with exactly: none`;

export interface SuggestionRequest {
  model: Model<Api>;
  context: Context;
  options: SimpleStreamOptions;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (typeof block !== "object" || block === null) continue;
    if ((block as { type?: unknown }).type !== "text") continue;
    const text = (block as { text?: unknown }).text;
    if (typeof text === "string") parts.push(text);
  }
  return parts.join("\n").trim();
}

function clip(text: string, max: number): string {
  const characters = Array.from(text);
  return characters.length <= max ? text : `${characters.slice(0, max).join("")}…`;
}

/**
 * The plain text the suggestion model reads: the turn rhythm, oldest first,
 * bounded to `TRANSCRIPT_CHARS` from the end. A title keeps both ends of a
 * session; a suggestion only needs where the conversation is now, so the head
 * is what gets dropped first.
 */
export function buildSuggestionTranscript(messages: readonly AgentMessage[]): string {
  const lines: string[] = [];
  let lastAssistant = -1;
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    if ((message as { role?: string }).role === "assistant" && textOf((message as { content?: unknown }).content)) {
      lastAssistant = index;
      break;
    }
  }

  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index];
    const role = (message as { role?: string }).role;
    if (role !== "user" && role !== "assistant") continue;
    const text = textOf((message as { content?: unknown }).content);
    if (!text) continue;
    const isLastReply = index === lastAssistant;
    const isLastUser = role === "user" && !messages.slice(index + 1).some((item) => (item as { role?: string }).role === "user");
    const cap = isLastReply ? LAST_REPLY_CHARS : isLastUser ? LAST_USER_CHARS : EARLIER_TURN_CHARS;
    lines.unshift(`${role === "user" ? "User" : "Assistant"}: ${clip(text, cap)}`);
    if (lines.join("\n\n").length >= TRANSCRIPT_CHARS) break;
  }
  const joined = lines.join("\n\n");
  return joined.length <= TRANSCRIPT_CHARS ? joined : joined.slice(joined.length - TRANSCRIPT_CHARS);
}

/** How many finished replies the transcript holds; the caller's gate uses it. */
export function countAssistantTurns(messages: readonly AgentMessage[]): number {
  let turns = 0;
  for (const message of messages) {
    const role = (message as { role?: string }).role;
    if (role !== "assistant") continue;
    if (!textOf((message as { content?: unknown }).content)) continue;
    turns += 1;
  }
  return turns;
}

/**
 * One-shot request options. Thinking is off where the provider can say so: a
 * suggestion is a guess, not a reasoning task, and Gemini rejects "minimal"
 * (the same rule as a session title's).
 */
export function buildSuggestionRequest(source: Agent, transcript: string): SuggestionRequest {
  const model = source.state.model as unknown as Model<Api>;
  return {
    model,
    context: {
      systemPrompt: SUGGESTION_SYSTEM_PROMPT,
      messages: [{
        role: "user",
        content: [{ type: "text", text: `${transcript}\n\n${SUGGESTION_PROMPT}` }],
        timestamp: Date.now(),
      }],
    },
    options: {
      maxTokens: SUGGESTION_MAX_TOKENS,
      cacheRetention: "none",
      sessionId: randomUUID(),
    } as SimpleStreamOptions,
  };
}

/**
 * Why a reply is not worth showing, or null when it is. The composer renders
 * this text as-is, so the cheap cases are rejected rather than repaired: a
 * reply that reads like a note to the user, an error, or more than a sentence
 * is not the user's next message.
 */
export function filterSuggestion(raw: string): string | null {
  // Escapes first: a carriage return would otherwise hide everything after it.
  const text = stripAnsi(raw).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length > SUGGESTION_MAX_LENGTH) return null;
  if (!/[\p{L}\p{N}]/u.test(text)) return null;

  const lower = text.toLowerCase();
  // "none", and the ways a model says there is nothing to say.
  if (/^(none|nothing|n\/a|no suggestion)\.?$/i.test(text)) return null;
  if (/\b(no (?:sensible|obvious|clear) (?:next step|suggestion)|nothing (?:more|else) to (?:say|suggest))\b/i.test(lower)) return null;
  // Error echoes and tool noise.
  if (/^(?:api )?error\b|^http \d|^failed\b|^\{"|\b(?:rate limit|timeout|timed out)\b/i.test(text)) return null;
  // Meta commentary, what a model says about the task instead of doing it.
  if (/^[[(（【].*[\]）)】]$/.test(text)) return null;
  if (/\b(?:as an ai|i (?:cannot|can't|am unable)|i (?:will|'ll) (?:now|go ahead)|let me know)\b/i.test(lower)) return null;
  if (/^(?:suggestion|follow[- ]?up)\s*[:：]/i.test(text)) return null;
  // A user's message is one sentence; a second one means the model explained.
  const sentences = text.split(/(?<=[.!?。！？])\s+/).filter(Boolean);
  if (sentences.length > 1) return null;
  return text;
}

/**
 * Ask the session's own model for a suggestion. Null when there is nothing to
 * show: no usable text, a failed or aborted request, or a reply the filter
 * throws away. Never throws — a suggestion is an extra, and its failure must
 * not reach the chat.
 */
export async function generateFollowupSuggestion(source: AgentSession): Promise<string | null> {
  const agent = source.agent as unknown as Agent;
  const messages = [...agent.state.messages];
  if (countAssistantTurns(messages) < MIN_ASSISTANT_TURNS) return null;

  const transcript = buildSuggestionTranscript(messages);
  if (!transcript.trim()) return null;

  const { model, context, options } = buildSuggestionRequest(agent, transcript);
  const apiKey = await agent.getApiKey?.(model.provider);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SUGGESTION_TIMEOUT_MS);
  try {
    const stream = await agent.streamFunction(
      model,
      normalizeContext(context),
      { ...options, signal: controller.signal, ...(apiKey ? { apiKey } : {}) },
    );
    const result = await stream.result();
    if (result.stopReason === "error" || result.stopReason === "aborted") return null;
    const text = result.content
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n");
    return filterSuggestion(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
