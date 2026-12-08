import { CLOSED_RECENTLY_DAYS, CLOSED_RECENTLY_MAX, PARKED_HANDOFF_MAX, PARKED_TITLE_MAX, ParkedKind } from "@trackwall/protocol";
import { z } from "zod";
import { DomainError } from "../../infra/errors.ts";
import { readStateFile, stateFormat, writeStateFile } from "../../infra/state-file.ts";
import { ResumableSession } from "./resumable-sessions.ts";

/**
 * Parked sessions (ADR-310, §4.4): repo and free sessions the user put away from the Sessions list, each with what a
 * start with its conversation needs (the row a daemon restart resumes from, ADR-95), its name and handoff, and sessions
 * the user closed with a conversation, kept as "closed recently" for `CLOSED_RECENTLY_DAYS`. Kept apart from
 * `resumable-sessions.json`, which the next daemon resumes by itself: a parked session comes back only by the user's
 * Resume. Copilot CLI keeps the conversation itself; this file keeps only the way back to it.
 */

/** `parked-sessions.json` in the state directory. */
export const PARKED_SESSIONS_FILE = "parked-sessions.json";

const DAY_MS = 24 * 60 * 60 * 1000;
/** A git branch name as the entry keeps it, for the user to compare with the repo's branch at Resume. */
const BRANCH_MAX = 255;

export const ParkedEntry = z
  .object({
    kind: ParkedKind,
    title: z.string().max(PARKED_TITLE_MAX),
    handoff: z.string().max(PARKED_HANDOFF_MAX).nullable(),
    /** ISO 8601: when the user parked or closed the session. */
    at: z.iso.datetime(),
    branch: z.string().max(BRANCH_MAX).nullable(),
    /** The session as Resume starts it again. */
    start: ResumableSession,
  })
  // A hand edit must not bring back what Park never keeps: the supervisor and tasks have their own way back (ADR-96,
  // ADR-253), and a session without approvals needs the checkpoint it gave up (ADR-308).
  .refine((e) => e.start.task === null && !e.start.supervisor, "only a repo or free session is parked")
  .refine((e) => e.start.hasConversation, "a parked session has a conversation")
  .refine((e) => e.start.approvals === "ask", "a parked session asks for approvals");
export type ParkedEntry = z.infer<typeof ParkedEntry>;

const ParkedSessionsFile = z.object({ entries: z.array(ParkedEntry) });
/** `parked-sessions.json` (ADR-310, ADR-223). */
export const PARKED_SESSIONS_FORMAT = stateFormat(ParkedSessionsFile);

export class ParkedSessions {
  readonly #path: string;
  readonly #log: (msg: string) => void;
  readonly #now: () => Date;
  /** The entries, newest first, once read. */
  #entries: ParkedEntry[] | undefined;

  constructor(path: string, log: (msg: string) => void, now: () => Date = () => new Date()) {
    this.#path = path;
    this.#log = log;
    this.#now = now;
  }

  /** The entries, newest first, without closed sessions past their time. */
  list(): ParkedEntry[] {
    return this.#kept(this.#read());
  }

  find(session: string): ParkedEntry | undefined {
    return this.list().find((e) => e.start.session === session);
  }

  /** The entry, or `not_found`. */
  get(session: string): ParkedEntry {
    const entry = this.find(session);
    if (entry === undefined) throw new DomainError("not_found", `no parked session ${session}`);
    return entry;
  }

  /** Adds the entry in place of any earlier one of the session; a failed write throws and changes nothing. */
  put(entry: ParkedEntry): void {
    this.#write([entry, ...this.list().filter((e) => e.start.session !== entry.start.session)]);
  }

  /** Removes the session's entry; `false` when there was none. */
  remove(session: string): boolean {
    const entries = this.list();
    const left = entries.filter((e) => e.start.session !== session);
    if (left.length === entries.length) return false;
    this.#write(left);
    return true;
  }

  #read(): ParkedEntry[] {
    this.#entries ??=
      readStateFile(this.#path, PARKED_SESSIONS_FORMAT, (problem, aside) =>
        this.#log(`${this.#path}: ${problem}; file moved to ${aside}, no parked session is listed`),
      )?.entries ?? [];
    return this.#entries;
  }

  #write(entries: readonly ParkedEntry[]): void {
    const kept = this.#kept(entries);
    writeStateFile(this.#path, PARKED_SESSIONS_FORMAT, { entries: kept });
    this.#entries = kept;
  }

  /**
   * Parked sessions stay until the user removes them; closed ones for `CLOSED_RECENTLY_DAYS`, at most
   * `CLOSED_RECENTLY_MAX` of the newest. Newest first.
   */
  #kept(entries: readonly ParkedEntry[]): ParkedEntry[] {
    const since = this.#now().getTime() - CLOSED_RECENTLY_DAYS * DAY_MS;
    let closed = 0;
    return [...entries]
      .sort((a, b) => b.at.localeCompare(a.at))
      .filter((e) => e.kind === "parked" || (Date.parse(e.at) >= since && ++closed <= CLOSED_RECENTLY_MAX));
  }
}
