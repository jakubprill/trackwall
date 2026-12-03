import { realpath } from "node:fs/promises";
import { arch, availableParallelism, homedir, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import {
  type AppConfig,
  type agentsApi,
  DEFAULT_TASK_BRANCH_PREFIX,
  type Diagnostics,
  EMPTY_TASK_PROMPT,
  KnowledgeName,
  MAX_DROP_BYTES,
  type MiseTarget,
  type RoutineDigest,
  RoutineName,
  SERVICE_MISE_TASK,
  SERVICE_RELEASE_MS,
  type Service,
  type SessionView,
  type StateDirSource,
  type Task,
  type TaskChangedEndpoints,
  type TaskEvidence,
  type TaskFrameFile,
  type TaskOutcome,
  type TerminalPlace,
} from "@trackwall/protocol";
import type { z } from "zod";
import { approvalsFormat } from "./infra/approved-folder.ts";
import { copilotHome } from "./infra/copilot-home.ts";
import { readRestarts } from "./infra/daemon-restarts.ts";
import { downloadVerified } from "./infra/download.ts";
import { vscodeUrl } from "./infra/editor-url.ts";
import { configOrProblem, DomainError, messageOf } from "./infra/errors.ts";
import { isInside } from "./infra/path-inside.ts";
import { runProgram } from "./infra/run-program.ts";
import { STATE_BACKUPS_DIR, type StateFiles } from "./infra/state-backup.ts";
import { extractTarGz } from "./infra/tar.ts";
import { ensureTrackwallDir } from "./infra/trackwall-dir.ts";
import { shellStart, userShell } from "./infra/user-shell.ts";
import { AgentIdentity } from "./modules/agent-identity/agent-identity.ts";
import { AGENT_QUEUES_FORMAT } from "./modules/agents/agent-queues.ts";
import {
  AGENT_QUEUES_FILE,
  Agents,
  type AgentsDeps,
  AUTO_REVIEWS_FILE,
  LAST_SUPERVISOR_FILE,
  LEGACY_WORKTREES_DIR,
  RESUMABLE_SESSIONS_FILE,
  type StoppedTaskWork,
  TASK_ROUNDS_FILE,
  TASKS_FILE,
} from "./modules/agents/agents.ts";
import { AUTO_REVIEWS_FORMAT } from "./modules/agents/auto-reviews.ts";
import { resolveCopilot } from "./modules/agents/copilot-command.ts";
import { LAST_SUPERVISOR_FORMAT } from "./modules/agents/last-supervisor.ts";
import { RESUMABLE_SESSIONS_FORMAT } from "./modules/agents/resumable-sessions.ts";
import { withMiseVars } from "./modules/agents/session-env.ts";
import { frameFile, STACK_TRACE_LIST_MAX_BYTES, STACK_TRACE_SOURCE_GLOBS } from "./modules/agents/stack-trace-frames.ts";
import { promptWithStackTrace } from "./modules/agents/stack-trace-prompt.ts";
import { isTaskBranchUnder, taskWorktree } from "./modules/agents/task-branch.ts";
import { TASKS_FORMAT } from "./modules/agents/task-file.ts";
import { TASK_ROUNDS_FORMAT } from "./modules/agents/task-rounds.ts";
import { Batch } from "./modules/batch/batch.ts";
import { Board } from "./modules/board/board.ts";
import type { AppConfigQuery } from "./modules/cards/app-config.ts";
import { CardCache } from "./modules/cards/card-cache.ts";
import { Cards } from "./modules/cards/cards.ts";
import { ConfigFiles } from "./modules/config-files/config-files.ts";
import { CONTAINER_HEALTH_DIR, ContainerHealth } from "./modules/container-health/container-health.ts";
import { readContainerStart } from "./modules/container-health/container-start.ts";
import { CONTROL_GROUP_ROOT } from "./modules/container-health/control-group.ts";
import { DayStart } from "./modules/day-start/day-start.ts";
import { DayStartFile } from "./modules/day-start/day-start-file.ts";
import { trustedFolderOf, trustedFolders } from "./modules/doctor/copilot-trust.ts";
import { Doctor } from "./modules/doctor/doctor.ts";
import { measureFileWrites } from "./modules/doctor/file-scanning.ts";
import { profileEnvironment } from "./modules/doctor/model-provider-check.ts";
import { SYSTEM_CA_FILES, sessionCertificates } from "./modules/doctor/network-check.ts";
import { probeConnection, probeTls, type TlsProbe } from "./modules/doctor/tls-probe.ts";
import { ErrorJournal } from "./modules/error-journal/error-journal.ts";
import type { ErrorJournalWorkspace } from "./modules/error-journal/known-values.ts";
import { Graph } from "./modules/graph/graph.ts";
import { JavaNavigation } from "./modules/java-navigation/java-navigation.ts";
import { JDTLS_JAVA, JDTLS_RELEASE, LOMBOK_RELEASE, type PinnedRelease } from "./modules/java-navigation/pinned-releases.ts";
import { Knowledge } from "./modules/knowledge/knowledge.ts";
import { LocalConfig } from "./modules/local-config/local-config.ts";
import { copilotCopies, workspaceFileCopies } from "./modules/local-config/settings-copies.ts";
import { Logs } from "./modules/logs/logs.ts";
import { McpAudit } from "./modules/mcp-audit/mcp-audit.ts";
import { MergeRequests } from "./modules/merge-requests/merge-requests.ts";
import { Mise } from "./modules/mise/mise.ts";
import { ProcessGroups } from "./modules/procs/process-groups.ts";
import { RuntimeFile } from "./modules/procs/runtime-file.ts";
import { ProviderModels } from "./modules/provider-models/provider-models.ts";
import { Readiness } from "./modules/readiness/readiness.ts";
import { REPRODUCTION_CHECKS_FILE, REPRODUCTION_CHECKS_FORMAT, ReproductionChecks } from "./modules/reproduction/reproduction-checks.ts";
import { Routines } from "./modules/routines/routines.ts";
import { Services } from "./modules/services/services.ts";
import { TASK_JOURNAL_FILE, TASK_JOURNAL_MAX_RECORDS, TaskJournal } from "./modules/task-journal/task-journal.ts";
import { TaskTemplates } from "./modules/task-templates/task-templates.ts";
import { DroppedFiles } from "./modules/terminals/dropped-files.ts";
import { FolderFiles } from "./modules/terminals/folder-files.ts";
import { FolderTerminals } from "./modules/terminals/folder-terminals.ts";
import { SHELL_PLACES_FILE, SHELL_PLACES_FORMAT, ShellPlaces } from "./modules/terminals/shell-places.ts";
import { TestReports } from "./modules/test-results/test-reports.ts";
import { UsageReport } from "./modules/usage-report/usage-report.ts";
import type { KnownPlaces } from "./modules/usage-report/work-place.ts";
import { Hosting, type HostingClis } from "./modules/vcs/hosting.ts";
import { SERVER_QUESTIONS_DIR, systemTempFolder, Vcs } from "./modules/vcs/vcs.ts";
import { VERIFICATIONS_FILE, VERIFICATIONS_FORMAT, Verifications } from "./modules/verification/verifications.ts";
import { ViewerAccess } from "./modules/viewer-access/viewer-access.ts";
import { WORK_BACKUP_DIR, WORK_BACKUP_INFO_FILE, WORK_BACKUP_INFO_FORMAT, WorkBackup } from "./modules/work-backup/work-backup.ts";
import { WorkRestore } from "./modules/work-backup/work-restore.ts";
import { RepoWatch } from "./modules/workspace/repo-watch.ts";
import { ServerCheck } from "./modules/workspace/server-check.ts";
import { Workspace } from "./modules/workspace/workspace.ts";
import { WorkspaceFile } from "./modules/workspace/workspace-file.ts";
import { type DiskSpace, diskSpace, LOW_DISK_BYTES } from "./platform/disk-space.ts";
import { groupPlatform } from "./platform/group-platform.ts";
import { mountTable } from "./platform/mount-table.ts";
import { terminalPlatform } from "./platform/terminal.ts";

/**
 * The facade (§4): the daemon's modules assembled in one place. Dependencies between modules are visible only here;
 * a module declares what it needs (e.g. `WorkspaceVcs`), and the facade hands it another module.
 */
export interface Facade {
  workspace: Workspace;
  /** HEAD and refs of the repos in the projects folder, compared every second (ADR-63); `main.ts` starts it. */
  repoWatch: RepoWatch;
  /** The repos' servers asked for new commits every 15 minutes, without a fetch (ADR-295); `main.ts` starts it. */
  serverCheck: ServerCheck;
  cards: Cards;
  graph: Graph;
  /** The local config files of the repos, backed up into the workspace store every few seconds (ADR-86); `main.ts` starts it. */
  localConfig: LocalConfig;
  mise: Mise;
  procs: ProcessGroups;
  logs: Logs;
  agents: Agents;
  batch: Batch;
  /** The user's board items in `.trackwall/board` of the projects folder (ADR-133). */
  board: Board;
  /** Saved tasks the user runs by hand, in `.trackwall/routines` of the projects folder, with their approvals (ADR-173). */
  routines: Routines;
  /** The prompts the New task form starts from: built-in ones and the user's own in `.trackwall/task-templates` (ADR-251). */
  taskTemplates: TaskTemplates;
  /** Short facts about the user's repos in `.trackwall/knowledge` of the projects folder, with their approvals (ADR-170). */
  knowledge: Knowledge;
  services: Services;
  /** The user's own shells in the projects folder, a repo root or a task's worktree, shown like session terminals (ADR-185). */
  terminals: FolderTerminals;
  /** The files of the projects folder, a repo root or a task's worktree, read only, next to its Shell tab (ADR-188). */
  folderFiles: FolderFiles;
  /** Files dropped on a terminal from another computer, saved in `.trackwall/drops` (ADR-226). */
  droppedFiles: DroppedFiles;
  /** The backup of the work that lives only in the container, for the user to download (ADR-275). */
  workBackup: WorkBackup;
  /** Bringing a work backup back into the repos of a new container, after a look at what it does (ADR-275). */
  workRestore: WorkRestore;
  /** How the container Trackwall runs in is doing, with a day of history and its warnings (ADR-279). */
  containerHealth: ContainerHealth;
  testReports: TestReports;
  verifications: Verifications;
  /** Whether a task's reproduction test fails without its fix and passes with it, in a copy of the repo (ADR-227). */
  reproductionChecks: ReproductionChecks;
  /** What ended tasks were and left, searched by `search_task_history` (ADR-150). */
  taskJournal: TaskJournal;
  /** A finished task's push, its repo host's merge request form, and the merge request with its pipeline (ADR-77). */
  mergeRequests: MergeRequests;
  /** "Start my day": sync, the day report, and a new supervisor that reads it (ADR-70). */
  dayStart: DayStart;
  /** Trackwall's own errors from the daemon, the shell and the UI, anonymized, on this computer only (ADR-94). */
  errorJournal: ErrorJournal;
  /** Every MCP tool call the daemon answered, with its caller, identifier arguments and outcome, on this computer only (ADR-152). */
  mcpAudit: McpAudit;
  /** What Copilot CLI used in a week, by work and by tool, from its own event logs (ADR-199). */
  usageReport: UsageReport;
  /** Checks of what Trackwall needs on this computer, each with what to do when it fails (ADR-101). */
  doctor: Doctor;
  /** How ready each repo is for agents: the gaps that stop or weaken them, from mise, the cards and the graph (ADR-208). */
  readiness: Readiness;
  /** The models the session profile's model provider offers, which the Model fields suggest (ADR-194). */
  providerModels: ProviderModels;
  /** Installs jdtls and its Java for tasks' Java navigation, from Settings (ADR-123). */
  javaNavigation: JavaNavigation;
  agentIdentity: AgentIdentity;
  /** Every file and folder Trackwall reads or writes, with its state, and the keys of `workspace.yaml` (ADR-108). */
  configFiles: ConfigFiles;
  /** The viewer token of a read-only client such as the VS Code extension, on while the user turns it on (ADR-221); `main.ts` opens it. */
  viewerAccess: ViewerAccess;
  /**
   * Opens a link from a README in the system (ADR-35): an `http` or `https` address checked by the `ExternalLink` schema.
   * It belongs to no module, because it concerns neither a repo nor the daemon's state.
   */
  openLink: (url: string) => void;
  /**
   * The endpoints a task's commits change and the repos they reach (ADR-145, ADR-147), for `get_changed_endpoints` and
   * a task's Impact tab: the task from `agents`, its change and callers from `graph`.
   */
  taskChangedEndpoints: (task: string) => Promise<TaskChangedEndpoints>;
  /**
   * A task from a routine the user approved in the version they saw (ADR-173): the routine from `routines`, the task
   * from `agents`, with the routine's title, repo, model and approvals mode.
   */
  runRoutine: (name: RoutineName, digest: RoutineDigest, view: SessionView) => Promise<Task>;
  /**
   * A task the user typed (`agents.createTask`), and with a pasted stack trace (ADR-222) its prompt gets the trace with
   * the secrets of the repo's environment masked (`mise` and `logs`, as a log is), the frames found among the repo's
   * tracked files from `vcs` in the repo root from `workspace`, and the rule to reproduce the error in a test first.
   * Without a prompt an empty task (ADR-307).
   */
  createTask: (request: CreateTaskRequest) => Promise<Task>;
  /**
   * The file of a failed test's stack trace frame (ADR-302), opened in VS Code at its line with `open`: the task's
   * worktree from `agents`, its tracked Java files from `vcs`, and only a file found there, never a path the frame names.
   */
  taskFrameFile: (task: string, frame: string, open: boolean) => Promise<TaskFrameFile>;
  /**
   * The Spring configuration of a repo root or a task's worktree in one profile's view (ADR-153), for `get_app_config`:
   * the place from `workspace` or `agents`, the environment of a run there from `mise`, its masking from `logs`, the files and the view from `cards`.
   */
  appConfig: (request: AppConfigRequest) => Promise<AppConfig>;
  /**
   * What every task's work came to (ADR-154): its last verification's verdict from `verification` and its merge request
   * from `merge-requests`, for the Sessions list and the notification of a failed pipeline. A read from memory.
   */
  taskOutcomes: () => TaskOutcome[];
  /**
   * What Trackwall knows about a task's change (ADR-276), for the evidence card above its diff and the draft of its
   * merge request: the plan and the reproduction test from `agents`, the last reproduction check of that test with its
   * freshness from `reproduction`, the last verification from `verification`, the rules check and what the
   * conversation used from `agents`.
   */
  taskEvidence: (task: string) => Promise<TaskEvidence>;
  /**
   * The diagnostics for a bug report (§4.14): a run of `doctor` and the `error-journal`, anonymized, with the version and
   * the system this daemon runs on, for "Copy diagnostics".
   */
  diagnostics: () => Promise<Diagnostics>;
  /**
   * Daemon exit, before `procs.stopAll`: what a restart is to bring back stays as it is now, the sessions to resume
   * (ADR-95), the agent queues and the verifications (ADR-115) and the places of the shells to open again (ADR-283), so
   * what the stop of the groups changes does not reach it.
   */
  keepForRestart: () => void;
}

type CreateTaskRequest = z.infer<typeof agentsApi.createTask.request>;

/** Where to read the configuration (a task of `repo` when `task` is set), the profile, and an optional key prefix. */
type AppConfigRequest = MiseTarget & AppConfigQuery;

export type { CopilotHookOutput } from "./modules/agents/copilot-hook-output.ts";
export type { CopilotHookEvent } from "./modules/agents/copilot-hook-record.ts";
export type { FileDownload } from "./modules/terminals/folder-files.ts";
export { HOSTING_CLIS } from "./modules/vcs/hosting.ts";

const WORKSPACE_FILE = "workspace.yaml";
const RUNTIME_FILE = "runtime.json";
const CARDS_DIR = "cards";
/** The repo the workspace store is pushed from (ADR-127); its folder keeps the name it had before the store was renamed (ADR-298), so an existing push repo stays in use. */
const WORKSPACE_STORE_PUSH_DIR = "local-config-push";
const DAY_START_FILE = "day-start.json";
const ROUTINE_APPROVALS_FILE = "routine-approvals.json";
const KNOWLEDGE_APPROVALS_FILE = "knowledge-approvals.json";

/**
 * Every state file of ADR-223 with its format: what a backup before another version copies (ADR-244), and what the
 * test of older state files reads.
 */
export const STATE_FILES: StateFiles = {
  [TASKS_FILE]: TASKS_FORMAT,
  [VERIFICATIONS_FILE]: VERIFICATIONS_FORMAT,
  [AUTO_REVIEWS_FILE]: AUTO_REVIEWS_FORMAT,
  [TASK_ROUNDS_FILE]: TASK_ROUNDS_FORMAT,
  [RESUMABLE_SESSIONS_FILE]: RESUMABLE_SESSIONS_FORMAT,
  [AGENT_QUEUES_FILE]: AGENT_QUEUES_FORMAT,
  [LAST_SUPERVISOR_FILE]: LAST_SUPERVISOR_FORMAT,
  [REPRODUCTION_CHECKS_FILE]: REPRODUCTION_CHECKS_FORMAT,
  [ROUTINE_APPROVALS_FILE]: approvalsFormat(RoutineName),
  [KNOWLEDGE_APPROVALS_FILE]: approvalsFormat(KnowledgeName),
  [WORK_BACKUP_INFO_FILE]: WORK_BACKUP_INFO_FORMAT,
  [SHELL_PLACES_FILE]: SHELL_PLACES_FORMAT,
};
const LOGS_DIR = "logs";
/** The limit of one source JSONL file; with the previous file after rotation a source takes at most twice that. */
const LOG_FILE_MAX_BYTES = 10 * 1024 * 1024;
/** Service readiness (ADR-45): checks twice a second, and five minutes for a start, because Gradle and Maven compile first. */
const SERVICE_TIMING = { intervalMs: 500, startupMs: 5 * 60 * 1000, settleMs: 500, releaseMs: SERVICE_RELEASE_MS };
/** The jdtls archive is about 50 MB; ten minutes is a slow line, four times its size is a server sending something else. */
const JDTLS_DOWNLOAD = { timeoutMs: 10 * 60 * 1000, maxBytes: 200 * 1024 * 1024 };
const JDTLS_UNPACK_TIMEOUT_MS = 5 * 60 * 1000;

export interface FacadeOptions {
  /**
   * The daemon's state directory; it holds `workspace.yaml` (ADR-13), `runtime.json` (§4.1), `logs/` (§4.2) and repo cards
   * (`cards/`, ADR-25) and the last day start (`day-start.json`, ADR-70).
   */
  home: string;
  /** How the state directory was chosen: `--home`, `TRACKWALL_HOME` or the default (`resolveTrackwallHome`). */
  homeFrom: StateDirSource;
  openUrl: (url: string) => void;
  openFolder: (dir: string) => void;
  /** The daemon runs in a container (`CONTAINER_MARKERS`), so the repos live in its volume (ADR-162). */
  inContainer: boolean;
  /** The `mise` program with arguments before the command (`["mise"]` in the daemon). */
  miseCommand: readonly string[];
  /** The Copilot CLI program with arguments before the session's arguments (`["copilot"]` in the daemon, a fake in tests). */
  copilotCommand: readonly string[];
  /** The daemon's version (`VERSION`), given to every Copilot CLI session. */
  version: string;
  /** Where the session plugin's hooks POST to: this daemon's hook route (`sessionHookRequest`, ADR-88). */
  sessionHook: AgentsDeps["sessionHook"];
  /** This daemon's MCP server over HTTP with a session's token (`sessionMcpRequest`, ADR-89, ADR-138), for every Copilot CLI session. */
  sessionMcpServer: AgentsDeps["sessionMcpServer"];
  /** `gh` and `glab` for the repo hosts (`HOSTING_CLIS` in the daemon, a fake in tests). */
  hostingClis: HostingClis;
  /** The environment of processes started for the user (`userEnv`). */
  userEnv: () => Promise<NodeJS.ProcessEnv>;
  /** Only for tests, which point the Java navigation install at a local archive; the daemon leaves it out for the pinned release (ADR-123). */
  jdtlsRelease?: PinnedRelease;
  /** Only for tests, like `jdtlsRelease`; the daemon leaves it out for the pinned Lombok jar (ADR-167). */
  lombokRelease?: PinnedRelease;
  /** Only for tests, which keep the doctor's network check off the network; the daemon leaves it out for `probeTls` (ADR-166). */
  tlsProbe?: TlsProbe;
  /** Only for tests, like `tlsProbe`; the daemon leaves it out for `probeConnection` (ADR-179). */
  connectionProbe?: TlsProbe;
  /** Only for tests, like `tlsProbe`, so that the doctor's report does not depend on the runner's disk; the daemon leaves it out for `diskSpace`. */
  diskSpace?: (folder: string) => Promise<DiskSpace>;
  /** Only for tests, like `diskSpace`, so that the report does not depend on the runner's antivirus; the daemon leaves it out for `measureFileWrites` (ADR-255). */
  measureFileWrites?: (folder: string, files: number) => Promise<number>;
  /** Only for tests, which point the container's health at a folder of control group files; the daemon leaves it out for `/sys/fs/cgroup` (ADR-279). */
  controlGroupRoot?: string;
  /** The folder the daemon serves the UI from: the error journal maps the UI's frames with its source maps (ADR-94). */
  uiDir?: string;
  log: (msg: string) => void;
}

/**
 * The error journal (ADR-94) of the state directory `home`. `createFacade` gives it the workspace and the UI folder; a start
 * that fails before the facade exists makes one without them, which still leaves its error for the next daemon to show.
 */
export function createErrorJournal(
  o: Pick<FacadeOptions, "home" | "version" | "uiDir" | "log"> & { workspace?: ErrorJournalWorkspace },
): ErrorJournal {
  return new ErrorJournal({
    dir: join(o.home, LOGS_DIR),
    stateDir: o.home,
    uiDir: o.uiDir,
    version: o.version,
    workspace: o.workspace,
    env: process.env,
    log: o.log,
  });
}

export function createFacade(o: FacadeOptions): Facade {
  // `workspace` is set right below, before any git command asks for the folder.
  const vcs: Vcs = new Vcs(
    () =>
      workspace.projectsDir().then(
        (projects: string) => ensureTrackwallDir(projects, "scratch"),
        () => systemTempFolder(),
      ),
    join(o.home, SERVER_QUESTIONS_DIR),
  );
  const hosting = new Hosting(o.hostingClis);
  const openEditor = (path: string, line?: number) => o.openUrl(vscodeUrl(path, line));
  const workspace = new Workspace({
    file: new WorkspaceFile(join(o.home, WORKSPACE_FILE)),
    vcs,
    hosting,
    openEditor,
    openFolder: o.openFolder,
    // `localConfig` needs `workspace`, so it is made below; a clone ends long after both exist.
    // A restore that fails is logged, not the clone's failure: the repo is cloned, and Restore stays in its mise tasks tab.
    afterClone: async (dir) => {
      try {
        const restored = await localConfig.restoreCloned(dir);
        if (restored.length > 0) o.log(`restored ${restored.join(", ")} from the workspace store into ${dir}`);
      } catch (err) {
        o.log(`restoring local config into ${dir} failed: ${messageOf(err)}`);
      }
    },
    inContainer: o.inContainer,
  });
  workspace.useGitProgramFromFile();
  const logs = new Logs({ dir: join(o.home, LOGS_DIR), maxFileBytes: LOG_FILE_MAX_BYTES, log: o.log });
  const procs = new ProcessGroups({
    runtime: new RuntimeFile(join(o.home, RUNTIME_FILE)),
    logs,
    platform: groupPlatform(),
    terminals: terminalPlatform(),
    log: o.log,
  });
  const cache = new CardCache(join(o.home, CARDS_DIR), o.log);
  cache.prune().catch((err: unknown) => o.log(`failed to clean up cards: ${String(err)}`));
  const cards = new Cards({ vcs, repos: workspace, cache, log: o.log });
  // A new repo or one whose HEAD moved gets its card in the background, so the next graph does not wait for it (ADR-63).
  const repoWatch = new RepoWatch({ repos: workspace, vcs, onHeadMoved: (repos) => cards.warmUp(repos), log: o.log });
  const serverCheck = new ServerCheck({
    repos: workspace,
    vcs,
    on: () => workspace.serverCheckOn(),
    now: () => new Date(),
    log: o.log,
  });
  const board = new Board({ projectsDir: () => workspace.projectsDir() });
  const routines = new Routines({
    projectsDir: () => workspace.projectsDir(),
    approvalsFile: join(o.home, ROUTINE_APPROVALS_FILE),
    log: o.log,
  });
  const knowledge = new Knowledge({
    projectsDir: () => workspace.projectsDir(),
    approvalsFile: join(o.home, KNOWLEDGE_APPROVALS_FILE),
    log: o.log,
  });
  const taskTemplates = new TaskTemplates({ projectsDir: () => workspace.projectsDir() });
  const localConfig = new LocalConfig({
    repos: workspace,
    vcs,
    storeFolders: {
      knowledge: () => knowledge.storeCopies(),
      routines: () => routines.storeCopies(),
      board: () => board.storeCopies(),
      "task-templates": () => taskTemplates.storeCopies(),
      trackwall: () => workspaceFileCopies(workspace.configFile()),
      copilot: async () => copilotCopies(copilotHome(await o.userEnv())),
    },
    copilotHome: async () => copilotHome(await o.userEnv()),
    log: o.log,
    pushDir: join(o.home, WORKSPACE_STORE_PUSH_DIR),
  });
  const taskJournal = new TaskJournal({
    file: join(o.home, TASK_JOURNAL_FILE),
    log: o.log,
    maxRecords: TASK_JOURNAL_MAX_RECORDS,
    masker: async () => {
      const env = await o.userEnv();
      return (text) => logs.mask(text, env);
    },
  });
  const agents = new Agents({
    inContainer: o.inContainer,
    procs,
    // `terminals` needs `agents` for the task worktrees, so it is made below; a task ends only after both.
    closeFolderTerminal: (task): Promise<void> => terminals.closeTask(task),
    // `reproductionChecks` is made below; a task ends only after it exists.
    stopReproductionCheck: (task): Promise<void> => reproductionChecks.stop(task),
    // `services`, `mise`, `verifications` and `terminals` are made below; a task is paused only after all of them exist.
    stopTaskWork: (task): Promise<StoppedTaskWork> => stopTaskWork(task, { verifications, reproductionChecks, services, mise, terminals }),
    startTaskService: async ({ repo, id }, { lease }) => {
      await services.start({ repo, task: id, lease, dependencies: false, waitMs: 0 });
    },
    repos: workspace,
    vcs,
    home: o.home,
    copilot: o.copilotCommand,
    version: o.version,
    env: o.userEnv,
    // `mise` needs `agents` for the task worktrees it trusts, so it is made below; a session starts only after both.
    miseEnv: (place) => mise.sessionEnv(place),
    sessionHook: o.sessionHook,
    sessionMcpServer: o.sessionMcpServer,
    openEditor,
    boardHas: (item) => board.has(item),
    followTasks: (item, column) => board.followTasks(item, column),
    closeBoardItem: (item) => board.closeWithTasks(item),
    knowledge: (repo) => knowledge.forSession(repo),
    // `providerModels` is made further down; a session starts only after the facade is built.
    wireApi: (model: string, env: NodeJS.ProcessEnv) => providerModels.wireApiFor(model, env),
    // `verifications` and `mergeRequests` are made below: the outcomes are read only once a supervisor gets a prompt,
    // and a task ends only after both exist.
    taskOutcomes,
    onTaskRemoved: (ended) => {
      logs.removeTaskLogs(ended.task);
      const last = verifications.take(ended.task);
      reproductionChecks.forget(ended.task);
      // `record` logs its own failures, so ending the task does not wait for the write.
      void taskJournal.record({ ...ended, verification: last && { state: last.state, finishedAt: last.finishedAt } });
    },
    // `graph` is made below; a task's turn ends only after it exists.
    taskImpact: (task) => taskImpact(task),
    log: o.log,
  });
  // A removal that failed on a held file, or a crash before it, leaves an ended task's logs behind (ADR-59). Without a
  // readable `tasks.json` (moved aside as broken, and it may come back) nothing is removed.
  if (agents.taskListRead()) logs.removeTaskLogsExcept(agents.sessions().tasks.map((t) => t.id));
  const mise: Mise = new Mise({
    procs,
    repos: workspace,
    tasks: agents,
    vcs,
    command: o.miseCommand,
    env: o.userEnv,
    onTrusted: (repo) => agents.miseTrusted({ repo, task: null }),
  });
  const batch = new Batch({ workspace, mise, log: o.log });
  const graph = new Graph({ cards, workspace });
  const readiness = new Readiness({
    cards: async () => (await cards.all()).cards,
    graphProblems: async () => (await graph.graph()).problems,
    mise,
    now: () => new Date(),
  });
  const taskImpact = ({ repo, worktree, base }: Task) => graph.changedEndpoints(repo, worktree, base);
  const taskPort = (repo: string, task: string) => agents.taskOfRepo(task, repo).port;
  const services = new Services({ mise, logs, graph, cards, taskPort, env: o.userEnv, log: o.log, ...SERVICE_TIMING });
  const testReports = new TestReports({ repos: workspace, tasks: agents, logs, env: o.userEnv });
  const verifications = new Verifications({
    tasks: agents,
    mise,
    testReports,
    logs,
    onVerdict: (verification) => agents.verificationFinished(verification),
    file: join(o.home, VERIFICATIONS_FILE),
    log: o.log,
  });
  const reproductionChecks = new ReproductionChecks({
    tasks: agents,
    vcs,
    repos: workspace,
    mise,
    reports: testReports,
    file: join(o.home, REPRODUCTION_CHECKS_FILE),
    log: o.log,
  });
  const mergeRequests = new MergeRequests({
    tasks: agents,
    vcs,
    hosting,
    repoHosts: () => workspace.repoHosts(),
    openUrl: o.openUrl,
    jobLogExcerpt: async (raw, cut) => logs.jobLogExcerpt(raw, await o.userEnv(), cut),
    taskEvidence: (task) => taskEvidence(task),
    onPipelineFailed: (task, mergeRequest) => agents.pipelineFailed(task.id, mergeRequest),
    log: o.log,
  });
  const dayStart = new DayStart({
    workspace,
    agents,
    vcs,
    file: new DayStartFile(join(o.home, DAY_START_FILE), o.log),
    log: o.log,
  });
  const errorJournal = createErrorJournal({ ...o, workspace });
  const mcpAudit = new McpAudit({ dir: join(o.home, LOGS_DIR), log: o.log });
  const usageReport = new UsageReport({
    copilotHome: async () => copilotHome(await o.userEnv()),
    places: () => knownPlaces(agents, taskJournal, workspace),
    now: Date.now,
    log: o.log,
  });
  const javaNavigationReadiness = () => agents.javaNavigationState();
  const javaNavigation = new JavaNavigation({
    repos: workspace,
    readiness: javaNavigationReadiness,
    release: o.jdtlsRelease ?? JDTLS_RELEASE,
    lombok: o.lombokRelease ?? LOMBOK_RELEASE,
    java: JDTLS_JAVA,
    cards: async () => (await cards.all()).cards.map((c) => (c.kind === "ok" ? c.card : null)),
    download: (url, file, sha256) => downloadVerified(url, file, { sha256, ...JDTLS_DOWNLOAD }),
    extract: async (archive, dir) => extractTarGz(archive, dir, { env: await o.userEnv(), timeoutMs: JDTLS_UNPACK_TIMEOUT_MS }),
    installTool: (spec, dir) => mise.installTool(spec, dir),
    log: o.log,
  });
  const agentIdentity = new AgentIdentity({
    repos: workspace,
    gitlab: {
      signedInUser: async (host) => (await hosting.gitlabSignedInUser(host)).username,
      describe: async (host, token) => {
        const { user, self } = await hosting.gitlabToken(host, token);
        return { account: user.username, bot: user.bot, scopes: self.scopes, expiresAt: self.expires_at };
      },
    },
    mise: {
      setProjectsSecret: (name, value) => mise.setProjectsSecret(name, value),
      projectsEnv: () => mise.projectsEnv(),
    },
    today: () => new Date().toISOString().slice(0, 10),
    log: o.log,
  });
  const doctor = new Doctor({
    env: o.userEnv,
    run: async (command, args, { env, timeoutMs }) =>
      (await runProgram(command, args, { label: `${command} ${args.join(" ")}`, env, timeoutMs })).stdout.toString("utf8"),
    gitVersion: (timeoutMs) => vcs.version(timeoutMs),
    signedIn: (host, timeoutMs) => hosting.signedIn(host, timeoutMs),
    resolveCopilot: (env) => resolveCopilot(o.copilotCommand, env),
    mise: o.miseCommand,
    // Not set yet is a state the doctor reports; a broken `workspace.yaml` is an error it shows as one.
    projectsDir: () =>
      workspace.projectsDir().catch((err: unknown) => {
        if (err instanceof DomainError && err.code === "bad_request") return null;
        throw err;
      }),
    repoHosts: () => workspace.repoHosts(),
    unpushedWork: () => workspace.unpushedWork(),
    remoteReach: () => workspace.remoteReach(),
    mountTable,
    diskSpace: o.diskSpace ?? diskSpace,
    homeDir: homedir(),
    stateDir: o.home,
    worktreesDir: () => workspace.worktreesDir().catch(() => null),
    measureFileWrites: o.measureFileWrites ?? measureFileWrites,
    inContainer: o.inContainer,
    platform: process.platform,
    workspaceFile: workspace.configFile(),
    workspaceKeys: () => workspace.workspaceKeys(),
    javaNavigation: javaNavigationReadiness,
    sandbox: () => agents.sandboxState(),
    probeTls: o.tlsProbe ?? probeTls,
    // Where a free session starts: the projects folder, with the session profile mise reads there.
    // Without a profile mise is not asked, so nothing decrypts the provider's key for a check that would drop it.
    profileEnvironment: async () =>
      workspace.sessionProfile() === null ? null : profileEnvironment(await o.userEnv(), await mise.sessionEnv({ repo: null, task: null })),
    probeConnection: o.connectionProbe ?? probeConnection,
    systemCaFiles: SYSTEM_CA_FILES,
    now: () => new Date(),
  });
  const providerModels = new ProviderModels({
    // As a free session gets it in the projects folder, the provider's key included, which stays in the daemon; without a
    // profile mise is not asked, so nothing decrypts a key for a list sessions on GitHub's models do not use.
    profileEnv: async () => {
      const profile = workspace.sessionProfile();
      if (profile === null) return null;
      const mised = await mise.sessionEnv({ repo: null, task: null });
      return { profile, env: withMiseVars(await o.userEnv(), mised.vars), problem: mised.problem };
    },
    ca: async (env) => (await sessionCertificates(env, SYSTEM_CA_FILES)).ca,
    log: o.log,
  });
  const configFiles = new ConfigFiles({
    stateDir: { path: o.home, from: o.homeFrom },
    statePaths: {
      "workspace-file": workspace.configFile(),
      "tasks-file": join(o.home, TASKS_FILE),
      "task-rounds-file": join(o.home, TASK_ROUNDS_FILE),
      "resumable-sessions-file": join(o.home, RESUMABLE_SESSIONS_FILE),
      "folder-terminals-file": join(o.home, SHELL_PLACES_FILE),
      "last-supervisor-file": join(o.home, LAST_SUPERVISOR_FILE),
      "agent-queues-file": join(o.home, AGENT_QUEUES_FILE),
      "verifications-file": join(o.home, VERIFICATIONS_FILE),
      "reproduction-checks-file": join(o.home, REPRODUCTION_CHECKS_FILE),
      "auto-reviews-file": join(o.home, AUTO_REVIEWS_FILE),
      "task-journal-file": join(o.home, TASK_JOURNAL_FILE),
      "day-start-file": join(o.home, DAY_START_FILE),
      "routine-approvals-file": join(o.home, ROUTINE_APPROVALS_FILE),
      "knowledge-approvals-file": join(o.home, KNOWLEDGE_APPROVALS_FILE),
      "cards-dir": join(o.home, CARDS_DIR),
      "logs-dir": join(o.home, LOGS_DIR),
      "workspace-store-push-repo": join(o.home, WORKSPACE_STORE_PUSH_DIR),
      "legacy-worktrees-dir": join(o.home, LEGACY_WORKTREES_DIR),
      "state-backups-dir": join(o.home, STATE_BACKUPS_DIR),
      "work-backup-dir": join(o.home, WORK_BACKUP_DIR),
      "container-health-dir": join(o.home, CONTAINER_HEALTH_DIR),
      "server-questions-dir": join(o.home, SERVER_QUESTIONS_DIR),
    },
    // A projects folder that is not set or cannot be read is a state the view shows, not an error of the whole list.
    projectsDir: () => workspace.projectsDir().catch(() => null),
    worktreesDir: () => workspace.worktreesDir().catch(() => null),
    workspaceKeys: () => workspace.workspaceKeys(),
    env: o.userEnv,
    copilotTrust: trustedFolders,
    trustedFolderOf,
    projectsMiseEnv: async () => {
      const env = await mise.projectsEnv();
      return { variables: Object.keys(env.vars), secrets: env.secretNames, problem: env.problem };
    },
    workspaceStore: () => localConfig.store(),
    openEditor: (path) => o.openUrl(vscodeUrl(path)),
    openFolder: o.openFolder,
  });
  async function taskEvidence(id: string): Promise<TaskEvidence> {
    const task = agents.task(id);
    const test = task.summary?.reproTest ?? null;
    const [check, rules, use] = await Promise.all([
      test && reproductionChecks.withFreshness(id, test),
      agents.rulesCheck(id),
      agents.taskConversationUse(id),
    ]);
    return {
      task: id,
      planApproved: task.plan === "approved",
      reproduction: test && check && { test, ...check },
      verification: verifications.get(id),
      rules,
      ...use,
    };
  }

  const workBackup = new WorkBackup({
    inContainer: o.inContainer,
    stateDir: o.home,
    stateFiles: [WORKSPACE_FILE, TASK_JOURNAL_FILE, ...Object.keys(STATE_FILES)],
    unpushedWork: () => workspace.unpushedWork(),
    repoPath: (repo) => workspace.repoPath(repo),
    projectsDir: () => workspace.projectsDir(),
    bundleWork: (dir, out) => vcs.bundleWork(dir, out),
    version: o.version,
    now: () => new Date(),
    log: o.log,
  });
  const daemonStartedAt = new Date();
  const containerHealth = new ContainerHealth({
    inContainer: o.inContainer,
    stateDir: o.home,
    controlGroupRoot: o.controlGroupRoot ?? CONTROL_GROUP_ROOT,
    machine: () => ({ memoryBytes: totalmem(), processors: availableParallelism() }),
    daemonStartedAt,
    containerStartedAt: () => readContainerStart(daemonStartedAt),
    restarts: (since) => readRestarts(o.home, since),
    diskSpace: async () => {
      const folder = await workspace.projectsDir().catch(() => null);
      return folder === null ? null : (o.diskSpace ?? diskSpace)(folder).catch(() => null);
    },
    lowDiskBytes: LOW_DISK_BYTES,
    lastBackupAt: async () => (await workBackup.state()).last?.createdAt ?? null,
    reposWithUnpushedWork: () =>
      workspace.unpushedWork().then(
        (work) => work.repos.length,
        () => 0,
      ),
    now: () => new Date(),
    log: o.log,
  });
  /** The outcome of every task with a verification or a merge request (ADR-154), for the UI and the supervisor (ADR-156). */
  function taskOutcomes(): TaskOutcome[] {
    const followed = mergeRequests.followed();
    return agents.tasks().flatMap((task) => {
      const last = verifications.get(task.id);
      const mergeRequest = followed.get(task.id) ?? null;
      if (last === null && mergeRequest === null) return [];
      return [
        { task: task.id, repo: task.repo, verification: last?.state ?? null, verificationOutdated: last?.outdated ?? false, mergeRequest },
      ];
    });
  }

  /** The diagnostics for a bug report: the doctor's checks need the facade's other modules, the journal anonymizes them. */
  async function diagnostics(): Promise<Diagnostics> {
    const runtime = process.versions.bun ? `Bun ${process.versions.bun}` : `Node ${process.versions.node}`;
    const system = { system: `${platform()} ${arch()} ${release()}`, runtime, inContainer: o.inContainer };
    return { text: await errorJournal.diagnostics(await doctor.run(), system) };
  }

  const placeFolder = async ({ repo, task }: TerminalPlace): Promise<string> => {
    if (repo === null) {
      if (task !== null) throw new DomainError("bad_request", "a task's place names its repo");
      return workspace.projectsDir();
    }
    return task === null ? workspace.repoPath(repo) : agents.taskWorktreeForShell(task, repo);
  };
  const terminals: FolderTerminals = new FolderTerminals({
    procs,
    folder: placeFolder,
    env: o.userEnv,
    shell: (env, firstLine) => shellStart(userShell(env), firstLine),
    places: new ShellPlaces(join(o.home, SHELL_PLACES_FILE), o.log),
    log: o.log,
  });

  return {
    workspace,
    repoWatch,
    serverCheck,
    cards,
    graph,
    localConfig,
    mise,
    procs,
    logs,
    batch,
    board,
    routines,
    taskTemplates,
    knowledge,
    agents,
    services,
    terminals,
    folderFiles: new FolderFiles({ folder: placeFolder }),
    droppedFiles: new DroppedFiles({ projectsDir: () => workspace.projectsDir(), now: () => new Date(), maxBytes: MAX_DROP_BYTES }),
    workBackup,
    containerHealth,
    workRestore: new WorkRestore({
      inContainer: o.inContainer,
      stateDir: o.home,
      repoPath: (repo) => workspace.repoPath(repo),
      projectsDir: () => workspace.projectsDir(),
      planRestore: (dir, bundle, source) => vcs.planRestore(dir, bundle, source),
      restoreWork: (dir, bundle, source) => vcs.restoreWork(dir, bundle, source),
      now: () => new Date(),
    }),
    testReports,
    verifications,
    reproductionChecks,
    taskJournal,
    mergeRequests,
    dayStart,
    errorJournal,
    mcpAudit,
    usageReport,
    doctor,
    readiness,
    providerModels,
    javaNavigation,
    agentIdentity,
    configFiles,
    viewerAccess: new ViewerAccess({ home: o.home, log: o.log }),
    openLink: o.openUrl,
    taskChangedEndpoints: async (task) => ({ task, ...(await taskImpact(agents.task(task))) }),
    runRoutine: async (name, digest, view) => {
      const { repo, prompt, title, model, approvals } = await routines.approved(name, digest);
      return agents.createTask(repo, prompt, { title, model, approvals, view });
    },
    createTask: async ({ repo, prompt: typed, stackTrace, handoffFrom, ...options }) => {
      // Without a prompt the task is empty and its first message in its session names it (ADR-307).
      const prompt = typed ?? EMPTY_TASK_PROMPT;
      if (stackTrace === null) return agents.createTask(repo, prompt, options, handoffFrom);
      if (typed === null) throw new DomainError("bad_request", "a stack trace needs a prompt");
      const dir = await workspace.repoPath(repo);
      const [tracked, run] = await Promise.all([
        vcs.trackedFiles(dir, STACK_TRACE_SOURCE_GLOBS, STACK_TRACE_LIST_MAX_BYTES),
        mise.runEnv({ repo, task: null }),
      ]);
      // A message in a trace may carry a secret (a password in a JDBC URL), which must not reach the task session.
      const masked = logs.masker(run.env, run.secretValues)(stackTrace);
      return agents.createTask(repo, promptWithStackTrace(prompt, masked, tracked), options, handoffFrom);
    },
    taskFrameFile: async (task, frame, open) => {
      const { worktree } = agents.task(task);
      const tracked = await vcs.trackedFiles(worktree, STACK_TRACE_SOURCE_GLOBS, STACK_TRACE_LIST_MAX_BYTES);
      const found = frameFile(frame, tracked.paths);
      if (found === undefined) throw new DomainError("not_found", "no file the task's worktree tracks matches this frame");
      const file = join(worktree, ...found.path.split("/"));
      // A tracked file the agent deleted is not there to open.
      const real = await realpath(file).catch(() => {
        throw new DomainError("not_found", `${found.path} is not in the task's worktree any more`);
      });
      // A tracked link could point out of the worktree; the editor would open where it leads.
      if (!isInside(await realpath(worktree), real))
        throw new DomainError("bad_request", "the frame's file leads outside the task's worktree");
      // A frame can name line 0 (generated code); the file then opens at its top.
      const line = found.line !== null && found.line > 0 ? found.line : null;
      if (open) openEditor(file, line ?? undefined);
      return { path: file, line };
    },
    appConfig: async ({ repo, task, profile, key }) => {
      const dir = task === null ? await workspace.repoPath(repo) : agents.taskOfRepo(task, repo).worktree;
      const run = await mise.runEnv({ repo, task });
      const mask = logs.masker(run.env, run.secretValues);
      const read = await cards.appConfig(dir, { profile, key }, { vars: run.env, mask });
      return { repo, task, profile, ...read, envProblem: run.problem === null ? null : mask(run.problem) };
    },
    taskOutcomes,
    taskEvidence,
    diagnostics,
    keepForRestart: () => {
      agents.keepRunningSessionsForResume();
      verifications.keepForRestart();
      reproductionChecks.keepForRestart();
      terminals.keepForRestart();
    },
  };
}

/**
 * The tasks, repos and projects folder the usage report ties conversations to (ADR-199): running tasks from `agents`,
 * ended ones from the task journal with the worktree they had, and the repos without git, which only their folders are
 * needed of. A workspace that cannot be read fails the report, which says why, instead of showing every conversation
 * outside the projects folder.
 */
/** The modules a pause stops a task's work in (ADR-253). */
interface TaskWorkModules {
  verifications: Verifications;
  reproductionChecks: ReproductionChecks;
  services: Services;
  mise: Mise;
  terminals: FolderTerminals;
}

/** One stop of a pause: what it stops in words, `null` when nothing of that kind ran, and its end. */
interface WorkStop {
  what: string | null;
  done: Promise<unknown>;
}

/**
 * What a pause stops besides the task's sessions and reviews (ADR-253), all at once, since a process that ignores the
 * gentle stop holds each for the grace period: the verification and the reproduction check, whose runs are mise tasks
 * in the worktree and on the task port; the task's own service, not the services it calls, which run from their repo
 * roots and may serve other work; any other mise task in the worktree; the user's shell there. The words come in that
 * order whatever ends first.
 */
async function stopTaskWork(task: Task, m: TaskWorkModules): Promise<StoppedTaskWork> {
  const service = (await m.services.list()).find((s) => s.task === task.id && s.state !== "stopped" && s.state !== "crashed");
  const verification = m.verifications.get(task.id);
  const verifying = verification?.state === "running" ? verification : null;
  // The verification's run and the service's `dev` are stopped by their own modules, which then know why they ended.
  const owned = new Set([...(verifying ? [verifying.miseTask] : []), ...(service ? [SERVICE_MISE_TASK] : [])]);
  const runs = m.mise.running().filter((r) => r.task === task.id && !owned.has(r.miseTask));
  const shell = m.terminals.list().some((t) => t.task === task.id && t.run.kind !== "exited");
  const stops: WorkStop[] = [
    { what: verifying ? "the verification" : null, done: m.verifications.cancel(task.id) },
    {
      what: m.reproductionChecks.get(task.id)?.state === "running" ? "the reproduction check" : null,
      done: m.reproductionChecks.cancel(task.id),
    },
    serviceStop(task, service, m.services),
    ...runs.map((run) => ({ what: `mise task ${run.miseTask}`, done: m.mise.stop({ repo: run.repo, task: task.id }, run.miseTask) })),
    { what: shell ? "the shell" : null, done: m.terminals.closeTask(task.id) },
  ];
  await Promise.all(stops.map((stop) => stop.done));
  return { service: service ? { lease: service.lease } : null, stopped: stops.flatMap(({ what }) => (what === null ? [] : [what])) };
}

function serviceStop(task: Task, service: Service | undefined, services: Services): WorkStop {
  if (service === undefined) return { what: null, done: Promise.resolve() };
  return {
    what: service.port === null ? "the service" : `the service on port ${service.port}`,
    done: services.stop({ repo: task.repo, task: task.id, dependencies: false }),
  };
}

async function knownPlaces(agents: Agents, taskJournal: TaskJournal, workspace: Workspace): Promise<KnownPlaces> {
  const list = await workspace.entryList();
  // Without a projects folder or with a worktrees folder Settings refuses, ended tasks are matched without their worktree.
  const worktreesDir = await workspace.worktreesDir().catch(() => null);
  // A branch the user named themselves, such as `feature/login`, is no task's: only the prefixes Trackwall gives count (ADR-239).
  const branchPrefixes = [
    DEFAULT_TASK_BRANCH_PREFIX,
    configOrProblem(() => workspace.taskBranchPrefix(), DEFAULT_TASK_BRANCH_PREFIX).value,
  ];
  return {
    tasks: [
      ...agents.tasks().map((t) => ({
        id: t.id,
        repo: t.repo,
        branch: t.branch,
        worktree: t.worktree,
        sessionFolder: agents.changeFolderOf(t.id),
        title: t.title,
        prompt: t.prompt,
      })),
      ...taskJournal.records().map((r) => ({
        id: r.task,
        repo: r.repo,
        branch: r.branch,
        worktree: worktreesDir === null ? null : taskWorktree(worktreesDir, r.repo, r.branch),
        sessionFolder: null,
        title: r.title,
        prompt: r.prompt,
      })),
    ],
    repos: list.repos.map((r) => ({ id: r.id, path: r.path })),
    projectsDir: list.projectsDir,
    isTaskBranch: (branch) => isTaskBranchUnder(branch, branchPrefixes),
  };
}
