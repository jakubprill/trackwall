/**
 * An interactive fake Copilot CLI for the daemon's session tests: it runs in a PTY, reads the plugin from `--plugin-dir`
 * and calls its hooks the way Copilot CLI does (the program from `exec` + `args`, a JSON payload on stdin). What it
 * sends and draws comes from the Copilot CLI reference of this system (`test/support/copilot-reference.ts`, ADR-67):
 * the hooks with their payloads, the window titles, the input box and the approval dialog. The flow: a
 * welcome screen with the input box and no hook (waiting for you, read from the screen), a line from the user starts a
 * turn with an approval request (the first turn after `sessionStart`, at once with a prompt from `--interactive=`; cut
 * above in a short terminal),
 * a "Yes" option or Enter approves and ends the turn (with `--allow-all-tools` the turn runs without asking) (the input box comes back a moment after `agentStop`, and keys
 * typed in that gap are lost, as in Copilot CLI), `/copy` sends the last answer as OSC 52, and `/exit` ends the session. The line `PARALLEL_TOOLS_PROMPT` starts
 * a turn in which the agent calls two such commands at once: as in Copilot CLI (the contract test of ADR-66), both
 * approval requests come at once, the second dialog follows the first answer, and the first command's `postToolUse`
 * comes while the second dialog waits. The fake also prints what the tests check
 * (MCP servers, instructions, language servers, directory, arguments, the prompt) and, on every turn, starts a helper process (like an
 * agent's tool) and prints its PID, so that the test can check that stopping the session ends the whole group. The
 * helper starts only after input from the user, because on Windows the leader joins the job a moment after the start.
 * Like Copilot CLI it keeps a conversation per session id once the session has had a prompt (a marker file in the
 * temporary directory), and refuses `--resume=<id>` of an id without one (ADR-95). With `COPILOT_PROMPT_FRAME=1` it
 * frames its input box as Copilot CLI does with that feature on (ADR-220; on Windows it keeps the
 * ruled box, as the real one behind ConPTY). `--version` alone prints the version,
 * and `--acp` runs the ACP mode of `fake-copilot-acp.ts` (ADR-107).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MCP_SERVER_NAME, mcpTools, TESTED_COPILOT_CLI_VERSION } from "@trackwall/protocol";
import { z } from "zod";
import { ESCAPE } from "../../src/modules/agents/copilot-keys.ts";
import { stripAnsi } from "../../src/modules/logs/stream-lines.ts";
import {
  BACKGROUND_AGENT_PROMPT,
  COPILOT_DEFAULT_COLOURS,
  PARALLEL_TOOLS_PROMPT,
  PROMPT_FRAME_LAYOUT,
  PROMPT_PLACEHOLDER,
  type ReferenceHook,
  reference,
} from "../support/copilot-reference.ts";
import { recordBackgroundAgent, recordModelChange, recordUsage } from "../support/copilot-usage-receipt.ts";
import { pluginHooks } from "../support/plugin-hooks.ts";
import { serveAcp } from "./fake-copilot-acp.ts";

// `--version` answers as Copilot CLI does (`GitHub Copilot CLI 1.0.103.` and a hint), for the doctor (ADR-101): the tested
// version, or `FAKE_COPILOT_VERSION` for a Copilot CLI Trackwall is not tested with (ADR-274).
if (process.argv[2] === "--version") {
  const version = process.env.FAKE_COPILOT_VERSION || TESTED_COPILOT_CLI_VERSION;
  process.stdout.write(`GitHub Copilot CLI ${version}.\nRun 'copilot update' to check for updates.\n`);
  process.exit(0);
}

/**
 * MCP servers from the user's `$COPILOT_HOME/mcp-config.json` and then from `--additional-mcp-config @<file>`, which
 * adds to them, as in Copilot CLI (the contract test of ADR-70); the fake only prints their names.
 */
const McpConfig = z.object({ mcpServers: z.record(z.string(), z.unknown()) });
const serversIn = (file: string) => Object.keys(McpConfig.parse(JSON.parse(readFileSync(file, "utf8"))).mcpServers);
const userMcpConfig = process.env.COPILOT_HOME ? join(process.env.COPILOT_HOME, "mcp-config.json") : undefined;
const mcpArg = process.argv[process.argv.indexOf("--additional-mcp-config") + 1] ?? "";
const mcpServers = [
  ...(userMcpConfig !== undefined && existsSync(userMcpConfig) ? serversIn(userMcpConfig) : []),
  ...(mcpArg.startsWith("@") ? serversIn(mcpArg.slice(1)) : []),
];

/** Instruction files from the `COPILOT_CUSTOM_INSTRUCTIONS_DIRS` directories (comma-separated), as in Copilot CLI; the fake prints their names. */
const instructionFiles = (process.env.COPILOT_CUSTOM_INSTRUCTIONS_DIRS ?? "")
  .split(",")
  .filter((dir) => dir !== "" && existsSync(dir))
  .flatMap((dir) => readdirSync(dir).filter((name) => name.endsWith(".instructions.md")));

/**
 * Language servers from `lspServers` in the session plugin's `plugin.json`: like Copilot CLI (the contract test of
 * ADR-99), the session gets the `lsp` tool with them; the fake prints their names and starts none.
 */
const PluginManifest = z.object({ lspServers: z.record(z.string(), z.unknown()).optional() });
const pluginDirArg = process.argv[process.argv.indexOf("--plugin-dir") + 1];
const lspServers =
  pluginDirArg === undefined || !existsSync(join(pluginDirArg, "plugin.json"))
    ? []
    : Object.keys(PluginManifest.parse(JSON.parse(readFileSync(join(pluginDirArg, "plugin.json"), "utf8"))).lspServers ?? {});

/**
 * Copilot CLI runs every tool without an approval request (ADR-105, its contract test): no dialog and no `notification`
 * hook, the command's `postToolUse` comes at once.
 */
const ALLOW_ALL_TOOLS = "--allow-all-tools";
const allowAllTools = process.argv.includes(ALLOW_ALL_TOOLS);

/**
 * Task arguments (`--interactive=`, `--resume=`, `--session-id=`), tool permissions (`--allow-tool=`, `--deny-tool=`, `--allow-all-tools`),
 * the secrets Copilot CLI redacts (`--secret-env-vars=`, ADR-93), the reviewer's limits (ADR-182) and the sandbox (`--sandbox`,
 * ADR-181) the fake prints, so that the test sees them. Its tools are not sandboxed: what the sandbox stops is the
 * contract test's.
 */
const REVIEWER_FLAGS = ["--disable-builtin-mcps", "--no-ask-user", "--disallow-temp-dir"];
const taskArgs = process.argv.filter(
  (a) =>
    /^--(interactive|resume|session-id|model|allow-tool|deny-tool|secret-env-vars|available-tools|add-dir)=/.test(a) ||
    a === ALLOW_ALL_TOOLS ||
    REVIEWER_FLAGS.includes(a) ||
    a === "--sandbox",
);

/**
 * Variables the fake prints with the values its tools would get, named in `FAKE_COPILOT_SHOW_ENV` (comma-separated). Like
 * Copilot CLI, it keeps the variables of `--secret-env-vars` out of its tools (the contract test of ADR-93).
 */
const shownEnv = (process.env.FAKE_COPILOT_SHOW_ENV ?? "").split(",").filter((name) => name !== "");
const hiddenEnv = (taskArgs.find((a) => a.startsWith("--secret-env-vars="))?.slice("--secret-env-vars=".length) ?? "").split(",");
const toolEnv = (name: string) => (hiddenEnv.includes(name) ? "(hidden)" : (process.env[name] ?? "(unset)"));

// `--acp` speaks ACP on stdin and stdout instead of drawing a screen (ADR-107); the rest of this file never runs then.
// `FAKE_COPILOT_ACP_EXIT` makes it end before the handshake, like a Copilot CLI that cannot start.
if (process.argv.includes("--acp")) {
  if (process.env.FAKE_COPILOT_ACP_EXIT !== undefined) process.exit(3);
  // An automatic review starts without the session plugin (ADR-182), so no hook fires.
  const fire = process.argv.includes("--plugin-dir") ? pluginHooks(process.argv, "s1") : () => [];
  serveAcp({ mcpServers, instructionFiles, args: taskArgs, allowAllTools, fire });
  await new Promise<never>(() => {});
}

/** An `--allow-tool` of one of Trackwall's own tools (ADR-300). */
const TRACKWALL_TOOL = new RegExp(`^--allow-tool=${MCP_SERVER_NAME}\\((\\w+)\\)$`);

/**
 * Trackwall's own tools the session may run without asking, in one line rather than one per tool, so the welcome stays
 * on a small terminal's screen: how many of those that only read, and by name any that change something.
 */
function allowedTrackwallTools(): string {
  const allowed = new Set(taskArgs.map((a) => TRACKWALL_TOOL.exec(a)?.[1]).filter((name) => name !== undefined));
  const tools = Object.values(mcpTools);
  const reading = tools.filter((t) => t.readOnly && allowed.has(t.name)).length;
  const changing = tools.filter((t) => !t.readOnly && allowed.has(t.name)).map((t) => t.name);
  const total = tools.filter((t) => t.readOnly).length;
  return `Trackwall tools allowed: ${reading} of ${total} that read; that change: ${changing.join(", ") || "none"}`;
}

/** The session id from `--session-id=` or `--resume=`, under which the fake keeps the session's conversation. */
const sessionId = taskArgs.find((a) => /^--(session-id|resume)=/.test(a))?.replace(/^--[a-z-]+=/, "");

// The hooks carry the conversation's id as `sessionId`, as Copilot CLI's do; a subagent's carry its own (ADR-254).
const fire = pluginHooks(process.argv, sessionId ?? "s1");
const real = reference();

/**
 * Like Copilot CLI, a command an `--allow-tool=shell(<command>)` names runs without an approval request (the contract
 * test of ADR-249): the reference's command, as its dialog names it in "don't ask again" (none on Windows, where a
 * PowerShell command has no such option).
 */
const referenceCommand = real.approval.dialog.map((line) => /don't ask again for `([^`]+)`/.exec(line)?.[1]).find((c) => c !== undefined);
const commandAllowed = referenceCommand !== undefined && taskArgs.includes(`--allow-tool=shell(${referenceCommand})`);

/**
 * The input box as Copilot CLI draws it with its `PROMPT_FRAME` feature on (ADR-220, `copilot-prompt-frame.contract.ts`):
 * framed in half blocks with a rail on the left instead of between two rules with `❯`, as wide as the rules, over the
 * same footer. The real binary also needs the terminal to answer its colour queries, which ConPTY does not pass on;
 * the fake takes `COPILOT_PROMPT_FRAME=1` alone, and on Windows keeps the ruled box as the real one does there.
 */
function framedBox(ruled: readonly string[]): string[] {
  const footer = ruled.at(-1);
  const width = ruled[0]?.length ?? 0;
  if (footer === undefined || width === 0) throw new Error("the reference's input box has no rule or no footer");
  return [`╻${"▄".repeat(width - 1)}`, "┃", `╹${"▀".repeat(width - 1)}`, footer];
}
const promptBox = process.env.COPILOT_PROMPT_FRAME === "1" && PROMPT_FRAME_LAYOUT === "framed" ? framedBox(real.promptBox) : real.promptBox;
/** Like Copilot CLI (`copilot-session.contract.ts`): a prompt's line breaks and other control characters are deleted from the title. */
const title = (text: string) =>
  process.stdout.write(`\x1b]0;${[...text].filter((ch) => (ch.codePointAt(0) ?? 0) >= 0x20 && ch !== "\x7f").join("")}\x07`);
const draw = (lines: readonly string[]) => process.stdout.write(`${lines.join("\r\n")}\r\n`);

/** Copilot CLI's tab bar, which stays on the first line above an approval box cut by a short terminal. */
const TAB_BAR = " [Current]  Sessions   Issues   Pull requests   Gists";

/**
 * The approval dialog; in a terminal too short for it, cut above as Copilot CLI draws it (the contract test of a short
 * terminal): a cleared screen with the tab bar, a blank line and the bottom of the box, without its heading. Where the
 * fake does not learn the terminal's size (Bun under ConPTY keeps the size it started with), the whole box scrolls its
 * top off a short screen, which leaves the same cut box on it.
 */
function drawDialog(dialog: readonly string[]): void {
  const rows = process.stdout.rows;
  if (rows === undefined || dialog.length + 2 <= rows) draw(dialog);
  else process.stdout.write(`\x1b[2J\x1b[H${[TAB_BAR, "", ...dialog.slice(-(rows - 2))].join("\r\n")}`);
}

const initialPrompt = taskArgs.find((a) => a.startsWith("--interactive="))?.slice("--interactive=".length);

const conversationsDir = join(tmpdir(), "trackwall-fake-copilot-conversations");
const conversationMarker = sessionId === undefined ? undefined : join(conversationsDir, sessionId);

/** The session has a conversation from its first prompt on: a later `--resume=<id>` goes on with it. */
function keepConversation(): void {
  if (conversationMarker === undefined) return;
  mkdirSync(conversationsDir, { recursive: true });
  writeFileSync(conversationMarker, "");
}

const resumes = taskArgs.some((a) => a.startsWith("--resume="));
if (resumes && conversationMarker !== undefined && !existsSync(conversationMarker)) {
  // Copilot CLI's own words for an id it keeps no conversation of.
  process.stdout.write(`Error: No session, task, or name matched '${sessionId}'.\r\n`);
  process.exit(1);
}

/**
 * Fires the reference's hooks with their payloads. Of the fields the reference leaves out, the directory and the prompts
 * get their values; the rest (tool arguments and results, the transcript) an empty string, since the daemon keeps only
 * their names.
 */
function replay(hooks: readonly ReferenceHook[], prompt = ""): HookOutputs {
  const values: Record<string, string> = { cwd: process.cwd(), prompt, initialPrompt: initialPrompt ?? "" };
  const outputs: HookOutputs = [];
  for (const { event, payload, omitted } of hooks) {
    const extra = event === "agentStop" ? { stop_hook_active: blockedTurn } : {};
    const fired = fire(event, { ...Object.fromEntries(omitted.map((name) => [name, values[name] ?? ""])), ...payload, ...extra });
    for (const output of fired) {
      const context = HookContext.safeParse(output);
      if (!context.success) continue;
      // Copilot CLI shows neither to the user; the fake prints them for the tests.
      const text = context.data.additionalContext.replaceAll("\n", "\r\n");
      if (event === "postToolUse") process.stdout.write(`Tool result context: ${text}\r\n`);
      if (event === "userPromptSubmitted") process.stdout.write(`Prompt context: ${text}\r\n`);
    }
    outputs.push(...fired.map((output) => ({ event, output })));
  }
  return outputs;
}

type HookOutputs = { event: string; output: Record<string, unknown> }[];

/**
 * The hook outputs Copilot CLI acts on (ADR-85): an `agentStop` block starts a new turn with its reason as the user's
 * message, `postToolUse` context goes to the model with the tool's result, and `userPromptSubmitted` context with the
 * prompt (ADR-148); the fake prints the context when the hook answers.
 */
const AgentStopBlock = z.object({ decision: z.literal("block"), reason: z.string() });
const HookContext = z.object({ additionalContext: z.string() });

/** The turn under way was started by an `agentStop` block, which its own `agentStop` says (`stop_hook_active`). */
let blockedTurn = false;

/** The reference's turn with an approval, split where the fake waits for the answer: after the approval request. */
const asked = real.approval.hooks.findIndex((h) => h.event === "notification") + 1;
const [firstHook, secondHook] = real.approval.hooks;
if (firstHook?.event !== "sessionStart" || secondHook?.event !== "userPromptSubmitted" || asked === 0) {
  throw new Error("the approval turn of the reference does not start with sessionStart and userPromptSubmitted, or asks nothing");
}
const startHook: ReferenceHook = firstHook;
const promptHook: ReferenceHook = secondHook;
/** The approved command's hook, which the first of two commands at once sends while the second dialog waits. */
const approvedHook = real.approval.hooks[asked];
if (approvedHook?.event !== "postToolUse") throw new Error("the approval turn of the reference has no postToolUse after the approval");
const firstToolDone: ReferenceHook = approvedHook;

/**
 * The second of two commands called at once: the reference's command with another file, in its approval request and
 * its dialog. Of the same length, so the dialog's box keeps its width.
 */
const secondCommand = (text: string) => text.replaceAll("made-by-agent", "made-by-other");
const secondRequest = real.approval.hooks.slice(2, asked).map((h) => ({
  ...h,
  payload: Object.fromEntries(Object.entries(h.payload).map(([k, v]) => [k, typeof v === "string" ? secondCommand(v) : v])),
}));

const [firstTitle, ...turnTitles] = real.titles;
if (firstTitle === undefined) throw new Error("the reference has no window title");
/** Named again, since `begin` runs later and TypeScript does not keep the check above for it. */
const startTitle: string = firstTitle;

/**
 * `FAKE_COPILOT_UNTRUSTED_FOLDER` stands for a folder Copilot CLI does not trust: like Copilot CLI (the contract test of
 * the folder trust dialog) it asks before anything else, with no hook, goes on after "Yes" (`1`, `2` or Enter) and ends
 * with exit code 1 and no hook after "No" (Esc), as Copilot CLI 1.0.115 does.
 * The dialog is the real binary's screen (`dialog-folder-trust-120.txt`), its box only.
 */
let trustPending = process.env.FAKE_COPILOT_UNTRUSTED_FOLDER !== undefined;
const TRUST_KEYS = new Set(["1", "2", "\r", "\n"]);

/**
 * `FAKE_COPILOT_SANDBOX_CA` stands for a computer where Copilot CLI's sandbox offers to install its certificate
 * authority (macOS, the contract test of ADR-181): with `--sandbox` it asks after the folder trust dialog and before
 * anything else, with no hook, and goes on after "Continue without installing" (`2` or Esc). "Install certificate
 * authority" (`1`, or Enter on it) would change what the system trusts, so the fake says so on the screen and in the
 * file `FAKE_COPILOT_SANDBOX_CA` names, for the test to see that it never happened. The dialog is the real binary's
 * screen (`dialog-sandbox-ca-120.txt`), its box only.
 */
const caInstalledFile = process.env.FAKE_COPILOT_SANDBOX_CA;
let caPending = caInstalledFile !== undefined && process.argv.includes("--sandbox");
const CA_CONTINUE_KEYS = new Set(["2", ESCAPE]);
const CA_INSTALL_KEYS = new Set(["1", "\r", "\n"]);

/** Shorter than the session screen (`INITIAL_COLS` in `agents.ts`, 120 columns), with room for the input box's margin. */
const SHORT_LINE_CHARS = 100;
/**
 * Text in lines shorter than the screen: ConPTY on Windows wraps a longer line its own way, and the tests join the lines
 * (`unwrappedText`). Text that fits in one line stays as it is.
 */
const shortLines = (text: string) => text.replace(new RegExp(`.{${SHORT_LINE_CHARS}}(?=.)`, "g"), "$&\r\n");

// A prompt given at the start (`--interactive=`, a task's session) is the first prompt, so it starts the hooks at once.
let started = false;

/** What Copilot CLI shows and sends once it works in the folder. */
function begin(): void {
  title(startTitle);
  // Like Copilot CLI: every mouse move reported, in the SGR encoding (`copilot-session.contract.ts`).
  process.stdout.write("\x1b[?1003h\x1b[?1006h");
  // Like Copilot CLI: its own default background and text colour.
  process.stdout.write(COPILOT_DEFAULT_COLOURS);
  process.stdout.write(`Welcome to the fake, MCP: ${mcpServers.join(", ")}\r\n`);
  process.stdout.write(`Instructions: ${instructionFiles.join(", ")}\r\n`);
  process.stdout.write(`LSP: ${lspServers.join(", ")}\r\n`);
  process.stdout.write(`Directory:\r\n${shortLines(process.cwd())}\r\n`);
  for (const arg of taskArgs.filter((a) => !TRACKWALL_TOOL.test(a))) process.stdout.write(`Argument: ${arg}\r\n`);
  process.stdout.write(`${allowedTrackwallTools()}\r\n`);
  for (const name of shownEnv) process.stdout.write(`Env ${name}=${toolEnv(name)}\r\n`);
  // Copilot CLI sets the conversation's model at every start and resume (`copilot-session.contract.ts`).
  if (initialPrompt !== undefined || resumes) recordModelChange(sessionId);
  draw(promptBox);
  started = initialPrompt !== undefined;
  if (initialPrompt !== undefined) {
    keepConversation();
    // Copilot CLI sends a prompt given at the start to the model at once, like a typed one, with its hook and its title
    // (`copilot-session.contract.ts`).
    recordUsage(sessionId);
    replay([startHook, promptHook], initialPrompt);
    for (const turnTitle of turnTitles) title(turnTitle.replaceAll(PROMPT_PLACEHOLDER, initialPrompt));
  }
}

/** Keys while the folder trust dialog waits: "Yes" draws the screen anew without the dialog, as Copilot CLI does. */
function answerTrust(chunk: Buffer): void {
  // "No (Esc)": Copilot CLI 1.0.115 ends with exit code 1 and, closing before the first prompt, without `sessionEnd`.
  if (chunk.toString("utf8") === ESCAPE) process.exit(1);
  // One key per answer, as in Copilot CLI: a paste with an answer key in it answers nothing.
  if (!TRUST_KEYS.has(typedText(chunk))) return;
  trustPending = false;
  process.stdout.write("\x1b[2J\x1b[H");
  afterTrust();
}

/** Keys while the certificate authority dialog waits: either answer draws the screen anew without it, as Copilot CLI does. */
function answerCa(chunk: Buffer): void {
  const key = chunk.toString("utf8");
  if (CA_INSTALL_KEYS.has(key) && caInstalledFile !== undefined) {
    writeFileSync(caInstalledFile, "installed");
    process.stdout.write("Installed the proxy certificate authority\r\n");
  } else if (!CA_CONTINUE_KEYS.has(key)) return;
  caPending = false;
  process.stdout.write("\x1b[2J\x1b[H");
  begin();
}

/** The dialog's box from the real binary's screen. */
function drawStartDialog(fixture: string): void {
  const screen = readFileSync(join(import.meta.dir, "copilot", fixture), "utf8").split("\n");
  draw(screen.slice(screen.findIndex((line) => line.startsWith("╭"))));
}

function afterTrust(): void {
  if (caPending) drawStartDialog("dialog-sandbox-ca-120.txt");
  else begin();
}

if (trustPending) drawStartDialog("dialog-folder-trust-120.txt");
else afterTrust();

/** Approval requests of the turn not answered yet. */
let awaitingApprovals = 0;
/** Between a turn's end and the input box drawn again, where Copilot CLI drops what is typed (ADR-68). */
let redrawing = false;
let typed = "";
/** The last turn's answer, which `/copy` copies. */
let lastAnswer: string | undefined;

/**
 * Like Copilot CLI's `/copy` ("Copy the last response to the clipboard", the contract test of ADR-180): the answer goes
 * out as OSC 52 to the clipboard target, for the terminal to copy, and the input box comes back without a turn.
 */
function copyLastAnswer(): void {
  if (lastAnswer !== undefined) process.stdout.write(`\x1b]52;c;${Buffer.from(lastAnswer).toString("base64")}\x07`);
  draw(promptBox);
}

function submit(line: string): void {
  if (line === "/exit") {
    replay(real.exit);
    process.exit(0);
  }
  if (line === "/copy") {
    copyLastAnswer();
    return;
  }
  // The conversation is kept before the hooks go out: a test that stops the session once the daemon has heard the
  // prompt's hook must find it to resume (on Windows the stop came while the fake still waited for the hook's answer).
  keepConversation();
  recordUsage(sessionId);
  // Copilot CLI starts the session's hooks only with the first prompt (ADR-69).
  replay(started ? [promptHook] : [startHook, promptHook], line);
  started = true;
  const helper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 600000)"], { stdio: "ignore" });
  process.stdout.write(`helper PID: ${helper.pid}\r\n`);
  for (const turnTitle of turnTitles) title(turnTitle.replaceAll(PROMPT_PLACEHOLDER, line));
  lastAnswer = `Thinking about: ${line}`;
  process.stdout.write(`${shortLines(lastAnswer)}\r\n`);
  if (line === BACKGROUND_AGENT_PROMPT) {
    startBackgroundAgent();
    return;
  }
  const parallel = line === PARALLEL_TOOLS_PROMPT;
  if (allowAllTools || commandAllowed) {
    endTurn(replay([...(parallel ? [firstToolDone] : []), ...real.approval.hooks.slice(asked)]));
    return;
  }
  drawDialog(real.approval.dialog);
  awaitingApprovals = parallel ? 2 : 1;
  replay([...real.approval.hooks.slice(2, asked), ...(parallel ? secondRequest : [])]);
}

/** Acts on the hook outputs of a turn's end: a block starts the next turn at once, without the input box. */
function endTurn(outputs: HookOutputs): void {
  const block = outputs.flatMap(({ event, output }) => {
    const parsed = event === "agentStop" ? AgentStopBlock.safeParse(output) : undefined;
    return parsed?.success ? [parsed.data.reason] : [];
  })[0];
  blockedTurn = block !== undefined;
  if (block !== undefined) {
    process.stdout.write(`\r\n❯ ${block}\r\n`);
    submit(block);
    return;
  }
  redrawing = true;
  setTimeout(() => {
    redrawing = false;
    draw(promptBox);
  }, REDRAW_MS);
}

/** The conversation of the fake's background agent, under which its hooks come. */
const BACKGROUND_AGENT = "fake-background-agent";

/**
 * The turn of `BACKGROUND_AGENT_PROMPT`, as Copilot CLI 1.0.109 runs it (the contract test of ADR-254): the `task` tool
 * starts a background agent, whose start the event log gets before the main agent ends its turn, and Copilot CLI waits
 * for it under the input box. The agent's own turn (when the file `FAKE_COPILOT_BACKGROUND_GATE` names exists, at once
 * without it) sends hooks under its own `sessionId`; once it ends, the event log gets its completion and Copilot CLI
 * starts the main agent's next turn itself, with the notification `agent_idle`.
 */
function startBackgroundAgent(): void {
  recordBackgroundAgent(sessionId, "subagent.started");
  fire("postToolUse", { toolName: "task" });
  endTurn(replay(real.turn.filter((h) => h.event === "agentStop")));
  process.stdout.write("● Waiting for background agents\r\n");
  const gate = process.env.FAKE_COPILOT_BACKGROUND_GATE;
  const finish = setInterval(() => {
    if (gate !== undefined && !existsSync(gate)) return;
    clearInterval(finish);
    fire("userPromptSubmitted", { sessionId: BACKGROUND_AGENT, prompt: "" });
    fire("agentStop", { sessionId: BACKGROUND_AGENT, stopReason: "end_turn" });
    recordBackgroundAgent(sessionId, "subagent.completed");
    recordUsage(sessionId);
    replay([promptHook]);
    fire("notification", { notification_type: "agent_idle", title: "Agent idle", message: "The background agent is idle." });
    endTurn(replay(real.turn.filter((h) => h.event === "agentStop")));
  }, 50);
}

/**
 * Copilot CLI sends `agentStop` before it draws the input box again, and keys typed in between are lost (the contract
 * test of a review sent mid-turn shows the gap), so the fake keeps the same gap.
 */
const REDRAW_MS = 300;

/** A "Yes" option of the approval: the command runs, and the next dialog follows or the turn ends. */
function approve(): void {
  awaitingApprovals--;
  if (awaitingApprovals > 0) {
    drawDialog(real.approval.dialog.map(secondCommand));
    replay([firstToolDone]);
    return;
  }
  endTurn(replay(real.approval.hooks.slice(asked)));
}

/**
 * Keys of the approval that run the command: the digits of its "Yes" options (on Windows only `1`, since a PowerShell
 * command has no "don't ask again"), and Enter on the selected first one. Read from the reference's text, not with the
 * daemon's dialog reader, so that the fake does not agree with the daemon by construction.
 */
const APPROVE_KEYS = new Set(["\r", "\n", ...real.approval.dialog.flatMap((line) => /(\d)\. Yes\b/.exec(line)?.[1] ?? [])]);

/**
 * Typed text without terminal input around it: CSI and OSC sequences (a bracketed paste's markers, a focus report, a
 * colour reply) and Esc. A sequence split across two reads is not recognised, which the tests never send.
 */
const typedText = (chunk: Buffer) => stripAnsi(chunk.toString("utf8")).replaceAll(ESCAPE, "");

// Keys one by one, as Copilot CLI reads them: a digit answers the approval without Enter. A rejection ("No", Esc) is not
// in the reference, so the fake keeps waiting for an approval.
process.stdin.setRawMode?.(true);
process.stdin.on("data", (chunk: Buffer) => {
  if (trustPending) {
    answerTrust(chunk);
    return;
  }
  if (caPending) {
    answerCa(chunk);
    return;
  }
  for (const key of typedText(chunk)) {
    if (awaitingApprovals > 0) {
      if (APPROVE_KEYS.has(key)) approve();
    } else if (redrawing) {
      // lost, as in Copilot CLI
    } else if (key === "\r" || key === "\n") {
      process.stdout.write("\r\n");
      const line = typed;
      typed = "";
      blockedTurn = false;
      submit(line);
    } else {
      typed += key;
      process.stdout.write(key);
    }
  }
});
// A stop from the UI (SIGTERM to the group) ends the fake like Copilot CLI: without the end-of-session hook.
process.on("SIGTERM", () => process.exit(143));
