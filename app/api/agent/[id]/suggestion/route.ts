import { NextResponse } from "next/server";
import { generateFollowupSuggestion } from "@/lib/followup-suggestion";
import { getRpcSession } from "@/lib/rpc-manager";
import { resolveSessionPath } from "@/lib/session-reader";

/**
 * What the user is likely to type next, for the empty composer (Settings ›
 * General › Chat › Follow-up suggestions). The browser asks after a finished
 * turn, so a page nobody is looking at asks nothing.
 *
 * Only a session the server already holds is answered: starting a wrapper just
 * to guess would import every extension, and the guess is an extra. 404 then
 * says "nothing to suggest", which the client shows as no suggestion at all.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  const wrapper = getRpcSession(id);
  if (!wrapper?.isAlive()) {
    // The session may exist without a wrapper; that is simply not our case.
    return NextResponse.json({ suggestion: null }, { status: 404 });
  }
  if (wrapper.isRunning()) {
    // A new run started before this request landed: its own end asks again.
    return NextResponse.json({ suggestion: null }, { status: 409 });
  }
  if (!(await resolveSessionPath(id))) {
    return NextResponse.json({ suggestion: null }, { status: 404 });
  }

  try {
    const suggestion = await generateFollowupSuggestion(wrapper.inner as never);
    return NextResponse.json({ suggestion });
  } catch {
    // Never a 500: a suggestion is an extra, and the composer shows none.
    return NextResponse.json({ suggestion: null });
  }
}
