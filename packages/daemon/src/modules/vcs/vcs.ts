import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import type {
  Commit,
  FileContent,
  HostedProject,
  PullResult,
  PutAside,
  RepoHost,
  RepoStatusOk,
  SessionCheckpoint,
  StatusRead,
  SyncResult,
  TaskChanges,
  TaskRunSettings,
  TreeEntry,
  WorkingTreeChanges,
} from "@trackwall/protocol";
import { KeyedQueue } from "../../infra/keyed-queue.ts";
import { type BackupFile, backupRemote, commitBackups, ensureBackupRepo, pushBackups, storeHead } from "./backup-repo.ts";
import { commitMerge, freshBaseTip } from "./base-refresh.ts";
import { branchOnRemote, pushBranch } from "./branch-push.ts";
import { dropCheckpoints, restoreCheckpoint, takeCheckpoint } from "./checkpoint.ts";
import { CommitMemo } from "./commit-memo.ts";
import {
  type BranchTip,
  type CommitRange,
  changedPathsBetween,
  commitsBetween,
  countBetween,
  isAncestor,
  newestCommitBesides,
  newestCommits,
  remoteDefaultBranch,
  sameTree,
} from "./commit-range.ts";
import { ConfigMemo } from "./config-memo.ts";
import { checkedOutBranch, checkGitProgram, type GitVersion, git, gitRead, gitVersion, readConfigFile } from "./git.ts";
import { mainRemote, readConfig } from "./git-config.ts";
import { lastFetch } from "./git-dir.ts";
import { useGitProgram } from "./git-program.ts";
import { type GitState, GitStateReader, gitDirKey } from "./git-state.ts";
import { grep, grepCounts, grepFiles } from "./grep.ts";
import { readHeadCommit } from "./head-commit.ts";
import { hostedProject } from "./hosted-project.ts";
import { IndexPlaces } from "./index-place.ts";
import { excludeLocally, ignoredPaths, trackedPaths } from "./local-files.ts";
import { searchLog } from "./log-search.ts";
import { newOnServer } from "./new-on-server.ts";
import { newTaskBase } from "./new-task-base.ts";
import {
  type CommitFile,
  type GitObject,
  isBinary,
  LOG_FORMAT,
  parseBlobs,
  parseCommitFiles,
  parseLog,
  parseObjects,
  parseStatus,
  parseTree,
  wholeCharacters,
} from "./parse.ts";
import { pathKey } from "./path-key.ts";
import { pullRepo } from "./pull.ts";
import { bringBack, changedTrackedFiles, dropPutAside, listPutAsides } from "./put-aside.ts";
import { remoteAddress } from "./remote.ts";
import { networkRemote, reachRemote } from "./remote-reach.ts";
import {
  commitRound,
  moveBranch,
  pushedTip,
  type RoundPlace,
  resetRound,
  roundChanges,
  roundWorktree,
  type SquashedRounds,
  squashRounds,
} from "./round-commits.ts";
import {
  acceptanceRefusal,
  assertRunSettings,
  type RunSettingsBaseline,
  type RunSettingsSource,
  readRunSettings,
  useRunSettingsBaselines,
} from "./run-settings.ts";
import { type RunSettings, type RunSettingsGuard, reviewRunSettings } from "./run-settings-places.ts";
import { StatusMemo, type TimedStatus } from "./status-memo.ts";
import { syncRepo } from "./sync.ts";
import { mergeIntoRepo, trialMergeConflicts, trialMergeInput } from "./trial-merge.ts";
import { type RepoUnpushed, readUnpushed } from "./unpushed.ts";
import { bundleWork, type WorkBundle } from "./work-bundle.ts";
import { planRestore, type RestorePlan, type RestoreSource, restoreWork } from "./work-restore.ts";
import { addCheckout, addWorktree, defaultBase, deleteBranch, pendingWork, removeWorktree } from "./worktree.ts";
import { type ChangesScratch, changedPaths, workingTreeChanges, worktreeChanges } from "./worktree-changes.ts";
import { discardFingerprint, worktreeFingerprint } from "./worktree-fingerprint.ts";
import { copyIncludedFiles } from "./worktree-include.ts";

/** A git that does not answer `--version` within this is not one to save as the "Git program" (ADR-112). */
const GIT_PROGRAM_CHECK_TIMEOUT_MS = 15_000;

/** Trial merges remembered: a pair for every two tasks of a repo with shared files, and the pairs their earlier commits made. */
const TRIAL_MERGES_KEPT = 200;

/** The system temp folder for git's scratch files, while there is no projects folder to keep them in, and in tests. */
export const systemTempFolder = async (): Promise<string> => tmpdir();

/** The folder of the daemon's state folder git asks the repos' servers in, each question in a fresh empty folder of it. */
export const SERVER_QUESTIONS_DIR = "server-questions";

/**
 * The `vcs` module (§4, §4.5): the local git adapter. It knows directories, not repo identifiers; `workspace` translates those.
 * It reads repo contents from the objects of the HEAD commit (ADR-14), so a path cannot point to a file outside the repo,
 * and browsing does not depend on what lies in the working directory; only the repo state and its changes read the
 * working directory (`changes`, ADR-34). Only two things change anything: `sync` (ADR-21), i.e. fetch, a fast-forward
 * of the default branch and an update of the working directory when that branch is checked out, agent task worktrees
 * (ADR-31): a new branch with a worktree, its removal and the removal of the branch, the push of a task branch at the
 * user's request (ADR-77), and for local config (ADR-86) the lines it adds to a repo's `info/exclude` and the commits and
 * push of the workspace store, a repo only the daemon writes to.
 */
export class Vcs {
  /**
   * `scratchDir` gives the folder for git's temporary indexes: in the projects folder, not the system temp folder, which an
   * antivirus may scan on every poll, and not a repo's `.git`, where an editor would see a change every poll (clarification
   * to ADR-31). The folder is made when needed, but not its parent, so a projects folder that is gone stays gone.
   */
  private readonly scratchDir: () => Promise<string>;

  /**
   * `serverQuestionsDir` is the folder git asks the repos' servers in (`remote-reach.ts`): a folder of the daemon's state
   * folder, which a sandboxed task cannot write, never the system temp folder, where it may plant a `.git`.
   */
  private readonly serverQuestionsDir: string;

  /** `now` is the clock of the status memo (ADR-141), monotonic milliseconds; tests move it by hand. */
  constructor(scratchDir: () => Promise<string>, serverQuestionsDir: string, now: () => number = () => performance.now()) {
    this.scratchDir = scratchDir;
    this.serverQuestionsDir = serverQuestionsDir;
    this.statuses = new StatusMemo({ now, gitDirKey });
  }

  private async scratch(): Promise<string> {
    const dir = await this.scratchDir();
    await mkdir(dir).catch((err: unknown) => {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    });
    return dir;
  }

  private async changesScratch(): Promise<ChangesScratch> {
    return { dir: await this.scratch(), indexPlaces: this.indexPlaces };
  }

  /**
   * Running syncs by `.git` directory (shared by a repo and its worktrees): a repo and its worktree, or a
   * link in the projects folder, are several list entries, and two simultaneous fetches in one `.git` fight over the
   * same refs and one fails.
   */
  private readonly syncing = new KeyedQueue();
  private readonly worktreeOps = new KeyedQueue();
  private readonly states = new GitStateReader();
  private readonly headCommits = new CommitMemo();
  /** Trial merges by their two commits (ADR-230), oldest first. */
  private readonly trialMerges = new Map<string, string[]>();
  private readonly configs = new ConfigMemo();
  private readonly indexPlaces = new IndexPlaces();
  private readonly statuses: StatusMemo;

  /** `git --version` of the git the daemon runs (the doctor, ADR-101). */
  version(timeoutMs: number): Promise<GitVersion> {
    return gitVersion(timeoutMs);
  }

  /** Throws with a reason when `path` is not a git program (ADR-112). */
  checkGitProgram(path: string): Promise<void> {
    return checkGitProgram(path, GIT_PROGRAM_CHECK_TIMEOUT_MS);
  }

  /**
   * From now on local git calls start `path`, or git from `PATH` for `null` (ADR-112); network commands keep git from `PATH`.
   * Process-wide, not per instance: `git()` reads it for every call. A path that fell back to `PATH` is tried again.
   */
  useGitProgram(path: string | null): void {
    useGitProgram(path);
  }

  /**
   * HEAD and refs of every repo read from the files of its git directory, without a `git` process (ADR-63); `null` for a
   * repo without a git directory, `undefined` for one that could not be read this time. What a read remembers is kept only
   * for the repos of the last call.
   */
  gitStates(dirs: readonly string[]): Promise<Map<string, GitState | null | undefined>> {
    return this.states.readAll(dirs);
  }

  /**
   * At most one `git status` per call: the HEAD commit's author, date and subject come from `headCommits` by the hash status
   * gives, so the repo list starts one process per repo (ADR-79), not two, and `recent` reuses a status while the repo's
   * git directory is unchanged and the status is young for what it cost (ADR-141). A status of the same repo still waiting
   * for a slot is joined, so two lists asked at once do not read a repo twice (ADR-111).
   */
  status(dir: string, how: StatusRead): Promise<RepoStatusOk> {
    return this.statuses.get(dir, how, () => this.readStatus(dir));
  }

  /** The work of `dir` on no remote as a verified bundle in `out` (ADR-275); `null` when there is none. */
  async bundleWork(dir: string, out: string): Promise<WorkBundle | null> {
    return bundleWork(dir, out, await this.scratch(), this.indexPlaces);
  }

  /** What restoring a work backup's bundle into `dir` would do, read without writing into the repo (ADR-275). */
  async planRestore(dir: string, bundle: string, source: RestoreSource): Promise<RestorePlan> {
    return planRestore(dir, bundle, source, await this.scratch());
  }

  /** Restores a work backup's bundle into `dir`; in the sync queue, since a fetch writes refs of the same `.git`. */
  async restoreWork(dir: string, bundle: string, source: RestoreSource): Promise<RestorePlan> {
    return this.syncing.run(await this.commonDir(dir), () => restoreWork(dir, bundle, source));
  }

  /**
   * The repo's work on no remote, across all its worktrees (ADR-162); each worktree's changes come from `status`, so a
   * list refreshed often reuses them like the repo list.
   */
  unpushed(dir: string): Promise<RepoUnpushed> {
    return readUnpushed(dir, async (worktree) => (await this.status(worktree, "recent")).changes);
  }

  /** The main remote's HTTPS or SSH address and its `host/path`; `null` for another kind of remote or none (ADR-195). */
  networkRemote(dir: string): Promise<{ url: string; address: string } | null> {
    return networkRemote(dir);
  }

  /** Whether git reaches `url` with the user's sign-in, outside every repo (ADR-195); git's error otherwise. */
  reachRemote(url: string): Promise<void> {
    return reachRemote(url, this.serverQuestionsDir);
  }

  /**
   * The remote-tracking branches the server moved past since the last fetch, out of the one the checked-out branch tracks
   * and the default branch, asked outside the repo (ADR-295, ADR-297); git's error when a server does not answer.
   */
  newOnServer(dir: string): Promise<string[]> {
    return newOnServer(dir, this.serverQuestionsDir);
  }

  /** Where a new task of the repo starts, against the server as of the last fetch (ADR-297); `null` with nothing to compare. */
  readonly newTaskBase = newTaskBase;

  private async readStatus(dir: string): Promise<TimedStatus> {
    const [{ stdout, ranMs }, fetchedAt] = await Promise.all([
      gitRead(dir, ["status", "--porcelain=v2", "--branch", "-z"]),
      // A `FETCH_HEAD` that cannot be read this time (a network drive's timeout) leaves only this read without its time.
      lastFetch(dir).catch(() => null),
    ]);
    const { headOid, ...status } = parseStatus(stdout.toString("utf8"));
    const head = headOid === null ? null : await this.headCommits.get(headOid, () => this.newestCommit(dir, headOid));
    return { status: { ...status, head, fetchedAt }, ranMs };
  }

  private async newestCommit(dir: string, commit: string): Promise<Commit | null> {
    const [head] = await newestCommits(dir, commit, 1);
    return head ?? null;
  }

  /**
   * The working directory against HEAD (ADR-34), with the same read as task changes, so without writing to the user's
   * index. In a repo without commits, against the empty tree: then every file is new.
   */
  async changes(dir: string, maxPatchBytes: number): Promise<WorkingTreeChanges> {
    return workingTreeChanges(dir, (await this.headCommit(dir)) ?? (await emptyTree(dir)), maxPatchBytes, [], await this.changesScratch());
  }

  /** The address of the main remote (`origin` or the only one) as `host/path` (ADR-21); `null` without such a remote. */
  async remote(dir: string): Promise<string | null> {
    const remote = mainRemote(await this.configs.get(dir, () => readConfig(dir)));
    return (remote && remoteAddress(remote.url)) ?? null;
  }

  /**
   * The main remote as a project on GitHub or on one of `hosts` from the settings (ADR-77); `null` without a main remote
   * or on another host.
   */
  async hostedProject(dir: string, hosts: readonly RepoHost[]): Promise<HostedProject | null> {
    const address = await this.remote(dir);
    return address === null ? null : hostedProject(address, hosts);
  }

  /**
   * Fetch and fast-forward of the default branch (ADR-21); a skip reason is a result, and a git error an exception. Repos
   * with the same `.git` directory sync one after another.
   */
  async sync(dir: string): Promise<SyncResult> {
    return this.syncing.run(await this.commonDir(dir), () => syncRepo(dir));
  }

  /**
   * The sync of the default branch, then a fast-forward of the checked-out branch to the branch it tracks (ADR-269), in the
   * same queue as sync: both fetch into the same remote-tracking refs.
   */
  async pull(dir: string, options: { putAside: boolean }): Promise<PullResult> {
    return this.syncing.run(await this.commonDir(dir), () => pullRepo(dir, options));
  }

  /** What a pull with `putAside` would move into the stash (ADR-271). */
  readonly putAsideFiles = changedTrackedFiles;

  /** Trackwall's put-asides in the repo's stash list, newest first (ADR-271). */
  readonly putAsides = listPutAsides;

  /** Brings a put-aside back and returns the ones left; in the sync queue, since a pull may be putting changes aside. */
  async restorePutAside(dir: string, id: string): Promise<PutAside[]> {
    return this.syncing.run(await this.commonDir(dir), async () => {
      await bringBack(dir, id);
      return listPutAsides(dir);
    });
  }

  async deletePutAside(dir: string, id: string): Promise<PutAside[]> {
    return this.syncing.run(await this.commonDir(dir), async () => {
      await dropPutAside(dir, id);
      return listPutAsides(dir);
    });
  }

  /** A task branch against the main remote's branch of the same name, from refs only (ADR-77); `null` without a main remote. */
  readonly branchOnRemote = branchOnRemote;

  /**
   * Pushes a task branch to the main remote (ADR-77), in the same queue as sync: a fetch and a push in one `.git` both
   * write the remote-tracking refs.
   */
  async pushBranch(dir: string, branch: string, source?: string): Promise<void> {
    return this.syncing.run(await this.commonDir(dir), () => pushBranch(dir, branch, source));
  }

  // Local config (ADR-86): what a repo tracks or ignores, ignoring in one clone, and the workspace store's commits and push.
  readonly trackedPaths = trackedPaths;
  readonly ignoredPaths = ignoredPaths;
  readonly excludeLocally = excludeLocally;
  readonly ensureBackupRepo = ensureBackupRepo;
  readonly backupRemote = backupRemote;
  readonly storeHead = storeHead;

  async commitBackups(dir: string, files: readonly BackupFile[], removed: readonly string[], message: string): Promise<boolean> {
    return commitBackups(dir, files, removed, message, await this.scratch());
  }
  readonly pushBackups = pushBackups;

  // Checkpoints of a repo session's working copy (`checkpoint.ts`, ADR-308).
  async takeCheckpoint(dir: string, session: string, name: string): Promise<SessionCheckpoint> {
    return takeCheckpoint(dir, session, name, await this.scratch());
  }

  async restoreCheckpoint(dir: string, session: string, commit: string, before: string): Promise<SessionCheckpoint> {
    return restoreCheckpoint(dir, session, commit, before, await this.scratch());
  }

  readonly dropCheckpoints = dropCheckpoints;

  // `git grep` over a commit's objects (`grep.ts`): source files for cards (ADR-30) and code search (ADR-40).
  readonly grepFiles = grepFiles;
  readonly grep = grep;
  readonly grepCounts = grepCounts;
  // `git log` over a commit's history for commit search (`log-search.ts`, ADR-149).
  readonly searchLog = searchLog;

  // Task worktrees (ADR-31, `worktree.ts`, `worktree-changes.ts`). Reads go straight through; changes to the worktree
  // registry and branches go one after another within one repo.
  readonly defaultBase = defaultBase;
  readonly pendingWork = pendingWork;
  readonly copyIncludedFiles = copyIncludedFiles;

  async worktreeChanges(dir: string, base: string, maxPatchBytes: number, paths: readonly string[]): Promise<TaskChanges> {
    return worktreeChanges(dir, base, maxPatchBytes, paths, await this.changesScratch());
  }

  /** The paths of the worktree that differ from `base`, as the task's Changes count them (ADR-209, ADR-227). */
  async changedPaths(dir: string, base: string): Promise<{ paths: string[]; truncated: boolean }> {
    return changedPaths(dir, base, await this.changesScratch());
  }

  /**
   * The files in which merging the branches `ours` and `theirs` of `repoDir` would conflict; `null` when git cannot tell
   * (ADR-230). The answer depends only on the two commits, so a pair already merged costs one `rev-parse`: a task panel
   * asks every few seconds while the branches move only at the end of a turn.
   */
  async trialMergeConflicts(repoDir: string, ours: string, theirs: string): Promise<string[] | null> {
    const input = await trialMergeInput(repoDir, `refs/heads/${ours}`, `refs/heads/${theirs}`);
    if (input === null) return null;
    const key = [input.objects, input.ours, input.theirs].join("\0");
    const known = this.trialMerges.get(key);
    if (known !== undefined) return known;
    const conflicts = await trialMergeConflicts(input, await this.scratch());
    // A merge git could not try (a timeout) is tried again next time.
    if (conflicts === null) return null;
    if (this.trialMerges.size >= TRIAL_MERGES_KEPT) this.trialMerges.delete(this.trialMerges.keys().next().value ?? "");
    this.trialMerges.set(key, conflicts);
    return conflicts;
  }

  async worktreeFingerprint(dir: string, base: string): Promise<string> {
    return worktreeFingerprint(dir, base, await this.changesScratch());
  }

  /**
   * The digest of the run settings of the repo `dir` lies in (ADR-181 addendum), refused when the repo's other sandboxed
   * tasks have digests it does not match, so a new task cannot take another task's change for its baseline.
   */
  async runSettingsBaseline(dir: string): Promise<RunSettingsGuard | null> {
    const read = (file: string) => readConfigFile(dir, file);
    await assertRunSettings(dir, read);
    return guardOf(await readRunSettings(dir, read));
  }

  /**
   * The run settings of the repo `dir` lies in against the `guards` of its sandboxed tasks, with what each changed place
   * holds (ADR-181 addendum). Without the guard, which refuses exactly when there is something to review: it runs no git
   * but `git config --file`, which the guard itself runs.
   */
  async reviewRunSettings(dir: string, guards: readonly RunSettingsGuard[]): Promise<TaskRunSettings | null> {
    const now = await this.currentRunSettings(dir);
    return now === null ? null : reviewRunSettings(now, guards);
  }

  /**
   * The run settings of the repo `dir` lies in, which the user accepts as the version with `digest` they reviewed; a
   * refusal says why (`acceptanceRefusal`), `null` when the repo has no git directory.
   */
  async acceptRunSettings(dir: string, guards: readonly RunSettingsGuard[], digest: string): Promise<RunSettingsGuard | null> {
    const now = await this.currentRunSettings(dir);
    if (now === null) return null;
    const refused = acceptanceRefusal(now, guards, digest);
    if (refused !== null) throw new Error(refused);
    return guardOf(now);
  }

  private currentRunSettings(dir: string): Promise<RunSettings | null> {
    return readRunSettings(dir, (file) => readConfigFile(dir, file));
  }

  /** Process-wide, like the git program: `git()` checks them before every call (`run-settings.ts`). */
  useRunSettingsBaselines(source: RunSettingsSource, baselines: readonly RunSettingsBaseline[]): void {
    useRunSettingsBaselines(source, baselines);
  }

  async discardFingerprint(dir: string, base: string): Promise<string | null> {
    return discardFingerprint(dir, base, await this.changesScratch());
  }

  // Task rounds (ADR-168, `round-commits.ts`): the agents module runs one task's steps one after another, and the writes
  // to a worktree and its branch go in the repo's queue of worktree changes.
  readonly roundWorktree = roundWorktree;
  readonly roundChanges = roundChanges;
  readonly squashRounds = squashRounds;
  readonly pushedTip = pushedTip;

  commitRound(place: RoundPlace, message: string, keepOut: readonly string[]): Promise<string> {
    return this.serialWorktreeOp(place.repoDir, () => commitRound(place, message, keepOut));
  }

  resetRound(place: RoundPlace, head: string, to: string): Promise<void> {
    return this.serialWorktreeOp(place.repoDir, () => resetRound(place, head, to));
  }

  moveBranch(place: RoundPlace, squashed: SquashedRounds): Promise<void> {
    return this.serialWorktreeOp(place.repoDir, () => moveBranch(place, squashed));
  }

  // A task's refresh from its base branch (ADR-245, `base-refresh.ts`): the fetch in the sync queue, the merge commit in
  // the repo's queue of worktree changes.

  /** The base branch's newest commit after a fetch of the main remote; `null` when the repo has no such branch. */
  async freshBaseTip(repoDir: string, branch: string): Promise<BranchTip | null> {
    return this.syncing.run(await this.commonDir(repoDir), () => freshBaseTip(repoDir, branch));
  }

  /** The merge of commits `ours` and `theirs` as a tree in the repo's objects, with the paths that conflict. */
  async mergeTree(repoDir: string, ours: string, theirs: string): Promise<{ tree: string; conflicts: string[] }> {
    const input = await trialMergeInput(repoDir, ours, theirs);
    if (input === null) throw new Error(`git cannot read commits ${ours} and ${theirs}`);
    return mergeIntoRepo(input, await this.scratch());
  }

  commitMerge(place: RoundPlace, head: string, tree: string, theirs: string, message: string): Promise<string> {
    return this.serialWorktreeOp(place.repoDir, () => commitMerge(place, head, tree, theirs, message));
  }

  addWorktree(repoDir: string, path: string, branch: string, commit: string): Promise<void> {
    return this.serialWorktreeOp(repoDir, () => addWorktree(repoDir, path, branch, commit));
  }

  addCheckout(repoDir: string, path: string, commit: string): Promise<void> {
    return this.serialWorktreeOp(repoDir, () => addCheckout(repoDir, path, commit));
  }

  removeWorktree(repoDir: string, path: string): Promise<void> {
    return this.serialWorktreeOp(repoDir, () => removeWorktree(repoDir, path));
  }

  deleteBranch(repoDir: string, branch: string): Promise<void> {
    return this.serialWorktreeOp(repoDir, () => deleteBranch(repoDir, branch));
  }

  /**
   * Worktree changes in one repo one after another: two simultaneous `worktree add` fight over locks in `.git`. Separate from
   * sync, because a fetch takes minutes and does not change the worktree registry or task branches.
   */
  private async serialWorktreeOp<T>(repoDir: string, job: () => Promise<T>): Promise<T> {
    // A repo that no longer exists has no locks to guard (nor a `.git` to take the key from).
    if (!existsSync(repoDir)) return job();
    return this.worktreeOps.run(await this.commonDir(repoDir), job);
  }

  /** The `.git` directory shared by a repo and its worktrees as the queue key (`pathKey`). */
  private async commonDir(dir: string): Promise<string> {
    const { stdout } = await git(dir, ["rev-parse", "--git-common-dir"]);
    // The path is sometimes relative to the repo directory (`.git`), hence `resolve`.
    return pathKey(resolve(dir, stdout.toString("utf8").trim()));
  }

  /** The latest commits from HEAD; empty in a repo without commits (`--ignore-missing` skips a missing HEAD). */
  async log(dir: string, limit: number): Promise<Commit[]> {
    const { stdout } = await git(dir, ["log", "-z", "--ignore-missing", `--max-count=${limit}`, LOG_FORMAT, "HEAD", "--"]);
    return parseLog(stdout.toString("utf8"));
  }

  /** The branch checked out in `dir` (ADR-310); `null` on a detached HEAD or when git cannot read it. */
  checkedOutBranch(dir: string): Promise<string | null> {
    return checkedOutBranch(dir);
  }

  /** The main remote's default branch as the last fetch left it (`origin/main`) and its commit; `null` when unknown (ADR-70). */
  remoteDefaultBranch(dir: string): Promise<BranchTip | null> {
    return remoteDefaultBranch(dir);
  }

  /** Whether `ancestor` is in the history of `commit` (`false` for a commit the repo does not have). */
  isAncestor(dir: string, ancestor: string, commit: string): Promise<boolean> {
    return isAncestor(dir, ancestor, commit);
  }

  /** How many commits `to` has that `from` does not; `undefined` when `from` is unknown. */
  countBetween(dir: string, from: string, to: string): Promise<number | undefined> {
    return countBetween(dir, from, to);
  }

  /**
   * HEAD, or the newest commit below it on its first-parent line that is not one of `skip` (a task's round commits,
   * ADR-168); `null` in a repo without commits.
   */
  async newestCommitBesides(dir: string, skip: ReadonlySet<string>): Promise<string | null> {
    const head = await this.headCommit(dir);
    return head === null ? null : newestCommitBesides(dir, head, skip);
  }

  /** Whether two commits hold the same files (`false` for an `a` the repo does not have). */
  sameTree(dir: string, a: string, b: string): Promise<boolean> {
    return sameTree(dir, a, b);
  }

  /** The commits on `to` that `from` does not have: their number and the newest `limit`; `undefined` when `from` is unknown. */
  commitsBetween(dir: string, from: string, to: string, limit: number): Promise<CommitRange | undefined> {
    return commitsBetween(dir, from, to, limit);
  }

  /** The paths that differ between two commits, at most `max`; `undefined` when `from` is unknown. */
  changedPathsBetween(
    dir: string,
    from: string,
    to: string,
    max: number,
    pathspecs: readonly string[] = [],
  ): Promise<{ paths: string[]; truncated: boolean } | undefined> {
    return changedPathsBetween(dir, from, to, max, pathspecs);
  }

  /** The newest `limit` commits of `commit`'s history, newest first. */
  newestCommits(dir: string, commit: string, limit: number): Promise<Commit[]> {
    return newestCommits(dir, commit, limit);
  }

  /** The contents of directory `path` in HEAD; `undefined` when there is no such directory. An empty root in a repo without commits. */
  async tree(dir: string, path: string): Promise<TreeEntry[] | undefined> {
    const [head, object] = await this.objects(dir, ["HEAD", `HEAD:${path}`]);
    if (!head) return path === "" ? [] : undefined;
    if (object?.type !== "tree") return undefined;
    const { stdout } = await git(dir, ["ls-tree", "-z", "--long", object.oid]);
    return parseTree(stdout.toString("utf8"), path);
  }

  /** File `path` from HEAD, cut to `maxBytes`; `undefined` when there is no such file. */
  async file(dir: string, path: string, maxBytes: number): Promise<FileContent | undefined> {
    const [object] = await this.objects(dir, [`HEAD:${path}`]);
    if (object?.type !== "blob") return undefined;
    const { stdout, truncated } = await git(dir, ["cat-file", "blob", object.oid], { maxBytes });
    if (isBinary(stdout)) return { kind: "binary", size: object.size };
    return { kind: "text", text: (truncated ? wholeCharacters(stdout) : stdout).toString("utf8"), size: object.size, truncated };
  }

  /** The full hash of the HEAD commit; `null` in a repo without commits. From the git directory's files when they tell for sure. */
  async headCommit(dir: string): Promise<string | null> {
    const fromFiles = await readHeadCommit(dir).catch(() => undefined);
    if (fromFiles !== undefined) return fromFiles;
    const [head] = await this.objects(dir, ["HEAD"]);
    return head?.type === "commit" ? head.oid : null;
  }

  /**
   * The paths the index tracks that match the `globs` (git's `**` and `*`, relative to the root, with `/`), cut at
   * `maxBytes` of output (`truncated`); for finding where in the working directory to read (ADR-153).
   */
  async trackedFiles(dir: string, globs: readonly string[], maxBytes: number): Promise<{ paths: string[]; truncated: boolean }> {
    const { stdout, truncated } = await git(dir, ["ls-files", "-z", "--", ...globs.map((g) => `:(glob)${g}`)], { maxBytes });
    const paths = stdout
      .toString("utf8")
      .split("\0")
      .filter((path) => path !== "");
    // The last record of cut output may be an incomplete path.
    return { paths: truncated ? paths.slice(0, -1) : paths, truncated };
  }

  /**
   * The files of `commit` at `paths` (a file, or a directory with everything below it), with `/`, cut at `maxBytes` of
   * output (`truncated`); for reading what a commit held where a worktree may have changed it since (ADR-234).
   */
  async filesAt(dir: string, commit: string, paths: readonly string[], maxBytes: number): Promise<{ paths: string[]; truncated: boolean }> {
    if (paths.length === 0) return { paths: [], truncated: false };
    const { stdout, truncated } = await git(dir, ["ls-tree", "-r", "-z", "--name-only", commit, "--", ...paths], { maxBytes });
    const listed = stdout
      .toString("utf8")
      .split("\0")
      .filter((path) => path !== "");
    // The last record of cut output may be an incomplete path.
    return { paths: truncated ? listed.slice(0, -1) : listed, truncated };
  }

  /**
   * All files of a commit with their sizes and blob ids, without directories and submodules; `truncated` when the list exceeded
   * `maxBytes` of output (a repo with hundreds of thousands of files) and is incomplete.
   */
  async commitFiles(dir: string, commit: string, maxBytes: number): Promise<{ files: CommitFile[]; truncated: boolean }> {
    const { stdout, truncated } = await git(dir, ["ls-tree", "-r", "-z", "--long", commit], { maxBytes });
    const files = parseCommitFiles(stdout.toString("utf8"));
    // The last record of cut output may be an incomplete path.
    return { files: truncated ? files.slice(0, -1) : files, truncated };
  }

  /**
   * The contents of many commit files in one process (`cat-file --batch`), without filters and `textconv`, so the repo does not
   * run any program meanwhile. A file that is missing or did not fit in `maxBytes` of the whole
   * output does not get into the result.
   */
  async readFiles(dir: string, commit: string, paths: readonly string[], maxBytes: number): Promise<Map<string, Buffer>> {
    if (paths.length === 0) return new Map();
    const { stdout } = await git(dir, ["cat-file", "--batch"], { stdin: `${paths.map((p) => `${commit}:${p}`).join("\n")}\n`, maxBytes });
    const blobs = parseBlobs(stdout, paths.length);
    const read = new Map<string, Buffer>();
    blobs.forEach((blob, i) => {
      const path = paths[i];
      if (blob && path !== undefined) read.set(path, blob);
    });
    return read;
  }

  /**
   * Existence, type and size of objects in one process (`cat-file --batch-check`); `undefined` for a missing one,
   * also for a submodule whose commit is not in this repo. Specifications go by lines, hence the ban on line
   * breaks in `RepoPath`.
   */
  private async objects(dir: string, specs: string[]): Promise<(GitObject | undefined)[]> {
    const { stdout } = await git(dir, ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], {
      stdin: `${specs.join("\n")}\n`,
    });
    return parseObjects(stdout.toString("utf8"), specs.length);
  }
}

/** The hash of the empty tree in the repo's object format (SHA-1 or SHA-256), without writing to `.git/objects`. */
async function emptyTree(dir: string): Promise<string> {
  return (await git(dir, ["hash-object", "-t", "tree", "--stdin"], { stdin: "" })).stdout.toString("utf8").trim();
}

/** The part of the run settings a sandboxed task keeps. */
function guardOf(settings: RunSettings | null): RunSettingsGuard | null {
  return settings === null ? null : { digest: settings.digest, snapshot: settings.snapshot };
}
