"use client";

import { useContext } from "react";
import { useI18n } from "@/hooks/useI18n";
import { formatShortRelativeTime } from "@/lib/i18n/format";
import { isPlainActivation, sessionDeepLink } from "@/lib/session-links";
import { OpenSessionContext } from "./open-session-context";
import {
  EXPANDABLE_BOX_STYLE,
  EXPANDABLE_DETAILS_STYLE,
  EXPANDABLE_HEADER_STYLE,
  EXPANDABLE_LABEL_STYLE,
  EXPANDABLE_TITLE_STYLE,
  ExpandableBlock,
} from "./ExpandableBlock";
import type { SessionReferenceView } from "@/lib/session-reference-block";

/** One referenced session inside a sent message (the `#` reference the server
 *  wrote, lib/session-reference.ts): a single line — title, a link to that
 *  session, and for an older message the message count — without the session's
 *  transcript. The server writes the bare tag now, so there is nothing to
 *  expand; a block an older message carries still shows its quoted transcript
 *  inside. The tooltip names the project and when the session last changed. */
export function SessionReferenceBlock({ reference }: { reference: SessionReferenceView }) {
  const { t, locale } = useI18n();
  const openSession = useContext(OpenSessionContext);
  const title = reference.title.trim() || reference.id.slice(0, 8);
  const countLabel = reference.messages === null
    ? ""
    : t("chat.referencedMessages", { count: reference.messages });
  const project = reference.cwd ? reference.cwd.split(/[\\/]/).pop() ?? "" : "";
  const updated = reference.modified
    ? formatShortRelativeTime(reference.modified, locale, new Date())
    : "";
  const tooltip = [project, updated].filter(Boolean).join(" · ") || reference.path || reference.id;

  const link = (
    <a
      href={sessionDeepLink(reference.id)}
      title={tooltip}
      onClick={(event) => {
        // A plain click opens the session here, as its sidebar row does;
        // Ctrl/Cmd-click, middle-click and the rest stay the browser's.
        if (!isPlainActivation(event)) return;
        if (openSession?.(reference.id)) event.preventDefault();
      }}
      style={{ ...EXPANDABLE_TITLE_STYLE, color: "var(--accent)", textDecoration: "none" }}
    >
      {title}
    </a>
  );

  const details = (
    <>
      {countLabel && <span style={EXPANDABLE_DETAILS_STYLE}>{countLabel}</span>}
      {reference.omitted > 0 && (
        <span style={EXPANDABLE_DETAILS_STYLE}>
          {t("chat.referencedOmitted", { count: reference.omitted })}
        </span>
      )}
    </>
  );

  // No body: the line is the whole reference, so nothing expands. The message
  // names the session; the agent reads its file for the conversation.
  if (!reference.body) {
    return (
      <div style={EXPANDABLE_BOX_STYLE}>
        <div style={EXPANDABLE_HEADER_STYLE}>
          <span style={EXPANDABLE_LABEL_STYLE}>{t("chat.referencedSession")}</span>
          {link}
          {details}
        </div>
      </div>
    );
  }

  return (
    <ExpandableBlock label={t("chat.referencedSession")} title={link} details={details}>
      <div style={{ whiteSpace: "pre-wrap" }}>{reference.body}</div>
    </ExpandableBlock>
  );
}