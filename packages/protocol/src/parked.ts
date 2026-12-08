import { z } from "zod";
import { Session, SessionId } from "./agents.ts";
import { apiEndpoints } from "./api.ts";
import { SessionView } from "./conversation.ts";
import { cutText } from "./cut-text.ts";
import { PARKED_HANDOFF_MAX } from "./handoff-draft.ts";
import { sessionPlace } from "./session-label.ts";
import { singleLine } from "./single-line.ts";
import { RepoId } from "./workspace.ts";

/**
 * Parked sessions (ADR-310): a repo or free session the user put away from the Sessions list to come back to later. Its
 * entry keeps what a start with its conversation needs, so Resume goes on where the agent stopped, but no daemon start
 * resumes it by itself, unlike the sessions that ran when the daemon stopped (ADR-95). A session the user closed with
 * its conversation is kept the same way for a while as "closed recently", so a close is not the end of the work.
 */

/** `parked` by the user's Park, with a name and a handoff; `closed` by the user's close, kept for `CLOSED_RECENTLY_DAYS`. */
export const ParkedKind = z.enum(["parked", "closed"]);
export type ParkedKind = z.infer<typeof ParkedKind>;

/** How long a session the user closed stays to be resumed, and how many such sessions stay at most, newest kept. */
export const CLOSED_RECENTLY_DAYS = 7;
export const CLOSED_RECENTLY_MAX = 20;

export const PARKED_TITLE_MAX = 120;

/** The name in the Parked list: one line, as a session's name shows. */
export const ParkedTitle = singleLine(z.string().trim().min(1).max(PARKED_TITLE_MAX), "the name");

export const ParkedSession = z.object({
  /** The session's id, under which Copilot CLI keeps its conversation and Resume lists it again. */
  session: SessionId,
  kind: ParkedKind,
  /** The repo the session worked in; `null` for a free session in the projects folder (ADR-100). */
  repo: RepoId.nullable(),
  title: z.string(),
  /** What the session found and what comes next; `null` for a closed session, which nobody described. */
  handoff: z.string().nullable(),
  /** ISO 8601: when the user parked or closed it. */
  at: z.iso.datetime(),
  /** The branch the repo had checked out then; `null` in the projects folder or on a detached HEAD. */
  branch: z.string().nullable(),
  view: SessionView,
  /** The model the session ran on, which Resume keeps; `null` for Copilot CLI's default. */
  model: z.string().nullable(),
  /** Copilot CLI still keeps the conversation; without it there is nothing to resume, only the handoff to read. */
  conversationKept: z.boolean(),
});
export type ParkedSession = z.infer<typeof ParkedSession>;

const endpoint = apiEndpoints("parked");
const ParkedRequest = z.object({ session: SessionId }).strict();

export const parkedApi = {
  /** The parked sessions and the sessions closed recently, newest first. */
  list: endpoint("list", z.object({}).strict(), z.array(ParkedSession)),
  /**
   * Parks a repo or free session that has a conversation: the daemon stops it if it runs, keeps its entry and takes it
   * off the Sessions list. The supervisor and a task's session are `bad_request`; so is a session without a conversation,
   * which has nothing to go on with.
   */
  park: endpoint(
    "park",
    ParkedRequest.extend({ title: ParkedTitle, handoff: z.string().trim().max(PARKED_HANDOFF_MAX).default("") }).strict(),
    ParkedSession,
  ),
  /**
   * Starts the session again under its id with its conversation, in its place, view and model, and takes its entry off
   * the list once it runs. A repo no longer in the projects folder or a conversation Copilot CLI no longer keeps is
   * `bad_request`, and the entry stays for the user to read or remove.
   */
  resume: endpoint("resume", ParkedRequest, Session),
  /**
   * Asks the running session's agent to write the handoff for Park (ADR-311): the session's `handoffDraft` is `asked`
   * until the agent calls `write_park_handoff`, then holds its text. Refused like Park for a session that is not parked, and
   * for one that is not running.
   */
  askHandoff: endpoint("ask-handoff", ParkedRequest, Session),
  /** Removes the entry; Copilot CLI keeps the conversation as before. */
  remove: endpoint("remove", ParkedRequest, z.array(ParkedSession)),
};

/**
 * Copilot CLI's own name in its window title: the whole title before the first prompt, then after the prompt as
 * "{prompt} - GitHub Copilot" (the reference its contract tests keep, ADR-67). It says nothing about the work.
 */
const COPILOT_TITLE = "GitHub Copilot";
const COPILOT_TITLE_SUFFIX = ` - ${COPILOT_TITLE}`;

/**
 * The name of a session in the Parked list unless the user gives one: what the agent works on, from its window title, or
 * where it works. Park suggests it, and a close keeps the session under it.
 */
export function parkedTitleOf(session: Pick<Session, "repo" | "supervisor" | "windowTitle">): string {
  const title = session.windowTitle?.replace(/\p{Cc}+/gu, " ").trim();
  const work = title?.endsWith(COPILOT_TITLE_SUFFIX) ? title.slice(0, -COPILOT_TITLE_SUFFIX.length).trim() : title;
  const named = work !== undefined && work !== "" && work !== COPILOT_TITLE;
  return cutText(named ? work : sessionPlace(session), PARKED_TITLE_MAX);
}
