import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  type AgentIdentity,
  copilotHttpMcpServers,
  type HttpEndpoint,
  type RunState,
  type Session,
  type SessionKnowledge,
  type SupervisorSettings,
  type ToolPermissions,
  type WireApi,
} from "@trackwall/protocol";
import { copilotHome } from "../../infra/copilot-home.ts";
import { COPILOT_PROVIDER_ENV } from "../../infra/copilot-provider-env.ts";
import { envKey } from "../../infra/env-key.ts";
import { DomainError, messageOf, SpawnFailure } from "../../infra/errors.ts";
import { waitLimited } from "../../infra/wait-limit.ts";
import { AcpSession } from "./acp-session.ts";
import type { AgentSession } from "./agent-session.ts";
import { resolveCopilot, TRACKWALL_READ_TOOL_ARGS, toolPermissionArgs } from "./copilot-command.ts";
import { COPILOT_HOOK_EVENTS, type CopilotHookEvent } from "./copilot-hook-record.ts";
import { type LspServer, writeCopilotPlugin } from "./copilot-plugin.ts";
import { CopilotUsageLog } from "./copilot-usage-log.ts";
import { JAVA_LSP_SERVER } from "./java-language-server.ts";
import { LiveSession, type LiveSessionOptions, type SessionPty } from "./live-session.ts";
import { modelArgs, modelOfArgs } from "./model-args.ts";
import { withLoopbackNoProxy } from "./no-proxy.ts";
import type { ConversationLaunch } from "./resumable-sessions.ts";
import { type SessionMiseEnv, type SessionMiseLaunch, sessionMiseLaunch } from "./session-env.ts";
import { type HostWriting, type SessionRole, withInstructionsDir, writeSessionInstructions } from "./session-instructions.ts";
import type { SessionTokens } from "./session-tokens.ts";
import type { ChangeFacts } from "./task-change.ts";
import type { HandoffFacts } from "./task-handoff.ts";
import { TokenBudget } from "./token-budget.ts";

/**
 * How a session of either view starts (§4.4, ADR-26, ADR-107): Copilot CLI found on the user's `PATH`, the session
 * directory with its MCP config, instructions and (in a terminal) the session plugin, the session token, the arguments
 * and the environment from mise, and the process group in `procs`. The daemon builds the whole command; only the place
 * comes from outside (§1.2). A start that fails once its directory and token exist leaves nothing behind: no process
 * group, no token, no directory. What a started session does next (the list, the tick, the coordination) is `Agents`'s.
 */

/** How long a start waits for the workspace knowledge (ADR-170): a hung folder must not hold every session's start. */
const KNOWLEDGE_READ_LIMIT_MS = 5000;
/** The PTY size before a session terminal reports its own. */
const INITIAL_COLS = 120;
const INITIAL_ROWS = 30;
/**
 * The session's MCP configuration in the session directory; a file instead of JSON in an argument, so that JSON's quotes
 * do not depend on argument quoting on Windows.
 */
const MCP_CONFIG_FILE = "mcp-config.json";
/** The hook records of the hooks the session plugin POSTs to the daemon (ADR-88; `HookTail` reads them). */
const HOOKS_FILENAME = "hooks.jsonl";
const SESSIONS_DIR = "sessions";
/** The session plugin in the session directory (`--plugin-dir`). */
const PLUGIN_DIR = "plugin";
/**
 * The hooks of a session in the conversation view, where the protocol gives the state: only the prompt's, which carries
 * the supervisor's situation (ADR-148), so a task's tool calls do not each POST their payload for nothing.
 */
const CONVERSATION_HOOK_EVENTS = ["userPromptSubmitted"] as const satisfies readonly CopilotHookEvent[];
/** Without it Copilot CLI silently drops the session plugin's hooks, which POST to the daemon on `127.0.0.1` (ADR-88). */
const LOOPBACK_HOOKS_ENV = { COPILOT_HOOK_ALLOW_LOCALHOST: "1" };

/** The directory of all session directories in the state directory; sessions do not outlive the daemon. */
export function sessionsDir(home: string): string {
  return join(home, SESSIONS_DIR);
}

/** A session's directory in the state directory: its plugin, MCP configuration, token and hook records. */
export function sessionDir(home: string, id: string): string {
  return join(sessionsDir(home), id);
}

/** A session's MCP configuration, which names the Trackwall server with the session's tokens (ADR-39, ADR-89). */
export function sessionMcpConfigFile(home: string, id: string): string {
  return join(sessionDir(home, id), MCP_CONFIG_FILE);
}

/** A session's `hooks.jsonl`. */
export function sessionHooksFile(home: string, id: string): string {
  return join(sessionDir(home, id), HOOKS_FILENAME);
}

/** The group owner key of a session in `procs`; only ever built, never taken apart again. */
export function sessionOwner(id: string): string {
  return `agent:${id}`;
}

/** What a start needs from `procs`. */
export interface LauncherProcs {
  startTerminal(spec: {
    owner: string;
    command: readonly string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    secrets: readonly string[];
    cols: number;
    rows: number;
    onData: (bytes: Uint8Array) => void;
  }): Promise<{ run: RunState; terminal: SessionPty }>;
  /** A session in the conversation view (ADR-107): Copilot CLI over ACP on its standard streams. */
  startChannel(spec: {
    owner: string;
    command: readonly string[];
    cwd: string;
    env: NodeJS.ProcessEnv;
    secrets: readonly string[];
    onStdout: (chunk: Buffer) => void;
  }): Promise<{ run: RunState; channel: { write(data: string): void } }>;
  state(owner: string): RunState | undefined;
  stop(owner: string): Promise<RunState | undefined>;
}

/** What a start reads of the workspace configuration, each of which can refuse it. */
interface LauncherRepos {
  toolPermissions(session: Pick<Session, "repo" | "supervisor" | "task">): ToolPermissions;
  supervisorSettings(): SupervisorSettings;
  supervisorModel(): string | null;
  /** `taskTokenBudget` from `workspace.yaml` (ADR-237), `null` without the key; `invalid_config` for a bad key. */
  taskTokenBudget(): number | null;
  agentSecrets(): readonly string[];
  /** `agentIdentity` from `workspace.yaml` (ADR-309): the bot accounts sessions' tools talk to GitLab as; `invalid_config` for a bad key. */
  agentIdentities(): readonly AgentIdentity[];
  /** `agentSignature` from `workspace.yaml` (ADR-309): the line agents end what they write on a repo host with; `invalid_config` for a bad key. */
  agentSignature(): string | null;
  /** The tools always allowed in repo `repo`'s tasks (ADR-249); `invalid_config` for a bad `alwaysAllow`. */
  alwaysAllowed(repo: string): string[];
}

/** What the callbacks of `Agents` give a session of either view (`#callbacks`). */
type SessionHooks = Pick<
  LiveSessionOptions,
  "prompt" | "situation" | "onUserText" | "onPromptSent" | "onEvent" | "onTurnOver" | "onTurnStart" | "tokenBudget"
>;

/** How a session of either view tells `Agents` what it did. */
export type SessionCallbacks = Omit<SessionHooks, "tokenBudget"> & {
  /** The task session reached its token budget (ADR-237): `Agents` stops it; a rejection makes the next check try again. */
  onTokenBudgetReached: () => Promise<void>;
};

export interface SessionLauncherDeps {
  procs: LauncherProcs;
  repos: LauncherRepos;
  home: string;
  copilot: readonly string[];
  version: string;
  env: () => Promise<NodeJS.ProcessEnv>;
  miseEnv: (place: { repo: string | null; task: string | null }) => Promise<SessionMiseEnv>;
  sessionHook: (event: CopilotHookEvent, sessionToken: string) => HttpEndpoint;
  sessionMcpServer: (sessionToken: string) => HttpEndpoint;
  tokens: SessionTokens;
  callbacks: (session: { id: string; supervisor: boolean; task: string | null }) => SessionCallbacks;
  /** What a session of the task is told about the task that handed it its work (ADR-143). */
  handoff: (task: string) => HandoffFacts | null;
  /** What a session of the task is told about the change it is a part of (ADR-171). */
  change: (task: string) => ChangeFacts | null;
  /** Whether the task is a solo task (ADR-257), whose sessions get the short role. */
  solo: (task: string) => boolean;
  /** The workspace knowledge the user approved for a session in `repo` (`null`: in the projects folder), ADR-170. */
  knowledge: (repo: string | null) => Promise<SessionKnowledge>;
  /**
   * The format a session on `model` must use with the custom provider of its environment (ADR-200), which the start
   * sets as `COPILOT_PROVIDER_WIRE_API`; `null` leaves the environment as it is.
   */
  wireApi: (model: string, env: NodeJS.ProcessEnv) => Promise<WireApi | null>;
  log: (msg: string) => void;
}

/** A session whose process started, with the environment it started with (ADR-119). */
export interface StartedSession {
  session: AgentSession;
  /** What mise gave the place, which the session's environment is compared with later. */
  miseEnv: SessionMiseEnv;
  mise: SessionMiseLaunch;
}

export class SessionLauncher {
  readonly #deps: SessionLauncherDeps;

  constructor(deps: SessionLauncherDeps) {
    this.#deps = deps;
  }

  /**
   * Copilot CLI in a terminal in `cwd` (the repo root or the worktree of task `task`) with arguments before the session's
   * arguments; `promptOnStart` when the arguments carry the first message (`--interactive`), so the session works from the start.
   */
  terminal({ id, args, promptOnStart, hasConversation, conversation, lspServers = {}, ...place }: TerminalLaunch): Promise<StartedSession> {
    return this.#start(id, place, args, (setup) => {
      const { session, instructionsDir } = this.#prepare({
        id,
        ...place,
        role: setup.role,
        knowledge: setup.knowledge,
        dir: setup.dir,
        token: setup.token,
        promptOnStart,
        hasConversation,
        conversation,
        program: setup.program,
        environment: setup.mise.environment,
        model: setup.model,
        lspServers,
        usage: new CopilotUsageLog(copilotHome(setup.env)),
        tokenBudget: setup.tokenBudget,
        writing: setup.writing,
      });
      const start = async () => {
        const { terminal } = await this.#deps.procs.startTerminal({
          owner: sessionOwner(id),
          command: [setup.program, ...setup.prefix, "--plugin-dir", join(setup.dir, PLUGIN_DIR), ...setup.args, ...args],
          cwd: place.cwd,
          env: sessionEnv(setup.env, instructionsDir),
          secrets: setup.mise.secretValues,
          cols: INITIAL_COLS,
          rows: INITIAL_ROWS,
          onData: (bytes) => session.output(bytes),
        });
        session.connect(terminal);
      };
      return { session, start };
    });
  }

  /**
   * Copilot CLI over ACP (ADR-107) in `cwd`: the same MCP server, instructions, tool permissions, mise environment and
   * session plugin as in a terminal; the protocol itself says what the session does, and the plugin's hooks are there
   * for what the daemon gives the agent with a prompt (the supervisor's situation, ADR-148). `args` go after them (a
   * task's model and approvals mode, ADR-137).
   */
  conversation({ id, load, firstMessage, mode, args = [], ...place }: ConversationStart): Promise<StartedSession> {
    const { repo, supervisor, task, cwd } = place;
    return this.#start(id, place, args, (setup) => {
      const instructionsDir = this.#writeSessionFiles(id, setup.role, setup.knowledge, setup.dir, setup.token, setup.writing, {
        events: CONVERSATION_HOOK_EVENTS,
        lspServers: {},
      });
      const usage = new CopilotUsageLog(copilotHome(setup.env));
      const session = new AcpSession({
        id,
        repo,
        supervisor,
        task,
        cwd,
        load,
        firstMessage,
        mode,
        environment: setup.mise.environment,
        model: setup.model,
        run: () => this.#deps.procs.state(sessionOwner(id)),
        ...this.#callbacks({ id, supervisor, task }, setup.tokenBudget, usage),
        usage,
        log: this.#deps.log,
      });
      const start = async () => {
        const { channel } = await this.#deps.procs.startChannel({
          owner: sessionOwner(id),
          command: [setup.program, ...setup.prefix, "--acp", "--plugin-dir", join(setup.dir, PLUGIN_DIR), ...setup.args, ...args],
          cwd,
          env: sessionEnv(setup.env, instructionsDir),
          secrets: setup.mise.secretValues,
          onStdout: (chunk) => session.output(chunk),
        });
        session.connect(channel);
        await session.start();
      };
      return { session, start };
    });
  }

  /**
   * What a start reads of the configuration, each of which can refuse it: Copilot CLI, the tool permissions, the
   * supervisor's model (ADR-193), a task's token budget (ADR-237) and what mise gives the place with the agent secrets
   * (ADR-93). A restart reads it before it stops the session (ADR-119).
   */
  async inputs({ repo, supervisor, task }: Pick<SessionPlace, "repo" | "supervisor" | "task">) {
    const userEnv = await this.#deps.env();
    // The user's `PATH`, not mise's: a mise config an agent can change must not choose the program that gets every secret.
    const copilot = resolveCopilot(this.#deps.copilot, userEnv);
    if ("missing" in copilot) throw new DomainError("agent_unavailable", copilot.message);
    const permissions = this.#deps.repos.toolPermissions({ repo, supervisor, task });
    // Read at each start, a resume and a restart included, so a change in Settings applies to the next one; a task's or
    // a repo session's model comes with the start instead (ADR-98, ADR-175).
    const model = modelArgs(supervisor ? this.#deps.repos.supervisorModel() : null);
    const tokenBudget = task === null ? null : this.#deps.repos.taskTokenBudget();
    return { copilot, permissions, model, tokenBudget, ...(await this.#miseLaunch({ repo, task }, userEnv)) };
  }

  /** What mise would give a session in its place now (ADR-93, ADR-119). */
  async mise(place: { repo: string | null; task: string | null }) {
    return this.#miseLaunch(place, await this.#deps.env());
  }

  /**
   * A start of either view on what `#setUp` gives it: `open` writes the session's files and makes the session, its
   * `start` starts the process. Whatever step fails, nothing is left behind: the process group is stopped (an ACP
   * session can fail after its process started, in the handshake), the token revoked and the session directory removed.
   * A failed process start is the repo's error (`domainError`); a failed write of the session's files is thrown as it is.
   */
  async #start(
    id: string,
    place: SessionPlace,
    launchArgs: readonly string[],
    open: (setup: SessionSetup) => OpenedSession,
  ): Promise<StartedSession> {
    const setup = await this.#setUp(id, place, launchArgs);
    let opened: OpenedSession | undefined;
    try {
      opened = open(setup);
      await opened.start();
    } catch (err) {
      await this.#deps.procs.stop(sessionOwner(id)).catch(() => undefined);
      this.#deps.tokens.revoke(id);
      opened?.session.dispose();
      rmSync(setup.dir, { recursive: true, force: true });
      throw opened === undefined ? err : domainError(place.repo, err);
    }
    return { session: opened.session, miseEnv: setup.miseEnv, mise: setup.mise };
  }

  /** What every start needs: Copilot CLI, the session directory and token, and the arguments and environment it gets. */
  async #setUp(id: string, place: SessionPlace, launchArgs: readonly string[]): Promise<SessionSetup> {
    const { repo, supervisor, task } = place;
    const { copilot, permissions, model, tokenBudget, miseEnv, mise } = await this.inputs(place);
    // The MCP server and the hooks are the daemon on `127.0.0.1`, which a proxy of the user must not get (ADR-89).
    const env = withLoopbackNoProxy({ ...mise.env, TERM: "xterm-256color", COLORTERM: "truecolor", ...LOOPBACK_HOOKS_ENV });
    const startModel = modelOfArgs([...copilot.args, ...mise.args, ...model, ...launchArgs]);
    await this.setWireApi(`session ${id}`, env, startModel);
    const dir = sessionDir(this.#deps.home, id);
    const mcp = ["--additional-mcp-config", `@${join(dir, MCP_CONFIG_FILE)}`, ...TRACKWALL_READ_TOOL_ARGS];
    const args = [...mcp, ...toolPermissionArgs(permissions), ...mise.args, ...model];
    return {
      program: copilot.program,
      prefix: copilot.args,
      args,
      model: modelOfArgs([...model, ...launchArgs]),
      env,
      mise,
      miseEnv,
      role: this.#role(repo, supervisor, task),
      knowledge: await this.#knowledge(id, repo),
      dir,
      token: this.#deps.tokens.issue(id),
      tokenBudget,
      writing: { signature: this.#deps.repos.agentSignature(), identities: mise.environment.identities },
    };
  }

  /** The callbacks of `Agents` for a session, with its token budget (ADR-237) when it starts with one. */
  #callbacks(
    session: { id: string; supervisor: boolean; task: string | null },
    budget: number | null,
    usage: CopilotUsageLog,
  ): SessionHooks {
    const { onTokenBudgetReached, ...callbacks } = this.#deps.callbacks(session);
    const tokenBudget = budget === null ? null : new TokenBudget(budget, () => usage.tokensSinceStart(), onTokenBudgetReached);
    return { ...callbacks, tokenBudget };
  }

  /**
   * The tools a running task session answers "Yes" for itself (ADR-249); none outside a task, and none while
   * `alwaysAllow` cannot be read, so a mistake in the file asks rather than allows.
   */
  #alwaysAllowed(repo: string | null, task: string | null): readonly string[] {
    if (repo === null || task === null) return [];
    try {
      return this.#deps.repos.alwaysAllowed(repo);
    } catch (err) {
      if (err instanceof DomainError && err.code === "invalid_config") return [];
      throw err;
    }
  }

  /**
   * The format of a Copilot CLI's model with a custom provider (ADR-200), set in `env` in place of the one it names: the
   * model is the start's `--model` (the configured command's and mise's included), else the environment's
   * `COPILOT_MODEL`. A probe that fails keeps the environment's.
   * A session's start and a task's review (ADR-182) call it; `who` names it in the log.
   */
  async setWireApi(who: string, env: NodeJS.ProcessEnv, startModel: string | null): Promise<void> {
    const model = startModel ?? (env[envKey(env, COPILOT_PROVIDER_ENV.model)]?.trim() || null);
    if (model === null) return;
    let wireApi: WireApi | null;
    try {
      wireApi = await this.#deps.wireApi(model, env);
    } catch (err) {
      this.#deps.log(`${who} keeps the format of its environment: ${messageOf(err)}`);
      return;
    }
    if (wireApi === null) return;
    this.#deps.log(`${who} talks to its model provider in the ${wireApi} format, which ${model} answers in`);
    env[envKey(env, COPILOT_PROVIDER_ENV.wireApi)] = wireApi;
  }

  async #miseLaunch(place: { repo: string | null; task: string | null }, userEnv: NodeJS.ProcessEnv) {
    const miseEnv = await this.#deps.miseEnv(place);
    const { repos } = this.#deps;
    return { miseEnv, mise: sessionMiseLaunch(miseEnv, userEnv, repos.agentSecrets(), repos.agentIdentities()) };
  }

  /**
   * The knowledge a session starts with; one that cannot be read (no projects folder, a broken approvals file) starts
   * the session without it rather than refusing it, since the session works without notes.
   */
  async #knowledge(id: string, repo: string | null): Promise<SessionKnowledge> {
    try {
      const knowledge = await waitLimited(this.#deps.knowledge(repo), KNOWLEDGE_READ_LIMIT_MS);
      if (knowledge !== "gave_up") return knowledge;
      this.#deps.log(`session ${id} starts without workspace knowledge: reading it took over ${KNOWLEDGE_READ_LIMIT_MS} ms`);
      return { entries: [], more: 0 };
    } catch (err) {
      this.#deps.log(`session ${id} starts without workspace knowledge: ${messageOf(err)}`);
      return { entries: [], more: 0 };
    }
  }

  #role(repo: string | null, supervisor: boolean, task: string | null): SessionRole {
    if (repo !== null && task !== null)
      return this.#deps.solo(task)
        ? { kind: "soloTask", repo, task }
        : { kind: "task", repo, task, handoff: this.#deps.handoff(task), change: this.#deps.change(task) };
    if (repo !== null) return { kind: "repo", repo };
    return supervisor ? { kind: "supervisor", changesCode: this.#deps.repos.supervisorSettings().changesCode } : { kind: "free" };
  }

  /** The session directory and the session in a terminal, before Copilot CLI starts. */
  #prepare({
    id,
    role,
    knowledge,
    repo,
    task,
    dir,
    token,
    promptOnStart,
    hasConversation,
    conversation,
    program,
    environment,
    model,
    lspServers,
    usage,
    tokenBudget,
    writing,
  }: SessionFiles): PreparedSession {
    const supervisor = role.kind === "supervisor";
    const hooksFile = join(dir, HOOKS_FILENAME);
    const instructionsDir = this.#writeSessionFiles(id, role, knowledge, dir, token, writing, { events: COPILOT_HOOK_EVENTS, lspServers });
    const session = new LiveSession({
      id,
      repo,
      supervisor,
      task,
      cols: INITIAL_COLS,
      rows: INITIAL_ROWS,
      hooksFile,
      promptOnStart,
      hasConversation,
      conversation,
      program,
      environment,
      model,
      run: () => this.#deps.procs.state(sessionOwner(id)),
      ...this.#callbacks({ id, supervisor, task }, tokenBudget, usage),
      usage,
      alwaysAllowed: () => this.#alwaysAllowed(repo, task),
    });
    return { session, instructionsDir };
  }

  /**
   * The session directory, which both views share: the MCP config, the session instructions, the session plugin with
   * the view's hooks and language servers (ADR-99) and an empty `hooks.jsonl`; returns the instructions directory, `null`
   * when it could not be written.
   */
  #writeSessionFiles(
    id: string,
    role: SessionRole,
    knowledge: SessionKnowledge,
    dir: string,
    token: string,
    writing: HostWriting,
    plugin: { events: readonly CopilotHookEvent[]; lspServers: Record<string, LspServer> },
  ): string | null {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, HOOKS_FILENAME), "");
    const hook = (event: CopilotHookEvent) => ({ type: "http" as const, ...this.#deps.sessionHook(event, token) });
    writeCopilotPlugin(join(dir, PLUGIN_DIR), plugin.events, hook, plugin.lspServers);
    // User-only: the server's headers carry the session token (§8).
    const mcpConfig = copilotHttpMcpServers(this.#deps.sessionMcpServer(token));
    writeFileSync(join(dir, MCP_CONFIG_FILE), JSON.stringify(mcpConfig, null, 2), { mode: 0o600 });
    const javaNavigation = JAVA_LSP_SERVER in plugin.lspServers;
    const instructionsDir = writeSessionInstructions(dir, this.#deps.version, role, knowledge, javaNavigation, writing);
    if (instructionsDir === null)
      this.#deps.log(`session ${id} starts without Trackwall instructions: the session directory path has a comma`);
    return instructionsDir;
  }
}

/** Where a session runs and what it is. */
export interface SessionPlace {
  /** `null` in the projects folder. */
  repo: string | null;
  supervisor: boolean;
  cwd: string;
  task: string | null;
}

/** A start in the conversation view in a place, with arguments after the session's own. */
/** `mode` is the agent's mode before the first message (a task's Plan mode, ADR-229); without it the agent's own. */
export type ConversationStart = ConversationLaunch & SessionPlace & { args?: readonly string[]; mode?: string };

/**
 * A start in a terminal: Copilot CLI in a repo root, in a task's worktree, or the supervisor or a free session in the
 * projects folder.
 */

export interface TerminalLaunch extends SessionPlace {
  id: string;
  /** Copilot CLI already keeps a conversation under the id: the arguments carry the first message or resume it (ADR-95). */
  hasConversation: boolean;
  /** Copilot CLI's id of the conversation when it is not the session id: one of the conversation view (ADR-107), or a task's (ADR-225). */
  conversation?: string;
  args: readonly string[];
  promptOnStart: boolean;
  /** The language servers of the session's `lsp` tool (ADR-99); none by default. */
  lspServers?: Record<string, LspServer>;
}

/** What `#setUp` gives a start of either view. */
interface SessionSetup {
  program: string;
  /** Arguments of the program before Copilot CLI's own (`node <copilot>.js`). */
  prefix: readonly string[];
  /** The MCP config, tool permissions, mise's arguments and the supervisor's model. */
  args: readonly string[];
  /** The model Trackwall starts the session on (ADR-206); `null` when it passes none. */
  model: string | null;
  env: NodeJS.ProcessEnv;
  mise: SessionMiseLaunch;
  miseEnv: SessionMiseEnv;
  role: SessionRole;
  knowledge: SessionKnowledge;
  dir: string;
  token: string;
  /** A task's token budget (ADR-237), read at each start; `null` for another session or a task without one. */
  tokenBudget: number | null;
  /** The signature and accounts the agent writes on repo hosts with (ADR-309), read at each start. */
  writing: HostWriting;
}

/** The directory of a new session and what follows from it for `LiveSession`. */
interface SessionFiles
  extends Pick<
    LiveSessionOptions,
    "id" | "repo" | "task" | "promptOnStart" | "hasConversation" | "program" | "environment" | "model" | "usage"
  > {
  role: SessionRole;
  knowledge: SessionKnowledge;
  dir: string;
  token: string;
  conversation: string | undefined;
  lspServers: Record<string, LspServer>;
  tokenBudget: number | null;
  writing: HostWriting;
}

/** A session of either view whose files are written, and the start of its process. */
interface OpenedSession {
  session: AgentSession;
  start: () => Promise<void>;
}

/** A prepared session directory: the session and its instructions directory (`null` when it could not be written). */
interface PreparedSession {
  session: LiveSession;
  instructionsDir: string | null;
}

/** The session's environment with the directory of its Trackwall instructions, when there is one. */
function sessionEnv(env: NodeJS.ProcessEnv, instructionsDir: string | null): NodeJS.ProcessEnv {
  return instructionsDir === null ? env : withInstructionsDir(env, instructionsDir);
}

function domainError(repo: string | null, err: unknown): unknown {
  if (!(err instanceof SpawnFailure)) return err;
  const place = repo ?? "the projects folder";
  return new DomainError(err.reason === "cwd_invalid" ? "repo_unavailable" : "agent_unavailable", `${place}: ${err.message}`);
}
