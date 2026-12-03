import { z } from "zod";
import { AgentIdentity, ENV_VARIABLE_NAME } from "./agent-identity.ts";
import { alwaysAllowable } from "./always-allow.ts";
import { apiEndpoints, Done } from "./api.ts";
import { WorkingTreeChanges } from "./changes.ts";
import { PutAside, PutAsideFile, PutAsideId } from "./put-aside.ts";
import { CloneJob, CloneRequest, HostRepos, RemoteRepoSearch, RepoHosts } from "./repo-hosts.ts";
import { PullResult, SyncResult, SyncRun } from "./sync.ts";
import { TaskModel } from "./task-model.ts";

/**
 * Contract of the `workspace` module (§4.5, §6): the repos of the projects folder and browsing their content from the last
 * commit. Every action is `POST /api/workspace/<action>`; `workspaceApi` keeps the path, the body schema and the result
 * schema together, so the daemon and the UI cannot pair them differently.
 */

/** A repo's slug from its directory name in the projects folder, lowercase. */
export const RepoId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[a-z0-9][a-z0-9._-]*$/, "repo id: lowercase letters, digits, '.', '_' and '-'");
export type RepoId = z.infer<typeof RepoId>;

/**
 * A path in the commit's tree, with `/` as in git, without `.` and `..`; empty means the root. It does not touch the file
 * system (ADR-14), so `\` is an ordinary name character, and so is a tab. Without a line break or a NUL, because the daemon passes it to git line by line.
 */
export const RepoPath = z
  .string()
  .max(4096)
  .refine((p) => p === "" || p.split("/").every((s) => s !== "" && s !== "." && s !== ".."), "repo path: no empty, '.' or '..' segments")
  .refine((p) => !/[\n\r\0]/.test(p), "repo path: no line breaks or NUL");
export type RepoPath = z.infer<typeof RepoPath>;

/** A full commit hash, SHA-1 or SHA-256; the only kind the daemon passes to git as a revision and writes into file names. */
export const CommitHash = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/, "full commit hash");

export const Commit = z.object({
  hash: z.string(),
  subject: z.string(),
  author: z.string(),
  /** ISO 8601, author time. */
  date: z.string(),
});
export type Commit = z.infer<typeof Commit>;

/** The repo status git returned. */
export const RepoStatusOk = z.object({
  kind: z.literal("ok"),
  /** `null` on a detached HEAD. */
  branch: z.string().nullable(),
  /** `null` in a repo without commits. */
  head: Commit.nullable(),
  /** The number of changed and untracked files in the working directory. */
  changes: z.number().int().nonnegative(),
  /** The untracked ones out of `changes`: new files git does not know yet. */
  untracked: z.number().int().nonnegative(),
  /** The tracking branch with counters; `null` when the branch has none or it disappeared on the remote. */
  upstream: z.object({ name: z.string(), ahead: z.number().int(), behind: z.number().int() }).nullable(),
  /**
   * When the repo last fetched from a remote (ISO 8601, the time git wrote its `FETCH_HEAD`), so the commits to pull in
   * `upstream` are as of then (ADR-293); `null` for a repo that never fetched, such as a fresh clone.
   */
  fetchedAt: z.iso.datetime().nullable(),
});
export type RepoStatusOk = z.infer<typeof RepoStatusOk>;

/** Changed tracked files: `changes` without the new ones; one place for this rule for the repo status and the sync result. */
export function trackedChanges(status: Pick<RepoStatusOk, "changes" | "untracked">): number {
  return status.changes - status.untracked;
}

/**
 * The repo status observed in git on every request; it is never saved. `loading` is a repo of the quick list (`entries`,
 * ADR-113) whose status is still on its way; `list` and `repos` never return it.
 */
export const RepoStatus = z.discriminatedUnion("kind", [
  RepoStatusOk,
  /** The directory has `.git`, but git cannot read it (a damaged repo, no permissions, no `git` in `PATH`). */
  z.object({ kind: z.literal("unavailable"), message: z.string() }),
  z.object({ kind: z.literal("loading") }),
]);
export type RepoStatus = z.infer<typeof RepoStatus>;

export const Repo = z.object({
  id: RepoId,
  path: z.string(),
  /**
   * The remote address without scheme, user, port and `.git`, for example `gitlab.example.com/group/project`
   * (ADR-21): the same repo under another directory name, or cloned over SSH and HTTPS, has the same address. From `origin`,
   * and without it from the only remote; `null` when there is no remote, there are several without `origin`, or it is a local path.
   */
  remote: z.string().nullable(),
  status: RepoStatus,
});
export type Repo = z.infer<typeof Repo>;

/**
 * The full path of the projects folder (ADR-18); `null` until the user sets it (in settings or in `workspace.yaml`), and
 * then the repo list is empty.
 */
const ProjectsDir = z.string().nullable();

/** Bounds `starredRepos` in `workspace.yaml` and the answer that carries it; far more than a list's top needs. */
export const MAX_STARRED_REPOS = 1000;

/**
 * The repos the user starred (`starredRepos` in `workspace.yaml`, ADR-192), which the Repos view lists first; in the order
 * they were starred, which only a person reading the file sees: the list sorts them by name. An id whose folder is gone stays until the user unstars it, so a repo cloned again comes back starred.
 */
export const StarredRepos = z.array(RepoId).max(MAX_STARRED_REPOS);
export type StarredRepos = z.infer<typeof StarredRepos>;

export const RepoList = z.object({
  projectsDir: ProjectsDir,
  /** Sorted by directory name. */
  repos: z.array(Repo),
});
export type RepoList = z.infer<typeof RepoList>;

/**
 * Work in a repo that is on no remote (ADR-162): commits no remote-tracking branch reaches, stashes, and changed files in
 * the repo's worktrees, task worktrees included. In a container it lives only in the volume with the repos.
 */
export const UnpushedRepo = z.object({
  repo: RepoId,
  /** Commits on local branches and detached worktree HEADs that no remote-tracking branch reaches. */
  commits: z.number().int().nonnegative(),
  /** The local branches with such commits, sorted. */
  branches: z.array(z.string()),
  /** The repo has no remote at all, so all its commits count. */
  noRemote: z.boolean(),
  stashes: z.number().int().nonnegative(),
  /** Changed and untracked files across the repo's worktrees. */
  changes: z.number().int().nonnegative(),
  /** The worktrees with such files, the repo's own one included. */
  changedWorktrees: z.number().int().nonnegative(),
});
export type UnpushedRepo = z.infer<typeof UnpushedRepo>;

export const UnpushedWork = z.object({
  /** The daemon runs in a container; outside one the daemon reads nothing and `repos` is empty. */
  inContainer: z.boolean(),
  /** The repos with unpushed work, sorted by id; a repo with none is left out. */
  repos: z.array(UnpushedRepo),
  /** The repos git could not read, so their work is unknown, each with git's message. */
  unreadable: z.array(z.object({ repo: RepoId, message: z.string() })),
});
export type UnpushedWork = z.infer<typeof UnpushedWork>;

/** How many repos one `repos` request may ask for: a few screens of the list, so one answer does not wait for the whole folder. */
export const MAX_REPOS_PER_REQUEST = 50;

/**
 * The repo watch (ADR-63): the revision grows when the HEAD or refs of a repo in the projects folder change, or the set of
 * repos does. It carries no repo state, only "something changed since the last snapshot", so a client fetches the list and
 * the graph again. Revision 0 is the state at the watch's start (`startedAt`), and both start anew with every daemon, so a
 * client tells a restarted daemon by `startedAt`.
 */
export const RepoWatchState = z.object({ startedAt: z.iso.datetime(), revision: z.number().int().nonnegative() });
export type RepoWatchState = z.infer<typeof RepoWatchState>;

/**
 * The server check (ADR-295): every 15 minutes the daemon asks the server of each repo's checked-out branch, without
 * fetching, whether that branch moved since the repo's last fetch. `last` is the newest round; `null` while the check is
 * off (`serverCheck: false` in `workspace.yaml`) and before its first round, a minute after the daemon starts or the
 * check is turned on.
 */
export const ServerCheckState = z.object({
  on: z.boolean(),
  last: z
    .object({
      /** When the round ended. */
      endedAt: z.iso.datetime(),
      /**
       * The repos whose server moved a branch since their last fetch, each with the moment before it was asked: a fetch
       * after that moment (`RepoStatusOk.fetchedAt`) has brought what the server had then. `remoteBranches` are the
       * remote-tracking branches the server has moved past, as `origin/main`: the one the checked-out branch tracks
       * (`RepoStatusOk.upstream`), the main remote's default branch, where a new task starts (`NewTaskBase`, ADR-297), or both.
       */
      newCommits: z.array(z.object({ repo: RepoId, checkedAt: z.iso.datetime(), remoteBranches: z.array(z.string()).min(1) })),
      /** The repos whose server did not answer (or git could not read the repo); the doctor says why (ADR-195). */
      unreached: z.array(RepoId),
    })
    .nullable(),
});
export type ServerCheckState = z.infer<typeof ServerCheckState>;

/**
 * Where a new task of a repo starts (ADR-297): the repo's default branch, which a task branches from (`Task.base`), against
 * the remote-tracking branch a sync fast-forwards it to, as of the repo's last fetch. The New task form says when a task
 * would start from older code than the server's, and offers that one repo's sync.
 */
export const NewTaskBase = z.object({
  /** The default branch, `main`. */
  branch: z.string(),
  /** The remote-tracking branch a sync moves it to, `origin/main`. */
  remoteBranch: z.string(),
  /** Commits of `remoteBranch` the local branch lacks, as of the last fetch; 0 without a local branch (the task starts from `remoteBranch`). */
  behind: z.number().int().nonnegative(),
  /** Commits of the local branch that `remoteBranch` lacks, not pushed yet. */
  ahead: z.number().int().nonnegative(),
  /** When the repo last fetched, as `RepoStatusOk.fetchedAt`. */
  fetchedAt: z.iso.datetime().nullable(),
});
export type NewTaskBase = z.infer<typeof NewTaskBase>;

/**
 * A Copilot CLI tool permission pattern (ADR-66), `kind` or `kind(argument)` as `copilot help permissions` describes
 * it: `shell(git push)`, `shell(mvn:*)`, `write`, `trackwall(get_repo)`. It reaches Copilot CLI as one argument
 * (`--allow-tool=<pattern>`), so it is one line without control characters.
 */
export const ToolPermissionPattern = z
  .string()
  .min(1)
  .max(300)
  // `refine` instead of `regex`, so that `\p{Cc}` is read with the `u` flag (as in `visibleText`).
  .refine((p) => /^[A-Za-z0-9_.-]+(?:\([^\p{Cc}]*\))?$/u.test(p), {
    message: "a tool permission is `kind` or `kind(argument)` on one line, e.g. `shell(git push)`",
  });

/**
 * Tool permission rules from `workspace.yaml` (`toolPermissions`, ADR-66), by hand only: every rule whose `repos`
 * patterns match a session's repo identifier (`*` without `/`, ignoring case) adds its patterns to the session's
 * `--allow-tool` and `--deny-tool`; a rule without `repos` applies to every session, the supervisor included. Copilot
 * CLI applies them, and a denial wins over an approval.
 */
export const ToolPermissionRule = z
  .object({
    repos: z.array(z.string().min(1).max(300)).min(1).optional(),
    allow: z.array(ToolPermissionPattern).default([]),
    deny: z.array(ToolPermissionPattern).default([]),
  })
  .strict();
export const ToolPermissionRules = z.array(ToolPermissionRule);
export type ToolPermissionRules = z.infer<typeof ToolPermissionRules>;

/**
 * A tool the user always allows in one repo's tasks (`alwaysAllow` in `workspace.yaml`, ADR-249): written by "Always
 * allow" in an approval dialog, removed in Settings › Agents, or by hand. Every task session in the repo whose identifier
 * is `repo` (ignoring case) starts with `--allow-tool=<tool>`, and a running one answers that tool's approval itself. Only
 * a narrow pattern counts (`alwaysAllowable`), and a denial in `toolPermissions` still wins.
 */
export const AlwaysAllowedTool = z
  .object({
    repo: z.string().min(1).max(300),
    tool: ToolPermissionPattern.refine(alwaysAllowable, {
      message: "only one shell command or one MCP tool can be always allowed, never a whole kind or a command that reaches past the repo",
    }),
  })
  .strict();
export type AlwaysAllowedTool = z.infer<typeof AlwaysAllowedTool>;
/** At most this many always-allowed tools, so the list stays one a person reads. */
export const MAX_ALWAYS_ALLOWED_TOOLS = 200;
export const AlwaysAllowedTools = z.array(AlwaysAllowedTool).max(MAX_ALWAYS_ALLOWED_TOOLS);
export type AlwaysAllowedTools = z.infer<typeof AlwaysAllowedTools>;

/**
 * The patterns one session starts with, from the rules that apply to it (`--allow-tool` and `--deny-tool`). Here because
 * `workspace` computes it and `agents` uses it, and daemon modules share types only through `protocol`.
 */
export interface ToolPermissions {
  allow: readonly string[];
  deny: readonly string[];
}

/**
 * `supervisor` in `workspace.yaml` (ADR-78), set in Settings › Agents or by hand (ADR-240). Without `changesCode: true`
 * the supervisor starts with Copilot CLI's `shell` and `write` tools denied, so it coordinates through Trackwall's tools
 * and reads files, but changes nothing itself; `true` gives it the tools and the `toolPermissions` rules without `repos`,
 * like before ADR-78.
 */
export const SupervisorSettings = z.object({ changesCode: z.boolean().default(false) }).strict();
export type SupervisorSettings = z.infer<typeof SupervisorSettings>;

/**
 * `autoReview` in `workspace.yaml` (ADR-182), set in Settings: with `afterReport: true` a task's changes get Copilot CLI's
 * `/review` once its agent reports its result, and with `rulesAfterReport: true` the check against the repo's rules
 * (ADR-234); each costs model credits, so both are off by default, when they run only on a click.
 */
export const AutoReviewSettings = z
  .object({ afterReport: z.boolean().default(false), rulesAfterReport: z.boolean().default(false) })
  .strict();
export type AutoReviewSettings = z.infer<typeof AutoReviewSettings>;

/**
 * `sandbox` in `workspace.yaml` (ADR-181), set in Settings › Agents or by hand (ADR-240): which tasks run their commands in Copilot CLI's sandbox
 * (`--sandbox`), where a shell command may write only in the task's worktree and cannot see the other repos or the
 * credential folders. `auto` covers the tasks that run without approvals (ADR-105), `all` every task, `off` none. Without
 * the key it is `auto` on Linux, in a container only where the sandbox can make its namespaces (ADR-219), and `off` in
 * other containers (the isolation there), on macOS and on Windows, until checked there.
 */
export const SandboxSettings = z.object({ tasks: z.enum(["auto", "all", "off"]) }).strict();
export type SandboxSettings = z.infer<typeof SandboxSettings>;

/**
 * `taskTokenBudget` in `workspace.yaml` (ADR-237), set in Settings › Agents: how many tokens (input and output) a task's
 * session may use from its start or resume before the daemon stops it, as the Stop button does. A Resume gives the task
 * the budget again. Tokens and not AI credits, so it holds with a model of your own provider (BYOK) too.
 */
export const TaskTokenBudget = z.number().int().positive().max(1_000_000_000_000);
export type TaskTokenBudget = z.infer<typeof TaskTokenBudget>;

/**
 * `runningTasksWarning` in `workspace.yaml` (ADR-248), set in Settings › Agents: how many tasks may run at once before
 * starting another one shows a warning. Only a warning: the start is never refused. Without the key the daemon picks a
 * number from the computer's processors and memory (`RunningTasksWarningState.computerDefault`).
 */
export const RunningTasksWarning = z.number().int().positive().max(100);
export type RunningTasksWarning = z.infer<typeof RunningTasksWarning>;

/** What a task's branch starts with without `taskBranchPrefix` in `workspace.yaml` (ADR-31). */
export const DEFAULT_TASK_BRANCH_PREFIX = "trackwall/";

/**
 * One to three folders, each of letters, digits, `_` and `-` and ending with `/`: a valid git branch on every system, no
 * path separator besides `/`, and never a branch without a folder, such as `main`. A source of a regular expression, so
 * that the task branch schema of the daemon checks the same prefix.
 */
export const TASK_BRANCH_PREFIX_PATTERN = "(?:[A-Za-z0-9_][A-Za-z0-9_-]*/){1,3}";

/**
 * `taskBranchPrefix` in `workspace.yaml` (ADR-239), by hand only: what the branch of a new task starts with instead of
 * `trackwall/`, e.g. `feature/` for a repo host whose push rules accept only such branches. The rest of the name stays
 * Trackwall's (`<title words>-<6 characters>`), and so does the worktree's name, which is that rest.
 */
export const TaskBranchPrefix = z
  .string()
  .max(60)
  .regex(
    new RegExp(`^${TASK_BRANCH_PREFIX_PATTERN}$`),
    "one to three folders of letters, digits, _ and -, each ending with /, e.g. feature/",
  );
export type TaskBranchPrefix = z.infer<typeof TaskBranchPrefix>;

/**
 * `agentSecrets` in `workspace.yaml` (ADR-93), by hand only: the secrets from mise that the tools of every session get
 * (its shell commands and the MCP servers Copilot CLI starts), e.g. the token of an issue tracker's MCP server. Every
 * other secret mise sets is hidden from them (`--secret-env-vars`), and mise tasks Trackwall runs get them all.
 */
export const AgentSecrets = z.array(z.string().regex(ENV_VARIABLE_NAME, "an environment variable name, e.g. JIRA_TOKEN")).max(200);
export type AgentSecrets = z.infer<typeof AgentSecrets>;

/**
 * `javaNavigation` in `workspace.yaml` (ADR-99), by hand only: the Java language server a task's Copilot CLI session can
 * get for code navigation (the `lsp` tool): `jdtls`, the folder of an unpacked Eclipse JDT Language Server; `java`, the
 * Java program that runs it (the version jdtls needs, not the project's); `lombok`, the `lombok.jar` jdtls loads as an
 * agent for a project that uses Lombok; `runtimes`, the folders of the Java installations the projects build with
 * (ADR-167), which jdtls may run Gradle on and Gradle may take a toolchain from. All full paths, which the daemon checks.
 */
export const JavaNavigationSettings = z
  .object({
    jdtls: z.string().min(1),
    java: z.string().min(1),
    lombok: z
      .string()
      .min(1)
      .nullish()
      .transform((path) => path ?? null),
    runtimes: z
      .array(z.string().min(1))
      .max(20)
      .nullish()
      .transform((paths) => paths ?? []),
  })
  .strict();
export type JavaNavigationSettings = z.infer<typeof JavaNavigationSettings>;

/**
 * The name of a mise environment (`MISE_ENV`) that only sessions start with (ADR-136), e.g. `byok` for
 * `mise.byok.toml` with another model provider for Copilot CLI. A plain name, so it can only choose config files that
 * mise looks for anyway, never a path or a list.
 */
export const SessionProfile = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/, "a session profile is a name of up to 32 letters, digits, - and _, such as byok");
export type SessionProfile = z.infer<typeof SessionProfile>;

export const WorkspaceSettings = z.object({
  projectsDir: ProjectsDir,
  /** `worktreesDir` from `workspace.yaml` (ADR-84): where new task worktrees go; `null` for the default. */
  worktreesDir: z.string().nullable(),
  /** Why `worktreesDir` in `workspace.yaml` cannot be read (`worktreesDir` is then `null`); saving a folder or the default fixes it. */
  worktreesDirProblem: z.string().nullable(),
  /** The default task worktrees folder, `.trackwall/worktrees` in the projects folder; `null` while that is not set. */
  defaultWorktreesDir: z.string().nullable(),
  /** `gitProgram` from `workspace.yaml` (ADR-112): the git the daemon starts for local git calls; `null` for git from `PATH`. */
  gitProgram: z.string().nullable(),
  /** Why `gitProgram` in `workspace.yaml` cannot be read (`gitProgram` is then `null`); saving a program or the default fixes it. */
  gitProgramProblem: z.string().nullable(),
  /** `sessionProfile` from `workspace.yaml` (ADR-136): the mise environment sessions start with; `null` for none. */
  sessionProfile: z.string().nullable(),
  /** Why `sessionProfile` in `workspace.yaml` cannot be read; sessions do not start until it is fixed or saved again. */
  sessionProfileProblem: z.string().nullable(),
  /** `autoReview` from `workspace.yaml` (ADR-182); the default (off) when the key is missing or cannot be read. */
  autoReview: AutoReviewSettings,
  /** Why `autoReview` in `workspace.yaml` cannot be read; saving the setting fixes it. */
  autoReviewProblem: z.string().nullable(),
  /** `supervisorModel` from `workspace.yaml` (ADR-193): the Copilot CLI model the supervisor runs on; `null` for Copilot CLI's default. */
  supervisorModel: z.string().nullable(),
  /** Why `supervisorModel` in `workspace.yaml` cannot be read; the supervisor does not start until it is fixed or saved again. */
  supervisorModelProblem: z.string().nullable(),
  /**
   * `retryModel` from `workspace.yaml` (ADR-233): the stronger Copilot CLI model a task whose verification failed is
   * offered to be retried on; `null` when the user has not chosen one.
   */
  retryModel: z.string().nullable(),
  /** Why `retryModel` in `workspace.yaml` cannot be read; saving the setting fixes it. */
  retryModelProblem: z.string().nullable(),
  /** `supervisor` from `workspace.yaml` (ADR-78); the default (`changesCode: false`) when the key is missing or cannot be read. */
  supervisor: SupervisorSettings,
  /** Why `supervisor` in `workspace.yaml` cannot be read; the supervisor does not start until it is fixed or saved again. */
  supervisorProblem: z.string().nullable(),
  /**
   * `sandbox` from `workspace.yaml` (ADR-181); `null` without the key, when the daemon chooses for this computer (the
   * `sandbox` of `agentsApi.startOptions` says what), and when the key cannot be read.
   */
  sandbox: SandboxSettings.nullable(),
  /** Why `sandbox` in `workspace.yaml` cannot be read; tasks do not start until it is fixed or saved again. */
  sandboxProblem: z.string().nullable(),
  /** `taskTokenBudget` from `workspace.yaml` (ADR-237); `null` when tasks have no budget. */
  taskTokenBudget: TaskTokenBudget.nullable(),
  /** Why `taskTokenBudget` in `workspace.yaml` cannot be read; tasks do not start until it is fixed or saved again. */
  taskTokenBudgetProblem: z.string().nullable(),
  /** `runningTasksWarning` from `workspace.yaml` (ADR-248); `null` for the computer's default. */
  runningTasksWarning: RunningTasksWarning.nullable(),
  /** Why `runningTasksWarning` in `workspace.yaml` cannot be read; the warning uses the computer's default until it is fixed. */
  runningTasksWarningProblem: z.string().nullable(),
  /** `serverCheck` from `workspace.yaml` (ADR-295): whether the daemon asks the repos' servers for new commits; on without the key. */
  serverCheck: z.boolean(),
  /** Why `serverCheck` in `workspace.yaml` cannot be read; no server is asked until it is fixed or saved again. */
  serverCheckProblem: z.string().nullable(),
  /** `agentIdentity` from `workspace.yaml` (ADR-309): the accounts agents talk to GitLab hosts as; empty without the key. */
  agentIdentities: z.array(AgentIdentity),
  /** Why `agentIdentity` in `workspace.yaml` cannot be read; sessions do not start until it is fixed or saved again. */
  agentIdentitiesProblem: z.string().nullable(),
  /** `agentSignature` from `workspace.yaml` (ADR-309); `null` without the key. */
  agentSignature: z.string().nullable(),
  /** Why `agentSignature` in `workspace.yaml` cannot be read; sessions do not start until it is fixed or saved again. */
  agentSignatureProblem: z.string().nullable(),
  /** `alwaysAllow` from `workspace.yaml` (ADR-249): the tools always allowed in each repo's tasks. */
  alwaysAllow: AlwaysAllowedTools,
  /** Why `alwaysAllow` in `workspace.yaml` cannot be read; task sessions do not start until it is fixed or removed. */
  alwaysAllowProblem: z.string().nullable(),
  /** The full path of `workspace.yaml`, so that the user knows which file to edit by hand. */
  configFile: z.string(),
});
export type WorkspaceSettings = z.infer<typeof WorkspaceSettings>;

export const TreeEntry = z.object({
  name: z.string(),
  /** The path from the repo root, as git returned it; passed back in `tree` and `file`. */
  path: z.string(),
  kind: z.enum(["dir", "file", "submodule"]),
  /** Size in bytes, only for files. */
  size: z.number().int().nonnegative().optional(),
});
export type TreeEntry = z.infer<typeof TreeEntry>;

export const FileContent = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("text"), text: z.string(), size: z.number().int(), truncated: z.boolean() }),
  z.object({ kind: z.literal("binary"), size: z.number().int() }),
]);
export type FileContent = z.infer<typeof FileContent>;

/**
 * An address from a README that the UI may open in the system browser (ADR-35): only a web page, never `file:`, `mailto:`
 * or an app's own protocol. `normalize` gives the canonical form with percent-encoding, so no space, quote, `\` or control
 * character from the repo's content reaches the system.
 */
export const ExternalLink = z.url({ protocol: /^https?$/, normalize: true }).max(2048);

/**
 * An address the page itself opens in a new tab when the daemon has no desktop (ADR-120): only `http` or `https`, since a
 * `javascript:` address would run with the page's origin and read its token. No length limit beyond the browser's, as a
 * merge request form carries its description in the address.
 */
export const WebAddress = z.url({ protocol: /^https?$/ });

export const RepoOverview = z.object({
  /** `format` says whether the README is Markdown (ADR-35); `.txt`, `.rst` and `.adoc` are text. */
  readme: z.object({ path: z.string(), text: z.string(), truncated: z.boolean(), format: z.enum(["markdown", "text"]) }).nullable(),
  /** The latest commits, newest first; empty in a repo without commits. */
  commits: z.array(Commit),
});
export type RepoOverview = z.infer<typeof RepoOverview>;

export const RemoteRepoList = z.object({
  projectsDir: ProjectsDir,
  /** One entry per repo host from the settings, in their order. */
  hosts: z.array(HostRepos),
});
export type RemoteRepoList = z.infer<typeof RemoteRepoList>;

/**
 * What a folder dropped on the window means for the repo list (ADR-51): a listed repo (or a folder inside one), the
 * projects folder itself, a git repo somewhere else, a folder with repos directly inside it, which can become the
 * projects folder, a repo whose name starts with a dot, a folder without any repos, or a file. Repo counts use the
 * same rule as the list (ADR-18): direct subfolders with `.git`, without those starting with a dot.
 */
export const DroppedFolder = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("listed-repo"), repo: RepoId }),
  z.object({ kind: z.literal("projects-dir") }),
  /** `parent` is the folder that holds the repo; `parentRepos` counts the repos in it. */
  z.object({ kind: z.literal("repo-elsewhere"), path: z.string(), parent: z.string(), parentRepos: z.number().int().nonnegative() }),
  z.object({ kind: z.literal("folder-with-repos"), path: z.string(), repos: z.number().int().positive() }),
  /** A git repo whose name starts with a dot, which the list skips wherever it is (ADR-18). */
  z.object({ kind: z.literal("hidden-repo"), path: z.string() }),
  z.object({ kind: z.literal("no-repos"), path: z.string() }),
  z.object({ kind: z.literal("file"), path: z.string() }),
]);
export type DroppedFolder = z.infer<typeof DroppedFolder>;

const endpoint = apiEndpoints("workspace");

const RepoRequest = z.object({ repo: RepoId }).strict();

/**
 * How a repo's status is read (ADR-141): `recent` lets the daemon give a status it read lately while the repo's git
 * directory has not changed, as the views' periodic refresh does; `fresh` always runs `git status`, as a refresh the user
 * asked for does.
 */
export const StatusRead = z.enum(["recent", "fresh"]);
export type StatusRead = z.infer<typeof StatusRead>;

export const workspaceApi = {
  list: endpoint("list", z.object({}).strict(), RepoList),
  /**
   * The repos of the projects folder without asking git (ADR-113): every status is `loading` and every remote `null`, so a view
   * shows the list at once and fills it with `repos`.
   */
  entries: endpoint("entries", z.object({}).strict(), RepoList),
  /** The repos named, with status and remote, in the order asked; a repo no longer in the folder is left out (ADR-113). */
  repos: endpoint(
    "repos",
    z.object({ repos: z.array(RepoId).min(1).max(MAX_REPOS_PER_REQUEST), read: StatusRead }).strict(),
    z.array(Repo),
  ),
  settings: endpoint("settings", z.object({}).strict(), WorkspaceSettings),
  /** `path` is the full path of an existing directory on the user's disk; saved in `workspace.yaml`. */
  setProjectsDir: endpoint("set-projects-dir", z.object({ path: z.string().min(1).max(4096) }).strict(), WorkspaceSettings),
  /** A folder in the home folder that looks like a projects folder (`Dev`, `Projects`…), offered while none is set; else `null`. */
  suggestedProjectsDir: endpoint("suggested-projects-dir", z.object({}).strict(), z.string().nullable()),
  /** `path` like `setProjectsDir`; `null` removes `worktreesDir` from `workspace.yaml`, so new tasks use the default folder. */
  setWorktreesDir: endpoint("set-worktrees-dir", z.object({ path: z.string().min(1).max(4096).nullable() }).strict(), WorkspaceSettings),
  /**
   * `path` is the full path of a git program (`git.exe` of MinGit or another Git for Windows) that answers `--version`;
   * `null` removes `gitProgram` from `workspace.yaml`, so the daemon uses git from `PATH` again (ADR-112).
   */
  setGitProgram: endpoint("set-git-program", z.object({ path: z.string().min(1).max(4096).nullable() }).strict(), WorkspaceSettings),
  /**
   * The mise environment new sessions start with (ADR-136); `null` removes `sessionProfile` from `workspace.yaml`. No MCP
   * tool sets it: an agent must not choose the model provider of sessions.
   */
  setSessionProfile: endpoint("set-session-profile", z.object({ profile: SessionProfile.nullable() }).strict(), WorkspaceSettings),
  /** Whether a task's changes get an automatic review once its agent reports its result (ADR-182). No MCP tool sets it: it spends the user's credits. */
  setAutoReview: endpoint("set-auto-review", AutoReviewSettings.required(), WorkspaceSettings),
  /**
   * The Copilot CLI model the supervisor runs on from its next start or resume (ADR-193); `null` removes `supervisorModel`
   * from `workspace.yaml`, so it runs on Copilot CLI's default. No MCP tool sets it: an agent must not choose what the
   * user's credits are spent on.
   */
  setSupervisorModel: endpoint("set-supervisor-model", z.object({ model: TaskModel.nullable() }).strict(), WorkspaceSettings),
  /**
   * The stronger model a failed task is offered to be retried on (ADR-233); `null` removes `retryModel` from
   * `workspace.yaml`. No MCP tool sets it, like `setSupervisorModel`.
   */
  setRetryModel: endpoint("set-retry-model", z.object({ model: TaskModel.nullable() }).strict(), WorkspaceSettings),
  /**
   * The token budget of a task's session from its next start or resume (ADR-237); `null` removes `taskTokenBudget` from
   * `workspace.yaml`. No MCP tool sets it: an agent must not lift its own limit.
   */
  setTaskTokenBudget: endpoint("set-task-token-budget", z.object({ budget: TaskTokenBudget.nullable() }).strict(), WorkspaceSettings),
  /**
   * How many tasks may run at once before a start warns (ADR-248); `null` removes `runningTasksWarning` from
   * `workspace.yaml`, back to the computer's default.
   */
  setRunningTasksWarning: endpoint(
    "set-running-tasks-warning",
    z.object({ above: RunningTasksWarning.nullable() }).strict(),
    WorkspaceSettings,
  ),
  /**
   * Stops always allowing a tool in a repo's tasks (ADR-249): removes the entry from `alwaysAllow` in `workspace.yaml`.
   * Running sessions stop answering its approvals at once; one started with it keeps Copilot CLI's permission until it
   * restarts. Only "Always allow" in an approval dialog adds one; no MCP tool does either.
   */
  removeAlwaysAllowed: endpoint("remove-always-allowed", AlwaysAllowedTool, WorkspaceSettings),
  /**
   * Whether the supervisor may run commands and change files itself from its next start (ADR-78, ADR-240); `false`
   * removes `supervisor` from `workspace.yaml`. No MCP tool sets it: an agent must not lift its own denial.
   */
  setSupervisor: endpoint("set-supervisor", SupervisorSettings.required(), WorkspaceSettings),
  /**
   * Which tasks started from now on run in Copilot CLI's sandbox (ADR-181, ADR-240); `null` removes `sandbox` from
   * `workspace.yaml`, so the daemon chooses for this computer. No MCP tool sets it: an agent must not take its tasks out
   * of the sandbox.
   */
  setSandbox: endpoint("set-sandbox", z.object({ sandbox: SandboxSettings.nullable() }).strict(), WorkspaceSettings),
  /** The starred repos (ADR-192). */
  starredRepos: endpoint("starred-repos", z.object({}).strict(), StarredRepos),
  /**
   * Stars or unstars a repo in `workspace.yaml` and returns the starred repos (ADR-192); the repo need not be in the folder,
   * so a repo that is gone can still be unstarred. No MCP tool sets it: it is the user's own order of the list.
   */
  setRepoStarred: endpoint("set-repo-starred", z.object({ repo: RepoId, starred: z.boolean() }).strict(), StarredRepos),
  overview: endpoint("overview", RepoRequest, RepoOverview),
  tree: endpoint("tree", z.object({ repo: RepoId, path: RepoPath }).strict(), z.array(TreeEntry)),
  file: endpoint(
    "file",
    z.object({ repo: RepoId, path: RepoPath.refine((p) => p !== "", "the file path cannot be empty") }).strict(),
    FileContent,
  ),
  /**
   * Working directory changes against HEAD (ADR-34): files and diff, with new files, without ignored ones. The user's
   * index stays untouched. In a repo without commits, against the empty tree.
   */
  changes: endpoint("changes", RepoRequest, WorkingTreeChanges),
  /** The work in the projects folder's repos that is on no remote, read only when the daemon runs in a container (ADR-162). */
  unpushedWork: endpoint("unpushed-work", z.object({}).strict(), UnpushedWork),
  /** The last round of the server check (ADR-295), read from the daemon's memory: asking it starts no git. */
  serverCheck: endpoint("server-check", z.object({}).strict(), ServerCheckState),
  /** Where a new task of the repo starts, against the server as of the last fetch (ADR-297); `null` with nothing to compare. */
  newTaskBase: endpoint("new-task-base", RepoRequest, NewTaskBase.nullable()),
  /**
   * Turns the server check on or off (ADR-295); `on: true` removes `serverCheck` from `workspace.yaml`. No MCP tool sets
   * it: it is the user's choice of what Trackwall connects to.
   */
  setServerCheck: endpoint("set-server-check", z.object({ on: z.boolean() }).strict(), WorkspaceSettings),
  /** Opens an address from the README in the default browser (ADR-35), instead of in the app window. */
  openLink: endpoint("open-link", z.object({ url: ExternalLink }).strict(), Done),
  /** Opens `vscode://` in the system; the daemon does not know whether anything handled the address. */
  openEditor: endpoint("open-editor", RepoRequest, Done),
  /** Opens the repo folder in Explorer, Finder or the Linux file manager (ADR-51); like `openEditor`, without waiting for it. */
  openFolder: endpoint("open-folder", RepoRequest, Done),
  /** Says what a folder dropped on the window is (ADR-51); `path` is a full path on the user's disk, read and never saved. */
  droppedFolder: endpoint("dropped-folder", z.object({ path: z.string().min(1).max(4096) }).strict(), DroppedFolder),
  /**
   * Repo hosts from which repos can be cloned into the projects folder (ADR-19), in the order of `workspace.yaml`. Separate
   * from `settings`, because a bad entry in one key must not block fixing the other.
   */
  repoHosts: endpoint("repo-hosts", z.object({}).strict(), RepoHosts),
  /** Replaces the list of repo hosts in `workspace.yaml`. */
  setRepoHosts: endpoint("set-repo-hosts", z.object({ repoHosts: RepoHosts }).strict(), RepoHosts),
  /**
   * Repos available on each repo host, fetched through `gh` or `glab` and remembered for 60 s (§4.5); `query` searches the
   * name (GitLab on its side from 3 characters, also in the group path; shorter ones and GitHub are filtered by the daemon),
   * empty gives the most recently changed (GitLab) or all of them (GitHub).
   */
  remoteRepos: endpoint("remote-repos", RemoteRepoSearch, RemoteRepoList),
  /** Starts cloning and returns it at once in the `running` state; progress through `clones`. */
  clone: endpoint("clone", CloneRequest, CloneJob),
  /** Clones into the current projects folder since the daemon started, in the order they began. */
  clones: endpoint("clones", z.object({}).strict(), z.array(CloneJob)),
  /**
   * Starts a sync of all repos in the projects folder (ADR-21) and returns it at once; a running one is returned without
   * starting a new one. Progress through `syncRun`.
   */
  sync: endpoint("sync", z.object({}).strict(), SyncRun),
  /** The last sync of the current projects folder since the daemon started; `null` when there was none. */
  syncRun: endpoint("sync-run", z.object({}).strict(), SyncRun.nullable()),
  /**
   * The sync of one repo, as "Sync all" syncs each (ADR-21), answered when it is done: "Sync main" in the New task form
   * (ADR-297). No MCP tool does it: an agent does not move the user's branches.
   */
  syncRepo: endpoint("sync-repo", RepoRequest, SyncResult),
  /**
   * Pulls one repo from its header (ADR-269): the sync of its default branch, then a fast-forward of the checked-out branch
   * to the branch it tracks, never a merge, rebase or overwrite; answers when both are done. No MCP tool does it: an agent
   * does not move the user's branches.
   */
  pull: endpoint("pull", z.object({ repo: RepoId, putAside: z.boolean().default(false) }).strict(), PullResult),
  /** The changed tracked files a pull with `putAside` would move into the stash (ADR-271), for the user to read first. */
  putAsideFiles: endpoint("put-aside-files", RepoRequest, z.array(PutAsideFile)),
  /** The changes Trackwall put aside in the repo (ADR-271), newest first. */
  putAsides: endpoint("put-asides", RepoRequest, z.array(PutAside)),
  /**
   * Brings put-aside changes back into the working directory (`git stash pop --index`) and returns the ones left; when
   * git refuses (the same files changed meanwhile), nothing changes and the put-aside stays.
   */
  restorePutAside: endpoint("restore-put-aside", z.object({ repo: RepoId, id: PutAsideId }).strict(), z.array(PutAside)),
  /** Deletes put-aside changes for good (`git stash drop`) and returns the ones left. */
  deletePutAside: endpoint("delete-put-aside", z.object({ repo: RepoId, id: PutAsideId }).strict(), z.array(PutAside)),
};
