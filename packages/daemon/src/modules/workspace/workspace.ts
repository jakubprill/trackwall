import { dirname, join, relative } from "node:path";
import {
  type AgentIdentities,
  type AgentSecrets,
  AlwaysAllowedTool,
  AutoReviewSettings,
  type CloneJob,
  type Commit,
  type DayStartSettings,
  DEFAULT_TASK_BRANCH_PREFIX,
  type DroppedFolder,
  type FileContent,
  type GraphConfig,
  type HostedRepo,
  type HostRepos,
  type JavaNavigationSettings,
  MAX_ALWAYS_ALLOWED_TOOLS,
  type NewTaskBase,
  PATCH_MAX_BYTES,
  type PullResult,
  type PutAside,
  type PutAsideFile,
  type RemoteRepoList,
  type RemoteRepoMore,
  type RemoteRepoSearch,
  type Repo,
  type RepoHost,
  type RepoList,
  type RepoOverview,
  type RepoStatus,
  type RepoStatusOk,
  type RepoTagRules,
  type SandboxSettings,
  type SearchCodeResult,
  type SearchCommitsResult,
  type Session,
  type SessionProfile,
  type StarredRepos,
  type StatusRead,
  SupervisorSettings,
  type SyncResult,
  type SyncRun,
  sameHost,
  type ToolPermissions,
  type TreeEntry,
  type UnpushedWork,
  type WorkingTreeChanges,
  type WorkspaceKey,
  type WorkspaceKeysRead,
  type WorkspaceSettings,
} from "@trackwall/protocol";
import { configOrProblem, DomainError, messageOf } from "../../infra/errors.ts";
import { mapLimit } from "../../infra/map-limit.ts";
import { moveOldTrackwallFolders, oldWorktreesDir, removeEmptyWorktreesDir } from "../../infra/old-trackwall-folders.ts";
import { ensureTrackwallDir } from "../../infra/trackwall-dir.ts";
import { CloneJobs } from "./clone-jobs.ts";
import { type CodeSearchQuery, type CodeSearchVcs, searchCode } from "./code-search.ts";
import { type CommitSearchQuery, type CommitSearchVcs, searchCommits } from "./commit-search.ts";
import { describeDroppedFolder } from "./dropped-folder.ts";
import { isFullPath, NOT_FULL_PROGRAM_PATH } from "./full-path.ts";
import { dirKey, findRepos, projectsDirUnavailable, type RepoEntry, resolveFolderSetting, takenNames } from "./projects-dir.ts";
import { moveRepoOut } from "./repo-removal.ts";
import { withStar } from "./starred-repos.ts";
import { suggestedProjectsDir } from "./suggested-projects-dir.ts";
import { SyncRuns } from "./sync-runs.ts";
import { alwaysAllowedIn, sameRepo, sessionToolPermissions, supervisorToolPermissions, taskToolPermissions } from "./tool-permissions.ts";
import { type RepoUnpushedRead, type UnpushedRead, unpushedWork } from "./unpushed-work.ts";
import { WorkspaceFile, workspaceFileValues } from "./workspace-file.ts";
import { checkWorktreesDir, defaultWorktreesDir } from "./worktrees-dir.ts";

/**
 * The `workspace` module (§4): repos from the projects folder set in `workspace.yaml` (ADR-18) and their state
 * as observed in git, plus cloning new repos from the repo hosts in the settings (ADR-19). Neither the list nor the state is
 * stored anywhere; every query reads the folder and asks git, so they do not drift from what the user does.
 * Sync of all repos (ADR-21) moves default branches to the remote ones. Clones and syncs live
 * only in memory, until the daemon restarts.
 */

/** How many commits the repo overview shows. */
const OVERVIEW_COMMITS = 30;
/** The limit for a file preview and README: nobody scrolls further in the panel anyway. */
const PREVIEW_MAX_BYTES = 512 * 1024;
const README = /^readme(\.(md|markdown|txt|rst|adoc))?$/i;
/** A README that is not Markdown; without an extension it is Markdown, as on GitHub (ADR-35). */
const PLAIN_TEXT_README = /\.(txt|rst|adoc)$/i;
/**
 * How many repos ask git at once for the list: the projects folder can have hundreds of them, and each is two `git` processes,
 * slow to start on Windows and scanned by the antivirus.
 */
const STATUS_CONCURRENCY = 8;

/** The most repo hosts the doctor asks git to reach: a workspace has one or two, and each answer costs a connection. */
const MAX_REACHED_HOSTS = 5;

/** Whether git reached a repo host, through one of its repos; `error` is git's message, `null` when it answered. */
export interface RemoteReach {
  host: string;
  repo: string;
  error: string | null;
}
/**
 * How many repos sync at once: a fetch holds a connection to the repo host, and a self-hosted GitLab or a VPN can
 * limit the number of simultaneous SSH connections from one client.
 */
const SYNC_CONCURRENCY = 4;

/** What `workspace` needs from `vcs`; wired in the facade (§4: modules do not import each other). */
interface WorkspaceVcs extends CodeSearchVcs, CommitSearchVcs {
  checkGitProgram(path: string): Promise<void>;
  useGitProgram(path: string | null): void;
  /** `recent` lets a list reuse a status git has not had reason to change (ADR-141); `fresh` always asks git. */
  status(dir: string, how: StatusRead): Promise<RepoStatusOk>;
  remote(dir: string): Promise<string | null>;
  sync(dir: string): Promise<SyncResult>;
  newTaskBase(dir: string): Promise<NewTaskBase | null>;
  pull(dir: string, options: { putAside: boolean }): Promise<PullResult>;
  putAsideFiles(dir: string): Promise<PutAsideFile[]>;
  putAsides(dir: string): Promise<PutAside[]>;
  restorePutAside(dir: string, id: string): Promise<PutAside[]>;
  deletePutAside(dir: string, id: string): Promise<PutAside[]>;
  log(dir: string, limit: number): Promise<Commit[]>;
  tree(dir: string, path: string): Promise<TreeEntry[] | undefined>;
  file(dir: string, path: string, maxBytes: number): Promise<FileContent | undefined>;
  changes(dir: string, maxPatchBytes: number): Promise<WorkingTreeChanges>;
  unpushed(dir: string): Promise<RepoUnpushedRead>;
  networkRemote(dir: string): Promise<{ url: string; address: string } | null>;
  reachRemote(url: string): Promise<void>;
}

/** What `workspace` needs from the repo hosts of the `vcs` module (ADR-19). */
interface WorkspaceHosting {
  repos(host: RepoHost, search: RemoteRepoSearch): Promise<{ repos: HostedRepo[]; more: RemoteRepoMore }>;
  clone(host: RepoHost, fullName: string, dest: string): Promise<void>;
}

export interface WorkspaceDeps {
  file: WorkspaceFile;
  vcs: WorkspaceVcs;
  hosting: WorkspaceHosting;
  /** Opens a directory in VS Code (`vscode://` in the system, built in the facade). */
  openEditor: (dir: string) => void;
  /** Opens a folder in Explorer, Finder or the Linux file manager (ADR-51). */
  openFolder: (dir: string) => void;
  /**
   * Runs once a clone into `dir` has finished, before the clone is reported done: the local config files the store keeps for
   * the repo go back in (ADR-114). A failure here is reported as the clone's, so the facade keeps its own to itself.
   */
  afterClone: (dir: string) => Promise<void>;
  /** The daemon runs in a container, where the repos live in a volume (ADR-162). */
  inContainer: boolean;
}

export class Workspace {
  private readonly deps: WorkspaceDeps;
  private readonly clones = new CloneJobs();
  private readonly syncs = new SyncRuns();

  constructor(deps: WorkspaceDeps) {
    this.deps = deps;
  }

  async list(how: StatusRead): Promise<RepoList> {
    const { projectsDir, entries } = await this.entries();
    return { projectsDir, repos: await mapLimit(entries, STATUS_CONCURRENCY, (entry) => this.describe(entry, how)) };
  }

  /** The list without git (ADR-113): only the folder is read, so it answers at once even where every git start is slow. */
  async entryList(): Promise<RepoList> {
    const { projectsDir, entries } = await this.entries();
    return { projectsDir, repos: entries.map((entry) => ({ ...entry, remote: null, status: { kind: "loading" } })) };
  }

  /**
   * The repos named, described like `list` does, in the order asked (ADR-113). A view asks for the repos it shows first and
   * the rest after; a repo removed from the folder meanwhile is left out, as the next `entries` will.
   */
  async repos(ids: readonly string[], how: StatusRead): Promise<Repo[]> {
    const { entries } = await this.entries();
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    const asked = [...new Set(ids)].flatMap((id) => byId.get(id) ?? []);
    return mapLimit(asked, STATUS_CONCURRENCY, (entry) => this.describe(entry, how));
  }

  /** The work on no remote across the projects folder, read only in a container (ADR-162). */
  async unpushedWork(): Promise<UnpushedWork> {
    if (!this.deps.inContainer) return { inContainer: false, repos: [], unreadable: [] };
    const { entries } = await this.entries();
    const reads = await mapLimit(entries, STATUS_CONCURRENCY, (entry) =>
      this.deps.vcs.unpushed(entry.path).then(
        (work): UnpushedRead => ({ repo: entry.id, work }),
        (error: unknown): UnpushedRead => ({ repo: entry.id, error }),
      ),
    );
    return unpushedWork(reads);
  }

  /**
   * Whether git reaches each repo host of the projects folder (ADR-195): one repo per host, the first by id with an HTTPS or SSH remote, at most
   * `MAX_REACHED_HOSTS` hosts, since one answer per host says whether the keys or sign-in for it work.
   */
  async remoteReach(): Promise<RemoteReach[]> {
    const { entries } = await this.entries();
    const remotes = await mapLimit(entries, STATUS_CONCURRENCY, (entry) => this.deps.vcs.networkRemote(entry.path).catch(() => null));
    const byHost = new Map<string, { repo: string; url: string }>();
    entries.forEach((entry, i) => {
      const remote = remotes[i];
      const host = remote?.address.split("/")[0];
      if (remote && host !== undefined && !byHost.has(host) && byHost.size < MAX_REACHED_HOSTS)
        byHost.set(host, { repo: entry.id, url: remote.url });
    });
    return Promise.all(
      [...byHost].map(([host, { repo, url }]) =>
        this.deps.vcs.reachRemote(url).then(
          (): RemoteReach => ({ host, repo, error: null }),
          (err: unknown): RemoteReach => ({ host, repo, error: messageOf(err) }),
        ),
      ),
    );
  }

  settings(): WorkspaceSettings {
    const projectsDir = this.deps.file.projectsDir();
    // A bad `worktreesDir` typed by hand must not take away the projects folder form, and saving a folder fixes it.
    const worktreesDir = configOrProblem(() => this.deps.file.worktreesDir(), null);
    const gitProgram = configOrProblem(() => this.deps.file.gitProgram(), null);
    const sessionProfile = configOrProblem(() => this.deps.file.sessionProfile(), null);
    const autoReview = configOrProblem(() => this.deps.file.autoReviewSettings(), AutoReviewSettings.parse({}));
    const supervisorModel = configOrProblem(() => this.deps.file.supervisorModel(), null);
    const retryModel = configOrProblem(() => this.deps.file.retryModel(), null);
    const taskTokenBudget = configOrProblem(() => this.deps.file.taskTokenBudget(), null);
    const runningTasksWarning = configOrProblem(() => this.deps.file.runningTasksWarning(), null);
    const serverCheck = this.serverCheckSetting();
    const supervisor = configOrProblem(() => this.deps.file.supervisorSettings(), SupervisorSettings.parse({}));
    const sandbox = configOrProblem(() => this.deps.file.sandboxSettings(), null);
    const alwaysAllow = configOrProblem(() => this.deps.file.alwaysAllowedTools(), []);
    const agentIdentities = configOrProblem(() => this.deps.file.agentIdentities(), []);
    const agentSignature = configOrProblem(() => this.deps.file.agentSignature(), null);
    // What Settings shows is what runs: a hand edit of `gitProgram` applies when Settings reads it (ADR-112).
    this.deps.vcs.useGitProgram(gitProgram.value);
    return {
      projectsDir,
      worktreesDir: worktreesDir.value,
      worktreesDirProblem: worktreesDir.problem,
      defaultWorktreesDir: projectsDir === null ? null : defaultWorktreesDir(projectsDir),
      gitProgram: gitProgram.value,
      gitProgramProblem: gitProgram.problem,
      sessionProfile: sessionProfile.value,
      sessionProfileProblem: sessionProfile.problem,
      autoReview: autoReview.value,
      autoReviewProblem: autoReview.problem,
      supervisorModel: supervisorModel.value,
      supervisorModelProblem: supervisorModel.problem,
      retryModel: retryModel.value,
      retryModelProblem: retryModel.problem,
      taskTokenBudget: taskTokenBudget.value,
      taskTokenBudgetProblem: taskTokenBudget.problem,
      runningTasksWarning: runningTasksWarning.value,
      runningTasksWarningProblem: runningTasksWarning.problem,
      serverCheck: serverCheck.value,
      serverCheckProblem: serverCheck.problem,
      agentIdentities: agentIdentities.value,
      agentIdentitiesProblem: agentIdentities.problem,
      agentSignature: agentSignature.value,
      agentSignatureProblem: agentSignature.problem,
      supervisor: supervisor.value,
      supervisorProblem: supervisor.problem,
      sandbox: sandbox.value,
      sandboxProblem: sandbox.problem,
      alwaysAllow: alwaysAllow.value,
      alwaysAllowProblem: alwaysAllow.problem,
      configFile: this.configFile(),
    };
  }

  /** A projects folder to offer, only while none is set; a bad one in `workspace.yaml` is `invalid_config`, fixed with the form. */
  async suggestedProjectsDir(home: string): Promise<string | null> {
    if (this.deps.file.projectsDir() !== null) return null;
    return suggestedProjectsDir(home);
  }

  async setProjectsDir(path: string): Promise<WorkspaceSettings> {
    this.deps.file.setProjectsDir(await resolveFolderSetting(path));
    return this.settings();
  }

  /** `null` goes back to the default folder; tasks that already exist keep their worktrees where they are (ADR-84). */
  async setWorktreesDir(path: string | null): Promise<WorkspaceSettings> {
    this.deps.file.setWorktreesDir(path === null ? null : await this.checkedWorktreesDir(path));
    return this.settings();
  }

  /**
   * The git for local git calls (ADR-112), checked by running it first; `null` goes back to git from `PATH`. Takes effect at
   * once. A hand edit of `workspace.yaml` takes effect when Settings reads it (`settings`) or at the next daemon start.
   */
  async setGitProgram(path: string | null): Promise<WorkspaceSettings> {
    if (path !== null) await this.checkedGitProgram(path);
    this.deps.file.setGitProgram(path);
    return this.settings();
  }

  /**
   * At the daemon start (ADR-125): the folders Trackwall kept in the projects folder before `.trackwall` move into it, and
   * the old default task worktrees folder goes once it is empty, unless `worktreesDir` names it or cannot be read.
   */
  async moveOldTrackwallFolders(log: (msg: string) => void): Promise<void> {
    const projectsDir = configOrProblem(() => this.deps.file.projectsDir(), null).value;
    if (projectsDir === null) return;
    await moveOldTrackwallFolders(projectsDir, log);
    const chosen = configOrProblem(() => this.deps.file.worktreesDir(), null);
    const oldDir = oldWorktreesDir(projectsDir);
    if (chosen.problem === null && (chosen.value === null || relative(chosen.value, oldDir) !== "")) await removeEmptyWorktreesDir(oldDir);
  }

  /** Hands the saved "Git program" to `vcs` at the daemon start; a bad key means git from `PATH`, and Settings shows why. */
  useGitProgramFromFile(): void {
    this.deps.vcs.useGitProgram(configOrProblem(() => this.deps.file.gitProgram(), null).value);
  }

  private async checkedGitProgram(path: string): Promise<void> {
    if (!isFullPath(path)) throw new DomainError("bad_request", `${path}: ${NOT_FULL_PROGRAM_PATH}`);
    await this.deps.vcs.checkGitProgram(path).catch((err: unknown) => {
      throw new DomainError("bad_request", `${path} cannot be used as the git program: ${messageOf(err)}`);
    });
  }

  private async checkedWorktreesDir(path: string): Promise<string> {
    const dir = await resolveFolderSetting(path);
    await checkWorktreesDir(dir, this.deps.file.projectsDir());
    return dir;
  }

  /**
   * What a folder dropped on the window is (ADR-51). A bad `projectsDir` or a missing projects folder does not get in
   * the way: dropping a folder is one of the ways to fix them.
   */
  async droppedFolder(path: string): Promise<DroppedFolder> {
    const projectsDir = configOrProblem(() => this.deps.file.projectsDir(), null).value;
    return describeDroppedFolder(path, projectsDir);
  }

  repoHosts(): RepoHost[] {
    return this.deps.file.repoHosts();
  }

  /** The starred repos (ADR-192); `invalid_config` for a bad key, which the Repos view shows. */
  starredRepos(): StarredRepos {
    return this.deps.file.starredRepos();
  }

  /** A repo no longer in the folder can be starred too: the id is what the user sees, and a clone may bring it back. */
  setRepoStarred(repo: string, starred: boolean): StarredRepos {
    const current = this.deps.file.starredRepos();
    const next = withStar(current, repo, starred);
    if (next !== current) this.deps.file.setStarredRepos(next);
    return next;
  }

  setRepoHosts(hosts: RepoHost[]): RepoHost[] {
    this.deps.file.setRepoHosts(hosts);
    return this.repoHosts();
  }

  /**
   * Repos matching `search` from every repo host at once; a repo host that does not answer does not take away the others' lists.
   */
  async remoteRepos(search: RemoteRepoSearch): Promise<RemoteRepoList> {
    const projectsDir = this.deps.file.projectsDir();
    const taken = projectsDir === null ? () => false : await takenNames(projectsDir);
    const hosts = await Promise.all(this.deps.file.repoHosts().map((host) => this.hostRepos(host, search, taken)));
    return { projectsDir, hosts };
  }

  /**
   * Starts a clone of `fullName` into the projects folder, into a directory named after the last segment. The repo list picks up
   * the clone by itself (ADR-18), so the daemon stores nothing.
   */
  async clone(host: RepoHost, fullName: string): Promise<CloneJob> {
    if (!this.deps.file.repoHosts().some((h) => sameHost(h, host)))
      throw new DomainError("bad_request", `host ${host.kind} ${host.host} is not in the settings`);
    const projectsDir = this.deps.file.projectsDir();
    if (projectsDir === null) throw new DomainError("bad_request", "set the projects folder first");
    const dir = cloneDir(fullName);
    const taken = await takenNames(projectsDir);
    // From here on without `await`, so that two simultaneous requests do not both pass the checks.
    const path = join(projectsDir, dir);
    const running = this.clones.runningInto(path);
    if (running && sameHost(running.host, host) && running.fullName === fullName) return running;
    if (running) throw new DomainError("bad_request", `${running.fullName} is already being cloned into ${path}`);
    if (taken(dir)) throw new DomainError("bad_request", `the projects folder already has ${dir}`);
    return this.clones.start({ host, fullName, path }, async () => {
      await this.deps.hosting.clone(host, fullName, path);
      await this.deps.afterClone(path);
    });
  }

  /** Clones into the current projects folder; those into the folder from before a settings change say nothing about it. */
  cloneJobs(): CloneJob[] {
    const projectsDir = this.deps.file.projectsDir();
    if (projectsDir === null) return [];
    return this.clones.list().filter((job) => dirKey(dirname(job.path)) === dirKey(projectsDir));
  }

  /**
   * Starts a sync of the repos from the projects folder in the background; a running sync of this folder is returned without
   * starting a new one. A repo that is being cloned is skipped: its directory is not a ready repo yet.
   */
  async sync(): Promise<SyncRun> {
    const { key, targets } = await this.syncTargets();
    return this.syncs.startOrJoin(key, targets, SYNC_CONCURRENCY, (entry) => this.deps.vcs.sync(entry.path));
  }

  /** The same sync as `sync`, resolved once every repo has its result (the day start, ADR-70). */
  async syncAndWait(): Promise<SyncRun> {
    const { key, targets } = await this.syncTargets();
    return this.syncs.startOrJoinAndWait(key, targets, SYNC_CONCURRENCY, (entry) => this.deps.vcs.sync(entry.path));
  }

  /** The sync key of the projects folder and its repos, without a repo that is being cloned. */
  private async syncTargets(): Promise<{ key: string; targets: RepoEntry[] }> {
    const { projectsDir, entries } = await this.entries();
    if (projectsDir === null) throw new DomainError("bad_request", "set the projects folder first");
    return { key: dirKey(projectsDir), targets: entries.filter((entry) => !this.clones.runningInto(entry.path)) };
  }

  /**
   * Sync of one repo, for the batch command (§4.8) and "Sync main" in the New task form (ADR-297); a repo that is being
   * cloned is an error. A running sync of the whole folder does not get in the way, because `vcs` syncs one `.git`
   * directory at a time.
   */
  async syncRepo(id: string): Promise<SyncResult> {
    const entry = await this.entry(id);
    if (this.clones.runningInto(entry.path)) throw new DomainError("bad_request", `${id}: this repo is being cloned`);
    return this.deps.vcs.sync(entry.path);
  }

  /** Where a new task of the repo starts, against the server as of the last fetch (ADR-297). */
  async newTaskBase(id: string): Promise<NewTaskBase | null> {
    const entry = await this.entry(id);
    return this.inRepo(entry, () => this.deps.vcs.newTaskBase(entry.path));
  }

  /** A pull of one repo from its header (ADR-268); a repo that is being cloned is an error, as for `syncRepo`. */
  async pullRepo(id: string, options: { putAside: boolean }): Promise<PullResult> {
    const entry = await this.entry(id);
    if (this.clones.runningInto(entry.path)) throw new DomainError("bad_request", `${id}: this repo is being cloned`);
    return this.deps.vcs.pull(entry.path, options);
  }

  /** The changed tracked files a pull with `putAside` would move into the stash (ADR-271). */
  async putAsideFiles(id: string): Promise<PutAsideFile[]> {
    const entry = await this.entry(id);
    return this.inRepo(entry, () => this.deps.vcs.putAsideFiles(entry.path));
  }

  async putAsides(id: string): Promise<PutAside[]> {
    const entry = await this.entry(id);
    return this.inRepo(entry, () => this.deps.vcs.putAsides(entry.path));
  }

  /** A git refusal (the same files changed meanwhile) is a `bad_request` with git's words: nothing changed. */
  async restorePutAside(id: string, putAside: string): Promise<PutAside[]> {
    const entry = await this.entry(id);
    return this.deps.vcs.restorePutAside(entry.path, putAside).catch((err: unknown) => {
      throw new DomainError("bad_request", `the changes were not brought back: ${messageOf(err)}`);
    });
  }

  async deletePutAside(id: string, putAside: string): Promise<PutAside[]> {
    const entry = await this.entry(id);
    return this.deps.vcs.deletePutAside(entry.path, putAside);
  }

  /** The last sync of the current projects folder; one from before a settings change says nothing about it. */
  syncRun(): SyncRun | null {
    const projectsDir = this.deps.file.projectsDir();
    return projectsDir === null ? null : (this.syncs.last(dirKey(projectsDir)) ?? null);
  }

  /** One repo from the list with its state and remote repo address, without asking git about the other repos in the folder. */
  async repo(id: string): Promise<Repo> {
    return this.describe(await this.entry(id), "fresh");
  }

  async overview(id: string): Promise<RepoOverview> {
    const entry = await this.entry(id);
    const [commits, readme] = await this.inRepo(entry, () =>
      Promise.all([this.deps.vcs.log(entry.path, OVERVIEW_COMMITS), this.readme(entry.path)]),
    );
    return { readme, commits };
  }

  async tree(id: string, path: string): Promise<TreeEntry[]> {
    const entry = await this.entry(id);
    const entries = await this.inRepo(entry, () => this.deps.vcs.tree(entry.path, path));
    if (!entries) throw new DomainError("not_found", `${id} has no directory "${path}" in the latest commit`);
    return entries;
  }

  async file(id: string, path: string): Promise<FileContent> {
    const entry = await this.entry(id);
    const content = await this.inRepo(entry, () => this.deps.vcs.file(entry.path, path, PREVIEW_MAX_BYTES));
    if (!content) throw new DomainError("not_found", `${id} has no file "${path}" in the latest commit`);
    return content;
  }

  /** Changes of the repo's working directory against HEAD (ADR-34). */
  async changes(id: string): Promise<WorkingTreeChanges> {
    const entry = await this.entry(id);
    return this.inRepo(entry, () => this.deps.vcs.changes(entry.path, PATCH_MAX_BYTES));
  }

  /**
   * Code search in the HEAD commit of the listed repos (ADR-40), all of them or those in `ids`; an unknown id is
   * `not_found`, so that a typo does not look like "nothing found".
   */
  async searchCode(query: CodeSearchQuery, ids?: readonly string[]): Promise<SearchCodeResult> {
    return searchCode(await this.chosenEntries(ids), this.deps.vcs, query);
  }

  /** The repos of a search: all of them, or those in `ids`, where an unknown id is `not_found` so a typo does not look like "nothing found". */
  private async chosenEntries(ids?: readonly string[]): Promise<RepoEntry[]> {
    const { entries } = await this.entries();
    const unknown = ids?.find((id) => !entries.some((e) => e.id === id));
    if (unknown !== undefined) throw unknownRepo(unknown);
    return ids ? entries.filter((e) => ids.includes(e.id)) : entries;
  }

  /** Commit search in the HEAD history of the listed repos (ADR-149), all of them or those in `ids`; an unknown id is `not_found`. */
  async searchCommits(query: CommitSearchQuery, ids?: readonly string[]): Promise<SearchCommitsResult> {
    return searchCommits(await this.chosenEntries(ids), this.deps.vcs, query);
  }

  /** The daemon does not know whether the system handled the address; the result only confirms it was accepted. */
  async openEditor(id: string): Promise<void> {
    this.deps.openEditor((await this.entry(id)).path);
  }

  /** Only a listed repo's folder is opened, never a path from the request (ADR-51). */
  async openFolder(id: string): Promise<void> {
    this.deps.openFolder((await this.entry(id)).path);
  }

  /** The repo root by identifier, for modules that run processes in it (`mise`). */
  async repoPath(id: string): Promise<string> {
    return (await this.entry(id)).path;
  }

  /**
   * Moves the repo into the removed repos folder of the projects folder (ADR-83) and returns its new path. Refused when
   * the identifier now names another folder (the projects folder changed since the proposal) or a clone writes into it.
   */
  async removeRepo(id: string, expectedDir: string, beforeMove: () => void): Promise<string> {
    const entry = await this.entry(id);
    if (entry.path !== expectedDir)
      throw new DomainError("bad_request", `${id} is no longer ${expectedDir}; reject this proposal and propose the removal again`);
    const projectsDir = await this.projectsDir();
    return moveRepoOut(projectsDir, entry.path, () => {
      if (this.clones.runningInto(entry.path))
        throw new DomainError("bad_request", `${id} is still being cloned; wait for the clone to end`);
      beforeMove();
    });
  }

  /** The projects folder itself, where the supervisor runs (ADR-58); `bad_request` while it is not set. */
  async projectsDir(): Promise<string> {
    const projectsDir = this.deps.file.projectsDir();
    if (projectsDir === null) throw new DomainError("bad_request", "set the projects folder first");
    return projectsDir;
  }

  /**
   * The folder for a new task's worktree (ADR-84): `worktreesDir` or `.trackwall/worktrees` in the projects folder,
   * checked again here, because the projects folder may have changed since the setting was saved.
   */
  async worktreesDir(): Promise<string> {
    const projectsDir = await this.projectsDir();
    const dir = this.deps.file.worktreesDir() ?? defaultWorktreesDir(projectsDir);
    await checkWorktreesDir(dir, projectsDir);
    return dir;
  }

  /**
   * `worktreesDir` for a task about to be created: the default folder, `.trackwall/worktrees`, is made here and refused
   * when `.trackwall` is a link (ADR-125); a folder the user chose is git's to make.
   */
  async newTaskWorktreesDir(): Promise<string> {
    const dir = await this.worktreesDir();
    const projectsDir = await this.projectsDir();
    return dir === defaultWorktreesDir(projectsDir) ? ensureTrackwallDir(projectsDir, "worktrees") : dir;
  }

  /** Repos from the projects folder (identifier and root), for modules that read every repo (`cards`). */
  async repoEntries(): Promise<RepoEntry[]> {
    return (await this.entries()).entries;
  }

  /** Repo tag rules from `workspace.yaml` (ADR-25). */
  tagRules(): RepoTagRules {
    return this.deps.file.repoTagRules();
  }

  /**
   * The tool permissions of a Copilot CLI session in repo `repo` (`null` in the projects folder), or of the supervisor,
   * from `workspace.yaml` (ADR-66); `invalid_config` for a bad `toolPermissions`, so that no session starts without a
   * denial the user wrote. A free session (ADR-100) gets the rules without `repos`, without the supervisor's denial.
   */
  toolPermissions(session: Pick<Session, "repo" | "supervisor" | "task">): ToolPermissions {
    const rules = this.deps.file.toolPermissionRules();
    if (session.supervisor) return supervisorToolPermissions(rules, this.supervisorSettings());
    // Only a task's: its worktree is the place the user reviews before anything reaches the repo (ADR-249).
    if (session.task !== null && session.repo !== null)
      return taskToolPermissions(rules, this.deps.file.alwaysAllowedTools(), session.repo);
    return sessionToolPermissions(rules, session.repo);
  }

  /**
   * The tools always allowed in repo `repo`'s tasks (ADR-249), read at every call so a removal in Settings or by hand
   * applies at once; `invalid_config` for a bad `alwaysAllow`.
   */
  alwaysAllowed(repo: string): string[] {
    return alwaysAllowedIn(this.deps.file.alwaysAllowedTools(), repo);
  }

  /** Remembers `tool` as always allowed in repo `repo`'s tasks (ADR-249); `bad_request` for a pattern that may not be. */
  alwaysAllow(entry: AlwaysAllowedTool): void {
    const parsed = AlwaysAllowedTool.safeParse(entry);
    if (!parsed.success) throw new DomainError("bad_request", parsed.error.issues[0]?.message ?? "this tool cannot be always allowed");
    const tools = this.deps.file.alwaysAllowedTools();
    if (alwaysAllowedIn(tools, entry.repo).includes(entry.tool)) return;
    if (tools.length >= MAX_ALWAYS_ALLOWED_TOOLS)
      throw new DomainError(
        "bad_request",
        `at most ${MAX_ALWAYS_ALLOWED_TOOLS} tools can be always allowed; remove some in Settings › Agents`,
      );
    this.deps.file.setAlwaysAllowedTools([...tools, parsed.data]);
  }

  /** Stops always allowing a tool in a repo's tasks (ADR-249); an entry that is not there changes nothing. */
  removeAlwaysAllowed(entry: AlwaysAllowedTool): WorkspaceSettings {
    const tools = this.deps.file.alwaysAllowedTools();
    const kept = tools.filter((t) => !(sameRepo(t.repo, entry.repo) && t.tool === entry.tool));
    if (kept.length !== tools.length) this.deps.file.setAlwaysAllowedTools(kept);
    return this.settings();
  }

  /** The mise environment new sessions start with (ADR-136); `null` removes it. Takes effect at the next session start. */
  setSessionProfile(profile: SessionProfile | null): WorkspaceSettings {
    this.deps.file.setSessionProfile(profile);
    return this.settings();
  }

  /** Whether a task gets an automatic review once its agent reports (ADR-182). Takes effect at the next report. */
  setAutoReview(settings: AutoReviewSettings): WorkspaceSettings {
    this.deps.file.setAutoReview(settings);
    return this.settings();
  }

  /** The model the supervisor runs on (ADR-193); `null` for Copilot CLI's default. Takes effect at its next start or resume. */
  setSupervisorModel(model: string | null): WorkspaceSettings {
    this.deps.file.setSupervisorModel(model);
    return this.settings();
  }

  /** The model a failed task is offered to be retried on (ADR-233); `null` removes the key. */
  setRetryModel(model: string | null): WorkspaceSettings {
    this.deps.file.setRetryModel(model);
    return this.settings();
  }

  /** Whether the supervisor may change code itself (ADR-78, ADR-240). Takes effect at its next start or resume. */
  setSupervisor(settings: SupervisorSettings): WorkspaceSettings {
    this.deps.file.setSupervisor(settings);
    return this.settings();
  }

  /**
   * Which tasks run in Copilot CLI's sandbox (ADR-181, ADR-240); `null` removes the key. Takes effect for tasks started
   * after it: a task keeps the sandbox it started with for every resume.
   */
  setSandbox(settings: SandboxSettings | null): WorkspaceSettings {
    this.deps.file.setSandbox(settings);
    return this.settings();
  }

  /** The token budget of a task's session from its next start or resume (ADR-237); `null` removes the key. */
  setTaskTokenBudget(budget: number | null): WorkspaceSettings {
    this.deps.file.setTaskTokenBudget(budget);
    return this.settings();
  }

  /** How many tasks may run at once before a start warns (ADR-248); `null` removes the key. */
  setRunningTasksWarning(above: number | null): WorkspaceSettings {
    this.deps.file.setRunningTasksWarning(above);
    return this.settings();
  }

  /** `runningTasksWarning` from `workspace.yaml` (ADR-248), `null` without the key; `invalid_config` for a bad key. */
  runningTasksWarning(): number | null {
    return this.deps.file.runningTasksWarning();
  }

  /** Turns the server check on or off (ADR-295); on removes the key. */
  setServerCheck(on: boolean): WorkspaceSettings {
    this.deps.file.setServerCheck(on);
    return this.settings();
  }

  /** Whether the server check asks the repos' servers (`serverCheck`, ADR-295), read before each of its rounds. */
  serverCheckOn(): boolean {
    return this.serverCheckSetting().value;
  }

  /**
   * `serverCheck` with its problem: on without the key, and off while the key cannot be read, so that a typo in the line
   * meant to turn it off never connects anywhere.
   */
  private serverCheckSetting(): { value: boolean; problem: string | null } {
    return configOrProblem(() => this.deps.file.serverCheck(), false);
  }

  /**
   * `taskTokenBudget` from `workspace.yaml` (ADR-237); `invalid_config` for a bad key, so that a typo never lets a task
   * run without the budget the user meant.
   */
  taskTokenBudget(): number | null {
    return this.deps.file.taskTokenBudget();
  }

  /**
   * What a new task's branch starts with: `taskBranchPrefix` from `workspace.yaml` (ADR-239), `trackwall/` without it;
   * `invalid_config` for a bad key, so that a typo never pushes a task's branch under a name the repo host refuses.
   */
  taskBranchPrefix(): string {
    return this.deps.file.taskBranchPrefix() ?? DEFAULT_TASK_BRANCH_PREFIX;
  }

  /**
   * `supervisorModel` from `workspace.yaml` (ADR-193); `invalid_config` for a bad key, so that a typo never starts the
   * supervisor on a model the user did not mean.
   */
  supervisorModel(): string | null {
    return this.deps.file.supervisorModel();
  }

  /** `autoReview` from `workspace.yaml` (ADR-182); `invalid_config` for a bad key, so that a typo spends no credits. */
  autoReviewSettings(): AutoReviewSettings {
    return this.deps.file.autoReviewSettings();
  }

  /**
   * The mise environment only sessions start with (`sessionProfile`, ADR-136); `invalid_config` for a bad key, so that a
   * typo never starts a session against another provider than the user meant.
   */
  sessionProfile(): SessionProfile | null {
    return this.deps.file.sessionProfile();
  }

  /**
   * The supervisor settings (`supervisor` in `workspace.yaml`, ADR-78); `invalid_config` for a bad key, so that a typo
   * never lifts the supervisor's denial.
   */
  supervisorSettings(): SupervisorSettings {
    return this.deps.file.supervisorSettings();
  }

  /**
   * Which tasks run in Copilot CLI's sandbox (`sandbox` in `workspace.yaml`, ADR-181), `null` without the key, whose
   * default depends on whether the sandbox can run here (`defaultSandboxTasks` in `agents`); `invalid_config` for a bad
   * key, so that a typo never takes a task out of the sandbox.
   */
  sandboxSettings(): SandboxSettings | null {
    return this.deps.file.sandboxSettings();
  }

  /**
   * The secrets from mise that the tools of sessions get (`agentSecrets` in `workspace.yaml`, ADR-93); `invalid_config`
   * for a bad key, so that a typo never shows a secret to an agent.
   */
  agentSecrets(): AgentSecrets {
    return this.deps.file.agentSecrets();
  }

  /**
   * The accounts agents talk to GitLab hosts as (`agentIdentity` in `workspace.yaml`, ADR-309); `invalid_config` for a
   * bad key, so that a typo never hands a session's tools a token under a name the user did not choose.
   */
  agentIdentities(): AgentIdentities {
    return this.deps.file.agentIdentities();
  }

  setAgentIdentities(identities: AgentIdentities): void {
    this.deps.file.setAgentIdentities(identities);
  }

  /** The line agents end what they write on a repo host with (`agentSignature`, ADR-309); `invalid_config` for a bad key. */
  agentSignature(): string | null {
    return this.deps.file.agentSignature();
  }

  setAgentSignature(signature: string | null): void {
    this.deps.file.setAgentSignature(signature);
  }

  /** The only address the workspace store is pushed to (ADR-127); `null` until the user allows one. */
  localConfigRemote(): string | null {
    return this.deps.file.localConfigRemote();
  }

  /** Whether the workspace store also keeps knowledge, routines, the board and task templates (ADR-298). */
  storePlanAndKnowledge(): boolean {
    return this.deps.file.storePlanAndKnowledge();
  }

  setStorePlanAndKnowledge(on: boolean): void {
    this.deps.file.setStorePlanAndKnowledge(on);
  }

  /** The keys `workspace.yaml` sets, as plain values (ADR-299). */
  workspaceValues(): Map<WorkspaceKey, unknown> {
    return this.deps.file.values();
  }

  /** The keys of another `workspace.yaml`'s text, such as the store's copy (ADR-299). */
  workspaceValuesOf(text: string): Map<WorkspaceKey, unknown> {
    return workspaceFileValues(text);
  }

  /** Why `value` cannot be `key`'s value; `null` when it can. */
  workspaceKeyProblem(key: WorkspaceKey, value: unknown): string | null {
    return WorkspaceFile.problemOf(key, value);
  }

  /**
   * Checks one key restored from the store (ADR-299) without writing it: it must read back, and the git program and the
   * worktrees folder pass the checks of their own setters, since an agent can write the store (a program that is not a
   * full path or does not run, a folder inside a repo or the store). A restore checks every key before it writes any.
   */
  async checkRestoredKey(key: WorkspaceKey, value: unknown): Promise<void> {
    const problem = WorkspaceFile.problemOf(key, value);
    if (problem !== null) throw new DomainError("bad_request", `${key}: ${problem}`);
    if (key === "gitProgram") await this.checkedGitProgram(pathValue(key, value));
    if (key === "worktreesDir") await this.checkedWorktreesDir(pathValue(key, value));
  }

  /** Writes one key restored from the store, checked first (`checkRestoredKey`); a folder is written resolved. */
  async restoreWorkspaceKey(key: WorkspaceKey, value: unknown): Promise<void> {
    await this.checkRestoredKey(key, value);
    if (key === "worktreesDir") await this.setWorktreesDir(pathValue(key, value));
    else this.deps.file.restore(key, value);
  }

  /** Whether the workspace store also keeps `workspace.yaml` and the Copilot CLI user files (ADR-299). */
  storeSettings(): boolean {
    return this.deps.file.storeSettings();
  }

  setStoreSettings(on: boolean): void {
    this.deps.file.setStoreSettings(on);
  }

  setLocalConfigRemote(url: string | null): void {
    this.deps.file.setLocalConfigRemote(url);
  }

  /**
   * The Java language server for tasks (`javaNavigation` in `workspace.yaml`, ADR-99); `null` without the key,
   * `invalid_config` for a bad one.
   */
  javaNavigation(): JavaNavigationSettings | null {
    return this.deps.file.javaNavigation();
  }

  /** Written by the Java navigation install (ADR-123) with the paths it installed. */
  setJavaNavigation(settings: JavaNavigationSettings): void {
    this.deps.file.setJavaNavigation(settings);
  }

  /** The user's addition to the day start's first message (`dayStart` in `workspace.yaml`, ADR-70); `null` without one. */
  dayStartSettings(): DayStartSettings | null {
    return this.deps.file.dayStartSettings();
  }

  /** Package aliases and manual graph edges from `workspace.yaml` (ADR-29). */
  graphConfig(): GraphConfig {
    return this.deps.file.graphConfig();
  }

  /** The full path of `workspace.yaml`, e.g. as the evidence of a user entry in the graph. */
  configFile(): string {
    return this.deps.file.path;
  }

  /** Each key of `workspace.yaml` with its value and where it comes from (ADR-108); throws when the file cannot be read. */
  workspaceKeys(): WorkspaceKeysRead {
    return this.deps.file.keyStates();
  }

  /** Without a projects folder set there are no repos. */
  private async entries(): Promise<{ projectsDir: string | null; entries: RepoEntry[] }> {
    const projectsDir = this.deps.file.projectsDir();
    return { projectsDir, entries: projectsDir === null ? [] : await findRepos(projectsDir, projectsDirUnavailable) };
  }

  private async entry(id: string): Promise<RepoEntry> {
    const entry = (await this.entries()).entries.find((r) => r.id === id);
    if (!entry) throw unknownRepo(id);
    return entry;
  }

  /** A periodic refresh may reuse a recent status (ADR-141); one repo asked for by itself is read anew. */
  private async describe(entry: RepoEntry, how: StatusRead): Promise<Repo> {
    const [status, remote] = await Promise.all([
      this.deps.vcs.status(entry.path, how).catch((err: unknown): RepoStatus => ({ kind: "unavailable", message: messageOf(err) })),
      // A missing address is not a repo error: the repo state will say anyway when git cannot read it.
      this.deps.vcs.remote(entry.path).catch(() => null),
    ]);
    return { ...entry, remote, status };
  }

  private async hostRepos(host: RepoHost, search: RemoteRepoSearch, taken: (name: string) => boolean): Promise<HostRepos> {
    try {
      const { repos, more } = await this.deps.hosting.repos(host, search);
      const withDirs = repos.map((repo) => {
        const dir = cloneDir(repo.fullName);
        return { ...repo, dir, inProjectsDir: taken(dir) };
      });
      return { host, listing: { kind: "ok", repos: withDirs, more } };
    } catch (err) {
      return { host, listing: { kind: "unavailable", message: messageOf(err) } };
    }
  }

  private async readme(dir: string): Promise<RepoOverview["readme"]> {
    const root = (await this.deps.vcs.tree(dir, "")) ?? [];
    const candidates = root.filter((e) => e.kind === "file" && README.test(e.name));
    const best = candidates.find((e) => /\.md$/i.test(e.name)) ?? candidates[0];
    if (!best) return null;
    const content = await this.deps.vcs.file(dir, best.path, PREVIEW_MAX_BYTES);
    if (content?.kind !== "text") return null;
    const format = PLAIN_TEXT_README.test(best.name) ? "text" : "markdown";
    return { path: best.path, text: content.text, truncated: content.truncated, format };
  }

  /** A git error while reading a repo from the list is a repo state (`repo_unavailable`), not a daemon error. */
  private async inRepo<T>(entry: RepoEntry, readFromGit: () => Promise<T>): Promise<T> {
    try {
      return await readFromGit();
    } catch (err) {
      throw new DomainError("repo_unavailable", `${entry.id}: ${messageOf(err)}`);
    }
  }
}

function unknownRepo(id: string): DomainError {
  return new DomainError("not_found", `no repo "${id}" in the projects folder`);
}

/** The clone directory: the last segment of the full name, as with `git clone` without a directory. */
function cloneDir(fullName: string): string {
  const dir = fullName.split("/").at(-1);
  if (!dir) throw new Error(`full repo name has no final segment: "${fullName}"`);
  return dir;
}

/** A restored `gitProgram` or `worktreesDir`, which `WorkspaceFile.problemOf` already let through as a path. */
function pathValue(key: WorkspaceKey, value: unknown): string {
  if (typeof value !== "string") throw new DomainError("bad_request", `${key}: a path is expected`);
  return value;
}
