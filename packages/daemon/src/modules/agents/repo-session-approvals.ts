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

/** A repo's run settings as a sandboxed session keeps them (`vcs/run-settings.ts`). */
type RunSettingsGuard = NonNullable<SessionStartOptions["runSettings"]>;

/** The checkpoints of a repo session's working copy (`vcs/checkpoint.ts`), under names the session gives them, and the guard of its repo's `.git`. */
export interface CheckpointVcs {
  takeCheckpoint(dir: string, session: string, name: string): Promise<SessionCheckpoint>;
  /** Restores `commit` after taking the working copy as it is into checkpoint `before`, which it gives back. */
  restoreCheckpoint(dir: string, session: string, commit: string, before: string): Promise<SessionCheckpoint>;
  dropCheckpoints(dir: string, session: string): Promise<void>;
  /** The digest of the run settings of the repo `dir` lies in; `null` without a git directory. */
  runSettingsBaseline(dir: string): Promise<RunSettingsGuard | null>;
  /** From now on git in these repos runs only while their run settings match (ADR-181 addendum). */
  useRunSettingsBaselines(
    source: "repo sessions",
    baselines: readonly ({ worktree: string; repoDir: string; branch: string } & RunSettingsGuard)[],
  ): void;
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
  /** The repo and run settings of each listed sandboxed repo session, which guard git in its repo. */
  readonly #guarded = new Map<string, { repoDir: string; runSettings: RunSettingsGuard }>();

  constructor(deps: RepoSessionGuardsDeps) {
    this.#deps = deps;
  }

  /**
   * Before the first start of a session in `repo` (`null`: a free session) with `approvals`: for one without approvals
   * the checkpoint of the working copy and, in the sandbox, the run settings of its repo, which guard git there from
   * then on, the checkpoint's own calls included; nothing for one that asks. It refuses a free session without approvals,
   * and one that should run in the sandbox where it cannot, before the checkpoint; a failed checkpoint refuses the start.
   */
  async firstStart(
    repo: string | null,
    session: string,
    approvals: SessionStartOptions["approvals"],
  ): Promise<Pick<SessionStartOptions, "checkpoint" | "runSettings">> {
    if (approvals === "ask") return { checkpoint: null, runSettings: null };
    if (repo === null) throw new DomainError("bad_request", "a free session always asks for approvals; start it in a repo to run without");
    const dir = await this.#deps.repoPath(repo);
    const runSettings = (await this.#sandbox()) ? await this.#deps.vcs.runSettingsBaseline(dir) : null;
    if (runSettings !== null) this.#guard(session, dir, runSettings);
    return { checkpoint: await this.#deps.vcs.takeCheckpoint(dir, session, START_CHECKPOINT), runSettings };
  }

  /** Every start of a listed repo session: a sandboxed one's run settings guard git in its repo, also after a daemon restart. */
  async listed(repo: string | null, session: string, start: SessionStartOptions): Promise<void> {
    if (repo !== null && start.runSettings !== null) this.#guard(session, await this.#deps.repoPath(repo), start.runSettings);
  }

  /**
   * The arguments every start of the session repeats for its approvals mode, before its own ones: the sandbox as
   * `sandbox.tasks` says now, so that a start where it can no longer run is refused rather than run without it.
   */
  async args(start: SessionStartOptions): Promise<string[]> {
    if (start.approvals === "ask") return [];
    const sandbox = await this.#sandbox();
    // Without its run settings nothing would keep a hook it writes into `.git` from running outside the sandbox.
    if (sandbox && start.runSettings === null)
      throw new DomainError(
        "bad_request",
        "this session started outside Copilot CLI's sandbox, which it should run in now; start a new session",
      );
    const deny = toolPermissionArgs({ allow: [], deny: [...REPO_SESSION_DENIED_TOOLS] });
    return [...approvalArgs("auto"), ...deny, ...(sandbox ? [SANDBOX_ARG] : [])];
  }

  /** Brings back `checkpoint` of session `session` in `repo`; the working copy as it was goes into the checkpoint it returns. */
  async restore(repo: string, session: string, checkpoint: SessionCheckpoint): Promise<SessionCheckpoint> {
    const before = `before-restore-${Date.now()}`;
    return this.#deps.vcs.restoreCheckpoint(await this.#deps.repoPath(repo), session, checkpoint.commit, before);
  }

  /**
   * The session is gone for good: its checkpoints go from the repo, in the background, a failure only logged, while its
   * run settings still guard the repo; then they stop guarding it.
   */
  forget(repo: string | null, session: string, start: SessionStartOptions): void {
    if (repo === null || start.checkpoint === null) return;
    void this.#deps
      .repoPath(repo)
      .then((dir) => this.#deps.vcs.dropCheckpoints(dir, session))
      .catch((err: unknown) => this.#deps.log(`removing the checkpoints of session ${session}: ${String(err)}`))
      .finally(() => this.#unguard(session));
  }

  #guard(session: string, repoDir: string, runSettings: RunSettingsGuard): void {
    this.#guarded.set(session, { repoDir, runSettings });
    this.#publish();
  }

  #unguard(session: string): void {
    if (this.#guarded.delete(session)) this.#publish();
  }

  #publish(): void {
    const baselines = [...this.#guarded].map(([session, { repoDir, runSettings }]) => ({
      worktree: repoDir,
      repoDir,
      branch: `the repo session ${session}`,
      ...runSettings,
    }));
    this.#deps.vcs.useRunSettingsBaselines("repo sessions", baselines);
  }

  async #sandbox(): Promise<boolean> {
    return taskSandbox(await this.#deps.sandboxState(), "auto", "session");
  }
}
