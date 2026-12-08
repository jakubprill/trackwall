import { existsSync } from "node:fs";
import { join } from "node:path";
import { type ParkedKind, type ParkedSession, parkedTitleOf, type Session } from "@trackwall/protocol";
import { conversationsDir } from "../../infra/copilot-home.ts";
import { DomainError } from "../../infra/errors.ts";
import type { AgentSession } from "./agent-session.ts";
import type { ListedSessions } from "./listed-sessions.ts";
import type { ParkedEntry, ParkedSessions } from "./parked-sessions.ts";
import type { ResumableSession } from "./resumable-sessions.ts";

/**
 * Parking a session and going back to it (ADR-310, §4.4): Park and the user's close put a repo or free session with a
 * conversation into `parked-sessions.json` before it leaves the list, and Resume starts it again from there under its
 * id with `--resume`, the way the next daemon resumes the sessions that ran (ADR-95). Nothing here starts a session by
 * itself; only the user's Resume does.
 */

export interface SessionParkingDeps {
  sessions: ListedSessions;
  file: ParkedSessions;
  /** A restart is stopping and starting the session again (ADR-119). */
  restarting: (id: string) => boolean;
  /** Stops the session's process group, confirmed dead (§1.3). */
  stop: (id: string) => Promise<void>;
  /** Takes the ended session off the list, as the user's close does. */
  close: (id: string) => void;
  /** Starts the session again with its conversation, as a daemon restart does (ADR-95). */
  resume: (start: ResumableSession) => Promise<Session>;
  /** The branch checked out in the repo; `null` on a detached HEAD or when git cannot tell. */
  branch: (repo: string) => Promise<string | null>;
  /** Copilot CLI's home, where it keeps the conversations. */
  copilotHome: () => Promise<string>;
  now: () => Date;
  log: (msg: string) => void;
}

export class SessionParking {
  readonly #deps: SessionParkingDeps;
  /** Copilot CLI's home once read; until then every conversation counts as kept. */
  #copilotHome: string | undefined;
  /** The entries a Resume is starting, so a second Resume of one does not start it twice. */
  readonly #resuming = new Set<string>();
  /** Sessions resumed onto another branch than they were parked on, whose agent has not been told yet (ADR-311). */
  readonly #branchMoved = new Set<string>();

  constructor(deps: SessionParkingDeps) {
    this.#deps = deps;
    void this.#readCopilotHome().catch((err: unknown) => deps.log(`reading Copilot CLI's home: ${String(err)}`));
  }

  /** The parked sessions and the sessions closed recently, newest first. */
  list(): ParkedSession[] {
    return this.#deps.file.list().map((entry) => this.#view(entry));
  }

  /**
   * Parks a repo or free session: its entry is written first, so a failed write leaves the session as it was; then the
   * session stops, if it runs, and leaves the list. A failed stop takes the entry back.
   */
  async park(id: string, title: string, handoff: string): Promise<ParkedSession> {
    const session = this.#deps.sessions.get(id);
    const refused = this.#notParkable(session);
    if (refused !== undefined) throw new DomainError("bad_request", refused);
    const entry = await this.#entry(session, "parked", title, handoff || null);
    this.#deps.file.put(entry);
    try {
      await this.#deps.stop(id);
      this.#deps.close(id);
    } catch (err) {
      this.#deps.file.remove(id);
      throw err;
    }
    return this.#view(entry);
  }

  /**
   * The user's close: a repo or free session with a conversation is kept as closed recently, so the close is not the end
   * of its work; the supervisor, a task's session and one without a conversation just leave the list. The close itself
   * goes first, so one the daemon refuses (a running session) keeps no entry; a failed write only goes to the log.
   */
  async close(id: string): Promise<void> {
    const session = this.#deps.sessions.get(id);
    const entry = this.#notParkable(session) === undefined ? await this.#entry(session, "closed", null, null) : undefined;
    this.#deps.close(id);
    if (entry === undefined) return;
    try {
      this.#deps.file.put(entry);
    } catch (err) {
      this.#deps.log(`keeping closed session ${id} to resume: ${String(err)}`);
    }
  }

  /**
   * The user's Resume: the session starts again under its id with its conversation, and its entry goes once it runs. A
   * session already listed, a conversation Copilot CLI no longer keeps and a start that fails (a repo gone from the
   * projects folder) keep the entry.
   */
  async resume(id: string): Promise<Session> {
    const entry = this.#deps.file.get(id);
    if (this.#resuming.has(id) || this.#deps.sessions.has(id))
      throw new DomainError("bad_request", "the session is already on the Sessions list");
    this.#resuming.add(id);
    try {
      if (!existsSync(conversationDir(await this.#readCopilotHome(), entry.start)))
        throw new DomainError("bad_request", "Copilot CLI no longer keeps this session's conversation; only its handoff is left");
      // Before the start, which asks the resumed agent to read what waits for it.
      if (await this.#branchMovedSince(entry)) this.#branchMoved.add(id);
      const started = await this.#deps.resume(entry.start);
      this.#deps.file.remove(id);
      return started;
    } catch (err) {
      this.#branchMoved.delete(id);
      throw err;
    } finally {
      this.#resuming.delete(id);
    }
  }

  /**
   * The user's "Ask the agent" in Park (ADR-311): the running session's agent is asked to write the handoff, now or once
   * it waits for input, and the session's draft says so until it does.
   */
  askHandoff(id: string): AgentSession {
    const session = this.#deps.sessions.get(id);
    const refused = this.#notParkable(session) ?? (this.#deps.sessions.isRunning(session) ? undefined : "the session has ended");
    if (refused !== undefined) throw new DomainError("bad_request", refused);
    session.handoffDraft.ask(this.#deps.now());
    session.askToRead();
    return session;
  }

  /** The handoff the agent of session `caller` wrote (`write_park_handoff`), as a draft in its Park form. */
  writeParkHandoff(caller: string | null, handoff: string): void {
    const session = caller === null ? undefined : this.#deps.sessions.find(caller);
    if (session === undefined || !this.#deps.sessions.isRunning(session))
      throw new DomainError("bad_request", "only a running session in Trackwall writes a handoff; give it to the user in your answer");
    const refused = this.#notParkable(session);
    if (refused !== undefined) throw new DomainError("bad_request", refused);
    session.handoffDraft.write(handoff, this.#deps.now());
  }

  /** What waits for the session's agent from parking: the handoff the user asked for, and a branch that moved. */
  unread(id: string): { parkHandoff: boolean; parkedBranchMoved: boolean } {
    return { parkHandoff: this.#deps.sessions.find(id)?.handoffDraft.asked === true, parkedBranchMoved: this.#branchMoved.has(id) };
  }

  /** The daemon's prompt went to the session's agent: the moved branch is told (the handoff waits for its tool). */
  promptSent(id: string): void {
    this.#branchMoved.delete(id);
  }

  /** Removes the entry; Copilot CLI keeps the conversation as before. */
  remove(id: string): ParkedSession[] {
    if (!this.#deps.file.remove(id)) throw new DomainError("not_found", `no parked session ${id}`);
    return this.list();
  }

  /** Why the session is not parked or kept when closed; nothing for a repo or free session with a conversation. */
  #notParkable(session: AgentSession): string | undefined {
    if (session.supervisor) return "the supervisor goes on with Resume in its panel; it is not parked";
    if (session.task !== null) return "a task stays on the list; pause it instead";
    if (!session.hasConversation) return "the session has no conversation yet, so there is nothing to come back to";
    if (this.#deps.restarting(session.id)) return "the session is restarting";
    return undefined;
  }

  /**
   * The session as Resume starts it again. It asks for approvals: one without them gave up its checkpoint and the
   * guard of its repo when it left the list (ADR-308), and a later Resume must not run without either.
   */
  async #entry(session: AgentSession, kind: ParkedKind, title: string | null, handoff: string | null): Promise<ParkedEntry> {
    const start: ResumableSession = {
      ...this.#deps.sessions.resumable(session),
      approvals: "ask",
      checkpoint: null,
      runSettings: null,
    };
    const branch = session.repo === null ? null : await this.#deps.branch(session.repo).catch(() => null);
    const shown =
      title ?? parkedTitleOf({ repo: session.repo, supervisor: session.supervisor, windowTitle: session.view()?.windowTitle ?? null });
    return { kind, title: shown, handoff, at: this.#deps.now().toISOString(), branch, start };
  }

  /** Whether the repo has another branch checked out than when the session left the list; unknown counts as not. */
  async #branchMovedSince({ branch, start }: ParkedEntry): Promise<boolean> {
    if (start.repo === null) return false;
    const now = await this.#deps.branch(start.repo).catch(() => undefined);
    return now !== undefined && now !== branch;
  }

  #view({ kind, title, handoff, at, branch, start }: ParkedEntry): ParkedSession {
    const { session, repo, view, model } = start;
    const conversationKept = this.#copilotHome === undefined || existsSync(conversationDir(this.#copilotHome, start));
    return { session, kind, repo, title, handoff, at, branch, view, model, conversationKept };
  }

  async #readCopilotHome(): Promise<string> {
    this.#copilotHome = await this.#deps.copilotHome();
    return this.#copilotHome;
  }
}

/** The folder in which Copilot CLI keeps the session's conversation, under the conversation's id. */
function conversationDir(copilotHome: string, { session, conversation }: ResumableSession): string {
  return join(conversationsDir(copilotHome), conversation ?? session);
}
