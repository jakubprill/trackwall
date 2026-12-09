import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentTaskChanges,
  type AlwaysAllowedTool,
  type ApproveChangeRequest,
  type AutoReview,
  type AutoReviewKind,
  type AutoReviewSettings,
  CHANGE_PROMPTS_TOO_LONG,
  type ChangedEndpoints,
  type ChangePart,
  type ChangeRequest,
  type CreatedChange,
  changePartPrompt,
  changePromptsFit,
  type DialogAnswer,
  type EnvironmentCheck,
  type FreshAutoReview,
  type HttpEndpoint,
  inTurn,
  isSupervisor,
  type JavaNavigationSettings,
  type JavaNavigationState,
  type JavaNavigationStatus,
  type MergeRequest,
  type MergeRequestComments,
  type MessageAttachment,
  type MiseTarget,
  type ParkedSession,
  type PausedTask,
  type PipelineFix,
  type PromptDelivery,
  proposalRepos,
  type ReportedChanges,
  type ReportedSummary,
  type ReviewComment,
  type SandboxSettings,
  type SandboxState,
  type SendMessageResult,
  type SendReviewResult,
  type Session,
  type SessionCheckpoint,
  type SessionKnowledge,
  type SessionList,
  type SessionView,
  type StartOptions,
  type SupervisorConversation,
  type SupervisorSettings,
  type Task,
  type TaskApprovals,
  type TaskChanges,
  type TaskChangesSummary,
  type TaskHandoffState,
  type TaskMessage,
  type TaskMiseConfig,
  type TaskOutcome,
  type TaskPause,
  type TaskProposal,
  type TaskRefresh,
  type TaskRounds,
  type TaskRunSettings,
  type TaskSharedFiles,
  type TaskUpdate,
  type TaskWorktree,
  type TaskWorktreeSize,
  type TestFix,
  type ToolPermissions,
  type Verification,
  type WorkingTreeChanges,
} from "@trackwall/protocol";
import { copilotHome } from "../../infra/copilot-home.ts";
import { DomainError, messageOf } from "../../infra/errors.ts";
import type { ScreenViewer } from "../../infra/terminal-screen.ts";
import { AcpSession, type ConversationViewer, type ConversationWindow } from "./acp-session.ts";
import { PLAN_MODE } from "./acp-session-info.ts";
import { AgentQueuesFile } from "./agent-queues.ts";
import type { AgentSession } from "./agent-session.ts";
import { AutoReviews } from "./auto-reviews.ts";
import { yesOption } from "./copilot-always-allow.ts";
import type { CopilotHookOutput } from "./copilot-hook-output.ts";
import { CopilotHookEvent, SubmittedPrompt } from "./copilot-hook-record.ts";
import type { LspServer } from "./copilot-plugin.ts";
import { daemonSandboxHost, type SandboxHost, sandboxState, taskSandbox } from "./copilot-sandbox.ts";
import { type ConversationUse, readConversationUse } from "./copilot-usage-log.ts";
import type { EndedTaskFacts } from "./ended-task.ts";
import { HandoffWatch } from "./handoff-watch.ts";
import { appendHookRecord } from "./hook-tail.ts";
import { ImpactProposals } from "./impact-proposals.ts";
import { javaNavigationState } from "./java-language-server.ts";
import { JavaNavigationServers } from "./java-navigation-servers.ts";
import { LAST_SUPERVISOR_FILE, LastSupervisorFile } from "./last-supervisor.ts";
import { ListedSessions } from "./listed-sessions.ts";
import { LiveSession, type SessionEvent, type SessionWindow } from "./live-session.ts";
import { MiseTrustNotices, type TrustRecipient, trustRecipientOf } from "./mise-trust-notices.ts";
import { modelArgs, modelOfArgs } from "./model-args.ts";
import { PARKED_SESSIONS_FILE, ParkedSessions } from "./parked-sessions.ts";
import { proposedByOf, proposerExists, proposerKeyOf, proposerKind, proposerOf } from "./proposer.ts";
import { readRequestPrompt } from "./read-request-prompt.ts";
import { type RulesVcs, readRepoRules } from "./repo-rules.ts";
import { type CheckpointVcs, RepoSessionGuards } from "./repo-session-approvals.ts";
import {
  PLAIN_START,
  type ResumableSession,
  ResumableSessions,
  resumablePlace,
  type SessionLaunch,
  type SessionStartOptions,
  sessionLaunch,
} from "./resumable-sessions.ts";
import { ReviewReturns } from "./review-returns.ts";
import { daemonComputer, runningTasksWarningState } from "./running-tasks-warning.ts";
import type { SessionMiseEnv } from "./session-env.ts";
import {
  type LauncherProcs,
  type SessionCallbacks,
  SessionLauncher,
  type SessionLauncherDeps,
  type SessionPlace,
  type StartedSession,
  sessionHooksFile,
  sessionOwner,
  sessionsDir,
  type TerminalLaunch,
} from "./session-launcher.ts";
import { SessionParking } from "./session-parking.ts";
import { SessionTokens } from "./session-tokens.ts";
import { outcome, sessionWaitStatus, type WaitOutcome, waitUntilSettled } from "./session-wait.ts";
import { SupervisorSessions } from "./supervisor-sessions.ts";
import { supervisorSituation } from "./supervisor-situation.ts";
import { TaskBoardItem, type TaskBoardItemDeps } from "./task-board-item.ts";
import { sharedSession } from "./task-change.ts";
import { TaskCoordination } from "./task-coordination.ts";
import { TaskFile } from "./task-file.ts";
import { PLAN_APPROVED_MESSAGE } from "./task-plan.ts";
import { TaskProposals } from "./task-proposals.ts";
import { type RefreshVcs, refreshTask } from "./task-refresh.ts";
import { isEmpty, type PartReview, TaskReviews, type UnreadReview } from "./task-reviews.ts";
import { type RoundsVcs, TASK_ROUNDS_FILE, TaskRoundList } from "./task-rounds.ts";
import { secondInTreeRefusal } from "./task-tree.ts";
import { AgentTasks, type TaskLaunch, type TaskOptions, type TasksVcs } from "./tasks.ts";

/**
 * The `agents` module (§4.4, ADR-26): Copilot CLI sessions started from the UI in a repo from the projects folder,
 * several at once. A session is Copilot CLI in a process group of the `procs` module, either in a PTY owned by the
 * daemon with a session plugin whose hooks report the state (ADR-17), or over ACP in the conversation view (ADR-107).
 * The daemon builds the command; only a repo identifier comes from outside (§1.2); how a session starts is
 * `session-launcher.ts`, and the list of sessions `listed-sessions.ts`. Sessions live in daemon memory: the daemon's
 * exit stops them together with the other process groups. A session can belong to a task (ADR-31, `tasks.ts`): it then
 * runs in the task's worktree, and the task outlives the daemon. A session can also propose tasks, report the summary
 * of its task and wait for another session (ADR-39): the MCP server recognises it by its session token, and a task from
 * a proposal starts only after the user approves it. One session, the supervisor (ADR-58, `supervisor-sessions.ts`),
 * runs in the projects folder instead of a repo, above all the others. A task's proposer sends its session messages and
 * hears about its work through updates (ADR-68, `task-coordination.ts`).
 */

export const TASKS_FILE = "tasks.json";
/** The sessions that run, for the next daemon to resume (ADR-95). */
export const RESUMABLE_SESSIONS_FILE = "resumable-sessions.json";
export { AUTO_REVIEWS_FILE } from "./auto-reviews.ts";
export { LAST_SUPERVISOR_FILE } from "./last-supervisor.ts";
export { TASK_ROUNDS_FILE } from "./task-rounds.ts";
/** Proposals, reviews, messages and updates that wait, for the next daemon (ADR-115). */
export const AGENT_QUEUES_FILE = "agent-queues.json";
/** Where task worktrees went before ADR-84; tasks from then keep them there until they end. */
export const LEGACY_WORKTREES_DIR = "worktrees";

/** What the user starts a repo or free session with (`start`); the checkpoint is the daemon's (ADR-308). */
type StartRequest = Partial<Omit<SessionStartOptions, "checkpoint">> & { view?: SessionView };

/** What `#launchAs` adds to a start for a repo or free session (ADR-175); nothing for the supervisor. */
interface LaunchWithOptions {
  start?: SessionStartOptions;
  /** Before the session's own arguments, as a task's model (ADR-98). */
  args?: readonly string[];
  lspServers?: Record<string, LspServer>;
}

/** What parking a repo session reads from its repo (ADR-310). */
interface ParkingVcs {
  /** The branch checked out in the repo `dir`; `null` on a detached HEAD. */
  checkedOutBranch(dir: string): Promise<string | null>;
}

/** What `agents` needs from `procs`; wired in the facade. */
interface AgentsProcs extends LauncherProcs {
  liveIn(dir: string): boolean;
}

/**
 * What `agents` needs from `workspace`: a repo root by its id (`not_found` without such a repo), the projects folder
 * the supervisor runs in (`bad_request` while it is not set), the tool permissions a session starts with and the
 * supervisor settings.
 */
interface AgentsRepos {
  repoPath(id: string): Promise<string>;
  projectsDir(): Promise<string>;
  /** The task worktrees folder for a new task (ADR-84), made when it is the default one in `.trackwall` (ADR-125). */
  newTaskWorktreesDir(): Promise<string>;
  /** The `toolPermissions` patterns for a session in repo `repo` (`null` in the projects folder) or the supervisor, ADR-66. */
  toolPermissions(session: Pick<Session, "repo" | "supervisor" | "task">): ToolPermissions;
  /** The tools always allowed in repo `repo`'s tasks (ADR-249); `invalid_config` for a bad `alwaysAllow`. */
  alwaysAllowed(repo: string): string[];
  /** Remembers a tool as always allowed in a repo's tasks (ADR-249); `bad_request` for one that may not be. */
  alwaysAllow(entry: AlwaysAllowedTool): void;
  /** `supervisor` from `workspace.yaml` (ADR-78); `invalid_config` for a bad key. */
  supervisorSettings(): SupervisorSettings;
  /** `supervisorModel` from `workspace.yaml` (ADR-193): the supervisor's model, `null` for the default; `invalid_config` for a bad key. */
  supervisorModel(): string | null;
  /** Writes `supervisorModel` (ADR-193), `null` removing it: a restart of the supervisor on another model (ADR-206). */
  setSupervisorModel(model: string | null): unknown;
  /** `taskTokenBudget` from `workspace.yaml` (ADR-237): a task session's token budget, `null` for none; `invalid_config` for a bad key. */
  taskTokenBudget(): number | null;
  /** `runningTasksWarning` from `workspace.yaml` (ADR-248): tasks at once before a start warns, `null` for the computer's default; `invalid_config` for a bad key. */
  runningTasksWarning(): number | null;
  /** What a new task's branch starts with: `taskBranchPrefix` from `workspace.yaml` (ADR-239); `invalid_config` for a bad key. */
  taskBranchPrefix(): string;
  /** `sandbox` from `workspace.yaml` (ADR-181), `null` without the key: which tasks run in Copilot CLI's sandbox; `invalid_config` for a bad key. */
  sandboxSettings(): SandboxSettings | null;
  /** `agentSecrets` from `workspace.yaml` (ADR-93): the secrets from mise a session's tools get; `invalid_config` for a bad key. */
  agentSecrets(): readonly string[];
  /** `autoReview` from `workspace.yaml` (ADR-182): whether a task gets a review once its agent reports; `invalid_config` for a bad key. */
  autoReviewSettings(): AutoReviewSettings;
  /** `sessionProfile` from `workspace.yaml` (ADR-136): the mise environment sessions start with; `invalid_config` for a bad key. */
  sessionProfile(): string | null;
  /** `javaNavigation` from `workspace.yaml` (ADR-99): the Java language server for tasks; `null` without the key. */
  javaNavigation(): JavaNavigationSettings | null;
  /** Moves the repo out of the projects folder (ADR-83) and returns where it went. */
  /**
   * Moves repo `id` out of the projects folder (ADR-83) while its folder is still `expectedDir`; `beforeMove` runs right
   * before the move, with nothing awaited in between, so a check in it still holds when the folder moves.
   */
  removeRepo(id: string, expectedDir: string, beforeMove: () => void): Promise<string>;
}

/** What the facade stopped of a task the user pauses (ADR-253), and the service to start again on Resume. */
export interface StoppedTaskWork {
  service: TaskPause["service"];
  /** In words the UI shows, such as "the service on port 4103". */
  stopped: string[];
}

export interface AgentsDeps {
  procs: AgentsProcs;
  /** The daemon runs in a container (`FacadeOptions.inContainer`), where the sandbox is off by default unless it can run (ADR-219). */
  inContainer: boolean;
  /** Only for tests, like `FacadeOptions.sandboxHost`; this system as it is (`daemonSandboxHost`) without it. */
  sandboxHost?: SandboxHost;
  /** Closes the user's folder terminal in a task's worktree before the task ends (`terminals`, ADR-185). */
  closeFolderTerminal: (task: string) => Promise<void>;
  /** Stops a task's reproduction check and removes its copy before the task ends (`reproduction`, ADR-227). */
  stopReproductionCheck: (task: string) => Promise<void>;
  /**
   * The user pauses a task (ADR-253): the facade stops what other modules run for it (its verification, reproduction
   * check, service, other mise tasks in its worktree and its shell) and says what it stopped and the service to start
   * again on Resume. Its sessions and automatic reviews are stopped by `agents` before.
   */
  stopTaskWork: (task: Task) => Promise<StoppedTaskWork>;
  /** Resume of a paused task starts its service again as it ran at the pause (`services`, ADR-253). */
  startTaskService: (task: Task, service: NonNullable<TaskPause["service"]>) => Promise<void>;
  repos: AgentsRepos;
  /**
   * Task worktrees and branches (ADR-31), the round commits in them (ADR-168), the repo's rules at a task's base (ADR-234),
   * and the merge of a task's refresh from its base branch (ADR-245).
   */
  vcs: TasksVcs & RoundsVcs & RulesVcs & RefreshVcs & CheckpointVcs & ParkingVcs;
  /**
   * The daemon's state directory; sessions keep their files in `sessions/<session>/` and tasks their list in `tasks.json`
   * (worktrees saved before ADR-84 are in `worktrees/<repo>/`, newer ones in the task worktrees folder of `workspace`).
   */
  home: string;
  /**
   * The Copilot CLI program (a name from `PATH` or a full path) with arguments before the session's arguments;
   * `["copilot"]` in the daemon.
   */
  copilot: readonly string[];
  /** The daemon's version, which every session learns from its session instructions. */
  version: string;
  /** The environment of user processes (`PATH` from the login shell on macOS). */
  env: () => Promise<NodeJS.ProcessEnv>;
  /** What mise sets for a session in its place (ADR-93); a refused place is its `problem`, not a failed start. */
  miseEnv: (place: { repo: string | null; task: string | null }) => Promise<SessionMiseEnv>;
  /**
   * Where the session plugin's hook for an event POSTs its payload (ADR-88): the daemon's hook route with the session
   * token alone (ADR-138), which `authenticate` in `api/server.ts` resolves to the session `receiveHook` takes; the API's
   * port is known only once it listens.
   */
  sessionHook: (event: CopilotHookEvent, sessionToken: string) => HttpEndpoint;
  /**
   * The daemon's MCP server (§5.3) over HTTP with the session token alone (ADR-39, ADR-89, ADR-138): every
   * session gets the `trackwall` server through `--additional-mcp-config`, and the server knows from the token which
   * session is calling.
   */
  sessionMcpServer: (sessionToken: string) => HttpEndpoint;
  /** Opens VS Code on a folder (a task's worktree), or on a file at `line` (a file of a conversation). */
  openEditor: (path: string, line?: number) => void;
  /** Whether a board item is on the board (ADR-133): a task or a proposal names only an existing one. */
  boardHas: (item: string) => Promise<boolean>;
  /** Moves a board item as the work of its tasks goes (ADR-213), `Board.followTasks`. */
  followTasks: TaskBoardItemDeps["move"];
  /** Moves a board item in review to done once the user closed its last task (ADR-282), `Board.closeWithTasks`. */
  closeBoardItem: TaskBoardItemDeps["close"];
  /** The workspace knowledge the user approved for a session in `repo` (`null`: in the projects folder), ADR-170. */
  knowledge: (repo: string | null) => Promise<SessionKnowledge>;
  /** The format a session on a model must use with its custom provider (ADR-200), from `provider-models`. */
  wireApi: SessionLauncherDeps["wireApi"];
  /**
   * What each task's work came to, its verification verdict and its merge request with the pipeline (ADR-154), which
   * `verification` and `merge-requests` keep: the supervisor's situation tells it with each task (ADR-156).
   */
  taskOutcomes: () => readonly TaskOutcome[];
  /**
   * A task has ended and its worktree is gone: what other modules keep of it (its logs, ADR-59) can go too, and its
   * facts go to the task journal (ADR-150).
   */
  onTaskRemoved: (ended: EndedTaskFacts) => void;
  /**
   * The removed and changed endpoints of a task's commits and the repos they reach (`graph`, ADR-145, ADR-147), which
   * the end of the task's turn turns into impact proposals (ADR-198).
   */
  taskImpact: (task: Task) => Promise<ChangedEndpoints>;
  log: (msg: string) => void;
}

/** What `wait_for_session` waits for: a session or a task (also a proposal that is about to become a task). */
export type WaitTarget = { session: string } | { task: string };

export class Agents {
  readonly #deps: AgentsDeps;
  readonly #sessions: ListedSessions;
  readonly #tokens = new SessionTokens();
  readonly #tasks: AgentTasks;
  readonly #proposals = new TaskProposals(() => this.#queues.follow());
  readonly #reviews = new TaskReviews(() => this.#queues.follow());
  readonly #miseTrust = new MiseTrustNotices(() => this.#queues.follow());
  readonly #handoffs: HandoffWatch;
  readonly #impactProposals: ImpactProposals;
  readonly #rounds: TaskRoundList;
  readonly #reviewReturns = new ReviewReturns();
  readonly #coordination: TaskCoordination;
  readonly #supervisor: SupervisorSessions;
  readonly #resumable: ResumableSessions;
  /** Parked sessions and sessions closed recently, which only the user's Resume starts again (ADR-310). */
  readonly #parking: SessionParking;
  /** The sessions the previous daemon left running, until `resumeLeftSessions` takes them (ADR-95). */
  #left: ResumableSession[] = [];
  readonly #lastSupervisor: LastSupervisorFile;
  readonly #queues: AgentQueuesFile;
  /** The sessions a restart is stopping and starting again: a second restart of one would unlist the first one's new session. */
  readonly #restarting = new Set<string>();
  /** The repos being removed right now, from the Repos view (ADR-303) or a proposal (ADR-83): a second removal is refused. */
  readonly #removing = new Set<string>();
  readonly #launcher: SessionLauncher;
  readonly #javaNavigation: JavaNavigationServers;
  readonly #autoReviews: AutoReviews;
  readonly #boardItems: TaskBoardItem;
  /** Where the daemon runs, for Copilot CLI's sandbox (ADR-219). */
  readonly #sandboxHost: SandboxHost;
  /** The checkpoint, refused git commands and sandbox of a repo session without approvals (ADR-308). */
  readonly #repoSessionGuards: RepoSessionGuards;

  constructor(deps: AgentsDeps) {
    this.#deps = deps;
    this.#sandboxHost = deps.sandboxHost ?? daemonSandboxHost(deps.inContainer);
    this.#repoSessionGuards = new RepoSessionGuards({
      vcs: deps.vcs,
      repoPath: (repo) => deps.repos.repoPath(repo),
      sandboxState: () => this.sandboxState(),
      log: deps.log,
    });
    this.#javaNavigation = new JavaNavigationServers({
      projectsDir: () => deps.repos.projectsDir(),
      settings: () => deps.repos.javaNavigation(),
      log: deps.log,
    });
    this.#launcher = new SessionLauncher({
      procs: deps.procs,
      repos: deps.repos,
      home: deps.home,
      copilot: deps.copilot,
      version: deps.version,
      env: deps.env,
      miseEnv: deps.miseEnv,
      sessionHook: deps.sessionHook,
      sessionMcpServer: deps.sessionMcpServer,
      log: deps.log,
      tokens: this.#tokens,
      callbacks: (session) => this.#sessionCallbacks(session),
      handoff: (task) => this.#tasks.handoff(task),
      change: (task) => this.#tasks.change(task),
      solo: (task) => this.#tasks.solo(task),
      knowledge: deps.knowledge,
      wireApi: deps.wireApi,
    });
    this.#resumable = new ResumableSessions(join(deps.home, RESUMABLE_SESSIONS_FILE), deps.log);
    this.#lastSupervisor = new LastSupervisorFile(join(deps.home, LAST_SUPERVISOR_FILE), deps.log);
    this.#sessions = new ListedSessions({
      state: (owner) => deps.procs.state(owner),
      home: deps.home,
      tokens: this.#tokens,
      resumable: this.#resumable,
      lastSupervisor: this.#lastSupervisor,
      sessionTask: (task) => this.#tasks.sessionTask(task),
      log: deps.log,
    });
    this.#parking = new SessionParking({
      sessions: this.#sessions,
      file: new ParkedSessions(join(deps.home, PARKED_SESSIONS_FILE), deps.log),
      restarting: (id) => this.#restarting.has(id),
      stop: async (id) => void (await this.stop(id)),
      close: (id) => this.#close(id),
      resume: (start) => this.#resumeLeft(start),
      branch: async (repo) => deps.vcs.checkedOutBranch(await deps.repos.repoPath(repo)),
      copilotHome: async () => copilotHome(await deps.env()),
      now: () => new Date(),
      log: deps.log,
    });
    this.#supervisor = new SupervisorSessions({
      sessions: this.#sessions,
      lastSupervisor: this.#lastSupervisor,
      projectsDir: () => deps.repos.projectsDir(),
      check: async (place) => void (await this.#launcher.inputs(place)),
      launch: (spec, place) => this.#launchAs(spec, place),
      close: (id) => this.#close(id),
    });
    this.#tasks = new AgentTasks({
      vcs: deps.vcs,
      repos: deps.repos,
      file: new TaskFile(join(deps.home, TASKS_FILE), deps.log),
      liveIn: (dir) => deps.procs.liveIn(dir),
      closeFolderTerminal: (task) => deps.closeFolderTerminal(task),
      stopReproductionCheck: (task) => deps.stopReproductionCheck(task),
      legacyWorktreesDir: join(deps.home, LEGACY_WORKTREES_DIR),
      roundCommits: (task) => this.#rounds.roundCommits(task),
      // The home sessions start with: the user environment, as the weekly usage report reads it (ADR-199).
      conversationUse: async (conversation) => readConversationUse(copilotHome(await deps.env()), conversation),
      openEditor: deps.openEditor,
      log: deps.log,
      // The item a task starts on is in progress from then (ADR-213); every way a task starts goes through here.
      onCreated: (task) => this.#boardItems.started(task),
      javaNavigation: this.#javaNavigation,
      sandbox: async (approvals) => taskSandbox(await this.sandboxState(), approvals, "task"),
      sessions: {
        launch: (spec) => this.#launchTask(spec),
        of: (task) => this.#sessions.views().filter((s) => s.task === task),
        close: (id) => this.#close(id),
      },
    });
    this.#rounds = new TaskRoundList({
      vcs: deps.vcs,
      path: join(deps.home, TASK_ROUNDS_FILE),
      task: (id) => this.#tasks.roundTask(id),
      midTurn: (task) => inTurn(this.#sessions.runningOfTask(task)?.view()?.state?.state),
      askToRead: (task) => this.#sessions.runningOfTask(task)?.askToRead(),
      log: deps.log,
    });
    this.#handoffs = new HandoffWatch(this.#tasks, (task) => this.#sessions.runningOfTask(task)?.askToRead(), deps.log);
    this.#impactProposals = new ImpactProposals({ tasks: this.#tasks, proposals: this.#proposals, impact: deps.taskImpact, log: deps.log });
    this.#coordination = new TaskCoordination({
      task: (id) => this.task(id),
      findTask: (id) => this.findTask(id),
      proposedBy: (id) => proposedByOf(this.session(id)),
      proposerKey: (id) => proposerKeyOf(this.session(id)),
      runningOfTask: (task) => this.#sessions.runningOfTask(task),
      runningProposer: (proposer) => this.#runningProposer(proposer),
      hasProposer: (proposer) =>
        proposerExists(proposer, { hasTask: (task) => this.#tasks.find(task) !== undefined, hasSession: (id) => this.#sessions.has(id) }),
      changed: () => this.#queues.follow(),
      log: deps.log,
    });
    this.#boardItems = new TaskBoardItem({
      move: deps.followTasks,
      close: deps.closeBoardItem,
      tasks: () => this.#tasks.list(),
      log: deps.log,
    });
    this.#autoReviews = new AutoReviews({
      tasks: {
        task: (id) => this.#tasks.task(id),
        hasTask: (id) => this.#tasks.find(id) !== undefined,
        changes: async (id, maxPatchBytes) => {
          const { files, patch, truncated } = await this.#tasks.agentChanges(id, maxPatchBytes, []);
          return { paths: files.map((file) => file.path), patch, truncated };
        },
        rules: (id, changed) => {
          const { worktree, base } = this.#tasks.task(id);
          return readRepoRules(deps.vcs, worktree, base, changed);
        },
      },
      launch: async ({ repo, task }) => {
        const { copilot, mise } = await this.#launcher.inputs({ repo, supervisor: false, task });
        // The reviewer runs on the model of its command or environment, in the format that model answers in (ADR-200).
        const env = { ...mise.env };
        await this.#launcher.setWireApi(`review of task ${task}`, env, modelOfArgs([...copilot.args, ...mise.args]));
        return { program: copilot.program, prefix: copilot.args, env, args: mise.args, secrets: mise.secretValues };
      },
      procs: deps.procs,
      settings: () => deps.repos.autoReviewSettings(),
      home: deps.home,
      log: deps.log,
    });
    this.#queues = new AgentQueuesFile(join(deps.home, AGENT_QUEUES_FILE), deps.log, {
      proposals: this.#proposals,
      reviews: this.#reviews,
      coordination: this.#coordination,
      trustNotices: this.#miseTrust,
    });
  }

  /** Whether `tasks.json` was read at daemon start; without it tasks may exist that the list does not show. */
  taskListRead(): boolean {
    return this.#tasks.taskListRead;
  }

  sessions(): SessionList {
    return this.#list(this.#sessions.views());
  }

  /**
   * The same list without a session cycle of its own (`ListedSessions.viewsWithoutCycle`, `TICK_MS` in
   * `listed-sessions.ts`), for the `/ws` events, which read it every cycle: a cycle of their own doubled the cycles
   * while a window listened (ADR-36).
   */
  sessionsWithoutCycle(): SessionList {
    return this.#list(this.#sessions.viewsWithoutCycle());
  }

  #list(sessions: Session[]): SessionList {
    const tasks = this.#tasks.list();
    // A proposal being approved that is already a task is only a task: the UI and `list_sessions` see one object.
    const proposals = this.#proposals.list().filter((p) => !tasks.some((t) => t.id === p.id));
    const lastSupervisor = this.#supervisor.resumable()?.session ?? null;
    return { sessions, tasks, proposals, messages: this.#coordination.messages(), lastSupervisor, sessionProfile: this.#sessionProfile() };
  }

  /**
   * The profile a session starts with now (ADR-178); `null` while it cannot be read: a bad key, which Settings shows, or
   * `workspace.yaml` locked for a moment on Windows. The session list must come whatever the file does, since the UI, the
   * events and `list_sessions` all depend on it; a session start reads the file again and reports its own error.
   */
  #sessionProfile(): SessionList["sessionProfile"] {
    try {
      return { name: this.#deps.repos.sessionProfile() };
    } catch {
      return null;
    }
  }

  /** One listed session (`not_found` when it does not exist or the user closed it). */
  session(id: string): Session {
    return this.#sessions.view(this.#sessions.get(id));
  }

  /**
   * The tasks session `id` works on, in the parts' order (ADR-265): a task session's own task, and the one session of a
   * change every listed part; none for a session without a task.
   */
  sessionTasks(id: string): Task[] {
    return this.#worksOn(this.session(id).task).map((task) => this.#tasks.task(task));
  }

  /**
   * A repo session in the root of `repo`, or with `repo: null` a free session in the projects folder (ADR-100), with
   * `prompt` as its first message (`--interactive`) when there is one. In a terminal its id is also Copilot CLI's
   * session id, so a restart can resume it (ADR-95); in the conversation view Copilot CLI picks the conversation's id
   * (ADR-107). It runs on `model` and, in a repo, with `javaNavigation` gets jdtls, on every start (ADR-175). A repo
   * session with `approvals: auto` runs without asking, after a checkpoint of the working copy (ADR-308).
   */
  async start(
    repo: string | null,
    prompt?: string,
    { model = null, javaNavigation = false, approvals = "ask", view = "terminal" }: StartRequest = {},
  ): Promise<Session> {
    if (javaNavigation) this.#assertJavaNavigation(repo, view);
    const id = randomUUID();
    const cwd = repo === null ? await this.#deps.repos.projectsDir() : await this.#deps.repos.repoPath(repo);
    const place = { repo, supervisor: false, cwd, task: null };
    const guards = await this.#repoSessionGuards.firstStart(repo, id, approvals);
    const start = { model, javaNavigation, approvals, ...guards };
    return this.#launchNew(id, prompt, view, place, start).catch((err: unknown) => {
      this.#repoSessionGuards.forget(repo, id, start);
      throw err;
    });
  }

  /** `start`'s first launch, in either view. */
  #launchNew(id: string, prompt: string | undefined, view: SessionView, place: SessionPlace, start: SessionStartOptions): Promise<Session> {
    if (view === "conversation") return this.#launchWithOptions({ view, id, load: undefined, firstMessage: prompt }, place, start);
    const args = [`--session-id=${id}`, ...(prompt === undefined ? [] : [`--interactive=${prompt}`])];
    const started = prompt !== undefined;
    const spec = { view, id, args, promptOnStart: started, hasConversation: started, conversation: id };
    return this.#launchWithOptions(spec, place, start);
  }

  /** Java navigation needs a repo's build, besides what any start with it needs; refused before the start. */
  #assertJavaNavigation(repo: string | null, view: SessionView): void {
    if (repo === null) throw new DomainError("bad_request", "Java navigation needs a repo; a free session cannot get it");
    this.#javaNavigation.assertCanStart(view, "a session");
  }

  /**
   * A repo or free session's start in either view with what it started with (ADR-175): the model on every start, and
   * jdtls in a terminal under the session's id, so a restart starts it warm. A start whose settings broke since starts
   * without jdtls and logs why.
   */
  async #launchWithOptions(spec: SessionLaunch, place: SessionPlace, start: SessionStartOptions): Promise<Session> {
    // Before the session's own arguments, as a task's (ADR-98).
    const args = [...modelArgs(start.model), ...(await this.#repoSessionGuards.args(start))];
    await this.#repoSessionGuards.listed(place.repo, spec.id, start);
    // Only a hand-edited `resumable-sessions.json` gets here with Java navigation in the conversation view.
    if (spec.view === "conversation" && start.javaNavigation)
      this.#deps.log(`session ${spec.id} starts without Java navigation: it needs a terminal`);
    const wantsServer = spec.view === "terminal" && start.javaNavigation;
    const lspServers = wantsServer ? await this.#javaNavigation.servers(spec.id, place.cwd, `session ${spec.id}`) : {};
    return this.#launchAs(spec, place, { start, args, lspServers });
  }

  /** The supervisor (ADR-58): `SupervisorSessions.start`. */
  startSupervisor(conversation: SupervisorConversation, view: SessionView): Promise<Session> {
    return this.#supervisor.start(conversation, view);
  }

  /** The day start's supervisor (ADR-70): `SupervisorSessions.startWith`. */
  startSupervisorWith(firstMessage: string, view: SessionView): Promise<Session> {
    return this.#supervisor.startWith(firstMessage, view);
  }

  /** `SupervisorSessions.assertNone`. */
  assertNoSupervisor(): void {
    this.#supervisor.assertNone();
  }

  /** The session whose session token came with an MCP request or a hook; `undefined` for an unknown token. */
  callerSession(token: string): string | undefined {
    return this.#tokens.session(token);
  }

  /**
   * A hook the plugin of session `id` POSTed (ADR-88), recognised by its session token (`callerSession`): its record
   * goes to the session's `hooks.jsonl`, which the session reads as before, and the answer is the hook's output for
   * Copilot CLI: what waits for the session at the end of a turn or with a tool's result (`LiveSession.hookOutput`,
   * ADR-85), otherwise empty. A payload that is not a JSON object leaves no record, like a broken hook. A session closed
   * while the hook's body arrived is refused like its token, before its removed directory is written to.
   */
  receiveHook(id: string, event: string, payload: string): CopilotHookOutput {
    if (!this.#tokens.holds(id)) throw new DomainError("unauthorized", "unknown session token: this Trackwall session has ended");
    const hook = CopilotHookEvent.safeParse(event);
    if (!hook.success) throw new DomainError("not_found", `no hook ${event}`);
    const record = appendHookRecord(sessionHooksFile(this.#deps.home, id), hook.data, payload);
    const session = this.#sessions.find(id);
    if (hook.data === "userPromptSubmitted" && session?.task) this.#takeFirstMessage(session.task, payload);
    return session?.hookOutput(record) ?? {};
  }

  /**
   * An empty task's first message (ADR-307) from the payload of its session's `userPromptSubmitted`, which the hook
   * record leaves out (it may hold a secret): Copilot CLI sends it with every prompt, in both views. Only the first one
   * of an empty task counts; the task keeps any prompt it has.
   */
  #takeFirstMessage(task: string, payload: string): void {
    const submitted = SubmittedPrompt.safeParse(payload);
    if (submitted.success) this.#tasks.takeFirstMessage(task, submitted.data.prompt);
  }

  /** A task proposal from session `caller` (`null`: an agent outside Trackwall) in a repo from the projects folder (ADR-39). */
  async propose(
    caller: string | null,
    proposal: Pick<TaskProposal, "repo" | "title" | "prompt" | "model" | "approvals" | "item">,
  ): Promise<TaskProposal> {
    await this.#deps.repos.repoPath(proposal.repo);
    await this.#assertOnBoard(proposal.item);
    const proposedBy = proposedByOf(caller === null ? null : this.session(caller));
    if (proposedBy.task !== null) {
      this.#refuseSecondInTree(proposedBy.task, proposal.repo);
      // The agent knows better than the comparison what the repo has to do (ADR-198).
      this.#impactProposals.replacedBy(proposedBy.task, [proposal.repo]);
    }
    return this.#proposals.add({ kind: "task", ...proposal, parts: null, proposedBy });
  }

  /** `bad_request` when a task or an agent's proposal of task `task`'s tree already covers `repo` (ADR-259). */
  #refuseSecondInTree(task: string, repo: string): void {
    const refusal = secondInTreeRefusal(task, repo, this.#tasks.list(), this.#proposals.list());
    if (refusal !== null) throw new DomainError("bad_request", refusal);
  }

  /**
   * A proposed change from session `caller` (ADR-171): one proposal for all its parts, every repo in the projects folder.
   * A task session proposes work in other repos as subtasks (`propose_task`), which read its handoff: a change would
   * start beside it, on another branch, while the parts' handoffs run from part to part.
   */
  async proposeChange(
    caller: string | null,
    { parts, ...proposal }: Pick<TaskProposal, "title" | "prompt" | "model" | "approvals" | "item"> & { parts: ChangePart[] },
  ): Promise<TaskProposal> {
    const session = caller === null ? null : this.session(caller);
    if (session?.task != null)
      throw new DomainError(
        "bad_request",
        "a task proposes the work in other repos with propose_task, one proposal per repo, so that each reads your handoff",
      );
    for (const { repo } of parts) await this.#deps.repos.repoPath(repo);
    await this.#assertOnBoard(proposal.item);
    const [first] = parts;
    if (first === undefined) throw new Error("a change has parts");
    return this.#proposals.add({
      kind: "change",
      repo: first.repo,
      ...proposal,
      parts,
      proposedBy: proposedByOf(session),
    });
  }

  /** A proposal to remove a repo from the projects folder (ADR-83), from session `caller` like a task proposal. */
  async proposeRepoRemoval(caller: string | null, repo: string, reason: string): Promise<TaskProposal> {
    const session = caller === null ? null : this.session(caller);
    if (session?.task != null)
      throw new DomainError(
        "bad_request",
        "a task session works in its worktree and proposes no folder actions; tell your proposer instead",
      );
    const repoDir = await this.#deps.repos.repoPath(repo);
    return this.#proposals.add(
      {
        kind: "remove_repo",
        repo,
        title: `Remove ${repo} from the projects folder`,
        prompt: reason,
        model: null,
        approvals: "ask",
        item: null,
        parts: null,
        proposedBy: proposedByOf(session),
      },
      repoDir,
    );
  }

  /**
   * A task from a proposal, with the prompt, the model (ADR-98), the approvals mode (ADR-105) and the view (ADR-137) as the user left them. The proposal stays on the list until there is a task with
   * its identifier, but a second approval is `not_found`; it waits for a decision again when the task was not created. A
   * task left behind by a failed cleanup is ended by the user, so the proposal then disappears.
   */
  async approveProposal(id: string, prompt: string, model: string | null, approvals: TaskApprovals, view: SessionView): Promise<Task> {
    if (this.#proposals.get(id).kind !== "task") throw new DomainError("bad_request", `proposal ${id} is not a task`);
    const { repo, title, proposedBy, item } = this.#proposals.take(id);
    let task: Task;
    try {
      task = await this.#tasks.create(repo, prompt, {
        id,
        title,
        proposedBy,
        model,
        // Plan first is a choice of the New session form only (ADR-229).
        planFirst: false,
        approvals,
        javaNavigation: false,
        item,
        view,
        change: null,
        retryOf: null,
      });
    } finally {
      this.#proposals.release(id, this.#tasks.find(id) === undefined);
    }
    return task;
  }

  /**
   * A change from a proposal (ADR-171): `createChange` with the parts the user kept, in the proposal's order, and the
   * options and notes as the user left them; the first part made takes the proposal's id and every part its proposer. The proposal waits again only when
   * no part started; otherwise it is gone, and its proposer hears which parts started.
   */
  async approveChangeProposal(
    id: string,
    { prompt, parts, model, approvals, view, sessions }: ApproveChangeRequest,
  ): Promise<CreatedChange> {
    const proposal = this.#proposals.get(id);
    if (proposal.parts === null) throw new DomainError("bad_request", `proposal ${id} is not a change`);
    const proposed = proposalRepos(proposal);
    const unknown = parts.filter((part) => !proposed.includes(part.repo)).map((part) => part.repo);
    if (unknown.length > 0) throw new DomainError("bad_request", `${unknown.join(", ")} is not a part of the proposed change`);
    // The proposal's order, which the user approved; the notes as the user left them.
    const kept = proposed.flatMap((repo) => parts.filter((part) => part.repo === repo));
    if (!changePromptsFit(prompt, kept)) throw new DomainError("bad_request", CHANGE_PROMPTS_TOO_LONG);
    const { title, proposedBy, item } = this.#proposals.take(id);
    const prompts = kept.map((part) => ({ repo: part.repo, prompt: changePartPrompt(prompt, part) }));
    let created: CreatedChange;
    try {
      const origin = { title, proposedBy, model, approvals, javaNavigation: false, item, view };
      created = await this.#tasks.createChange(prompts, origin, id, sharedSession(sessions, prompt, kept));
    } catch (err) {
      this.#proposals.release(id, true);
      throw err;
    }
    this.#proposals.release(id, false);
    this.#coordination.changeStarted(id, proposedBy, created);
    return created;
  }

  /**
   * The user approves removing a repo (ADR-83). Refused while anything of the repo would lose its folder: a session in
   * it, a task (its worktree belongs to the repo's git directory) or a process started there. A refusal leaves the
   * proposal waiting, so the user ends those and approves again.
   */
  async approveRepoRemoval(id: string): Promise<void> {
    const proposal = this.#proposals.get(id);
    if (proposal.kind !== "remove_repo") throw new DomainError("bad_request", `proposal ${id} is not a repo removal`);
    const repoDir = this.#proposals.removalDir(id);
    if (repoDir === undefined) throw new Error(`repo removal ${id} has no folder`);
    const movedTo = await this.#whileRemoving(proposal.repo, async () => {
      this.#assertNothingRunsIn(proposal.repo, repoDir);
      this.#proposals.take(id);
      try {
        return await this.#moveRepoOut(proposal.repo, repoDir);
      } catch (err) {
        this.#proposals.release(id, true);
        throw err;
      }
    });
    this.#proposals.release(id, false);
    this.#coordination.repoRemoved(proposal, movedTo);
    this.#rejectProposalsFor(proposal.repo);
  }

  /**
   * The user removes a repo from the Repos view (ADR-303), confirmed by typing its name, which must be exactly the repo's
   * id: the same checks and move as an approved removal, so a repo with a session, a task or a process is refused alike.
   */
  async removeRepo(repo: string, confirmation: string): Promise<string> {
    if (confirmation !== repo) throw new DomainError("bad_request", `type the repo's name, ${repo}, to remove it`);
    const movedTo = await this.#whileRemoving(repo, async () => {
      const repoDir = await this.#deps.repos.repoPath(repo);
      this.#assertNothingRunsIn(repo, repoDir);
      return this.#moveRepoOut(repo, repoDir);
    });
    this.#rejectProposalsFor(repo);
    return movedTo;
  }

  /**
   * Runs one removal of `repo` at a time: refused at once while another removal of it runs or a proposal for it is being
   * approved (a removal, or a task starting), before anything is awaited, so two removals never both pass their checks.
   */
  async #whileRemoving<T>(repo: string, removal: () => Promise<T>): Promise<T> {
    if (this.#removing.has(repo) || this.#proposals.list().some((p) => proposalRepos(p).includes(repo) && this.#proposals.approving(p.id)))
      throw new DomainError("bad_request", `${repo} is already being removed or a task of it started`);
    this.#removing.add(repo);
    try {
      return await removal();
    } finally {
      this.#removing.delete(repo);
    }
  }

  /** The last check runs right before the rename, with nothing awaited in between, so nothing starts in the repo meanwhile. */
  #moveRepoOut(repo: string, repoDir: string): Promise<string> {
    return this.#deps.repos.removeRepo(repo, repoDir, () => this.#assertNothingRunsIn(repo, repoDir));
  }

  /** The other proposals for a removed repo could no longer start, so they are rejected with the reason. */
  #rejectProposalsFor(repo: string): void {
    for (const other of this.#proposals.list())
      if (proposalRepos(other).includes(repo) && this.#proposals.find(other.id))
        this.rejectProposal(other.id, `${repo} was removed from the projects folder`);
  }

  #assertNothingRunsIn(repo: string, repoDir: string): void {
    const sessions = this.#sessions.views().filter((s) => s.repo === repo && s.task === null && s.run.kind !== "exited");
    if (sessions.length > 0) throw new DomainError("bad_request", `stop the sessions in ${repo} first (${sessions.length} running)`);
    if (this.#tasks.creatingIn(repo)) throw new DomainError("bad_request", `a task of ${repo} is being created; wait for it, then end it`);
    const tasks = this.#tasks.list().filter((t) => t.repo === repo);
    if (tasks.length > 0)
      throw new DomainError("bad_request", `end the tasks of ${repo} first (${tasks.length}): their worktrees belong to the repo`);
    if (this.#deps.procs.liveIn(repoDir))
      throw new DomainError("bad_request", `stop the mise tasks, services and terminals running in ${repo} first`);
  }

  rejectProposal(id: string, reason: string | undefined): void {
    const proposal = this.#proposals.get(id);
    this.#proposals.reject(id, reason ?? null);
    this.#coordination.proposalRejected(proposal, reason ?? null);
  }

  /**
   * A summary from session `caller` for its own task (`report_result`), with its check steps and the test it says
   * reproduces the task's error (ADR-222); it goes to the task's proposer too, with how much the task changed (ADR-68, ADR-207).
   */
  async reportSummary(caller: string | null, report: ReportedSummary, readyToClose = false): Promise<Task> {
    const own = this.#ownTask(caller, "can report a result");
    // A result would hand the task over for review (ADR-213) before the user approved what it is to do (ADR-229).
    if (this.#tasks.task(own.task).plan === "planning")
      throw new DomainError(
        "bad_request",
        "your plan waits for the user's approval: end your turn with the plan, and report the result once it is implemented",
      );
    // The one session of a change reports for every part it works on (ADR-265); any other task's session for its own.
    const reported = this.#tasks.setSummaries(own.task, report, readyToClose);
    for (const part of reported) {
      this.#reviewReturns.forget(part.id);
      this.#autoReviews.afterReport(part.id);
      this.#boardItems.handedOver(part);
      // Awaited, so the update is there for the proposer by the time the tool answers.
      await this.#coordination.resultReported(part, own.session, this.#reportedChanges(part.id));
    }
    const ownTask = reported.find((part) => part.id === own.task);
    if (ownTask === undefined) throw new Error(`task ${own.task} is not among the tasks its session works on`);
    return ownTask;
  }

  /**
   * The user's review of a task's changes (ADR-62): queued for the task's agent, and the task's running session is asked
   * to read it, now or once it waits for input; without one, the session the user resumes is asked.
   */
  sendReview(id: string, comments: readonly ReviewComment[]): SendReviewResult {
    // Only to refuse an unknown or ended task (`not_found`).
    this.#tasks.task(id);
    const unread = this.#reviews.add(id, comments);
    this.#backToWork(id);
    this.#coordination.reviewed(id);
    const running = this.#sessions.runningOfTask(id);
    return { unread, delivery: running ? running.askToRead() : "on_resume" };
  }

  /**
   * The user's request that the task's agent fix the failed pipeline of its merge request (ADR-197), queued like a review:
   * the task's running session is asked to read it, now or once it waits for input; without one, the session the user resumes is.
   */
  askToFixPipeline(id: string, fix: PipelineFix): PromptDelivery {
    return this.#queueForAgent(id, () => this.#reviews.fixPipeline(id, fix));
  }

  /**
   * The user's request that the task's agent fix failed tests of its last verification (ADR-302), queued like a review:
   * the task's running session is asked to read it, now or once it waits for input; without one, the session the user resumes is.
   */
  askToFixTests(id: string, fix: TestFix): PromptDelivery {
    return this.#queueForAgent(id, () => this.#reviews.fixTests(id, fix));
  }

  /**
   * The merge request threads the user handed to the task's agent (ADR-256), queued like a review: the task's running
   * session is asked to read them, now or once it waits for input; without one, the session the user resumes is.
   */
  askToAddressThreads(id: string, comments: MergeRequestComments): PromptDelivery {
    return this.#queueForAgent(id, () => this.#reviews.addThreads(id, comments));
  }

  /** Queues the user's request for task `id`'s agent with `queue`, gives it work again and asks its session to read. */
  #queueForAgent(id: string, queue: () => void): PromptDelivery {
    // Only to refuse an unknown or ended task (`not_found`).
    this.#tasks.task(id);
    queue();
    this.#backToWork(id);
    this.#coordination.reviewed(id);
    return this.#sessions.runningOfTask(id)?.askToRead() ?? "on_resume";
  }

  /** Task `id`'s agent got work again, so its work is no longer waiting for review (ADR-213). */
  #backToWork(id: string): void {
    if (!this.#tasks.takeOutOfReview(id)) return;
    this.#reviewReturns.gaveWork(id);
    this.#boardItems.backToWork(this.#tasks.task(id));
  }

  /** Task `id`'s agent answered the work it got again without changing anything, so it hands its work back (ADR-258). */
  #backInReview(id: string): void {
    const back = this.#tasks.backInReview(id);
    if (back !== undefined) this.#boardItems.handedOver(back);
  }

  /** The prompt for what waits unread for a session: its task's review comments and messages, and its updates. */
  #readRequestPrompt(session: { id: string; supervisor: boolean; task: string | null }): string | undefined {
    // The one session of a change reads what waits for every part it works on (ADR-265).
    const tasks = this.#worksOn(session.task);
    return readRequestPrompt({
      reviewComments: tasks.reduce((unread, task) => unread + this.#reviews.unread(task), 0),
      pipelineFix: tasks.some((task) => this.#reviews.pipelineFixUnread(task)),
      testFix: tasks.some((task) => this.#reviews.testFixUnread(task)),
      mergeRequestThreads: tasks.some((task) => this.#reviews.threadsUnread(task)),
      handoffMoved: session.task !== null && this.#handoffs.waiting(session.task),
      roundUndone: tasks.some((task) => this.#rounds.undoneUntold(task)),
      refreshed: tasks.some((task) => this.#rounds.refreshedUntold(task)),
      ...this.#coordination.unread(session, tasks),
      trustNotice: this.#miseTrust.waiting(trustRecipientOf(session)),
      ...this.#parking.unread(session.id),
    });
  }

  /** The tasks the session of `task` works on (ADR-265): for a session without a task, none. */
  #worksOn(task: string | null): string[] {
    return task === null ? [] : this.#tasks.worksOn(task);
  }

  /** The unread review comments, pipeline fix, test fix and merge request comments of session `caller`'s own task (`get_review_comments`), which now count as read. */
  takeReviewComments(caller: string | null): UnreadReview & { otherParts: PartReview[] } {
    const own = this.#ownTask(caller, "has review comments").task;
    // The one session of a change reads the reviews of the other parts it works on with its own (ADR-265).
    const otherParts = this.#worksOn(own)
      .filter((task) => task !== own)
      .map((task) => ({ task, repo: this.#tasks.task(task).repo, ...this.#reviews.take(task) }))
      .filter((part) => !isEmpty(part));
    return { ...this.#reviews.take(own), otherParts };
  }

  /**
   * A message from session `caller` to the session of a task it proposed (`send_message`, ADR-68); the task's agent
   * reads it with `get_messages`.
   */
  sendMessage(caller: string | null, task: string, text: string): SendMessageResult {
    const sent = this.#coordination.send(caller, task, text);
    // The proposer steering the task gives its agent work again, like the user's review.
    this.#backToWork(task);
    return sent;
  }

  /** A question from session `caller`'s own task to the task's proposer (`ask_proposer`, ADR-160). */
  askProposer(caller: string | null, text: string): PromptDelivery {
    const own = this.#ownTask(caller, "has a proposer to ask");
    return this.#coordination.ask(own.task, own.session, text);
  }

  /** The unread messages to session `caller`'s own task (`get_messages`), which now count as read. */
  takeMessages(caller: string | null): TaskMessage[] {
    // The one session of a change reads the messages to every part it works on (ADR-265).
    return this.#worksOn(this.#ownTask(caller, "gets messages").task).flatMap((task) => this.#coordination.takeMessages(task));
  }

  /** Where the work session `caller`'s own task builds on is now (`get_handoff`, ADR-144), whose head now counts as read. */
  async readHandoff(caller: string | null): Promise<TaskHandoffState | null> {
    return this.#handoffs.read(this.#ownTask(caller, "has a handoff").task);
  }

  /** Session `caller` and the task it runs, for a tool only a task's session has: `bad_request` "only a session that runs a task in Trackwall <what>" otherwise. */
  #ownTask(caller: string | null, what: string): { session: string; task: string } {
    const task = caller === null ? null : this.session(caller).task;
    if (caller === null || task === null) throw new DomainError("bad_request", `only a session that runs a task in Trackwall ${what}`);
    return { session: caller, task };
  }

  /** The unread updates on the work session `caller` delegated (`get_updates`), which now count as read. */
  takeUpdates(caller: string | null): { updates: TaskUpdate[]; dropped: number } {
    return this.#coordination.takeUpdates(caller);
  }

  /** A task's verification has its verdict (ADR-64), which goes to the task's proposer (ADR-68). */
  verificationFinished(verification: Verification): void {
    this.#coordination.verificationFinished(verification);
  }

  /** The pipeline of the merge request from a task's branch failed (ADR-154): the task's proposer hears of it. */
  pipelineFailed(task: string, mergeRequest: MergeRequest): void {
    this.#coordination.pipelineFailed(task, mergeRequest);
  }

  /** Waits until a session or task needs someone, at most `timeoutMs`; a session cannot wait for itself. */
  waitFor(caller: string | null, target: WaitTarget, timeoutMs: number, signal: AbortSignal): Promise<WaitOutcome> {
    const first = this.#waitOutcome(target);
    if (caller !== null && first.session?.id === caller) throw new DomainError("bad_request", "a session cannot wait for itself");
    return waitUntilSettled(() => this.#waitOutcome(target), timeoutMs, signal);
  }

  #waitOutcome(target: WaitTarget): WaitOutcome {
    if ("session" in target) {
      const session = this.session(target.session);
      return outcome(sessionWaitStatus(session), { task: session.task === null ? null : this.task(session.task), session });
    }
    const task = this.#tasks.find(target.task);
    if (task) {
      // A part of a change with one session is followed by the lead part's session (ADR-265).
      const worker = this.#tasks.sessionTask(task.id);
      const session = this.#sessions.views().find((s) => s.task === worker) ?? null;
      const status = session ? sessionWaitStatus(session) : this.#tasks.busy(task.id) ? "starting" : "no_session";
      return outcome(status, { task, session });
    }
    const approving = this.#proposals.approving(target.task);
    if (approving) return outcome("starting", { proposal: approving });
    const proposal = this.#proposals.find(target.task);
    if (proposal) return outcome("proposal_pending", { proposal });
    const rejection = this.#proposals.rejection(target.task);
    if (rejection) return outcome("proposal_rejected", { rejectionReason: rejection.reason });
    throw new DomainError("not_found", `no task or task proposal ${target.task}`);
  }

  /**
   * A task the user typed; its agent asks before tools unless the user chose `auto` (ADR-105), runs on `model`, or
   * Copilot CLI's default when it is `null` (ADR-98), with `javaNavigation` gets the Java language server (ADR-99),
   * works on board item `item` (ADR-133), which must be on the board (`not_found` otherwise), and shows in `view`
   * (ADR-137). With `handoffFrom` the user hands it the work of that task (ADR-147): it becomes that task's subtask,
   * which reads its change and reports to it as if its session had proposed it (ADR-140, ADR-143). A task run from a
   * routine (ADR-173) has the routine's `title`; a typed one has none.
   */
  async createTask(
    repo: string,
    prompt: string,
    {
      approvals = "ask",
      planFirst = false,
      model = null,
      javaNavigation = false,
      item = null,
      view = "terminal",
      title = null,
    }: Partial<TaskOptions> & { title?: string | null } = {},
    handoffFrom: string | null = null,
  ): Promise<Task> {
    await this.#assertOnBoard(item);
    // `task` throws `not_found` for a task that is not on the list, before a worktree exists.
    const proposedBy = handoffFrom === null ? null : { session: null, supervisor: false, task: this.task(handoffFrom).id };
    const origin = {
      id: randomUUID(),
      title,
      proposedBy,
      model,
      approvals,
      planFirst,
      javaNavigation,
      item,
      view,
      change: null,
      retryOf: null,
    };
    const task = await this.#tasks.create(repo, prompt, origin);
    // The user handed the repo the work from the Impact tab, so the daemon's proposal for it is done (ADR-198).
    if (handoffFrom !== null) this.#impactProposals.replacedBy(handoffFrom, [repo]);
    return task;
  }

  /** A change the user typed (ADR-171): a task per part, see `AgentTasks.createChange`; `item` must be on the board. */
  async createChange({ title, prompt, parts, approvals, model, item, view, sessions }: ChangeRequest): Promise<CreatedChange> {
    await this.#assertOnBoard(item);
    const prompts = parts.map((part) => ({ repo: part.repo, prompt: changePartPrompt(prompt, part) }));
    const origin = { title, proposedBy: null, model, approvals, javaNavigation: false, item, view };
    return this.#tasks.createChange(prompts, origin, undefined, sharedSession(sessions, prompt, parts));
  }

  /**
   * Where session `caller`'s agent writes down what it finds (ADR-133): the task it works on, and that task's board item
   * while the item is still on the board; both `null` for a session without a task.
   */
  async findingsPlace(caller: string | null): Promise<{ task: string | null; item: string | null }> {
    const task = caller === null ? null : this.session(caller).task;
    const item = task === null ? null : this.task(task).item;
    return { task, item: await this.#itemOnBoard(item) };
  }

  /** `item` while it is still on the board, `null` once the user removed it (or for none). */
  async #itemOnBoard(item: string | null): Promise<string | null> {
    return item !== null && (await this.#deps.boardHas(item)) ? item : null;
  }

  async #assertOnBoard(item: string | null): Promise<void> {
    if (item !== null && !(await this.#deps.boardHas(item))) throw new DomainError("not_found", `no board item ${item}`);
  }

  /**
   * What the New session form offers on this computer: whether Java navigation can start now, or why not (ADR-99), and
   * which tasks run in Copilot CLI's sandbox and whether it can run here (ADR-181), and above how many running tasks a
   * start warns (ADR-248).
   */
  async startOptions(): Promise<StartOptions> {
    return {
      javaNavigation: this.javaNavigationState(),
      sandbox: await this.sandboxState(),
      runningTasksWarning: runningTasksWarningState(() => this.#deps.repos.runningTasksWarning(), daemonComputer()),
    };
  }

  /** Which tasks run in Copilot CLI's sandbox, and why it cannot run here (ADR-181); `invalid_config` for a bad `sandbox` key. */
  async sandboxState(): Promise<SandboxState> {
    return sandboxState(this.#deps.repos.sandboxSettings(), await this.#deps.env(), this.#sandboxHost);
  }

  /** Whether Java navigation can start now, or why not (ADR-99); `null` without `javaNavigation` in `workspace.yaml`. */
  javaNavigationState(): JavaNavigationState {
    return javaNavigationState(this.#javaNavigation.readiness());
  }

  /**
   * The user's retry of a task on another model (ADR-233), see `AgentTasks.retry`; the task's board item goes with it
   * while it is still on the board.
   */
  async retryTask(id: string, model: string | null): Promise<Task> {
    return this.#tasks.retry(id, model, await this.#itemOnBoard(this.task(id).item));
  }

  /**
   * The user's Resume; with `model` the task runs on it from now on (ADR-206). A paused task's service that ran at the
   * pause starts again once its session runs (ADR-253); a start the service refuses (its config no longer trusted, the
   * repo's port held by another task's lease) goes to the log, and the task runs without it, as the Services view shows.
   */
  async resumeTask(id: string, model?: string | null): Promise<Task> {
    const service = this.#tasks.task(id).paused?.service ?? null;
    const resumed = await this.#tasks.resume(id, model);
    if (service !== null)
      await this.#deps.startTaskService(resumed, service).catch((err: unknown) => {
        this.#deps.log(`task ${id} resumed without its service: ${messageOf(err)}`);
      });
    return resumed;
  }

  /**
   * The user's pause of a task (ADR-253): its running sessions stop as with Stop, then its automatic reviews and, through
   * the facade, the rest of its work; the task is saved as paused once all of it stopped. Only from the UI.
   */
  pauseTask(id: string): Promise<PausedTask> {
    return this.#tasks.pause(id, async (task) => {
      const sessions = await this.#stopTaskSessions(id);
      const reviews = this.#autoReviews.stop(id);
      if (reviews !== null) await reviews;
      const work = await this.#deps.stopTaskWork(task);
      const own = [...(sessions.length > 0 ? ["the session"] : []), ...(reviews !== null ? ["the automatic review"] : [])];
      return { service: work.service, stopped: [...own, ...work.stopped] };
    });
  }

  /**
   * `resume_task` from session `caller` (`null`: an agent outside Trackwall, the user's program, which resumes any task,
   * ADR-90): the supervisor resumes any task, a main session only the tasks it proposed, a task session none. No agent
   * resumes a task the user paused (ADR-253), nor one the daemon stopped at its token budget (ADR-237): the Resume that gives it the budget again is the
   * user's. Returns the task and its new session.
   */
  async resumeTaskFor(caller: string | null, id: string): Promise<{ task: Task; session: Session }> {
    const task = this.#tasks.task(id);
    const session = caller === null ? null : this.session(caller);
    if (session?.task != null) throw new DomainError("bad_request", `a task session resumes no task; ask the user to resume task ${id}`);
    if (session && !isSupervisor(session) && proposerOf(task.proposedBy) !== proposerKeyOf(session))
      throw new DomainError("bad_request", `task ${id} was not proposed by this session; ask the user to resume it`);
    const onlyUser = this.#tasks.onlyUserResumes(id);
    if (onlyUser !== null) throw new DomainError("bad_request", `task ${id} ${onlyUser}; ask the user to resume it`);
    const resumed = await this.#tasks.resume(id);
    return { task: resumed, session: this.#sessionOfTask(id) };
  }

  /** The folder the session of task `id` runs in when it is not the task's worktree: a change's folder, for its lead part (ADR-265); `null` otherwise. */
  changeFolderOf(id: string): string | null {
    const folder = this.#tasks.sessionFolder(id);
    return folder === this.#tasks.task(id).worktree ? null : folder;
  }

  /** A task by identifier (`not_found` when it does not exist or the user ended it). */
  task(id: string): Task {
    return this.#tasks.task(id);
  }

  /** Every task until it ends. */
  tasks(): Task[] {
    return this.#tasks.list();
  }

  /** A task, or `undefined` when there is no such task (unknown or ended). */
  findTask(id: string): Task | undefined {
    return this.#tasks.find(id);
  }

  /**
   * A task named next to a repo, which must belong to it: `not_found` for an unknown or ended task, `bad_request` for a
   * task of another repo. Without `repo`, any task.
   */
  taskOfRepo(id: string, repo: string | undefined): Task {
    const task = this.#tasks.task(id);
    if (repo !== undefined && task.repo !== repo) throw new DomainError("bad_request", `task ${id} is in ${task.repo}, not in ${repo}`);
    return task;
  }

  taskChanges(id: string): Promise<TaskChanges> {
    return this.#tasks.changes(id);
  }

  /** The task's rounds and whether its newest one can be undone now (ADR-168). */
  taskRounds(id: string): Promise<TaskRounds> {
    return this.#rounds.list(id);
  }

  /** One round's files and diff (ADR-168). */
  taskRoundChanges(id: string, round: number): Promise<WorkingTreeChanges> {
    return this.#rounds.changes(id, round);
  }

  /** The user undoes the task's newest standing round (ADR-168); its agent hears of it. Only from the UI. */
  undoTaskRound(id: string, round: number): Promise<TaskRounds> {
    return this.#rounds.undo(id, round);
  }

  /**
   * The user's refresh of a task from its base branch (ADR-245): the newest commits merged into the task branch, its
   * round commits squashed first, or the files the merge would conflict in, with nothing changed. Only from the UI.
   */
  refreshTask(id: string): Promise<TaskRefresh> {
    return this.#tasks.refresh(id, async (task) => {
      const done = await this.#rounds.refreshWithRoundsSquashed(id, (squash) => refreshTask(task, this.#deps.vcs, squash));
      return done.result;
    });
  }

  /** The user's push of the task branch, with the round commits the remote does not have yet squashed (ADR-168). */
  pushWithRoundsSquashed(id: string, push: (source: string | undefined) => Promise<void>): Promise<void> {
    return this.#rounds.pushWithRoundsSquashed(id, push);
  }

  /** The user's automatic review of a task's changes (ADR-182) or check against the repo's rules (ADR-234), or the one running. */
  startAutoReview(id: string, kind: AutoReviewKind): Promise<AutoReview> {
    return this.#autoReviews.start(id, kind);
  }

  /** The task's last automatic review of the kind (ADR-182, ADR-234); `null` without one. */
  autoReview(id: string, kind: AutoReviewKind): AutoReview | null {
    return this.#autoReviews.get(id, kind);
  }

  /** The task's last rules check (ADR-234), and whether its changes moved on after it, for its evidence (ADR-276). */
  rulesCheck(id: string): Promise<FreshAutoReview | null> {
    return this.#autoReviews.withFreshness(id, "rules");
  }

  /** What the task's conversation has used so far, and on which models (ADR-228), for its evidence (ADR-276). */
  taskConversationUse(id: string): Promise<ConversationUse> {
    return this.#tasks.conversationUse(id);
  }

  /** Stops the task's running automatic review of the kind (ADR-182, ADR-234). */
  cancelAutoReview(id: string, kind: AutoReviewKind): Promise<AutoReview | null> {
    return this.#autoReviews.cancel(id, kind);
  }

  /** Other tasks of the same repo that change the same files (ADR-44). */
  taskSharedFiles(id: string): Promise<TaskSharedFiles[]> {
    return this.#tasks.sharedFiles(id);
  }

  /** How the task's Java language server is doing (ADR-124); `null` for a task without Java navigation. */
  taskJavaNavigation(id: string): Promise<JavaNavigationStatus | null> {
    return this.#tasks.javaNavigationStatus(id);
  }

  /** How a session's jdtls is doing: its task's, or a repo session's own (ADR-175); `null` without Java navigation. */
  async sessionJavaNavigation(id: string): Promise<JavaNavigationStatus | null> {
    const session = this.#sessions.get(id);
    if (session.task !== null) return this.#tasks.javaNavigationStatus(session.task);
    if (!this.#sessions.startOf(id).javaNavigation) return null;
    const view = this.#sessions.view(session);
    return this.#javaNavigation.status(id, view.run.kind === "exited" ? null : new Date(view.startedAt));
  }

  /** Every task's worktree for the cleanup of old worktrees (ADR-210). */
  taskWorktrees(): Promise<TaskWorktree[]> {
    return this.#tasks.worktrees(new Date());
  }

  /** How much disk a task's worktree takes (ADR-210). */
  taskWorktreeSize(id: string): Promise<TaskWorktreeSize> {
    return this.#tasks.worktreeSize(id);
  }

  /** Whether a file task `id` changed was written after `sinceMs` (ADR-304): its test reports may be about earlier changes. */
  taskChangedSince(id: string, sinceMs: number): Promise<boolean> {
    return this.#tasks.changedSince(id, sinceMs);
  }

  /** One hash of what a task's worktree holds (ADR-209): a verification keeps the one its run started on. */
  taskFingerprint(id: string): Promise<string> {
    return this.#tasks.fingerprint(id);
  }

  /** How much task `id` changed, for its report's update (ADR-207); `null` when git cannot say (a worktree deleted by hand). */
  #reportedChanges(id: string): Promise<ReportedChanges | null> {
    return this.taskChangesSummary(id).then(
      ({ commits, uncommitted, files, filesTruncated }) => ({ commits, uncommitted, files: files.length, filesTruncated }),
      (err: unknown) => {
        this.#deps.log(`task ${id}: changes for its report: ${String(err)}`);
        return null;
      },
    );
  }

  /** A task's changes without the diff, for an agent (the MCP tool `get_session`). */
  taskChangesSummary(id: string): Promise<TaskChangesSummary> {
    return this.#tasks.summary(id);
  }

  /** A task's changes with their diff for an agent (MCP tool `get_task_changes`), under `paths`, the diff cut within `maxPatchBytes`. */
  agentTaskChanges(id: string, maxPatchBytes: number, paths: readonly string[]): Promise<AgentTaskChanges> {
    return this.#tasks.agentChanges(id, maxPatchBytes, paths);
  }

  openTaskEditor(id: string): void {
    this.#tasks.openEditor(id);
  }

  /** A file of a session's conversation in VS Code at `line` (ADR-107), only inside the session's working directory. */
  openConversationFile(id: string, path: string, line: number): void {
    this.#deps.openEditor(this.#conversationOf(id).fileOf(path), line);
  }

  /**
   * The user hands a task they started to the supervisor (ADR-155): from then on its updates go to the supervisor, which
   * may send it messages, and the supervisor is told at once.
   */
  handToSupervisor(id: string): Task {
    const task = this.#tasks.handToSupervisor(id);
    this.#coordination.taskHanded(task);
    return task;
  }

  /** The files the repo root's `.worktreeinclude` names, copied into the task's existing worktree again (ADR-61). */
  copyIncludedFilesAgain(id: string): Promise<Task> {
    return this.#tasks.copyIncludedFilesAgain(id);
  }

  /** The task worktree's mise config against the one the user trusted (ADR-59). */
  taskMiseConfig(id: string): Promise<TaskMiseConfig> {
    return this.#tasks.miseConfig(id);
  }

  /** The user trusts the worktree's mise config they saw (`digest`), only from the UI (ADR-59). */
  async trustTaskMiseConfig(id: string, digest: string): Promise<TaskMiseConfig> {
    const { repo } = this.task(id);
    const trusted = await this.#tasks.trustMiseConfig(id, digest);
    this.miseTrusted({ repo, task: id });
    return trusted;
  }

  /** The run settings of the task's repo against those its sandboxed tasks keep (ADR-181 addendum). */
  taskRunSettings(id: string): Promise<TaskRunSettings> {
    return this.#tasks.runSettings(id);
  }

  /** The user accepts the run settings of the task's repo they reviewed (`digest`), only from the UI (ADR-181 addendum). */
  acceptTaskRunSettings(id: string, digest: string): Promise<TaskRunSettings> {
    return this.#tasks.acceptRunSettings(id, digest);
  }

  /**
   * Runs `run`, which session `caller` asked for and which needs the mise config of `target` trusted (a mise task, a
   * verification or a service; ADR-92). A refusal (`mise_unavailable`) is remembered, so the session hears when the
   * user trusts the config; any try drops what an earlier refusal waited for.
   */
  async runNeedingMiseTrust<T>(caller: string | null, target: MiseTarget, run: () => Promise<T>): Promise<T> {
    const session = caller === null ? undefined : this.#sessions.find(caller);
    if (session === undefined) return run();
    const recipient = trustRecipientOf(session);
    this.#miseTrust.forget(recipient);
    try {
      return await run();
    } catch (err) {
      // A session that closed meanwhile, or a task that ended, has nobody to tell; a task's next session does.
      const stillThere = "task" in recipient ? this.#tasks.find(recipient.task) !== undefined : this.#sessions.has(session.id);
      if (err instanceof DomainError && err.code === "mise_unavailable" && stillThere) this.#miseTrust.refused(recipient, target);
      throw err;
    }
  }

  /**
   * The user trusted the mise config of `target` (ADR-92): the repo root's (`mise trust`) or a task worktree's. Every
   * running session a run there was refused to is asked to run it again, now or after its turn. Called inside the
   * user's trust action, which a session's failure must not fail: the trust is stored by then.
   */
  miseTrusted(target: MiseTarget): void {
    for (const recipient of this.#miseTrust.trusted(target)) {
      const session = this.#runningOf(recipient);
      if (session === undefined) {
        this.#miseTrust.notReached(recipient);
        continue;
      }
      try {
        session.askToRead();
      } catch (err) {
        this.#deps.log(`session ${session.id}: telling it the user trusted the mise config: ${String(err)}`);
      }
    }
  }

  /**
   * The worktree a mise task of the task runs in, while its mise config is the trusted one, and the task port its runs
   * get; for the `mise` module (ADR-59, ADR-61).
   */
  /** The worktree of task `id` of `repo` for the user's shell (ADR-185); refused while the task is being ended. */
  taskWorktreeForShell(id: string, repo: string): string {
    return this.#tasks.worktreeForShell(id, repo);
  }

  trustedTaskWorktree(id: string, repo: string): Promise<{ worktree: string; port: number }> {
    return this.#tasks.trustedWorktree(id, repo);
  }

  /** What a reproduction check of task `id` works with (ADR-227), for the `reproduction` module. */
  reproSubject(id: string): ReturnType<AgentTasks["reproSubject"]> {
    return this.#tasks.reproSubject(id);
  }

  /** Where task `id`'s reproduction check copy is, also while the task is being ended (ADR-227). */
  reproCopyOf(id: string): { repo: string; copy: string } {
    return this.#tasks.reproCopyOf(id);
  }

  /** The copy of a reproduction check of the task, while its mise config is the trusted one, for the `mise` module (ADR-227). */
  trustedReproCopy(id: string, repo: string): Promise<{ dir: string; port: number }> {
    return this.#tasks.trustedReproCopy(id, repo);
  }

  /**
   * The user closes a task whose agent said its work is over (ADR-282): what runs for it stops as a pause stops it, then
   * it ends with its branch kept, refused like "End task" when work outside the branch would be lost, and its board item
   * goes to done once no task is left on it. Refused while its agent is in a turn again, whose work the stop would cut.
   */
  async closeTask(id: string): Promise<void> {
    this.#tasks.assertReadyToClose(id);
    if (inTurn(this.#sessions.runningOfTask(id)?.view()?.state?.state))
      throw new DomainError("bad_request", "the task's agent is working again; close the task once its turn ends");
    // Before anything stops: a Close the user has to answer leaves the task as it was.
    await this.#tasks.refuseLossOnEnd(id);
    const { item } = this.#tasks.task(id);
    await this.#stopTaskSessions(id);
    await this.#deps.stopTaskWork(this.#tasks.task(id));
    await this.removeTask(id, true, false);
    if (item !== null) this.#boardItems.closed(item);
  }

  /** Stops every running session of task `id`, and returns them. */
  async #stopTaskSessions(id: string): Promise<Session[]> {
    const sessions = this.#sessions.views().filter((s) => s.task === id && s.run.kind !== "exited");
    await Promise.all(sessions.map((session) => this.#deps.procs.stop(sessionOwner(session.id))));
    return sessions;
  }

  /** The user keeps open a task whose agent said its work is over (ADR-282): it stays in review. */
  keepTaskOpen(id: string): Task {
    return this.#tasks.keepOpen(id);
  }

  /** Ends task `id`; `keptInstead` names the other attempt at it the user keeps from a comparison (ADR-252). */
  async removeTask(
    id: string,
    keepBranch: boolean,
    discardChanges: boolean,
    discardFingerprint?: string,
    keptInstead: string | null = null,
  ): Promise<void> {
    // Its reviewer runs in the worktree, which the removal refuses while a process of Trackwall is in it. Without one,
    // the removal starts at once, so a change computation that comes after it refuses.
    const stopping = this.#autoReviews.stop(id);
    if (stopping !== null) await stopping;
    const { item } = this.#tasks.task(id);
    const ended = await this.#tasks.remove(id, keepBranch, discardChanges, discardFingerprint, keptInstead);
    // The task that was still at work may have been the last one on its item not in review, or the last one on it.
    if (item !== null) this.#boardItems.removed(item);
    this.#autoReviews.forget(id);
    this.#reviews.take(id);
    this.#miseTrust.forget({ task: id });
    this.#handoffs.forget(id);
    this.#rounds.forget(id);
    this.#reviewReturns.forget(id);
    this.#coordination.taskEnded(id);
    this.#deps.onTaskRemoved(ended);
  }

  /** A start in a terminal; a new id by default, and for a repo or free session what it started with (ADR-175). */
  async #launch({ id = randomUUID(), ...spec }: Omit<TerminalLaunch, "id"> & { id?: string }, start = PLAIN_START): Promise<Session> {
    this.#assertNotListed(id);
    return this.#listed(await this.#launcher.terminal({ id, ...spec }), start);
  }

  /**
   * A task's session in the task's view (ADR-137), under a new id: the task's conversation is under the task's id in a
   * terminal and under Copilot CLI's id in the conversation view, which it resolves to.
   */
  async #launchTask({ repo, cwd, task, args, ...start }: TaskLaunch): Promise<string | undefined> {
    const place = { repo, supervisor: false, cwd, task };
    if (start.view === "terminal") {
      const { promptOnStart, hasConversation, lspServers, conversation } = start;
      await this.#launch({ ...place, args, promptOnStart, hasConversation, conversation, lspServers });
      return undefined;
    }
    const started = await this.#launcher.conversation({
      id: randomUUID(),
      ...place,
      args,
      load: start.load,
      firstMessage: start.firstMessage,
      mode: start.mode,
    });
    this.#listed(started);
    return started.session.conversation;
  }

  /** A started session joins the list. */
  #listed({ session, miseEnv, mise }: StartedSession, start = PLAIN_START): Session {
    this.#sessions.add({ session, miseEnv, mise }, start);
    // A review or a message sent while the task had no running session (ADR-62, ADR-68); the prompt names only what is
    // unread, and nothing is typed when nothing is. Not the updates of a new supervisor or main session: the user starts
    // those to talk, and the next update asks them anyway.
    if (session.task !== null) session.askToRead();
    // A move of the handing branch before a daemon restart, or while the task had no session (ADR-144).
    if (session.task !== null) void this.#handoffs.check(session.task);
    return this.#sessions.view(session);
  }

  async stop(id: string): Promise<Session> {
    const session = this.#sessions.get(id);
    await this.#deps.procs.stop(sessionOwner(id));
    return this.#sessions.view(session);
  }

  /**
   * How the environment mise would give the running session now differs from the one it started with (ADR-119);
   * `change: null` for none, and for an ended session, which starts with the new one anyway.
   */
  async environmentChange(id: string): Promise<EnvironmentCheck> {
    const session = this.#sessions.get(id);
    if (!this.#sessions.isRunning(session)) return { change: null };
    const { miseEnv, mise } = await this.#launcher.mise({ repo: session.repo, task: session.task });
    return { change: this.#sessions.environmentChange(id, miseEnv, mise) };
  }

  /**
   * A running session stops and starts again with its conversation (ADR-119), the way a daemon restart resumes it
   * (ADR-95): a task's session as Resume does, the supervisor, a free session and a repo session under their id. The
   * new start reads the environment, `agentSecrets` and tool permissions again. A repo or free session gives up its
   * place in the list before the start, since an id is listed once, so a failed start leaves it out of the list;
   * Copilot CLI still keeps its conversation. A `model` (ADR-206; `null` for Copilot CLI's default) is the one the new
   * start runs on and the session keeps: a task in `tasks.json`, the supervisor as `supervisorModel`, which every start
   * of it reads, saved first, so like a task's it stays the user's choice when the start then fails.
   */
  async restart(id: string, model?: string | null): Promise<Session> {
    const session = this.#sessions.get(id);
    if (this.#restarting.has(id)) throw new DomainError("bad_request", "the session is already restarting");
    if (!this.#sessions.isRunning(session)) throw new DomainError("bad_request", "the session has ended; start it again instead");
    const { supervisor, task } = session;
    if (supervisor && model !== undefined) this.#deps.repos.setSupervisorModel(model);
    const left = this.#sessions.resumable(session);
    this.#restarting.add(id);
    try {
      // What can refuse the start (a bad name in `agentSecrets`, a bad `supervisorModel`, Copilot CLI gone) refuses it before the stop, so the
      // session goes on as it was.
      await this.#launcher.inputs(session);
      // The user may have stopped or closed the session meanwhile: it is not started again behind their back.
      if (this.#sessions.find(id) !== session || !this.#sessions.isRunning(session))
        throw new DomainError("bad_request", "the session has ended; start it again instead");
      await this.#deps.procs.stop(sessionOwner(id));
      if (task === null && !supervisor) this.#unlist(session);
      return await this.#resumeLeft(left, model).catch(async (err: unknown) => {
        // Out of the list, it can never be closed, so its jdtls index goes now (ADR-175).
        if (left.javaNavigation) await this.#javaNavigation.remove(id, `session ${id}`);
        throw err;
      });
    } finally {
      this.#restarting.delete(id);
    }
  }

  /** Answers a running session's approval from outside its terminal (ADR-66); see `LiveSession.answerDialog`. */
  answerDialog(id: string, dialog: string, answer: DialogAnswer): Session {
    const session = this.#sessions.get(id);
    // The state after the hooks already written, so that an approval just answered in the terminal is not answered again.
    if (!this.#sessions.isRunning(session)) throw new DomainError("dialog_changed", "the session is no longer running");
    session.answerDialog(dialog, answer);
    return this.#sessions.view(session);
  }

  /**
   * "Always allow" in a running task session's approval (ADR-249): the tool the dialog offers goes into `alwaysAllow`
   * for the task's repo, then the approval gets its plain "Yes". Over ACP no dialog offers one, so it is `bad_request`.
   */
  alwaysAllowDialog(id: string, dialog: string): Session {
    const session = this.#sessions.get(id);
    if (!this.#sessions.isRunning(session)) throw new DomainError("dialog_changed", "the session is no longer running");
    const repo = session.repo;
    if (repo === null || session.task === null) throw new DomainError("bad_request", "Always allow is offered only in a task");
    const shown = this.#sessions.view(session).dialog;
    if (shown?.id !== dialog)
      throw new DomainError("dialog_changed", "the dialog is no longer on the session's screen; it was answered or it changed");
    const yes = shown.kind === "approval" ? yesOption(shown) : undefined;
    if (shown.kind !== "approval" || shown.alwaysAllow === undefined || yes === undefined)
      throw new DomainError("bad_request", "this approval cannot be always allowed");
    this.#deps.repos.alwaysAllow({ repo, tool: shown.alwaysAllow });
    // Checks again that the same dialog is on the screen, so a key never goes into another one.
    session.answerDialog(dialog, yes);
    return this.#sessions.view(session);
  }

  /** The user's Deliver now for what waits unread for a running session's agent (ADR-159). */
  deliverReadRequest(id: string): Session {
    const session = this.#sessions.get(id);
    if (!this.#sessions.isRunning(session)) throw new DomainError("bad_request", "the session has ended");
    session.deliverNow();
    return this.#sessions.view(session);
  }

  /**
   * Text session `caller`'s agent asks to put on the user's clipboard (`copy_to_clipboard`, ADR-180): it waits in the
   * session's panel until the user copies it there. The daemon never writes a clipboard: in a container it has none of
   * the user's, and an agent must not change what the user pastes without a click.
   */
  askToCopy(caller: string | null, text: string): void {
    const session = caller === null ? undefined : this.#sessions.find(caller);
    if (session === undefined || !this.#sessions.isRunning(session))
      throw new DomainError("bad_request", "only a running session in Trackwall can ask to copy; give the user the text in your answer");
    session.copyRequest.ask(text);
  }

  /** The user copied or dismissed the copy request `request` of session `id` (ADR-180). */
  clearCopyRequest(id: string, request: string): Session {
    const session = this.#sessions.get(id);
    session.copyRequest.clear(request);
    return this.#sessions.view(session);
  }

  /**
   * Brings back the checkpoint of an ended repo session without approvals (ADR-308) into the repo's working copy,
   * after keeping the working copy as it is in another checkpoint, which it returns.
   */
  async restoreCheckpoint(id: string): Promise<{ before: SessionCheckpoint }> {
    const session = this.#sessions.get(id);
    const { checkpoint } = this.#sessions.startOf(id);
    if (checkpoint === null || session.repo === null) throw new DomainError("bad_request", "the session has no checkpoint");
    // A restart stops the session before it starts again: between the two it has ended, but it is not over.
    if (this.#restarting.has(id) || this.#deps.procs.state(sessionOwner(id))?.kind !== "exited")
      throw new DomainError("bad_request", "the session is still running; stop it before restoring its checkpoint");
    return { before: await this.#repoSessionGuards.restore(session.repo, id, checkpoint) };
  }

  /**
   * Closes an ended session: it disappears from the list, and its files from the state directory. The session's task
   * stays; a repo or free session with a conversation is kept as closed recently, to be resumed (ADR-310).
   */
  async dismiss(id: string): Promise<SessionList> {
    await this.#parking.close(id);
    return this.sessions();
  }

  /** The parked sessions and the sessions closed recently, newest first (ADR-310). */
  parked(): ParkedSession[] {
    return this.#parking.list();
  }

  /** Puts a repo or free session away with its name and handoff, to be resumed later by the user alone (ADR-310). */
  park(id: string, title: string, handoff: string): Promise<ParkedSession> {
    return this.#parking.park(id, title, handoff);
  }

  /** Starts a parked or recently closed session again under its id with its conversation (ADR-310). */
  resumeParked(id: string): Promise<Session> {
    return this.#parking.resume(id);
  }

  /** Asks the running session's agent to write the handoff for Park (ADR-311). */
  askHandoff(id: string): Session {
    return this.#sessions.view(this.#parking.askHandoff(id));
  }

  /** The handoff the agent of session `caller` wrote with `write_park_handoff` (ADR-311), for the user's Park form. */
  writeParkHandoff(caller: string | null, handoff: string): void {
    this.#parking.writeParkHandoff(caller, handoff);
  }

  /** Removes a parked or recently closed session's entry (ADR-310). */
  removeParked(id: string): ParkedSession[] {
    return this.#parking.remove(id);
  }

  /** A session terminal: first the screen image, then live output, and `onClosed` when the session disappears. */
  attach(id: string, viewer: ScreenViewer, onSnapshot: (snapshot: string) => void, onClosed: () => void): SessionWindow {
    const session = this.#sessions.get(id);
    if (!(session instanceof LiveSession)) throw new DomainError("bad_request", `session ${id} shows as a conversation, not a terminal`);
    return session.attach(viewer, onSnapshot, onClosed);
  }

  /** A session's conversation view (ADR-107): all entries, then the changed ones, and `closed` when the session disappears. */
  attachConversation(id: string, viewer: ConversationViewer): ConversationWindow {
    return this.#conversationOf(id).attachConversation(viewer);
  }

  /** A message from the user to a session in the conversation view (ADR-107). */
  say(id: string, text: string, attachments: readonly MessageAttachment[] = []): Session {
    const session = this.#conversationOf(id);
    if (!this.#sessions.isRunning(session)) throw new DomainError("bad_request", "the session is no longer running");
    session.say(text, attachments);
    return this.#sessions.view(session);
  }

  /**
   * The user approves the plan of task `id` (ADR-229): its running session switches to Agent mode and gets the prompt
   * to implement the plan, and the task's plan counts as approved from then on, so a resume starts in Agent mode. A task
   * without approvals planned asking before every tool, so its session starts again with its conversation instead.
   */
  async approvePlan(id: string): Promise<Task> {
    this.#tasks.assertPlanWaits(id);
    const running = this.#sessions.runningOfTask(id);
    if (!(running instanceof AcpSession)) throw new DomainError("bad_request", "the task has no running conversation; resume it first");
    if (this.#tasks.task(id).approvals === "ask") {
      await running.approvePlan(PLAN_APPROVED_MESSAGE);
      return this.#tasks.planApproved(id);
    }
    // A task without approvals planned with questions, and Copilot CLI takes `--allow-all-tools` only at its start.
    running.assertPlanApprovable();
    await this.#deps.procs.stop(sessionOwner(running.id));
    return this.#tasks.implementPlan(id, PLAN_APPROVED_MESSAGE);
  }

  /** Stops the turn of a session in the conversation view (ADR-107). */
  interrupt(id: string): Session {
    const session = this.#conversationOf(id);
    session.interrupt();
    return this.#sessions.view(session);
  }

  /** Switches the agent of a session in the conversation view to one of the modes it offers (ADR-107). */
  async setMode(id: string, mode: string): Promise<Session> {
    const session = this.#conversationOf(id);
    if (!this.#sessions.isRunning(session)) throw new DomainError("bad_request", "the session is no longer running");
    // Leaving Plan mode by hand would let the agent change files the user has not approved a plan for (ADR-229).
    if (mode !== PLAN_MODE && session.task !== null && this.#tasks.task(session.task).plan === "planning")
      throw new DomainError("bad_request", "the task's plan waits for your approval: press Approve plan to let the agent implement it");
    await session.setMode(mode);
    return this.#sessions.view(session);
  }

  #conversationOf(id: string): AcpSession {
    const session = this.#sessions.get(id);
    if (!(session instanceof AcpSession)) throw new DomainError("bad_request", `session ${id} runs in a terminal, not as a conversation`);
    return session;
  }

  /**
   * Daemon start: session files from the previous run (sessions do not outlive the daemon), the list of the sessions it
   * left running, which `resumeLeftSessions` resumes once the API listens (ADR-95), and the queues it left (ADR-115).
   */
  sweepLeftovers(): void {
    this.#left = this.#resumable.read();
    const resumedUnderId = new Set(this.#left.filter((s) => s.task === null).map((s) => s.session));
    // A task's session comes back under a new id; what waited for its task (messages, updates on its sessions' work,
    // ADR-140) waits for the new one, what waited for its old id has nobody to reach, as when it closes.
    this.#queues.restore({
      hasTask: (task) => this.#tasks.find(task) !== undefined,
      hasSession: (id) => resumedUnderId.has(id),
      hasFolder: (dir) => existsSync(dir),
    });
    try {
      rmSync(sessionsDir(this.#deps.home), { recursive: true, force: true });
    } catch (err) {
      this.#deps.log(`cleaning up the session directory: ${String(err)}`);
    }
  }

  /**
   * Daemon start, once the API listens (the sessions' hooks and MCP server need its port): the sessions that ran when
   * the previous daemon stopped go on with their conversations (ADR-95). A task's session resumes as Resume does; the
   * supervisor, a free session and a repo session start again under their id with `--resume`. One that cannot (its task
   * was ended, its repo is gone, a supervisor already runs) goes to the log, and so does a task the previous daemon
   * marked stopped at its token budget (ADR-237) or the user paused (ADR-253) before its stop ended: only the user's
   * Resume gives it the budget again or ends the pause.
   */
  async resumeLeftSessions(): Promise<void> {
    // The supervisor first: the user may start a new one meanwhile, which would leave the old conversation behind.
    const left = [...this.#left].sort((a, b) => Number(b.supervisor) - Number(a.supervisor));
    this.#left = [];
    for (const session of left) {
      const onlyUser =
        session.task !== null && this.#tasks.find(session.task) !== undefined ? this.#tasks.onlyUserResumes(session.task) : null;
      if (onlyUser !== null) {
        this.#deps.log(`not resuming session ${session.session}: task ${session.task} ${onlyUser}`);
        continue;
      }
      try {
        await this.#resumeLeft(session);
        this.#deps.log(`resumed session ${session.session} (${resumablePlace(session)})`);
      } catch (err) {
        this.#deps.log(`resuming session ${session.session}: ${String(err)}`);
        if (session.task === null) await this.#forgetLeftMain(session);
      }
    }
  }

  /**
   * A supervisor, free or repo session that did not start again and is out of the list: what waited for it has nobody
   * to reach, as when the user closes a session (ADR-115), and its jdtls index nobody to use (ADR-175).
   */
  async #forgetLeftMain({ session: id, supervisor, javaNavigation }: ResumableSession): Promise<void> {
    // Its checkpoints stay in the repo (ADR-308): the agent may have changed files nobody can restore otherwise.
    this.#coordination.sessionClosed({ id, supervisor, task: null });
    if (javaNavigation) await this.#javaNavigation.remove(id, `session ${id}`);
  }

  /** `model`, when given, replaces the model the session or its task ran on (ADR-206). */
  async #resumeLeft(left: ResumableSession, model?: string | null): Promise<Session> {
    const { repo, task } = left;
    if (task !== null) {
      await this.#tasks.resume(task, model);
      return this.#sessionOfTask(task);
    }
    const spec = sessionLaunch(left.view, left);
    if (left.supervisor) {
      const started = await this.#supervisor.resume(spec);
      this.#askToReadLeft(left.session);
      return started;
    }
    const cwd = repo === null ? await this.#deps.repos.projectsDir() : await this.#deps.repos.repoPath(repo);
    const { javaNavigation, approvals, checkpoint, runSettings } = left;
    const options = { model: model === undefined ? left.model : model, javaNavigation, approvals, checkpoint, runSettings };
    const started = await this.#launchWithOptions(spec, { repo, supervisor: false, cwd, task: null }, options);
    this.#askToReadLeft(left.session);
    return started;
  }

  /** The running session behind a proposer key: the running supervisor, a task's newest running session, or the session. */
  #runningProposer(proposer: string): AgentSession | undefined {
    const named = proposerKind(proposer);
    if (named.kind === "task") return this.#sessions.runningOfTask(named.task);
    return this.#sessions.runningWhere((s) => proposerKeyOf(s) === proposer);
  }

  /** A task's only session after resuming it, which closes its ended ones: running, or already ended when its agent exited at once. */
  #sessionOfTask(task: string): Session {
    // A part of a change with one session resumes the lead part's session (ADR-265).
    const worker = this.#tasks.sessionTask(task);
    const session = this.#sessions.views().find((s) => s.task === worker);
    if (!session) throw new Error(`task ${task} has no session after resuming`);
    return session;
  }

  /**
   * A supervisor or main session the restart brought back is asked to read the updates it had not read before the stop
   * (ADR-115), unlike a new one (`#listed`); a task's session is asked anyway.
   */
  #askToReadLeft(id: string): void {
    const session = this.#sessions.find(id);
    if (session !== undefined && this.#readRequestPrompt(session) !== undefined) session.askToRead();
  }

  /**
   * A start in the view it names, in `place`; for a repo or free session with what it started with (ADR-175): `args` go before
   * the session's own, and `lspServers` only into a terminal's plugin.
   */
  async #launchAs(
    spec: SessionLaunch,
    place: SessionPlace,
    { start = PLAIN_START, args = [], lspServers = {} }: LaunchWithOptions = {},
  ): Promise<Session> {
    if (spec.view === "terminal") return this.#launch({ ...spec, ...place, args: [...args, ...spec.args], lspServers }, start);
    this.#assertNotListed(spec.id);
    return this.#listed(await this.#launcher.conversation({ ...spec, ...place, args }), start);
  }

  /** An id is listed once: a start under a listed id is a bug in the caller, caught before anything is issued for it. */
  #assertNotListed(id: string): void {
    if (this.#sessions.has(id)) throw new Error(`session ${id} is already listed`);
  }

  /**
   * Daemon exit, before `procs.stopAll`: the sessions it stops stay in the list for the next daemon to resume (ADR-95),
   * the queues stay as they are now (ADR-115), with the user's latest typing in them, and so do the automatic reviews (ADR-182).
   */
  keepRunningSessionsForResume(): void {
    this.#autoReviews.keepForRestart();
    this.#sessions.keepRunningForResume();
    this.#queues.follow();
    this.#queues.stopFollowing();
  }

  /** Daemon exit: `procs.stopAll` stops the processes, here only the observing ends. */
  close(): void {
    this.#sessions.close();
  }

  #close(id: string): void {
    const session = this.#sessions.get(id);
    if (this.#deps.procs.state(sessionOwner(id))?.kind !== "exited") {
      throw new DomainError("bad_request", "the session is still running; stop it before closing");
    }
    const start = this.#sessions.startOf(id);
    this.#unlist(session);
    this.#coordination.sessionClosed(session);
    // A repo session's jdtls index lasts while the session does (ADR-175), and so do its checkpoints (ADR-308).
    if (start.javaNavigation) void this.#javaNavigation.remove(id, `session ${id}`);
    this.#repoSessionGuards.forget(session.repo, id, start);
  }

  /** The session leaves the list with its files; what waits for it in the coordination stays for whoever comes under its id. */
  #unlist(session: AgentSession): void {
    this.#sessions.remove(session);
    // A task's notice stays for its next session, like its reviews and messages.
    if (session.task === null) this.#miseTrust.forget({ session: session.id });
  }

  /** A turn of session `session` ended for task `task`, one of the tasks it works on. */
  #taskTurnOver(task: string, session: string): void {
    // Decided now: the next turn may start while the round is committed.
    const answeredWork = this.#reviewReturns.turnOver(task);
    // The round commit first: it tells whether the turn changed anything, it moves the branch, which the tasks it
    // handed work to then hear about (ADR-144), and which the impact proposals compare (ADR-198).
    void this.#rounds
      .turnOver(task)
      .then((changed) => {
        if (answeredWork && !changed) this.#backInReview(task);
      })
      .then(() => this.#handoffs.turnOver(task))
      // A failed handoff check does not hold back the impact proposals.
      .catch((err: unknown) => this.#deps.log(`task ${task}: after its turn: ${String(err)}`))
      .then(() => this.#impactProposals.turnOver(task, session));
  }

  /** How a session of either view tells the daemon what it did. */
  #sessionCallbacks({ id, supervisor, task }: { id: string; supervisor: boolean; task: string | null }): SessionCallbacks {
    return {
      prompt: () => this.#readRequestPrompt({ id, supervisor, task }),
      situation: () => (supervisor ? supervisorSituation(this.sessionsWithoutCycle(), id, this.#deps.taskOutcomes()) : undefined),
      onUserText: () => this.#coordination.userTyped({ id, task }),
      onPromptSent: () => {
        this.#miseTrust.promptSent(trustRecipientOf({ id, task }));
        this.#parking.promptSent(id);
        for (const worked of this.#worksOn(task)) this.#rounds.promptSent(worked);
      },
      onTurnStart: () => {
        this.#coordination.turnStarted(id);
        // A turn of the one session of a change is a turn in every part it works on (ADR-265).
        for (const worked of this.#worksOn(task)) {
          this.#reviewReturns.turnStarted(worked);
          void this.#rounds.turnStarted(worked);
        }
      },
      onTurnOver: () => {
        for (const worked of this.#worksOn(task)) this.#taskTurnOver(worked, id);
      },
      onTokenBudgetReached: async () => {
        this.#deps.log(`session ${id}: stopped at its token budget`);
        // The stop comes whatever happens to the mark: a task removed meanwhile, or `tasks.json` that cannot be written.
        try {
          if (task !== null) this.#tasks.markStoppedAtTokenBudget(task);
        } catch (err) {
          this.#deps.log(`task ${task}: marking it stopped at its token budget: ${String(err)}`);
        }
        await this.stop(id).catch((err: unknown) => {
          this.#deps.log(`session ${id}: stopping at its token budget, tried again at its next check: ${String(err)}`);
          throw err;
        });
      },
      onEvent: (event: SessionEvent) => {
        if (event.kind === "turn_ended") this.#miseTrust.turnEnded(trustRecipientOf({ id, task }));
        // The session reads its hooks inside the user's key or another session's call: news for the proposer must not fail them.
        try {
          this.#coordination.sessionEvent({ id, task }, event);
        } catch (err) {
          this.#deps.log(`session ${id}: telling the proposer: ${String(err)}`);
        }
      },
    };
  }

  /** The running session a trust notice is for: the newest one of its task, or the session itself. */
  #runningOf(recipient: TrustRecipient): AgentSession | undefined {
    if ("task" in recipient) return this.#sessions.runningOfTask(recipient.task);
    const session = this.#sessions.find(recipient.session);
    return session !== undefined && this.#sessions.isRunning(session) ? session : undefined;
  }
}
