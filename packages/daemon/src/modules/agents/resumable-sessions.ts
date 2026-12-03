import { RepoId, SessionCheckpoint, SessionView, TaskApprovals, TaskId, TaskModel } from "@trackwall/protocol";
import { z } from "zod";
import { FollowedStateFile, stateFormat } from "../../infra/state-file.ts";
import { ConversationId } from "./acp-messages.ts";

/**
 * The sessions that run, kept in a file of the state directory so that the next daemon resumes them (ADR-95, §4.4):
 * sessions live in daemon memory and end with it, but Copilot CLI keeps each conversation under its session id, so a
 * new session with `--resume=<id>` goes on with it. The file follows the running sessions while the daemon works, and
 * stops following them once the daemon stops, so the sessions its stop ends stay in it; after a crash it holds those
 * of the last check.
 */

/** One session to resume: the supervisor or a free session (`repo: null`), a repo session in a repo root, or a task's session. */
export const ResumableSession = z.preprocess(
  // A file of a Trackwall before free sessions (ADR-100) has no `supervisor`: a session without a repo there was the supervisor.
  (row) => (isRecord(row) && !("supervisor" in row) ? { ...row, supervisor: row.repo === null && row.task === null } : row),
  z
    .object({
      /** The Trackwall session id, which every session but a task's also passes to Copilot CLI as its session id. */
      session: z.uuid(),
      repo: RepoId.nullable(),
      /** The supervisor, in the projects folder; without a repo and not the supervisor, a free session (ADR-100). */
      supervisor: z.boolean(),
      task: TaskId.nullable(),
      /** Copilot CLI keeps a conversation under the id (the session had a prompt): it resumes it, otherwise starts anew. */
      hasConversation: z.boolean(),
      /** The terminal or the conversation view (ADR-107); a file of a Trackwall before it has only terminals. */
      view: SessionView.default("terminal"),
      /**
       * Copilot CLI's id of the conversation when it is not the session id: one started in the conversation view, where
       * Copilot CLI picks the id itself (ADR-107), or a task's, under the task's id (ADR-225), which the next daemon does
       * not read, since a task's session resumes as its task.
       */
      conversation: ConversationId.optional(),
      /** A repo or free session's model (ADR-175); a task's is the task's. A file of a Trackwall before it has none. */
      model: TaskModel.nullable().default(null),
      /** A repo session's Java navigation (ADR-175); a task's is the task's. */
      javaNavigation: z.boolean().default(false),
      /** A repo session's approvals mode (ADR-308); a task's is the task's. A file of a Trackwall before it has only `ask`. */
      approvals: TaskApprovals.default("ask"),
      /** The checkpoint of the repo's working copy a repo session without approvals took before its first start (ADR-308). */
      checkpoint: SessionCheckpoint.nullable().default(null),
      /**
       * A sandboxed repo session's run settings of its repo at its first start (ADR-308, as a sandboxed task's in
       * `tasks.json`, ADR-181 addendum): git in the repo runs only while they match, so a hook or a filter the agent
       * wrote into `.git` never runs outside the sandbox, a restore of the checkpoint included.
       */
      runSettings: z
        .object({
          digest: z.string().regex(/^[0-9a-f]{64}$/),
          snapshot: z.record(z.string().max(4096), z.string().regex(/^[0-9a-f]{64}$/)).nullable(),
        })
        .nullable()
        .default(null),
    })
    .refine((s) => !s.supervisor || (s.repo === null && s.task === null), "the supervisor has no repo and no task")
    // A hand edit must not start jdtls where no start could have (ADR-175): Java navigation needs a repo's build.
    .refine((s) => !s.javaNavigation || (s.repo !== null && !s.supervisor), "Java navigation needs a session in a repo")
    // Nor start without approvals where nothing took a checkpoint (ADR-308).
    .refine(
      (s) => s.approvals === "ask" || (s.repo !== null && s.task === null && s.checkpoint !== null),
      "no approvals needs a repo session with a checkpoint",
    )
    .refine((s) => s.runSettings === null || s.approvals === "auto", "only a repo session without approvals keeps run settings"),
);
export type ResumableSession = z.infer<typeof ResumableSession>;

/**
 * What a repo or free session (a session the user starts without a task) started with that each of its starts repeats,
 * the first, a restart and a daemon restart (ADR-175): its model and, in a repo, Java navigation, and its approvals mode
 * with the checkpoint and the run settings taken for it (ADR-308). A task's sessions take them from the task, the supervisor has none.
 */
export type SessionStartOptions = Pick<ResumableSession, "model" | "javaNavigation" | "approvals" | "checkpoint" | "runSettings">;
export const PLAIN_START: SessionStartOptions = {
  model: null,
  javaNavigation: false,
  approvals: "ask",
  checkpoint: null,
  runSettings: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** What a resumed session is, for the log: its task, its repo, the supervisor or a free session. */
export function resumablePlace({ repo, supervisor, task }: ResumableSession): string {
  if (task !== null) return `task ${task}`;
  return repo ?? (supervisor ? "supervisor" : "free session");
}

/** A start of Copilot CLI in a terminal under a session's id: its arguments, and whether they carry its first message or resume its conversation. */
interface ResumeLaunch {
  id: string;
  args: readonly string[];
  promptOnStart: boolean;
  hasConversation: boolean;
  /** Copilot CLI's id of the conversation: the session id, unless it was started in the conversation view (ADR-107). */
  conversation: string;
}

/** A start of Copilot CLI in the conversation view (ADR-107): the conversation it loads, or a new one with a first message. */
export interface ConversationLaunch {
  id: string;
  load: string | undefined;
  firstMessage: string | undefined;
}

/** A start under a session's id, in the view it shows in. */
export type SessionLaunch = ({ view: "terminal" } & ResumeLaunch) | ({ view: "conversation" } & ConversationLaunch);

/** What a start that goes on with a session needs to know of it. */
type Resumed = Pick<ResumableSession, "session" | "hasConversation" | "conversation">;

/**
 * A start that goes on with the conversation Copilot CLI keeps under the session's id (ADR-95, ADR-96), or under its own
 * id for one started in the conversation view (ADR-107). It refuses to resume a session that never had a prompt: that
 * one starts anew under the same id.
 */
function resumeLaunch({ session: id, hasConversation, conversation = id }: Resumed): ResumeLaunch {
  const args = [hasConversation ? `--resume=${conversation}` : `--session-id=${id}`];
  return { id, args, promptOnStart: false, hasConversation, conversation: hasConversation ? conversation : id };
}

/** The same in `view`: a terminal resumes with `--resume`, the conversation view loads the conversation (ADR-107). */
export function sessionLaunch(view: SessionView, resumed: Resumed): SessionLaunch {
  if (view === "terminal") return { view, ...resumeLaunch(resumed) };
  const { session: id, hasConversation, conversation = id } = resumed;
  return { view, id, load: hasConversation ? conversation : undefined, firstMessage: undefined };
}

const ResumableSessionsFile = z.object({ sessions: z.array(ResumableSession) });
/** `resumable-sessions.json` (ADR-95, ADR-223). */
export const RESUMABLE_SESSIONS_FORMAT = stateFormat(ResumableSessionsFile);

export class ResumableSessions {
  readonly #file: FollowedStateFile<z.infer<typeof ResumableSessionsFile>>;

  constructor(path: string, log: (msg: string) => void) {
    this.#file = new FollowedStateFile(path, RESUMABLE_SESSIONS_FORMAT, {
      broken: (problem, aside) => log(`${path}: ${problem}; file moved to ${aside}, no session is resumed`),
      log,
    });
  }

  /** The sessions the previous daemon left; a missing file means none, a broken one is moved aside and gives none. */
  read(): ResumableSession[] {
    return this.#file.read()?.sessions ?? [];
  }

  /** The sessions that run now; nothing once the daemon stops (`stopFollowing`). */
  follow(sessions: readonly ResumableSession[]): void {
    this.#file.follow({ sessions: [...sessions] });
  }

  /** The daemon stops: the sessions it ends now stay in the file for the next daemon. */
  stopFollowing(): void {
    this.#file.stopFollowing();
  }
}
