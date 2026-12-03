import { mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  AgentIdentities,
  AgentSecrets,
  AgentSignature,
  AlwaysAllowedTools,
  AutoReviewSettings,
  DayStartSettings,
  GraphConfig,
  JavaNavigationSettings,
  type RepoHost,
  RepoHosts,
  RepoTagRules,
  RunningTasksWarning,
  SandboxSettings,
  SessionProfile,
  StarredRepos,
  SupervisorSettings,
  TaskBranchPrefix,
  TaskModel,
  TaskTokenBudget,
  ToolPermissionRules,
  WorkspaceKey,
  type WorkspaceKeyState,
  type WorkspaceKeysRead,
} from "@trackwall/protocol";
import { type Document, isMap, isScalar, LineCounter, parseDocument } from "yaml";
import { z } from "zod";
import { writeFileAtomic } from "../../infra/atomic-write.ts";
import { DomainError } from "../../infra/errors.ts";
import { isFullPath, NOT_FULL_PATH, NOT_FULL_PROGRAM_PATH } from "./full-path.ts";
import { type WorkspaceKeyValues, workspaceKeyValue } from "./workspace-key-value.ts";

/**
 * `workspace.yaml` (§4.5, ADR-13): the workspace configuration, which the user can edit by hand and keep
 * in a private repo. Read on every use, so a manual edit works without restarting the daemon. A write changes
 * only one key (`projectsDir`, `worktreesDir`, `gitProgram`, `repoHosts`, `starredRepos`, which the star in Repos writes, `javaNavigation`, which the Java navigation install writes, or `localConfigRemote`, which "Push to this remote" for the workspace store writes, or `storePlanAndKnowledge`, or `storeSettings`, or `sessionProfile`, or `autoReview`, or `alwaysAllow`, which "Always allow" in an approval dialog and Settings › Agents write, or `supervisorModel`, or `retryModel`, or `taskTokenBudget`, or `runningTasksWarning`, or `serverCheck`, or `supervisor`, or `sandbox`, or `agentIdentity` and `agentSignature`, which Settings › Repo hosts writes; `repoTags`, `graph`, `toolPermissions`, `dayStart`, `agentSecrets` and `taskBranchPrefix` only by hand) and keeps comments and the other keys,
 * including the `repos` list from version 0.2.0, which is no longer read (ADR-18): it is the user's file, so removing it is up to them.
 */

/**
 * Keys read separately, so a bad entry in one does not break the other: a typo in the repo hosts does not take away the repo list,
 * and the message says which key to fix.
 */
const Keys: { [K in WorkspaceKey]: z.ZodType<WorkspaceKeyValues[K], unknown> } = {
  // YAML reads an empty key (`projectsDir:`) as `null`, the same as a missing key.
  projectsDir: z
    .string()
    .refine((dir) => isFullPath(dir), NOT_FULL_PATH)
    .nullish()
    .transform((dir) => dir ?? null),
  // Where new task worktrees go (ADR-84); a missing key means `.trackwall/worktrees` in the projects folder.
  worktreesDir: z
    .string()
    .refine((dir) => isFullPath(dir), NOT_FULL_PATH)
    .nullish()
    .transform((dir) => dir ?? null),
  // The git for local git calls (ADR-112); a missing key means git from `PATH`.
  gitProgram: z
    .string()
    .refine((path) => isFullPath(path), NOT_FULL_PROGRAM_PATH)
    .nullish()
    .transform((path) => path ?? null),
  // Repo hosts (ADR-19); a missing key means no repo hosts, because only the user knows the GitLab address.
  repoHosts: RepoHosts.nullish().transform((hosts) => hosts ?? []),
  // The repos the user starred (ADR-192); a missing key means none.
  starredRepos: StarredRepos.nullish().transform((ids) => ids ?? []),
  // Whether the daemon asks the repos' servers for new commits (ADR-295); set in Settings › Repo hosts or by hand. On without the key.
  serverCheck: z
    .boolean()
    .nullish()
    .transform((on) => on ?? true),
  // The accounts agents talk to GitLab hosts as (ADR-309); set in Settings › Repo hosts or by hand. None without the key.
  agentIdentity: AgentIdentities.nullish().transform((ids) => ids ?? []),
  // The line agents end what they write on a repo host with (ADR-309); set in Settings › Repo hosts or by hand.
  agentSignature: AgentSignature.nullish().transform((signature) => signature ?? null),
  // Repo tag rules (ADR-25); only by hand in the file, because only the user knows team and group names.
  repoTags: RepoTagRules.nullish().transform((rules) => rules ?? {}),
  // Package aliases and manual graph edges (ADR-29); only by hand in the file, like `repoTags`.
  graph: GraphConfig.nullish().transform((graph) => graph ?? GraphConfig.parse({})),
  // Tool permission rules for Copilot CLI sessions (ADR-66); only by hand, like `repoTags`.
  toolPermissions: ToolPermissionRules.nullish().transform((rules) => rules ?? []),
  // The tools always allowed in a repo's tasks (ADR-249); written by "Always allow" and Settings, or by hand.
  alwaysAllow: AlwaysAllowedTools.nullish().transform((tools) => tools ?? []),
  // The user's addition to the day start's first message (ADR-70); only by hand, like `repoTags`.
  dayStart: DayStartSettings.nullish().transform((settings) => settings ?? null),
  // Whether the supervisor may change code itself (ADR-78); set in Settings › Agents or by hand (ADR-240).
  supervisor: SupervisorSettings.nullish().transform((settings) => settings ?? { changesCode: false }),
  // Which tasks run in Copilot CLI's sandbox (ADR-181); set in Settings › Agents or by hand (ADR-240). `null` leaves
  // the default to `agents`, which knows whether the sandbox can run on this computer.
  sandbox: SandboxSettings.nullish().transform((settings) => settings ?? null),
  // The secrets from mise that the tools of sessions get (ADR-93); only by hand, like `repoTags`.
  agentSecrets: AgentSecrets.nullish().transform((names) => names ?? []),
  // The mise environment only sessions start with (ADR-136); set in Settings › Agents or by hand.
  sessionProfile: SessionProfile.nullish().transform((profile) => profile ?? null),
  // Whether a task gets Copilot CLI's review once its agent reports (ADR-182); set in Settings › Agents or by hand.
  autoReview: AutoReviewSettings.nullish().transform((settings) => settings ?? AutoReviewSettings.parse({})),
  // The Copilot CLI model the supervisor runs on (ADR-193); set in Settings › Agents or by hand.
  supervisorModel: TaskModel.nullish().transform((model) => model ?? null),
  // The stronger model a failed task is offered to be retried on (ADR-233); set in Settings › Agents or by hand.
  retryModel: TaskModel.nullish().transform((model) => model ?? null),
  // The tokens a task's session may use from its start or resume (ADR-237); set in Settings › Agents or by hand.
  taskTokenBudget: TaskTokenBudget.nullish().transform((budget) => budget ?? null),
  // How many tasks may run at once before a start warns (ADR-248); set in Settings › Agents or by hand.
  runningTasksWarning: RunningTasksWarning.nullish().transform((above) => above ?? null),
  // What a new task's branch starts with (ADR-239); only by hand, like `repoTags`. `null` leaves the default to `Workspace`.
  taskBranchPrefix: TaskBranchPrefix.nullish().transform((prefix) => prefix ?? null),
  // The Java language server for tasks (ADR-99); by hand or by installing it in Settings › Agents (ADR-123).
  javaNavigation: JavaNavigationSettings.refine(
    (settings) => [settings.jdtls, settings.java, settings.lombok, ...settings.runtimes].every((path) => path === null || isFullPath(path)),
    "jdtls, java, lombok and runtimes must be full paths",
  )
    // Gradle takes the runtimes as one comma-separated list of toolchain locations (ADR-167).
    .refine((settings) => settings.runtimes.every((path) => !path.includes(",")), "a runtimes path must not contain a comma")
    .nullish()
    .transform((settings) => settings ?? null),
  // The only address the workspace store is pushed to (ADR-127); set by "Push to this remote" in Settings or by hand.
  localConfigRemote: z
    .string()
    .min(1)
    .nullish()
    .transform((url) => url ?? null),
  // Whether the workspace store also keeps knowledge, routines, the board and task templates (ADR-298); set in Settings or by hand. Off without the key.
  storePlanAndKnowledge: z
    .boolean()
    .nullish()
    .transform((on) => on ?? false),
  // Whether the workspace store also keeps workspace.yaml and the Copilot CLI user files (ADR-299); set in Settings or by hand. Off without the key.
  storeSettings: z
    .boolean()
    .nullish()
    .transform((on) => on ?? false),
};
type Key = WorkspaceKey;

export class WorkspaceFile {
  readonly path: string;
  /**
   * The keys of the text last read: the repo watch asks for the projects folder every second, and parsing the YAML
   * each time costs more than reading the file. Only for reading: `set` parses a document of its own to change, and
   * `get` hands out what its zod schema returns, a copy of every object and array, so a caller cannot change the cache
   * (a key read with `z.unknown()` or `z.custom()` would need a copy of its own).
   */
  private parsed: { text: string; config: Record<string, unknown> } | undefined;

  constructor(path: string) {
    this.path = path;
  }

  /** The projects folder (ADR-18); `null` until it is set. */
  projectsDir(): string | null {
    return this.get("projectsDir", Keys.projectsDir);
  }

  /** The task worktrees folder (ADR-84); `null` for the default. */
  worktreesDir(): string | null {
    return this.get("worktreesDir", Keys.worktreesDir);
  }

  /** The git program for local git calls (ADR-112); `null` for git from `PATH`. */
  gitProgram(): string | null {
    return this.get("gitProgram", Keys.gitProgram);
  }

  /** Repo hosts in file order (ADR-19). */
  repoHosts(): RepoHost[] {
    return this.get("repoHosts", Keys.repoHosts);
  }

  /** The starred repos (`starredRepos`, ADR-192), in the order they were starred. */
  starredRepos(): StarredRepos {
    return this.get("starredRepos", Keys.starredRepos);
  }

  /** Repo tag rules (`repoTags`, ADR-25): a tag and patterns of the identifier or remote repo address. */
  repoTagRules(): RepoTagRules {
    return this.get("repoTags", Keys.repoTags);
  }

  /** Package aliases and manual graph edges (`graph`, ADR-29). */
  graphConfig(): GraphConfig {
    return this.get("graph", Keys.graph);
  }

  /** Tool permission rules (`toolPermissions`, ADR-66) in file order. */
  toolPermissionRules(): ToolPermissionRules {
    return this.get("toolPermissions", Keys.toolPermissions);
  }

  /** The tools always allowed in a repo's tasks (`alwaysAllow`, ADR-249), in the order they were added. */
  alwaysAllowedTools(): AlwaysAllowedTools {
    return this.get("alwaysAllow", Keys.alwaysAllow);
  }

  /** None removes the key, like `setStarredRepos`. */
  setAlwaysAllowedTools(tools: AlwaysAllowedTools): void {
    this.set("alwaysAllow", tools.length === 0 ? null : tools);
  }

  /** The day start settings (`dayStart`, ADR-70); `null` without the key. */
  dayStartSettings(): DayStartSettings | null {
    return this.get("dayStart", Keys.dayStart);
  }

  /** The supervisor settings (`supervisor`, ADR-78); the defaults without the key. */
  supervisorSettings(): SupervisorSettings {
    return this.get("supervisor", Keys.supervisor);
  }

  /** Which tasks run in Copilot CLI's sandbox (`sandbox`, ADR-181); `null` without the key. */
  sandboxSettings(): SandboxSettings | null {
    return this.get("sandbox", Keys.sandbox);
  }

  /** The secrets from mise that the tools of sessions get (`agentSecrets`, ADR-93); none without the key. */
  agentSecrets(): AgentSecrets {
    return this.get("agentSecrets", Keys.agentSecrets);
  }

  /** The mise environment only sessions start with (ADR-136); `null` for none. */
  sessionProfile(): SessionProfile | null {
    return this.get("sessionProfile", Keys.sessionProfile);
  }

  /** Whether a task gets an automatic review once its agent reports (`autoReview`, ADR-182); off without the key. */
  autoReviewSettings(): AutoReviewSettings {
    return this.get("autoReview", Keys.autoReview);
  }

  /** The Copilot CLI model the supervisor runs on (`supervisorModel`, ADR-193); `null` for Copilot CLI's default. */
  supervisorModel(): string | null {
    return this.get("supervisorModel", Keys.supervisorModel);
  }

  /** The model a failed task is offered to be retried on (`retryModel`, ADR-233); `null` when the user chose none. */
  retryModel(): string | null {
    return this.get("retryModel", Keys.retryModel);
  }

  /** The address the workspace store may be pushed to (`localConfigRemote`, ADR-127); `null` keeps it unpushed. */
  localConfigRemote(): string | null {
    return this.get("localConfigRemote", Keys.localConfigRemote);
  }

  /** The Java language server for tasks (`javaNavigation`, ADR-99); `null` without the key. */
  javaNavigation(): JavaNavigationSettings | null {
    return this.get("javaNavigation", Keys.javaNavigation);
  }

  /**
   * Each key with its value in one line, whether the file has it, its line and why it cannot be read, and the keys
   * Trackwall does not read, for the view of the config files and the doctor (ADR-108). Throws, like every read, when the
   * file as a whole cannot be read.
   */
  keyStates(): WorkspaceKeysRead {
    const { doc, lines } = this.read();
    const raw: unknown = doc.toJS();
    const config = isRecord(raw) ? raw : {};
    const keys = WorkspaceKey.options.map((key) => keyState(key, config[key] ?? null, keyLine(doc, lines, key)));
    const known = new Set<string>(WorkspaceKey.options);
    const unknown = Object.keys(config)
      .filter((name) => !known.has(name))
      .map((name) => ({ name, line: keyLine(doc, lines, name) }));
    return { keys, unknown };
  }

  setProjectsDir(dir: string): void {
    this.set("projectsDir", dir);
  }

  /** `null` removes the key, so that the file says nothing about a setting the user did not choose. */
  setWorktreesDir(dir: string | null): void {
    this.set("worktreesDir", dir);
  }

  /** `null` removes the key, like `setWorktreesDir`. */
  setGitProgram(path: string | null): void {
    this.set("gitProgram", path);
  }

  /** `null` removes the key: sessions start without a profile. */
  setSessionProfile(profile: SessionProfile | null): void {
    this.set("sessionProfile", profile);
  }

  /** `null` removes the key: the supervisor runs on Copilot CLI's default model. */
  setSupervisorModel(model: string | null): void {
    this.set("supervisorModel", model);
  }

  /** `null` removes the key: a failed task is offered a retry with an empty model field. */
  setRetryModel(model: string | null): void {
    this.set("retryModel", model);
  }

  /** The token budget of a task's session (`taskTokenBudget`, ADR-237); `null` when tasks have none. */
  taskTokenBudget(): number | null {
    return this.get("taskTokenBudget", Keys.taskTokenBudget);
  }

  /** What a new task's branch starts with (`taskBranchPrefix`, ADR-239); `null` without the key. */
  taskBranchPrefix(): string | null {
    return this.get("taskBranchPrefix", Keys.taskBranchPrefix);
  }

  /** `null` removes the key: tasks run without a budget. */
  setTaskTokenBudget(budget: number | null): void {
    this.set("taskTokenBudget", budget);
  }

  /** How many tasks may run at once before a start warns (`runningTasksWarning`, ADR-248); `null` for the computer's default. */
  runningTasksWarning(): number | null {
    return this.get("runningTasksWarning", Keys.runningTasksWarning);
  }

  /** `null` removes the key: the computer's default. */
  setRunningTasksWarning(above: number | null): void {
    this.set("runningTasksWarning", above);
  }

  /** The accounts agents talk to GitLab hosts as (`agentIdentity`, ADR-309); none without the key. */
  agentIdentities(): AgentIdentities {
    return this.get("agentIdentity", Keys.agentIdentity);
  }

  /** An empty list removes the key. */
  setAgentIdentities(identities: AgentIdentities): void {
    this.set("agentIdentity", identities.length === 0 ? null : identities);
  }

  /** The line agents end what they write on a repo host with (`agentSignature`, ADR-309); `null` without the key. */
  agentSignature(): string | null {
    return this.get("agentSignature", Keys.agentSignature);
  }

  /** `null` removes the key. */
  setAgentSignature(signature: string | null): void {
    this.set("agentSignature", signature);
  }

  /** Whether the daemon asks the repos' servers for new commits (`serverCheck`, ADR-295); on without the key. */
  serverCheck(): boolean {
    return this.get("serverCheck", Keys.serverCheck);
  }

  /** On removes the key, as for `setSupervisor`: the file says only what the user turned off. */
  setServerCheck(on: boolean): void {
    this.set("serverCheck", on ? null : false);
  }

  /** With `changesCode` off the key goes, as for `setAutoReview`: the file says nothing the user did not turn on. */
  setSupervisor(settings: SupervisorSettings): void {
    this.set("supervisor", settings.changesCode ? { changesCode: true } : null);
  }

  /** `null` removes the key: the daemon chooses which tasks run in the sandbox on this computer. */
  setSandbox(settings: SandboxSettings | null): void {
    this.set("sandbox", settings);
  }

  /** Only the settings turned on are written, and with both off the key goes, so the file says nothing the user did not turn on. */
  setAutoReview(settings: AutoReviewSettings): void {
    const on: Partial<AutoReviewSettings> = {
      ...(settings.afterReport && { afterReport: true }),
      ...(settings.rulesAfterReport && { rulesAfterReport: true }),
    };
    this.set("autoReview", Object.keys(on).length === 0 ? null : on);
  }

  /** Without a Lombok jar or runtimes the key has no `lombok` or `runtimes` line, rather than `lombok: null` or `runtimes: []`. */
  setJavaNavigation(settings: JavaNavigationSettings): void {
    const { lombok, runtimes, ...paths } = settings;
    this.set("javaNavigation", { ...paths, ...(lombok === null ? {} : { lombok }), ...(runtimes.length === 0 ? {} : { runtimes }) });
  }

  setLocalConfigRemote(url: string | null): void {
    this.set("localConfigRemote", url);
  }

  /** Whether the workspace store also keeps knowledge, routines, the board and task templates (`storePlanAndKnowledge`, ADR-298). */
  storePlanAndKnowledge(): boolean {
    return this.get("storePlanAndKnowledge", Keys.storePlanAndKnowledge);
  }

  /** Off removes the key, which means off. */
  setStorePlanAndKnowledge(on: boolean): void {
    this.set("storePlanAndKnowledge", on ? true : null);
  }

  /** Whether the workspace store also keeps `workspace.yaml` and the Copilot CLI user files (`storeSettings`, ADR-299). */
  storeSettings(): boolean {
    return this.get("storeSettings", Keys.storeSettings);
  }

  /** Off removes the key, which means off. */
  setStoreSettings(on: boolean): void {
    this.set("storeSettings", on ? true : null);
  }

  /** No starred repos removes the key, like `setWorktreesDir`. */
  setStarredRepos(ids: StarredRepos): void {
    this.set("starredRepos", ids.length === 0 ? null : ids);
  }

  setRepoHosts(hosts: RepoHost[]): void {
    this.set("repoHosts", hosts);
  }

  /**
   * The keys this file sets as plain values, as `workspace.yaml` writes them (ADR-299): what a restore from the store
   * compares with the store's copy. A key the file does not set is not there.
   */
  values(): Map<Key, unknown> {
    return knownKeys(this.config());
  }

  /** Why `value` cannot be `key`'s value, as reading the file would say; `null` when it can. */
  static problemOf(key: Key, value: unknown): string | null {
    const parsed = Keys[key].safeParse(value);
    return parsed.success ? null : z.prettifyError(parsed.error);
  }

  /** Writes `value` as it would be read back, refused when reading it would fail; keeps comments and the other keys. */
  restore(key: Key, value: unknown): void {
    const problem = WorkspaceFile.problemOf(key, value);
    if (problem !== null) throw new DomainError("bad_request", `${key}: ${problem}`);
    this.set(key, value);
  }

  private get<T>(key: Key, schema: z.ZodType<T>): T {
    const parsed = schema.safeParse(this.config()[key] ?? null);
    if (!parsed.success) throw this.invalid(`${key}: ${z.prettifyError(parsed.error)}`);
    return parsed.data;
  }

  /** `null` removes the key. */
  private set(key: Key, value: unknown): void {
    const doc = this.load();
    if (value === null) doc.delete(key);
    else doc.set(key, value);
    this.save(doc);
  }

  /** The file's keys as plain values, parsed again only when its text changed. */
  private config(): Record<string, unknown> {
    const text = this.text();
    if (this.parsed?.text === text) return this.parsed.config;
    // `parse` guarantees a map or an empty document.
    const config: Record<string, unknown> = this.parse(text).doc.toJS() ?? {};
    this.parsed = { text, config };
    return config;
  }

  private load(): Document {
    return this.read().doc;
  }

  /** The document with its line counter, for the line of a key. */
  private read(): { doc: Document; lines: LineCounter } {
    return this.parse(this.text());
  }

  private text(): string {
    try {
      return readFileSync(this.path, "utf8");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
      return "";
    }
  }

  private parse(text: string): { doc: Document; lines: LineCounter } {
    const lines = new LineCounter();
    const doc = parseDocument(text, { lineCounter: lines });
    if (doc.errors.length > 0) throw this.invalid(doc.errors.map((e) => e.message).join("; "));
    if (doc.contents !== null && !isMap(doc.contents)) throw this.invalid("the file must be a map of keys, e.g. `projectsDir: <path>`");
    return { doc, lines };
  }

  private save(doc: Document): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileAtomic(this.path, doc.toString());
  }

  private invalid(details: string): DomainError {
    return new DomainError("invalid_config", `${this.path} is invalid: ${details}`);
  }
}

/** A key that YAML reads as `null` (`dayStart:` with every line commented out) is a default, like a missing key. */
function keyState<K extends WorkspaceKey>(key: K, raw: unknown, line: number | null): WorkspaceKeyState {
  const parsed = Keys[key].safeParse(raw);
  if (!parsed.success) return { key, from: "file", value: null, line, problem: z.prettifyError(parsed.error) };
  const from = raw === null ? "default" : "file";
  return { key, from, value: workspaceKeyValue[key](parsed.data), line: from === "file" ? line : null, problem: null };
}

/** The line of `key` in the file, from 1; `null` without the key. `read` guarantees a map or an empty document. */
function keyLine(doc: Document, lines: LineCounter, key: string): number | null {
  if (!isMap(doc.contents)) return null;
  const pair = doc.contents.items.find((item) => isScalar(item.key) && item.key.value === key);
  const offset = pair && isScalar(pair.key) ? pair.key.range?.[0] : undefined;
  return offset === undefined ? null : lines.linePos(offset).line;
}

/** `read` guarantees a map or an empty document, which YAML gives as an object or `null`. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The keys of a `workspace.yaml` text (the store's copy, ADR-299) as plain values; an error for a text that is not a
 * YAML map. Keys this Trackwall does not read, such as the old `repos` list, are left out.
 */
export function workspaceFileValues(text: string): Map<Key, unknown> {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) throw new Error("the store's workspace.yaml is not valid YAML");
  if (doc.contents !== null && !isMap(doc.contents)) throw new Error("the store's workspace.yaml is not a map of keys");
  const config: unknown = doc.toJS();
  return knownKeys(typeof config === "object" && config !== null ? Object.fromEntries(Object.entries(config)) : {});
}

function knownKeys(config: Record<string, unknown>): Map<Key, unknown> {
  return new Map(WorkspaceKey.options.flatMap((key) => (key in config && config[key] !== null ? [[key, config[key]] as const] : [])));
}
