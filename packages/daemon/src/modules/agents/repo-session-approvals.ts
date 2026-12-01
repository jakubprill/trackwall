import type { SandboxState, SessionCheckpoint } from "@trackwall/protocol";
import { DomainError } from "../../infra/errors.ts";
import { approvalArgs, toolPermissionArgs } from "./copilot-command.ts";
import { SANDBOX_ARG, taskSandbox } from "./copilot-sandbox.ts";
import type { SessionStartOptions } from "./resumable-sessions.ts";

/**
 * A repo session without approvals (ADR-308, §4.4): unlike a task's agent in its own worktree, it works in the user's
 * working copy, so the daemon guards it three ways. Before its first start the working copy goes into a checkpoint
 * (`vcs/checkpoint.ts`), which the user can restore once it has ended; Copilot CLI refuses the git commands that throw
 * work away or send it out, whatever the agent asks; and it runs in Copilot CLI's sandbox where `sandbox.tasks` puts a
 * task without approvals. A free session in the projects folder has no single working copy to checkpoint, so it asks.
 */

/**
 * Git commands that drop changes, move the branch or send work out: Copilot CLI's denials win over `--allow-all-tools`
 * (ADR-66), so they are refused, not asked. A pattern matches the command's start; `git -C <dir> reset` gets past it,
 * which the checkpoint, not this list, answers for (§8).
 */
const REPO_SESSION_DENIED_TOOLS: readonly string[] = [
  "shell(git push)",
  "shell(git reset)",
  "shell(git clean)",
  "shell(git checkout)",
  "shell(git restore)",
  "shell(git switch)",
  "shell(git stash)",
  "shell(git rebase)",
];

/** The checkpoints of a repo session's working copy (`vcs/checkpoint.ts`), under names the session gives them. */
export interface CheckpointVcs {
  takeCheckpoint(dir: string, session: string, name: string): Promise<SessionCheckpoint>;
  /** Restores `commit` after taking the working copy as it is into checkpoint `before`, which it gives back. */
  restoreCheckpoint(dir: string, session: string, commit: string, before: string): Promise<SessionCheckpoint>;
  dropCheckpoints(dir: string, session: string): Promise<void>;
}

export interface RepoSessionGuardsDeps {
  vcs: CheckpointVcs;
  repoPath: (repo: string) => Promise<string>;
  sandboxState: () => Promise<SandboxState>;
  log: (msg: string) => void;
}

/** The name of the checkpoint taken before a session's first start. */
const START_CHECKPOINT = "start";

export class RepoSessionGuards {
  readonly #deps: RepoSessionGuardsDeps;

  constructor(deps: RepoSessionGuardsDeps) {
    this.#deps = deps;
  }

  /**
   * Before the first start of a session in `repo` (`null`: a free session) with `approvals`: the checkpoint of the
   * working copy for one without approvals, `null` for one that asks. It refuses a free session without approvals, and
   * one that should run in the sandbox where it cannot, before the checkpoint; a failed checkpoint refuses the start.
   */
  async firstStart(repo: string | null, session: string, approvals: SessionStartOptions["approvals"]): Promise<SessionCheckpoint | null> {
    if (approvals === "ask") return null;
    if (repo === null) throw new DomainError("bad_request", "a free session always asks for approvals; start it in a repo to run without");
    await this.#sandbox();
    return this.#deps.vcs.takeCheckpoint(await this.#deps.repoPath(repo), session, START_CHECKPOINT);
  }

  /**
   * The arguments every start of the session repeats for its approvals mode, before its own ones: the sandbox as
   * `sandbox.tasks` says now, so that a start where it can no longer run is refused rather than run without it.
   */
  async args(start: SessionStartOptions): Promise<string[]> {
    if (start.approvals === "ask") return [];
    const deny = toolPermissionArgs({ allow: [], deny: [...REPO_SESSION_DENIED_TOOLS] });
    return [...approvalArgs("auto"), ...deny, ...((await this.#sandbox()) ? [SANDBOX_ARG] : [])];
  }

  /** Brings back `checkpoint` of session `session` in `repo`; the working copy as it was goes into the checkpoint it returns. */
  async restore(repo: string, session: string, checkpoint: SessionCheckpoint): Promise<SessionCheckpoint> {
    const before = `before-restore-${Date.now()}`;
    return this.#deps.vcs.restoreCheckpoint(await this.#deps.repoPath(repo), session, checkpoint.commit, before);
  }

  /** The session is gone for good: its checkpoints go from the repo, in the background, a failure only logged. */
  forget(repo: string | null, session: string, start: SessionStartOptions): void {
    if (repo === null || start.checkpoint === null) return;
    void this.#deps
      .repoPath(repo)
      .then((dir) => this.#deps.vcs.dropCheckpoints(dir, session))
      .catch((err: unknown) => this.#deps.log(`removing the checkpoints of session ${session}: ${String(err)}`));
  }

  async #sandbox(): Promise<boolean> {
    return taskSandbox(await this.#deps.sandboxState(), "auto", "session");
  }
}
