import { existsSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { delimiter } from "node:path";
import {
  type ConventionTasksState,
  type LogSource,
  type MiseConfigCheck,
  type MisePackage,
  MiseRunArguments,
  type MiseTarget,
  type MiseTask,
  MiseTaskName,
  type MiseTasks,
  miseTargetKey,
  miseTaskLogSource,
  packageTaskName,
  type RunningMiseTask,
  type RunState,
  splitPackageTask,
  TASK_PORT_ENV,
} from "@trackwall/protocol";
import { z } from "zod";
import { envKey } from "../../infra/env-key.ts";
import { DomainError, SpawnFailure } from "../../infra/errors.ts";
import { findMisePackages, packageDir } from "../../infra/mise-packages.ts";
import { isInside } from "../../infra/path-inside.ts";
import { waitLimited } from "../../infra/wait-limit.ts";
import { conventionTasksPath, conventionTasksState, writeConventionTasks } from "./convention-tasks.ts";
import { type MiseCliResult, miseFailure, runMiseCli } from "./mise-cli.ts";
import { parseFormatCheck, parseValidation } from "./mise-config-check.ts";
import { type MiseEnv, NO_MISE_ENV, readMiseEnv } from "./mise-env.ts";
import { type TrackedPaths, taskOrigins } from "./task-origin.ts";

/**
 * The `mise` module (§4, ADR-20): the mise tasks of workspace repos and their runs. The list comes from `mise tasks ls --json`
 * on every query, so a change to `mise.toml` shows at once. A run is `mise run <task>` in the repo root,
 * in a process group of the `procs` module; the daemon runs only a mise task that is on the current list (§1.2). For the batch
 * command (ADR-27) also `mise install` and runs awaited to the end. A task's mise tasks run in its worktree
 * (ADR-59) only while the repo root's config is trusted and the worktree has the mise config the user trusted; mise
 * gets the worktree as a trusted path for that one run, never through `mise trust`, which would trust the path for good.
 * A run in a task worktree also gets the task port in `TASK_PORT_ENV` (ADR-61), so a server it starts does not take the
 * port of the same server running from the repo root or another task.
 * A monorepo's packages with a mise config of their own (ADR-305) are listed and run in their folder (`mise run` with
 * the package folder as its working directory), each mise task named `//<package>:<task>`: mise from the root never reads
 * them, and its own `//` notation needs its experimental mode.
 */

/** What `mise` needs from `procs`; wired in the facade. */
interface MiseProcs {
  start(spec: {
    owner: string;
    command: readonly string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    secrets: readonly string[];
    logSource: LogSource;
  }): Promise<RunState>;
  state(owner: string): RunState | undefined;
  ended(owner: string): Promise<RunState | undefined>;
  stop(owner: string): Promise<RunState | undefined>;
}

/**
 * What `mise` needs from `workspace`: the repo root by identifier (`not_found` when there is no such repo), and the
 * projects folder, whose mise config gives the environment of sessions above all repos (ADR-93).
 */
interface MiseRepos {
  repoPath(id: string): Promise<string>;
  projectsDir(): Promise<string>;
  /** The mise environment only sessions start with (ADR-136); `invalid_config` for a bad key. */
  sessionProfile(): string | null;
}

/**
 * What `mise` needs from `agents`: the worktree of a task of the repo, refused while its mise config is not the one the
 * user trusted (ADR-59), and the task port (ADR-61).
 */
interface MiseTaskWorktrees {
  trustedTaskWorktree(task: string, repo: string): Promise<{ worktree: string; port: number }>;
  /** The copy of the task's reproduction check, refused while its mise config is not the trusted one (ADR-227). */
  trustedReproCopy(task: string, repo: string): Promise<{ dir: string; port: number }>;
}

export interface MiseDeps {
  procs: MiseProcs;
  repos: MiseRepos;
  tasks: MiseTaskWorktrees;
  /** Which files of a repo git tracks, for the origin of its mise tasks (ADR-110). */
  vcs: TrackedPaths;
  /** The `mise` program with any arguments before the command; `["mise"]` in the daemon, a fake in tests. */
  command: readonly string[];
  /** The environment of the user's processes (`PATH` from the login shell on macOS). */
  env: () => Promise<NodeJS.ProcessEnv>;
  /** The user trusted the repo root's mise config and mise lists its tasks now, for the sessions it refused (ADR-92). */
  onTrusted: (repo: string) => void;
}

/**
 * The `mise tasks ls --json` fields we use; the rest (dependencies, `sources`, `run`) stays in mise. `source` is the file
 * that defines the mise task (a config file, or the script of a file mise task), as a full path.
 */
const ListedTask = z.object({
  name: z.string(),
  description: z.string().nullish(),
  hide: z.boolean().optional(),
  source: z.string().nullish(),
  usage: z.string().nullish(),
});
const ListedTasks = z.array(ListedTask);

/** A mise task from `mise tasks ls`, still without a run state, and with the source as mise gave it, not yet its origin. */
type ListedMiseTask = Pick<MiseTask, "name" | "description" | "source" | "usage">;
type TaskList = { kind: Exclude<MiseTasks["kind"], "ok">; message: string } | { kind: "ok"; tasks: ListedMiseTask[] };

/** A fragment of mise's message about an untrusted config (`Config files in … are not trusted`). */
const UNTRUSTED = /not trusted/i;
/** mise setting with directories whose configs it trusts, separated like `PATH` (`list_by_os_path_separator`). */
const TRUSTED_PATHS_ENV = "MISE_TRUSTED_CONFIG_PATHS";
/** mise's environment name, which adds `mise.<name>.toml` to every config it reads (a session profile, ADR-136). */
const MISE_ENV = "MISE_ENV";
/** mise setting with directories above which it looks for no config. */
const CEILING_PATHS_ENV = "MISE_CEILING_PATHS";
/** `mise install` of a JDK downloads about 200 MB. */
const TOOL_INSTALL_TIMEOUT_MS = 15 * 60 * 1000;

/**
 * The directory and environment of a run, and the values of the secrets mise adds to it from its `[env]`, which the
 * run's log masks (ADR-93).
 */
interface RunPlace {
  dir: string;
  env: NodeJS.ProcessEnv;
  secrets: readonly string[];
}

/** Where a session runs (ADR-93): a task's worktree, a repo root (`task: null`), or the projects folder (`repo: null`). */
export interface SessionPlace {
  repo: string | null;
  task: string | null;
}

/**
 * The environment mise sets for a session (ADR-93): the variables, the names of the secrets among them, why the session
 * got less than its own place gives (`null` when nothing is missing), and the session profile it was read with (ADR-136).
 */
export interface SessionMiseEnv extends MiseEnv {
  problem: string | null;
  profile: string | null;
}

/**
 * The environment of a run: every variable, the values of its secrets, and why mise's `[env]` is not in it, in one line
 * (`null` when it is or there is no mise).
 */
export interface RunEnv {
  env: NodeJS.ProcessEnv;
  secretValues: string[];
  problem: string | null;
}

/** A place a session's environment can come from: where mise runs, or a `DomainError` when the place is refused. */
interface EnvPlace {
  label: string;
  where: () => Promise<{ dir: string; env: NodeJS.ProcessEnv }>;
}

/** Why the session has less than its own place gives, one line per place skipped, and whose environment it has instead. */
function sessionProblem(skipped: readonly string[], usedLabel: string | null): string | null {
  if (skipped.length === 0) return null;
  const used = usedLabel === null ? "The session has no environment from mise." : `The session has the environment of ${usedLabel}.`;
  return [...skipped, used].join("\n");
}

export class Mise {
  private readonly deps: MiseDeps;
  /**
   * mise tasks started in this daemon run, per target (`miseTargetKey`): the list shows them even after they left the
   * config, and `running` reports them without asking mise.
   */
  private readonly started = new Map<string, MiseTarget & { names: Set<string> }>();

  constructor(deps: MiseDeps) {
    this.deps = deps;
  }

  /**
   * The mise tasks of a repo root with their runs there, and where each is defined (ADR-110), then those of its packages
   * (ADR-305). A package is read only once the root lists its tasks: mise reads the root's config in a package too.
   */
  async tasks(repo: string): Promise<MiseTasks> {
    const root: MiseTarget = { repo, task: null };
    const dir = await this.deps.repos.repoPath(repo);
    const env = await this.deps.env();
    const listed = await this.list(dir, env);
    if (listed.kind !== "ok") return { ...listed, running: this.liveOutside(root, []) };
    const inPackages = await Promise.all((await findMisePackages(dir)).map((pkg) => this.packageList(dir, pkg, env)));
    const all = [...listed.tasks, ...inPackages.flatMap((p) => p.tasks)];
    const originOf = await taskOrigins(
      dir,
      all.map((t) => t.source),
      this.deps.vcs,
      conventionTasksPath(await this.deps.repos.projectsDir()),
    );
    const tasks: MiseTask[] = all.map((t) => ({
      ...t,
      ...originOf(t.source),
      run: this.deps.procs.state(owner(root, t.name)) ?? null,
    }));
    return { kind: "ok", tasks: [...tasks, ...this.liveOutside(root, tasks)], packages: inPackages.map((p) => p.package) };
  }

  /**
   * The mise tasks a package's own config defines, named `//<package>:<task>`, or why mise did not list them. mise in a
   * package lists the root's and other parents' mise tasks too, which run from the root already; only those whose source
   * is in the package folder are its own.
   */
  private async packageList(root: string, pkg: string, env: NodeJS.ProcessEnv): Promise<{ package: MisePackage; tasks: ListedMiseTask[] }> {
    const listed = await this.listOwn(packageDir(root, pkg), env);
    if (listed.kind !== "ok") {
      const kind = listed.kind === "untrusted" ? "untrusted" : "error";
      return { package: { path: pkg, problem: { kind, message: listed.message } }, tasks: [] };
    }
    return { package: { path: pkg, problem: null }, tasks: listed.tasks.map((t) => ({ ...t, name: packageTaskName(pkg, t.name) })) };
  }

  /** Running mise tasks of all repo roots and task worktrees started in this daemon run; state from `procs`, without asking mise. */
  running(): RunningMiseTask[] {
    return [...this.started.values()].flatMap((target) =>
      this.liveRuns(target).map(({ name, run }) => ({ repo: target.repo, task: target.task, miseTask: name, run })),
    );
  }

  /**
   * Running mise tasks of the repo that are not on the list: removed from the config while running, or shown when mise did not
   * give a list. Without this they could not be stopped from the UI.
   */
  private liveOutside(target: MiseTarget, listed: readonly ListedMiseTask[]): MiseTask[] {
    return this.liveRuns(target)
      .filter(({ name }) => !listed.some((t) => t.name === name))
      .map(({ name, run }) => ({ name, description: "", source: null, origin: null, usage: null, run }));
  }

  /** mise tasks the daemon started in `target` whose group has not ended yet (also while stopping). */
  private liveRuns(target: MiseTarget): { name: string; run: RunState }[] {
    return [...(this.started.get(miseTargetKey(target))?.names ?? [])].flatMap((name) => {
      const run = this.deps.procs.state(owner(target, name));
      return run && run.kind !== "exited" ? [{ name, run }] : [];
    });
  }

  /**
   * Starts a mise task from the current list. `port` replaces the task port of a run in a task worktree: the repo root's
   * port a task's service takes on a lease (ADR-132). `args` go after the mise task's name (ADR-158), only to a mise task
   * that declares its arguments in a usage spec, so mise checks them against it; a running mise task returns its run,
   * whatever arguments it was started with.
   */
  async start(target: MiseTarget, miseTask: string, options: { port?: number; args?: MiseRunArguments } = {}): Promise<RunState> {
    const parsedArgs = MiseRunArguments.safeParse(options.args ?? []);
    if (!parsedArgs.success) throw new DomainError("bad_request", z.prettifyError(parsedArgs.error));
    const args = parsedArgs.data;
    const found = await this.listedTask(await this.place(target, options.port), miseTask);
    if (!found) throw new DomainError("not_found", `${where(target)} has no mise task "${miseTask}"`);
    const { place, task: listed } = found;
    if (args.length > 0 && listed.usage === null)
      throw new DomainError(
        "bad_request",
        `mise task "${miseTask}" in ${where(target)} declares no arguments (no usage spec in its mise config), so it is run without any`,
      );
    const run = await this.launch(
      owner(target, miseTask),
      place,
      ["run", listed.miseName, ...args],
      target.repo,
      miseTaskLogSource(target.repo, target.task, miseTask),
    );
    this.remember(target, miseTask);
    return run;
  }

  /**
   * The batch command (§4.8): a mise task from the current list started and awaited to the confirmed end of the group; `null`
   * when the repo has no such mise task. A mise task that is already running (e.g. from the repo details) does not start
   * a second time: the result is its end. `signal` stops the group like a stop from the repo details.
   */
  async runToEnd(repo: string, miseTask: string, signal: AbortSignal): Promise<RunState | null> {
    const root: MiseTarget = { repo, task: null };
    const found = await this.listedTask(await this.place(root), miseTask);
    if (!found) return null;
    this.remember(root, miseTask);
    const args = ["run", found.task.miseName];
    return this.runGroupToEnd(owner(root, miseTask), found.place, args, repo, miseTaskLogSource(repo, null, miseTask), signal);
  }

  /**
   * A reproduction check's run (ADR-227): the mise task from the current list in the check's copy of the task's repo,
   * awaited to the confirmed end of its group like a run of the batch command, with `filter` as its one argument when the
   * mise task declares arguments (ADR-158) and without it otherwise, so a repo's own `test` without a usage spec runs all
   * its tests. The copy gets the worktree's treatment: trusted for this run only, with the task port. Its group is the
   * check's own, so it never joins or is joined by a run in the task's worktree; its output goes to the task's log of
   * that mise task, where the user reads why a run failed. `signal` stops the group.
   */
  async runInReproCopy(
    target: { repo: string; task: string },
    miseTask: string,
    filter: string,
    signal: AbortSignal,
  ): Promise<{ run: RunState; filtered: boolean }> {
    const parsedArgs = MiseRunArguments.safeParse([filter]);
    if (!parsedArgs.success) throw new DomainError("bad_request", z.prettifyError(parsedArgs.error));
    const copy = await this.taskFolderPlace(target.repo, () => this.deps.tasks.trustedReproCopy(target.task, target.repo));
    const found = await this.listedTask(copy, miseTask);
    if (!found) throw new DomainError("not_found", `the reproduction check's copy of ${target.repo} has no mise task "${miseTask}"`);
    const { place, task } = found;
    const filtered = task.usage !== null;
    const run = await this.runGroupToEnd(
      `task-repro:${target.task}:${target.repo}:${miseTask}`,
      place,
      ["run", task.miseName, ...(filtered ? parsedArgs.data : [])],
      target.repo,
      miseTaskLogSource(target.repo, target.task, miseTask),
      signal,
    );
    return { run, filtered };
  }

  /**
   * `mise install` in the repo root, awaited to the end: tools (JDK, Node…) in the versions from the repo's mise config.
   * In a process group like a mise task, because installing takes minutes and cancelling the batch command must stop it.
   */
  async installTools(repo: string, signal: AbortSignal): Promise<RunState> {
    const place = await this.place({ repo, task: null });
    return this.runGroupToEnd(installOwner(repo), place, ["install"], repo, { kind: "mise-install", repo }, signal);
  }

  /**
   * The task's current run once the system has confirmed its end, or after `timeoutMs` (then still `running` or
   * `stopping`), for an agent waiting for the result (`wait_for_mise_task`, ADR-41). `signal` (the client cancelled
   * the call) ends the wait but does not stop the task.
   */
  async waitForEnd(target: MiseTarget, miseTask: string, timeoutMs: number, signal: AbortSignal): Promise<RunState> {
    const groupOwner = owner(target, miseTask);
    // `ended` first waits for a start in progress (e.g. the Run button clicked at the same moment), so the wait sees
    // the new run instead of the previous one or none; an ended group resolves at once, an absent one as `undefined`.
    const end = await waitLimited(this.deps.procs.ended(groupOwner), timeoutMs, signal);
    const run = end === "gave_up" ? this.deps.procs.state(groupOwner) : end;
    if (!run) throw await this.notRun(target, miseTask);
    return run;
  }

  /**
   * The current run once the system has confirmed the end of its group, without a time limit, for a verification
   * (ADR-64); `undefined` when the task has not run.
   */
  ended(target: MiseTarget, miseTask: string): Promise<RunState | undefined> {
    return this.deps.procs.ended(owner(target, miseTask));
  }

  /** The current (or last) run of a task in this daemon run, from `procs` without asking mise; `undefined` when it has not run. */
  run(target: MiseTarget, miseTask: string): RunState | undefined {
    return this.deps.procs.state(owner(target, miseTask));
  }

  async stop(target: MiseTarget, miseTask: string): Promise<RunState> {
    const stopped = await this.deps.procs.stop(owner(target, miseTask));
    if (!stopped) throw await this.notRun(target, miseTask);
    return stopped;
  }

  /**
   * `not_found` for a task without a run: about the repo when it is not in the projects folder (a typo in the id),
   * otherwise about the task. Checked only after the run lookup, so a task of a repo that was renamed or removed
   * while it ran can still be stopped and waited for.
   */
  private async notRun(target: MiseTarget, miseTask: string): Promise<DomainError> {
    await this.deps.repos.repoPath(target.repo);
    const place = target.task === null ? target.repo : where(target);
    return new DomainError("not_found", `mise task "${miseTask}" in ${place} has not been run`);
  }

  /**
   * `mise trust` without a path trusts the config in its working directory, not in parent directories: in the repo root,
   * then in each package found now (ADR-305), which mise trusts one by one.
   */
  async trust(repo: string): Promise<MiseTasks> {
    // The repo root and its packages only: a task worktree is trusted by its mise config instead (ADR-59, `agents`).
    const dir = await this.deps.repos.repoPath(repo);
    const env = await this.deps.env();
    this.cliOutput(await runMiseCli(this.deps.command, ["trust"], dir, env));
    for (const pkg of await findMisePackages(dir))
      this.cliOutput(await runMiseCli(this.deps.command, ["trust"], packageDir(dir, pkg), env));
    const tasks = await this.tasks(repo);
    if (tasks.kind === "ok") this.deps.onTrusted(repo);
    return tasks;
  }

  /**
   * What mise says about the repo root's own config files (§4.7, §4.26): the files `mise fmt` would rewrite and the problems
   * `mise tasks validate` finds. Meant for a config mise already lists the tasks of; an untrusted or broken one gives only
   * the error `tasks` gives too. `mise_unavailable` when mise did not start or finish, which is not the config's fault.
   */
  async configCheck(repo: string): Promise<MiseConfigCheck> {
    const dir = await this.deps.repos.repoPath(repo);
    const env = await this.deps.env();
    const roots = [dir, await realpath(dir).catch(() => dir)];
    const [format, validation] = await Promise.all([
      runMiseCli(this.deps.command, ["fmt", "--check"], dir, env),
      runMiseCli(this.deps.command, ["tasks", "validate", "--json"], dir, env),
    ]);
    for (const result of [format, validation]) if (result.kind !== "exited") throw new DomainError("mise_unavailable", result.message);
    const formatCheck = parseFormatCheck(format, roots);
    const problems = parseValidation(validation, roots);
    if (formatCheck === null || problems === null) throw new Error("mise exited but its answer was not read");
    return { unformatted: formatCheck.unformatted, problems: [...formatCheck.problems, ...problems] };
  }

  /**
   * `mise fmt` in the repo root, on the user's click (only from the UI); the readiness asks for the check again. Only for a
   * config mise lists the tasks of: `mise fmt` reads the files as text, but formatting a config the user has not trusted
   * would rest on that alone.
   */
  async format(repo: string): Promise<void> {
    const dir = await this.deps.repos.repoPath(repo);
    const tasks = await this.tasks(repo);
    if (tasks.kind !== "ok") throw new DomainError("mise_unavailable", `${repo}: ${tasks.message}`);
    this.cliOutput(await runMiseCli(this.deps.command, ["fmt"], dir, await this.deps.env()));
  }

  /** The convention tasks file in the projects folder (ADR-157). */
  async conventionTasks(): Promise<ConventionTasksState> {
    return conventionTasksState(await this.deps.repos.projectsDir());
  }

  /**
   * Writes the convention tasks file when it is absent, and trusts it with `mise trust <file>` in the projects folder: the
   * user's click is the consent, as for a repo's config (only from the UI). A file already there stays as it is: `bad_request`
   * when it differs from this Trackwall's, and a current one is trusted again, which repairs a write whose trust failed.
   */
  async writeConventionTasks(): Promise<ConventionTasksState> {
    const projects = await this.deps.repos.projectsDir();
    const written = writeConventionTasks(projects);
    const state = conventionTasksState(projects);
    if (!written && state.state === "changed")
      throw new DomainError("bad_request", `${state.path} is already there and differs from Trackwall's; Trackwall leaves it as it is`);
    this.cliOutput(await runMiseCli(this.deps.command, ["trust", state.path], projects, await this.deps.env()));
    return state;
  }

  /**
   * Installs one tool outside any repo and returns its folder (`mise install <spec>`, then `mise where <spec>`): the Java
   * that the Java navigation install runs jdtls on (ADR-123). `dir` is where mise runs (by its real path), an empty folder, and mise looks
   * for no config above it, so neither a repo's config nor the projects folder's takes part. Not in a process
   * group: `mise install` of one tool downloads and unpacks it itself.
   */
  async installTool(spec: string, dir: string): Promise<string> {
    // mise compares its ceiling with its working directory as the system resolves it, so a link in the path (macOS's
    // /var to /private/var, a linked projects folder) would leave the ceiling unmatched and let configs above count. A
    // volume whose paths cannot be resolved (some RAM and network drives on Windows) keeps the path as given.
    const cwd = await realpath(dir).catch(() => dir);
    const env = { ...(await this.deps.env()), [CEILING_PATHS_ENV]: cwd };
    await this.cliOutput(await runMiseCli(this.deps.command, ["install", spec], cwd, env, TOOL_INSTALL_TIMEOUT_MS));
    return (await this.cliOutput(await runMiseCli(this.deps.command, ["where", spec], cwd, env))).trim();
  }

  /**
   * Keeps `value` as `name` in the projects folder's mise config, encrypted with the user's age key (ADR-309): mise
   * writes it into the config it would write there anyway, `mise.toml` unless the folder has another. The value goes
   * through stdin only. `mise_unavailable` with mise's message when it refuses, e.g. without an age key or with its
   * experimental features off.
   */
  async setProjectsSecret(name: string, value: string): Promise<void> {
    const dir = await this.deps.repos.projectsDir();
    const args = ["set", "--age-encrypt", "--stdin", "--file", dir, name];
    this.cliOutput(await runMiseCli(this.deps.command, args, dir, await this.deps.env(), undefined, value));
  }

  /** The output of a mise call that ended well; otherwise `mise_unavailable` with mise's message. */
  private cliOutput(result: MiseCliResult): string {
    if (result.kind !== "exited") throw new DomainError("mise_unavailable", result.message);
    if (result.code !== 0) throw new DomainError("mise_unavailable", miseFailure(result.stderr, result.code));
    return result.stdout;
  }

  /**
   * Where a run of `target` happens. A task worktree (ADR-59) needs the repo root's config trusted, since the user
   * trusted the worktree's first config by trusting the root's, and the worktree's mise config as the user trusted it;
   * then mise gets the worktree as a trusted path in this run's environment only, and the task port (ADR-61) or the
   * `port` given instead. The worktree is checked last, as close to the run as the listing of its tasks allows (§8).
   */
  private async place(target: MiseTarget, port?: number): Promise<RunPlace> {
    const { task } = target;
    if (task !== null)
      return this.taskFolderPlace(target.repo, async () => {
        const { worktree, port: taskPort } = await this.deps.tasks.trustedTaskWorktree(task, target.repo);
        return { dir: worktree, port: port ?? taskPort };
      });
    if (port !== undefined) throw new Error(`a port is given only to a run in a task worktree, not in the root of ${target.repo}`);
    const root = await this.deps.repos.repoPath(target.repo);
    const env = await this.deps.env();
    return { dir: root, env, secrets: await this.secretsIn(root, env) };
  }

  /**
   * A run's place in a folder of a task (its worktree, ADR-59, or a reproduction check's copy, ADR-227): only while the
   * repo root's mise config is trusted and `folder` gives the folder with the mise config the user trusted; the folder is
   * a trusted path for this run alone, and the run gets the task port.
   */
  private async taskFolderPlace(repo: string, folder: () => Promise<{ dir: string; port: number }>): Promise<RunPlace> {
    const root = await this.deps.repos.repoPath(repo);
    const env = await this.deps.env();
    const listed = await this.list(root, env);
    if (listed.kind !== "ok") throw new DomainError("mise_unavailable", `${repo}: ${listed.message}`);
    const { dir, port } = await folder();
    const folderEnv = withTaskPort(trustingPath(env, dir), port);
    return { dir, env: folderEnv, secrets: await this.secretsIn(dir, folderEnv) };
  }

  /** The values of the secrets mise adds to a run in `dir`; none when mise does not give its environment (the run then fails itself). */
  private async secretsIn(dir: string, env: NodeJS.ProcessEnv): Promise<string[]> {
    const read = await readMiseEnv(this.deps.command, dir, env);
    // A run takes mise's environment whatever mise says about redactions, so its log masks at least the secret-like names.
    return read.kind === "ok" || read.kind === "unredacted" ? read.env.secretValues : [];
  }

  /**
   * The environment mise sets for a session (ADR-93). A session in a repo takes the repo root's, and a task's session its
   * worktree's instead while the root's config is trusted and the worktree's is the one the user trusted (ADR-59), as for
   * a run; the worktree is never read when the root is refused, since its trust rests on the root's. A refused repo root
   * falls back to the projects folder, which is also the only place of the supervisor and a free session. Each refused
   * place is a line of the session's problem. Without mise there is nothing and no problem. With a session profile
   * (ADR-136) mise reads every place with the profile added to `MISE_ENV`, after any environment the daemon itself was
   * started with, which only sessions get: runs and services read mise without it, and Copilot CLI gets the variables
   * mise sets, with `MISE_ENV` as the user's environment has it.
   */
  async sessionEnv(place: SessionPlace): Promise<SessionMiseEnv> {
    const profile = this.deps.repos.sessionProfile();
    // A copy: the user's environment is shared with runs and services, which never get the profile.
    const env = { ...(await this.deps.env()) };
    if (profile !== null) {
      const key = envKey(env, MISE_ENV);
      const inherited = env[key];
      env[key] = inherited ? `${inherited},${profile}` : profile;
    }
    return { ...(await this.sessionEnvIn(place, env)), profile };
  }

  /**
   * The environment a run of `target` gets (ADR-153), for telling which variables are set: the user's, in a task's
   * worktree with the task port, and mise's `[env]` there, with the values of the secrets among them to mask. A place
   * mise refuses or cannot read gives the rest, with mise's reason in `problem`. Unlike a session's place (`readPlace`),
   * an environment whose redactions mise cannot give is still taken, as a run takes it: nothing of it is handed out,
   * the variables are only looked up by name.
   */
  async runEnv(target: MiseTarget): Promise<RunEnv> {
    const env = await this.deps.env();
    const place = target.task === null ? this.rootPlace(target.repo, env) : this.worktreePlace(target.task, target.repo, env);
    let where: { dir: string; env: NodeJS.ProcessEnv };
    try {
      where = await place.where();
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      return { env, secretValues: [], problem: reasonLine(err.message) };
    }
    const read = await readMiseEnv(this.deps.command, where.dir, where.env);
    if (read.kind === "not_installed") return { env: where.env, secretValues: [], problem: null };
    if (read.kind === "error") return { env: where.env, secretValues: [], problem: reasonLine(read.message) };
    const problem = read.kind === "unredacted" ? reasonLine(read.message) : null;
    return { env: { ...where.env, ...read.env.vars }, secretValues: read.env.secretValues, problem };
  }

  /** The projects folder's environment as mise gives it without a session profile, for the view of the config files (ADR-108). */
  async projectsEnv(): Promise<Omit<SessionMiseEnv, "profile">> {
    return this.sessionEnvIn({ repo: null, task: null }, { ...(await this.deps.env()) });
  }

  private async sessionEnvIn({ repo, task }: SessionPlace, env: NodeJS.ProcessEnv): Promise<Omit<SessionMiseEnv, "profile">> {
    const problems: string[] = [];
    if (repo !== null) {
      const inRepo = await this.repoSessionEnv(repo, task, env);
      if (inRepo.kind === "done") return inRepo.env;
      problems.push(inRepo.problem);
    }
    const projects: EnvPlace = { label: "the projects folder", where: async () => ({ dir: await this.deps.repos.projectsDir(), env }) };
    const inProjects = await this.readPlace(projects);
    if (inProjects.kind === "not_installed") return { ...NO_MISE_ENV, problem: null };
    if (inProjects.kind === "ok") return { ...inProjects.env, problem: sessionProblem(problems, projects.label) };
    return { ...NO_MISE_ENV, problem: sessionProblem([...problems, `${projects.label}: ${inProjects.message}`], null) };
  }

  /** A session's environment in its repo: the root's, or the task's worktree's while both are trusted; `refused` falls back. */
  private async repoSessionEnv(
    repo: string,
    task: string | null,
    env: NodeJS.ProcessEnv,
  ): Promise<{ kind: "done"; env: Omit<SessionMiseEnv, "profile"> } | { kind: "refused"; problem: string }> {
    const root = this.rootPlace(repo, env);
    const inRoot = await this.readPlace(root);
    if (inRoot.kind === "not_installed") return { kind: "done", env: { ...NO_MISE_ENV, problem: null } };
    if (inRoot.kind === "error") return { kind: "refused", problem: `${root.label}: ${inRoot.message}` };
    if (task === null) return { kind: "done", env: { ...inRoot.env, problem: null } };
    const inWorktree = await this.readPlace(this.worktreePlace(task, repo, env));
    if (inWorktree.kind === "ok") return { kind: "done", env: { ...inWorktree.env, problem: null } };
    const message = inWorktree.kind === "error" ? inWorktree.message : "mise did not start there";
    return { kind: "done", env: { ...inRoot.env, problem: sessionProblem([`the task's worktree: ${message}`], root.label) } };
  }

  private rootPlace(repo: string, env: NodeJS.ProcessEnv): EnvPlace {
    return { label: `the root of ${repo}`, where: async () => ({ dir: await this.deps.repos.repoPath(repo), env }) };
  }

  private worktreePlace(task: string, repo: string, env: NodeJS.ProcessEnv): EnvPlace {
    return {
      label: "the task's worktree",
      where: async () => {
        const { worktree, port } = await this.deps.tasks.trustedTaskWorktree(task, repo);
        return { dir: worktree, env: withTaskPort(trustingPath(env, worktree), port) };
      },
    };
  }

  /**
   * mise's environment in a place, strict about secrets: a place whose redactions mise cannot give is refused. A refused
   * place (`DomainError`) and a folder that is gone are errors, so the session falls back instead of looking as if there
   * were no mise.
   */
  private async readPlace(
    place: EnvPlace,
  ): Promise<{ kind: "ok"; env: MiseEnv } | { kind: "not_installed" } | { kind: "error"; message: string }> {
    let where: { dir: string; env: NodeJS.ProcessEnv };
    try {
      where = await place.where();
    } catch (err) {
      if (!(err instanceof DomainError)) throw err;
      return { kind: "error", message: err.message };
    }
    if (!existsSync(where.dir)) return { kind: "error", message: `${where.dir} does not exist` };
    const read = await readMiseEnv(this.deps.command, where.dir, where.env);
    return read.kind === "unredacted" ? { kind: "error", message: read.message } : read;
  }

  /**
   * A mise task of the current list of `place` and where it runs: `place` itself for a mise task of the root, the package
   * folder for one named `//<package>:<task>` (ADR-305), with the secrets of the package's `[env]`. The package must be one
   * `findMisePackages` finds in `place`, so a name never leads a run out of the folders listed, and the mise task must
   * be the package's own; `miseName` is the name mise knows it by there.
   */
  private async listedTask(
    place: RunPlace,
    miseTask: string,
  ): Promise<{ place: RunPlace; task: ListedMiseTask & { miseName: string } } | undefined> {
    const { package: pkg, task: name } = splitPackageTask(miseTask);
    if (pkg === null) {
      const listed = await this.list(place.dir, place.env);
      if (listed.kind !== "ok") throw new DomainError("mise_unavailable", listed.message);
      const task = listed.tasks.find((t) => t.name === miseTask);
      return task && { place, task: { ...task, miseName: name } };
    }
    if (!(await findMisePackages(place.dir)).includes(pkg)) return undefined;
    const dir = packageDir(place.dir, pkg);
    const listed = await this.listOwn(dir, place.env);
    if (listed.kind !== "ok") throw new DomainError("mise_unavailable", `${pkg}: ${listed.message}`);
    const task = listed.tasks.find((t) => t.name === name);
    if (!task) return undefined;
    const inPackage = { dir, env: place.env, secrets: await this.secretsIn(dir, place.env) };
    return { place: inPackage, task: { ...task, name: miseTask, miseName: name } };
  }

  /** A mise task started in this daemon run: the list shows it so it can be stopped, even when it vanishes from the config. */
  private remember(target: MiseTarget, miseTask: string): void {
    const key = miseTargetKey(target);
    const started = this.started.get(key) ?? { ...target, names: new Set<string>() };
    started.names.add(miseTask);
    this.started.set(key, started);
  }

  private async launch(
    groupOwner: string,
    place: RunPlace,
    args: readonly string[],
    repo: string,
    logSource: LogSource,
  ): Promise<RunState> {
    try {
      return await this.deps.procs.start({
        owner: groupOwner,
        command: [...this.deps.command, ...args],
        cwd: place.dir,
        env: place.env,
        secrets: place.secrets,
        logSource,
      });
    } catch (err) {
      if (!(err instanceof SpawnFailure)) throw err;
      throw new DomainError(err.reason === "cwd_invalid" ? "repo_unavailable" : "mise_unavailable", `${repo}: ${err.message}`);
    }
  }

  /**
   * Start (or joining this owner's running group) and the end of the group once the system confirms it.
   * `signal` stops the group; when the group survives the kill, the result is `stop_unconfirmed`, not endless
   * waiting, so cancelling always ends the wait. The group then stays `stopping` in the repo details, where the stop can be retried.
   */
  private async runGroupToEnd(
    groupOwner: string,
    place: RunPlace,
    args: readonly string[],
    repo: string,
    logSource: LogSource,
    signal: AbortSignal,
  ): Promise<RunState> {
    signal.throwIfAborted();
    await this.launch(groupOwner, place, args, repo, logSource);
    let stop = () => {};
    const stopFailed = new Promise<never>((_, reject) => {
      stop = () => void this.deps.procs.stop(groupOwner).catch(reject);
    });
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
    try {
      const end = await Promise.race([this.deps.procs.ended(groupOwner), stopFailed]);
      if (!end) throw new Error(`group ${groupOwner} disappeared before it ended`);
      return end;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }

  private async list(dir: string, env: NodeJS.ProcessEnv): Promise<TaskList> {
    return parseTaskList(await runMiseCli(this.deps.command, ["tasks", "ls", "--json"], dir, env));
  }

  /**
   * The mise tasks a package folder's own config defines (ADR-305), under the names mise gives them there: mise in a
   * package lists the root's and every parent's mise tasks too, which are not the package's.
   */
  private async listOwn(dir: string, env: NodeJS.ProcessEnv): Promise<TaskList> {
    const listed = await this.list(dir, env);
    return listed.kind === "ok" ? { kind: "ok", tasks: await definedIn(dir, listed.tasks) } : listed;
  }
}

/** The result of `mise tasks ls --json` as a list of mise tasks or the reason there is none. */
export function parseTaskList(result: MiseCliResult): TaskList {
  if (result.kind === "not_started") return { kind: "not_installed", message: result.message };
  if (result.kind === "failed") return { kind: "error", message: result.message };
  if (result.code !== 0) {
    const message = miseFailure(result.stderr, result.code);
    return UNTRUSTED.test(message) ? { kind: "untrusted", message } : { kind: "error", message };
  }
  let json: unknown;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    return { kind: "error", message: "mise tasks ls --json returned something that is not JSON" };
  }
  const parsed = ListedTasks.safeParse(json);
  if (!parsed.success) return { kind: "error", message: `unexpected mise tasks ls --json format: ${z.prettifyError(parsed.error)}` };
  const tasks = parsed.data
    .filter((t) => !t.hide && MiseTaskName.safeParse(t.name).success)
    .map((t) => ({ name: t.name, description: t.description ?? "", source: t.source ?? null, usage: usageSpec(t.usage) }));
  return { kind: "ok", tasks };
}

/**
 * The mise tasks of `tasks` that a file in `dir` defines, by real paths on both sides, as mise may report the canonical
 * path (`/private/var` on macOS); a mise task of unknown source is not defined there.
 */
async function definedIn(dir: string, tasks: readonly ListedMiseTask[]): Promise<ListedMiseTask[]> {
  const real = await realpath(dir).catch(() => dir);
  const inside = async (source: string | null) => source !== null && isInside(real, await realpath(source).catch(() => source));
  const own = await Promise.all(tasks.map((t) => inside(t.source)));
  return tasks.filter((_, i) => own[i]);
}

/** A usage spec that declares something; mise gives an empty string for a mise task without one. */
function usageSpec(usage: string | null | undefined): string | null {
  return usage === null || usage === undefined || usage.trim() === "" ? null : usage;
}

/**
 * The group owner in `procs`, only built, never parsed back. A task's prefix differs from a repo's, so no repo id and
 * mise task name (which may contain `:`) can give the key of a task's run, and the key holds the repo, so a run is
 * found only through the repo its task is in (a session's repo gate, ADR-41).
 */
function owner(target: MiseTarget, miseTask: string): string {
  return target.task === null ? `mise:${target.repo}:${miseTask}` : `task-mise:${target.task}:${target.repo}:${miseTask}`;
}

/** The target in a message: the repo, or the task worktree in it. */
function where({ repo, task }: MiseTarget): string {
  return task === null ? `repo ${repo}` : `the worktree of task ${task} in ${repo}`;
}

/** The environment with `dir` added to the paths mise trusts without `mise trust`, after the user's own. */
function trustingPath(env: NodeJS.ProcessEnv, dir: string): NodeJS.ProcessEnv {
  const key = envKey(env, TRUSTED_PATHS_ENV);
  const own = env[key];
  return { ...env, [key]: own ? `${own}${delimiter}${dir}` : dir };
}

/** The environment with every `TASK_PORT_ENV` variable set to the task port, replacing the user's own value. */
function withTaskPort(env: NodeJS.ProcessEnv, port: number): NodeJS.ProcessEnv {
  const ported = { ...env };
  for (const name of TASK_PORT_ENV) ported[envKey(ported, name)] = String(port);
  return ported;
}

/** The owner of a repo's `mise install` group; a different prefix than mise tasks, because a mise task may be called `install`. */
function installOwner(repo: string): string {
  return `mise-install:${repo}`;
}

/** Longer is not a reason but text mise echoed. */
const REASON_MAX_CHARS = 300;

/**
 * mise's reason in one line: the further lines of its message may echo `[env]` content (a template that did not
 * render), and `runEnv`'s reason goes to any agent (ADR-153).
 */
function reasonLine(message: string): string {
  const line = message.split("\n")[0] ?? "";
  return line.length > REASON_MAX_CHARS ? `${line.slice(0, REASON_MAX_CHARS)}…` : line;
}
