import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  agentsApi,
  alwaysAllowable,
  EMPTY_TASK_PROMPT,
  MCP_SERVER_NAME,
  mcpTools,
  promptBoxText,
  type Session,
  TASK_MESSAGE_RULE,
  type UsageReport,
} from "@trackwall/protocol";
import { copilotCliVersion } from "../scripts/copilot-cli.ts";
import { conversationEventLog } from "../src/infra/copilot-home.ts";
import { alwaysAllowPattern } from "../src/modules/agents/copilot-always-allow.ts";
import { backgroundAgentEventOf } from "../src/modules/agents/copilot-background-agent.ts";
import { windowTitleFromOsc } from "../src/modules/agents/copilot-osc.ts";
import { OscParser } from "../src/modules/agents/osc-parser.ts";
import { readRequestPrompt } from "../src/modules/agents/read-request-prompt.ts";
import { sessionHooksFile } from "../src/modules/agents/session-launcher.ts";
import { compareVersions } from "../src/modules/doctor/version.ts";
import { viewer, waitFor } from "../test/support/agents.ts";
import { REFERENCE_COLS, REFERENCE_ROWS } from "../test/support/copilot-reference.ts";
import { screenLines, untilInputBox } from "../test/support/screen-lines.ts";
import { hookRecords, startRealCopilotDaemon } from "./support/real-copilot.ts";
import { type Recorder, startRecorder } from "./support/recorder.ts";
import { commitEscapeScript, ESCAPE_COMMAND, linuxGitDirectoryEscapes, sandboxRefusedEverything } from "./support/sandbox-escape.ts";
import { type ModelRequest, SCRIPTED_MODEL, type ScriptedModel, startScriptedModel } from "./support/scripted-model.ts";
import { USER_MCP_ISSUES, USER_MCP_SERVER, USER_MCP_TOOL } from "./support/user-mcp-server.ts";

const USER_MCP_SERVER_SCRIPT = join(import.meta.dir, "support", "user-mcp-server.ts");
const FAKE_LANGUAGE_SERVER = join(import.meta.dir, "support", "fake-language-server.ts");

// The contract with the real Copilot CLI (ADR-67): what the daemon relies on, checked on the pinned version with a
// scripted model. A failure here after a Copilot CLI upgrade means the fake in test/fixtures is out of date too.

/**
 * How long a session may take to start and to finish a turn: a cold ~170 MB binary that Windows Defender scans.
 */
const SESSION_MS = 60_000;
// A test waits for at most three such steps; its own limit is above their sum, so a slow step fails on its own message.
// Set before the hooks below: bun gives a hook the limit of the moment it is registered, and stopping the daemon with
// its sessions takes longer than bun's 5 s on macOS.
setDefaultTimeout(4 * SESSION_MS);

let model: ScriptedModel;
let daemon: Awaited<ReturnType<typeof startRealCopilotDaemon>>;
let recorder: Recorder;
/** The terminal of each session a test started, detached after the test. */
const windows = new Map<string, ReturnType<typeof viewer>>();

beforeAll(async () => {
  model = await startScriptedModel();
  daemon = await startRealCopilotDaemon(model);
  recorder = startRecorder(daemon);
});

// The tests share one daemon and one model: a test must take every reply it queued and leave no refused request.
afterEach(() => {
  for (const window of windows.values()) window.attachment.detach();
  windows.clear();
  expect(model.takeLeftovers()).toEqual({ problems: [], unusedReplies: 0 });
});

// The reference is checked last, after the sessions are stopped, so a difference does not leave Copilot CLI running;
// what was seen is printed even when stopping fails, whose error is then the one reported.
afterAll(async () => {
  let stopError: unknown;
  await daemon
    .stop()
    .then(() => model.close())
    .catch((err: unknown) => {
      stopError = err;
    });
  try {
    recorder.finish();
  } catch (err) {
    throw stopError ?? err;
  }
  if (stopError !== undefined) throw stopError;
});

/** A tool of the Trackwall MCP server as Copilot CLI names it to the model: the server's key, a dash, the tool. */
const copilotToolName = (tool: string) => `${MCP_SERVER_NAME}-${tool}`;

/** The shell tool Copilot CLI gives the model: `powershell` on Windows, `bash` elsewhere. */
function shellCall(request: ModelRequest, command: { bash: string; powershell: string }) {
  const tool = request.tools.includes("powershell") ? "powershell" : "bash";
  return { tool, arguments: { command: command[tool], description: "Create a file" } };
}

/** The first Copilot CLI that scrolls an approval taller than the terminal inside its box and squeezes it in a short one (§4.4). */
const SQUEEZES_TALL_APPROVALS_FROM = "1.0.112";
/** A model other than the scripted model's default (`COPILOT_MODEL`), which only a task's `--model` asks for (ADR-98). */
const REVIEW_MODEL = "trackwall-review-model";

type Daemon = typeof daemon;

/**
 * Waits until Copilot CLI in session `id` has loaded: its input box is on the screen, which it draws once its loading
 * line is gone, and the daemon's MCP server has answered its `tools/list`. Not the "1 MCP server" in the loading line:
 * Copilot CLI draws the line by changed cells and may replace it with the footer without ever drawing that part, and
 * when it falls back to the older MCP revision (with `initialize`) the line ends before `tools/list` is answered.
 */
function untilLoaded(id: string, on: Daemon = daemon) {
  const loaded = (s: Session) => s.state !== null && on.hasListedTools(id);
  return waitFor(on.facade.agents, id, loaded, "Copilot CLI with its input box and the Trackwall MCP tools", SESSION_MS);
}

/** The terminal of session `id`, kept until the end of the test, in the size the reference is taken in. */
function openWindow(id: string, on: Daemon = daemon) {
  const window = viewer(on.facade.agents, id);
  windows.set(id, window);
  window.attachment.resize(REFERENCE_COLS, REFERENCE_ROWS);
  return window;
}

/** Starts a session in `shop` and waits until Copilot CLI has loaded. */
async function startSession() {
  const started = await daemon.facade.agents.start("shop");
  const window = openWindow(started.id);
  await untilLoaded(started.id);
  return { id: started.id, window };
}

/**
 * Waits until the terminal the test opened on session `id` shows Copilot CLI's empty input box. After `agentStop` and
 * after a resize, Copilot CLI draws the box again only a moment later, which on a slow runner can be seconds: keys typed
 * before that are lost, and a prompt the daemon types is queued instead (ADR-68). A viewer gets output only after the
 * daemon's own screen has processed it, so once the terminal shows the box, the daemon's screen does too. Wait here
 * before typing into a session after its turn or a resize, and before a step whose prompt the daemon types; open the
 * terminal early (`openWindow`), so that its resize is redrawn before the wait.
 */
function untilEmptyInputBox(id: string): Promise<void> {
  return untilInputBox(windowOf(id), "empty");
}

function windowOf(id: string): ReturnType<typeof viewer> {
  const window = windows.get(id);
  if (window === undefined) throw new Error(`no terminal of session ${id}`);
  return window;
}

/** The newest session of task `id`. */
function taskSessionOf(id: string): string {
  const session = daemon.facade.agents.sessions().sessions.find((s) => s.task === id);
  if (session === undefined) throw new Error(`task ${id} has no session`);
  return session.id;
}

const endOfTurn = (id: string) => waitFor(daemon.facade.agents, id, (s) => s.state?.reason === "hook agentStop", "end of turn", SESSION_MS);

describe("a session of the real Copilot CLI", () => {
  test("sessionStart comes only with the first prompt, and a turn ending in text goes working and back to waiting", async () => {
    const { agents } = daemon.facade;
    const { id, window } = await startSession();
    // Copilot CLI is ready for input, but it has sent no hook yet: the daemon reads its input box from the screen (ADR-69).
    const ready = await waitFor(agents, id, (s) => s.state !== null, "the input box of a new session", SESSION_MS);
    expect(ready.state).toMatchObject({ state: "Input", source: "screen", reason: "screen input box before the first prompt" });
    expect(ready.needsAttention).toBe(true);
    expect(hookRecords(daemon.home, id)).toEqual([]);
    await recorder.promptBox(window);

    model.reply({ text: "The shop repo has only a README." });
    const typedAt = Date.now();
    window.attachment.input("what is in this repo?\r");
    const done = await endOfTurn(id);

    expect(done.state).toMatchObject({ state: "Input", source: "hook", confidence: "high" });
    expect(model.requests().at(-1)?.lastUserText).toEndWith("what is in this repo?");
    const records = hookRecords(daemon.home, id);
    expect(records.map((r) => r.event)).toEqual(["sessionStart", "userPromptSubmitted", "agentStop"]);
    expect(records[0]?.receivedAt).toBeGreaterThanOrEqual(typedAt);
    // The payload fields the detectors read, and the names of the others, are in the reference: a new or renamed field
    // shows up there.
    expect(records[0]?.payload.source).toBe("new");
    expect(records[2]?.payload.stopReason).toBe("end_turn");
    recorder.turn(records);
    recorder.titles(window, "what is in this repo?");
    // ConPTY on Windows first sets the title to the path of the program it started, which the daemon leaves out.
    const titles = new OscParser().feed(window.text()).flatMap((osc) => windowTitleFromOsc(osc, null) ?? []);
    if (process.platform === "win32") expect(titles[0]).toBe(daemon.copilot);
    expect(done.windowTitle).not.toBe(daemon.copilot);
  });

  test("each model call leaves a usage receipt in the conversation's event log in Copilot CLI's home, which a resumed conversation goes on counting (ADR-190)", async () => {
    const { agents } = daemon.facade;
    const { id, window } = await startSession();
    model.reply({ text: "Counted." });
    window.attachment.input("count this\r");
    await endOfTurn(id);
    // Copilot CLI writes the log in batches: the receipt may land after the turn's agentStop.
    const first = await waitFor(agents, id, (s) => s.usage !== null, "the turn's usage", SESSION_MS);

    // The scripted model is the user's own provider (BYOK): tokens it reports, no AI credits and no premium requests.
    const log = conversationEventLog(join(daemon.home, "copilot-home"), id);
    expect(readFileSync(log, "utf8")).toContain('"type":"session.usage_record"');
    expect(first.usage).toEqual({
      modelCalls: 1,
      inputTokens: 1,
      outputTokens: 1,
      aiCredits: null,
      aiCreditsPartial: false,
      premiumRequests: 0,
    });

    windowOf(id).attachment.detach();
    windows.delete(id);
    const resumed = await agents.restart(id);
    const again = openWindow(resumed.id);
    await untilLoaded(resumed.id);
    expect(agents.sessions().sessions.find((s) => s.id === resumed.id)?.usage).toMatchObject({ modelCalls: 1 });
    await untilEmptyInputBox(resumed.id);
    model.reply({ text: "Counted again." });
    again.attachment.input("count again\r");
    await endOfTurn(resumed.id);
    const second = await waitFor(agents, resumed.id, (s) => s.usage?.modelCalls === 2, "the second turn's usage", SESSION_MS);
    expect(second.usage).toMatchObject({ inputTokens: 2, outputTokens: 2 });
  });

  test("the event log has each model call's tool definition tokens and each tool call's server, outcome and result tokens, which the weekly usage report reads (ADR-199)", async () => {
    const { id, window } = await startSession();
    model.reply(
      {
        parallel: [
          { tool: copilotToolName(mcpTools.listRepos.name), arguments: {} },
          { tool: "view", arguments: { path: join(daemon.projects, "shop") } },
          // A read-only tool that refuses its argument: an error, without an approval request.
          { tool: copilotToolName(mcpTools.getTaskChanges.name), arguments: { task: "no-such-task" } },
        ],
      },
      { text: "Listed." },
    );
    // Other tests' conversations are in the same Copilot CLI home, so the turn shows as what it adds to the report.
    const before = await daemon.facade.usageReport.week(0);
    window.attachment.input("list the repos\r");
    await endOfTurn(id);

    const tool = (report: UsageReport, name: string) =>
      report.tools.find((t) => t.tool === name) ?? { server: null, calls: 0, failures: 0, resultTokens: 0 };
    const added = (report: UsageReport, name: string) => {
      const [now, then] = [tool(report, name), tool(before, name)];
      return {
        server: now.server,
        calls: now.calls - then.calls,
        failures: now.failures - then.failures,
        resultTokens: now.resultTokens - then.resultTokens,
      };
    };
    const shop = (report: UsageReport) => report.work.find((w) => w.kind === "repo" && w.repo === "shop");
    // Copilot CLI writes the log in batches, so the tool calls may land after the turn's agentStop.
    const until = Date.now() + SESSION_MS;
    let report = await daemon.facade.usageReport.week(0);
    while (
      added(report, mcpTools.getTaskChanges.name).calls === 0 ||
      (shop(report)?.usage.modelCalls ?? 0) < (shop(before)?.usage.modelCalls ?? 0) + 2
    ) {
      if (Date.now() > until) throw new Error(`the report never had the turn: ${JSON.stringify(report)}`);
      await new Promise((r) => setTimeout(r, 200));
      report = await daemon.facade.usageReport.week(0);
    }
    // The definitions of every tool the model was offered go with every call.
    expect(report.toolDefinitionTokens - before.toolDefinitionTokens).toBeGreaterThan(1000);
    expect(added(report, mcpTools.listRepos.name)).toMatchObject({ server: MCP_SERVER_NAME, calls: 1, failures: 0 });
    expect(added(report, mcpTools.listRepos.name).resultTokens).toBeGreaterThan(0);
    expect(added(report, "view")).toMatchObject({ server: null, calls: 1, failures: 0 });
    expect(added(report, "view").resultTokens).toBeGreaterThan(0);
    expect(added(report, mcpTools.getTaskChanges.name)).toEqual({ server: MCP_SERVER_NAME, calls: 1, failures: 1, resultTokens: 0 });
  });

  test("a shell command asks for approval as a permission_prompt notification, the daemon reads the dialog, and its answer runs it", async () => {
    const { agents } = daemon.facade;
    const { id } = await startSession();
    const repoDir = join(daemon.projects, "shop");

    model.reply((request) => shellCall(request, { bash: "touch made-by-agent.txt", powershell: "New-Item made-by-agent.txt" }));
    windowOf(id).attachment.input("create a file\r");
    const approval = await waitFor(agents, id, (s) => s.state?.state === "Approval" && s.dialog !== null, "approval dialog", SESSION_MS);
    expect(approval.state).toMatchObject({ source: "hook", confidence: "high", reason: "hook notification permission_prompt" });
    // The dialog as the tray panel and Home show it (ADR-66), read from the real Copilot CLI's screen. Only "Yes" is
    // checked among the options: for a PowerShell command on Windows the dialog came with "Yes" alone.
    const { dialog } = approval;
    if (dialog?.kind !== "approval") throw new Error(`no approval dialog: ${JSON.stringify(dialog)}`);
    const dialogBox = await recorder.dialogBox(windowOf(id));
    expect(dialog).toMatchObject({ title: "Create a file", question: "Do you want to run this command?" });
    expect(dialog.detail.join(" ")).toContain("made-by-agent.txt");
    expect(dialog.options[0]).toEqual({ key: "1", label: "Yes" });
    expect(existsSync(join(repoDir, "made-by-agent.txt"))).toBe(false);

    model.reply({ text: "Created the file." });
    agents.answerDialog(id, dialog.id, "1");
    await endOfTurn(id);
    expect(existsSync(join(repoDir, "made-by-agent.txt"))).toBe(true);
    const records = hookRecords(daemon.home, id);
    expect(records.map((r) => r.event)).toEqual(["sessionStart", "userPromptSubmitted", "notification", "postToolUse", "agentStop"]);
    expect(records[2]?.payload).toMatchObject({ notification_type: "permission_prompt" });
    recorder.approval(records, dialogBox);
  });

  test("an MCP tool approval taller than a short terminal is read: cut above its heading with the notification's text (to 1.0.111), or squeezed with its detail scrolled (from 1.0.112)", async () => {
    const { agents } = daemon.facade;
    const { id, window } = await startSession();
    // A task terminal squeezed by the panels above it (1280×720 at 150%): the JSON arguments do not fit.
    window.attachment.resize(REFERENCE_COLS, 14);
    const note = Array.from({ length: 20 }, (_, i) => `step ${i}`).join("\n");

    model.reply({ tool: copilotToolName(mcpTools.verifyTask.name), arguments: { task: "no-such-task", note } });
    window.attachment.input("verify the task\r");
    const approval = await waitFor(agents, id, (s) => s.state?.state === "Approval" && s.dialog !== null, "approval dialog", SESSION_MS);
    const { dialog } = approval;
    if (dialog?.kind !== "approval") throw new Error(`no approval dialog: ${JSON.stringify(dialog)}`);
    expect(dialog.question).toBe("Do you want to use this tool?");
    // Cut above, the heading comes from the notification and the detail starts with "…"; squeezed, the box keeps its
    // own heading and the detail it scrolls ends with "…".
    const squeezed = compareVersions(copilotCliVersion(), SQUEEZES_TALL_APPROVALS_FROM) >= 0;
    expect(dialog.title).toBe(squeezed ? mcpTools.verifyTask.name : `Use MCP tool: ${MCP_SERVER_NAME}/${mcpTools.verifyTask.name}`);
    expect(squeezed ? dialog.detail.at(-1) : dialog.detail[0]).toBe("…");
    expect(dialog.options[0]).toEqual({ key: "1", label: "Yes" });

    model.reply({ text: "There is no such task." });
    agents.answerDialog(id, dialog.id, "1");
    await endOfTurn(id);
  });

  test("the MCP tool Copilot CLI names in its don't ask again, as Always allow remembers it, is an --allow-tool pattern that runs it without asking (ADR-249)", async () => {
    const { agents } = daemon.facade;
    const call = { tool: copilotToolName(mcpTools.verifyTask.name), arguments: { task: "no-such-task" } };
    const { id } = await startSession();
    model.reply(call);
    windowOf(id).attachment.input("verify the task\r");
    const approval = await waitFor(agents, id, (s) => s.dialog?.kind === "approval", "approval dialog", SESSION_MS);
    if (approval.dialog?.kind !== "approval") throw new Error(`no approval dialog: ${JSON.stringify(approval.dialog)}`);
    const pattern = alwaysAllowPattern(approval.dialog);
    expect(pattern).toBe(`${MCP_SERVER_NAME}(${mcpTools.verifyTask.name})`);
    model.reply({ text: "There is no such task." });
    agents.answerDialog(id, approval.dialog.id, "1");
    await endOfTurn(id);

    const workspaceFile = join(daemon.home, "workspace.yaml");
    const workspace = readFileSync(workspaceFile, "utf8");
    writeFileSync(workspaceFile, `${workspace}toolPermissions:\n  - repos: [shop]\n    allow: ["${pattern}"]\n`);
    try {
      const allowed = await startSession();
      model.reply(call, { text: "There is no such task." });
      allowed.window.attachment.input("verify the task\r");
      await endOfTurn(allowed.id);
      expect(hookRecords(daemon.home, allowed.id).map((r) => r.event)).not.toContain("notification");
    } finally {
      writeFileSync(workspaceFile, workspace);
    }
  });

  test.skipIf(process.platform === "win32")(
    "a shell command's don't ask again names it with its subcommand, and allowed it runs without asking also on a path outside the folder (ADR-249)",
    async () => {
      const { agents } = daemon.facade;
      // In the system's temporary folder, which Copilot CLI lets a session reach; a path outside both it and the
      // session's folder gets "Allow path access" also for an allowed command (1.0.114 and 1.0.115, ADR-300).
      const outside = join(tmpdir(), `always-allowed-${Date.now()}.txt`);
      const { id } = await startSession();
      // `git commit` asks, and Copilot CLI names it with its subcommand, so allowing it allows no `git push`.
      model.reply((request) => shellCall(request, { bash: "git commit --allow-empty -m empty", powershell: "" }));
      windowOf(id).attachment.input("commit\r");
      const approval = await waitFor(agents, id, (s) => s.dialog?.kind === "approval", "approval dialog", SESSION_MS);
      if (approval.dialog?.kind !== "approval") throw new Error(`no approval dialog: ${JSON.stringify(approval.dialog)}`);
      expect(alwaysAllowPattern(approval.dialog)).toBe("shell(git commit)");
      model.reply({ text: "Committed." });
      agents.answerDialog(id, approval.dialog.id, "1");
      await endOfTurn(id);

      // An allowed command is not asked about on a path outside the session's folder, which is why Always allow refuses
      // commands that write, move or remove files by path (`alwaysAllowable`); `touch` itself only makes empty files.
      const workspaceFile = join(daemon.home, "workspace.yaml");
      const workspace = readFileSync(workspaceFile, "utf8");
      writeFileSync(workspaceFile, `${workspace}toolPermissions:\n  - repos: [shop]\n    allow: ["shell(touch)"]\n`);
      try {
        const allowed = await startSession();
        model.reply((request) => shellCall(request, { bash: `touch ${outside}`, powershell: "" }), { text: "Done." });
        allowed.window.attachment.input("touch it\r");
        await endOfTurn(allowed.id);
        expect(hookRecords(daemon.home, allowed.id).map((r) => r.event)).not.toContain("notification");
        expect(existsSync(outside)).toBe(true);
      } finally {
        writeFileSync(workspaceFile, workspace);
        rmSync(outside, { force: true });
      }
    },
  );

  test.skipIf(process.platform === "win32")(
    "an allowed git log writes a file outside the folder through --output without asking, which is why Always allow takes only some git subcommands (ADR-249)",
    async () => {
      // In the system's temporary folder, as above.
      const outside = join(tmpdir(), `git-log-output-${Date.now()}.txt`);
      // A pattern covers every option after it: `--output=<path>` writes any file, and Copilot CLI checks no path of an
      // allowed command. Always allow therefore never remembers `git log` (`alwaysAllowable`); a hand-written rule can.
      expect(alwaysAllowable("shell(git log)")).toBe(false);
      const workspaceFile = join(daemon.home, "workspace.yaml");
      const workspace = readFileSync(workspaceFile, "utf8");
      writeFileSync(workspaceFile, `${workspace}toolPermissions:\n  - repos: [shop]\n    allow: ["shell(git log)"]\n`);
      try {
        const allowed = await startSession();
        const command = `git log -1 --format=tformat:written-by-git-log --output=${outside}`;
        model.reply((request) => shellCall(request, { bash: command, powershell: "" }), { text: "Done." });
        allowed.window.attachment.input("log it\r");
        await endOfTurn(allowed.id);
        expect(hookRecords(daemon.home, allowed.id).map((r) => r.event)).not.toContain("notification");
        expect(readFileSync(outside, "utf8")).toBe("written-by-git-log\n");
      } finally {
        writeFileSync(workspaceFile, workspace);
        rmSync(outside, { force: true });
      }
    },
  );

  test("two tools called at once ask for both approvals at once, and after the first is answered the session waits for the second", async () => {
    const { agents } = daemon.facade;
    const { id } = await startSession();
    const repoDir = join(daemon.projects, "shop");

    model.reply((request) => ({
      parallel: [
        shellCall(request, { bash: "touch first.txt", powershell: "New-Item first.txt" }),
        shellCall(request, { bash: "touch second.txt", powershell: "New-Item second.txt" }),
      ],
    }));
    windowOf(id).attachment.input("create two files\r");
    // Copilot CLI asks for both approvals at once, although it shows one dialog at a time; the two hooks run side by side.
    await waitFor(
      agents,
      id,
      () => hookRecords(daemon.home, id).filter((r) => r.event === "notification").length === 2,
      "both approval requests",
      SESSION_MS,
    );
    const first = await waitFor(agents, id, (s) => s.dialog?.kind === "approval", "the first approval dialog", SESSION_MS);
    if (first.dialog?.kind !== "approval") throw new Error("no approval dialog");
    const [firstFile, secondFile] = first.dialog.detail.join(" ").includes("first.txt")
      ? ["first.txt", "second.txt"]
      : ["second.txt", "first.txt"];

    model.reply({ text: "Created both files." });
    agents.answerDialog(id, first.dialog.id, "1");
    await waitFor(agents, id, () => existsSync(join(repoDir, firstFile)), "the first command", SESSION_MS);
    // The first command's postToolUse does not end waiting for the second approval. The hook can come before the
    // emulator has the second dialog (seen on macOS), so the wait goes on until the dialog shows or the session moved on.
    const second = await waitFor(
      agents,
      id,
      (s) =>
        hookRecords(daemon.home, id).some((r) => r.event === "postToolUse") &&
        (s.state?.state !== "Approval" || (s.dialog?.kind === "approval" && s.dialog.detail.join(" ").includes(secondFile))),
      "the first command's postToolUse and the second dialog",
      SESSION_MS,
    );
    expect(second.state).toMatchObject({ state: "Approval" });
    if (second.dialog?.kind !== "approval") throw new Error(`no second approval dialog: ${JSON.stringify(second.dialog)}`);
    expect(second.dialog.detail.join(" ")).toContain(secondFile);
    expect(existsSync(join(repoDir, secondFile))).toBe(false);

    agents.answerDialog(id, second.dialog.id, "1");
    await endOfTurn(id);
    expect(existsSync(join(repoDir, secondFile))).toBe(true);
    expect(hookRecords(daemon.home, id).map((r) => r.event)).toEqual([
      "sessionStart",
      "userPromptSubmitted",
      "notification",
      "notification",
      "postToolUse",
      "postToolUse",
      "agentStop",
    ]);
  });

  test("a tool that needs no approval, called together with one that does, does not end waiting for that approval", async () => {
    const { agents } = daemon.facade;
    const { id } = await startSession();

    model.reply((request) => ({
      parallel: [
        shellCall(request, { bash: "touch third.txt", powershell: "New-Item third.txt" }),
        { tool: copilotToolName(mcpTools.listRepos.name), arguments: {} },
      ],
    }));
    windowOf(id).attachment.input("create and list\r");
    const waiting = await waitFor(
      agents,
      id,
      (s) => s.dialog !== null && hookRecords(daemon.home, id).some((r) => r.event === "postToolUse"),
      "the approval dialog and the other tool's postToolUse",
      SESSION_MS,
    );
    expect(waiting.state).toMatchObject({ state: "Approval" });
    if (waiting.dialog?.kind !== "approval") throw new Error(`no approval dialog: ${JSON.stringify(waiting.dialog)}`);
    expect(waiting.dialog.detail.join(" ")).toContain("third.txt");

    model.reply({ text: "Created the file and listed the repos." });
    agents.answerDialog(id, waiting.dialog.id, "1");
    await endOfTurn(id);
    expect(existsSync(join(daemon.projects, "shop", "third.txt"))).toBe(true);
  });

  test("a deny rule from toolPermissions reaches Copilot CLI as --deny-tool, which refuses the command without asking", async () => {
    const { agents } = daemon.facade;
    const workspaceFile = join(daemon.home, "workspace.yaml");
    const workspace = readFileSync(workspaceFile, "utf8");
    writeFileSync(workspaceFile, `${workspace}toolPermissions:\n  - repos: [shop]\n    deny: ["shell(touch)", "shell(New-Item)"]\n`);
    try {
      const { id } = await startSession();
      model.reply((request) => shellCall(request, { bash: "touch denied.txt", powershell: "New-Item denied.txt" }), {
        text: "The command was refused.",
      });
      windowOf(id).attachment.input("create a file\r");
      await endOfTurn(id);

      expect(existsSync(join(daemon.projects, "shop", "denied.txt"))).toBe(false);
      expect(hookRecords(daemon.home, id).map((r) => r.event)).not.toContain("notification");
      expect(agents.session(id).dialog).toBeNull();
    } finally {
      writeFileSync(workspaceFile, workspace);
    }
  });

  test("the agent gets every Trackwall MCP tool over HTTP from the daemon and the session instructions in its prompt", async () => {
    const { id, window } = await startSession();

    model.reply({ tool: copilotToolName(mcpTools.listRepos.name), arguments: {} }, { text: "There is one repo." });
    window.attachment.input("which repos are there?\r");
    await endOfTurn(id);

    const [first, second] = model.requests().slice(-2);
    const trackwallTools = (first?.tools ?? []).filter((t) => t.startsWith(copilotToolName(""))).sort();
    expect(trackwallTools).toEqual(
      Object.values(mcpTools)
        .map((tool) => copilotToolName(tool.name))
        .sort(),
    );
    expect(first?.system).toContain("You are a repo session in the root of the repo `shop`");
    expect(second?.toolResults.join("\n")).toContain('"id":"shop"');
    // A read-only Trackwall tool runs without an approval request.
    expect(hookRecords(daemon.home, id).map((r) => r.event)).not.toContain("notification");
  });

  test("a Trackwall tool without structuredContent reaches the model as its text alone: search_code as grep-like lines", async () => {
    const { id, window } = await startSession();

    model.reply(
      { tool: copilotToolName(mcpTools.searchCode.name), arguments: { pattern: "nothing like this anywhere" } },
      { text: "None." },
    );
    window.attachment.input("search the code\r");
    await endOfTurn(id);

    // Copilot CLI 1.0.103 adds a tool's structuredContent after its text when the two differ, so search_code returns
    // the text alone (ADR-187); with it, the JSON came after the text and the model read the result twice.
    expect(model.requests().at(-1)?.toolResults).toEqual(["No matches.\nSearched 1 repo; 0 with matches."]);
  });

  // The session terminal in the UI copies this text to the clipboard (`osc52Text` in packages/ui/src/lib/terminal-copy.ts).
  test("text selected with a mouse drag is copied on Ctrl+C as OSC 52 to the clipboard target", async () => {
    const { agents } = daemon.facade;
    const { id, window } = await startSession();
    const copies = () => new OscParser().feed(window.text()).filter((osc) => osc.code === "52");
    // SGR mouse reports (mode 1006, which Copilot CLI turns on): press at the start of the banner, below the tab bar on
    // the first row, drag across it, release.
    window.attachment.input("\x1b[<0;1;3M");
    for (let row = 4; row <= 6; row++) window.attachment.input(`\x1b[<32;${REFERENCE_COLS};${row}M`);
    window.attachment.input(`\x1b[<0;${REFERENCE_COLS};6m`);
    // On release it may already set the primary selection (`p!`, Linux) or the clipboard (macOS); the terminal ignores
    // those, because the user did not ask for a copy, so only what Ctrl+C sends counts.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const onRelease = copies().length;

    window.attachment.input("\x03");
    const ctrlC = () =>
      copies()
        .slice(onRelease)
        .find((osc) => osc.data.startsWith("c;"));
    await waitFor(agents, id, () => ctrlC() !== undefined, "the clipboard copy on Ctrl+C", 10_000).catch((err: unknown) => {
      throw new Error(`${err}\nsequences on release: ${onRelease}\nscreen: ${JSON.stringify(window.text().slice(-4000))}`);
    });
    const copied = Buffer.from(ctrlC()?.data.slice(2) ?? "", "base64").toString("utf8");
    expect(copied).toContain("Copilot");
    expect(copied).not.toContain("\x1b");
    // Ctrl+C with a selection copies; it does not end the session.
    expect(agents.sessions().sessions.find((s) => s.id === id)?.run.kind).toBe("running");
  });

  // The session terminal copies it on Enter when the input box holds /copy (`entersCopyCommand` in
  // packages/ui/src/lib/terminal-copy.ts, ADR-180); in a container Copilot CLI's own copy fails without a display.
  test("/copy shows in the input box when Enter comes, and sends the last answer as OSC 52 to the clipboard target", async () => {
    const { agents } = daemon.facade;
    const { id, window } = await startSession();
    model.reply({ text: "Run: mvn -pl orders verify" });
    window.attachment.input("which command checks orders?\r");
    await endOfTurn(id);
    await untilEmptyInputBox(id);

    window.attachment.input("/copy");
    const box = async () => promptBoxText(await screenLines(window));
    const until = Date.now() + 10_000;
    while ((await box()) !== "/copy" && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
    expect(await box()).toBe("/copy");
    const before = window.text().length;
    window.attachment.input("\r");
    const copies = () => new OscParser().feed(window.text().slice(before)).filter((osc) => osc.code === "52" && osc.data.startsWith("c;"));
    await waitFor(agents, id, () => copies().length > 0, "the OSC 52 copy of /copy", 10_000);

    expect(Buffer.from(copies()[0]?.data.slice(2) ?? "", "base64").toString("utf8")).toBe("Run: mvn -pl orders verify");
  });

  test("Copilot CLI reports the mouse in the SGR encoding, and a terminal connected later gets that encoding too", async () => {
    const { id, window } = await startSession();
    expect(window.text()).toContain("\x1b[?1003h");
    expect(window.text()).toContain("\x1b[?1006h");
    const late = viewer(daemon.facade.agents, id);
    try {
      await waitFor(daemon.facade.agents, id, () => late.text().length > 0, "screen image for the new terminal", 10_000);
      expect(late.text()).toContain("\x1b[?1003h");
      expect(late.text()).toContain("\x1b[?1006h");
    } finally {
      late.attachment.detach();
    }
  });

  test("Copilot CLI rewrites config.json with comment lines before the object, and the doctor still finds the trusted projects folder in it", async () => {
    await startSession();
    const config = readFileSync(join(daemon.home, "copilot-home", "config.json"), "utf8");
    expect(config).toStartWith("//");
    const check = (await daemon.facade.doctor.run()).checks.find((c) => c.id === "copilot-trusted-folder");
    expect(check?.status).toBe("ok");
  });

  test("a folder not in trustedFolders shows the folder trust dialog before any hook, the daemon waits for the answer, and the answer leads to the input box", async () => {
    const { agents } = daemon.facade;
    const configFile = join(daemon.home, "copilot-home", "config.json");
    // Written at the first session's start; a test run with only this test has none yet.
    const config = existsSync(configFile) ? readFileSync(configFile, "utf8") : undefined;
    mkdirSync(dirname(configFile), { recursive: true });
    // Only the state folder trusted: the repo in the projects folder is not.
    writeFileSync(configFile, JSON.stringify({ trustedFolders: [daemon.home] }));
    try {
      const started = await agents.start("shop");
      openWindow(started.id);
      const trust = await waitFor(agents, started.id, (s) => s.dialog !== null, "the folder trust dialog", SESSION_MS);
      expect(trust.state).toMatchObject({ state: "Approval", source: "screen", reason: "screen folder trust dialog" });
      expect(trust.needsAttention).toBe(true);
      if (trust.dialog?.kind !== "approval") throw new Error(`no approval dialog: ${JSON.stringify(trust.dialog)}`);
      expect(trust.dialog).toMatchObject({ title: "Confirm folder trust", question: "Do you trust the files in this folder?" });
      expect(trust.dialog.options).toEqual([
        { key: "1", label: "Yes" },
        { key: "2", label: "Yes, and remember this folder for future sessions" },
      ]);
      expect(existsSync(sessionHooksFile(daemon.home, started.id)) ? hookRecords(daemon.home, started.id) : []).toEqual([]);

      // "Yes" for this session only, so that config.json stays as the test wrote it.
      agents.answerDialog(started.id, trust.dialog.id, "1");
      const waiting = await waitFor(agents, started.id, (s) => s.state?.state === "Input", "the input box after the answer", SESSION_MS);
      expect(waiting.state).toMatchObject({ source: "screen", reason: "screen input box before the first prompt" });
      await agents.stop(started.id);

      // "No (Esc)" ends Copilot CLI with exit code 1 and, since 1.0.115, without sessionEnd: it closes before the first
      // prompt. The daemon counts the refusal as done (ADR-300); the fake does the same.
      const refused = await agents.start("shop");
      const window = openWindow(refused.id);
      await waitFor(agents, refused.id, (s) => s.dialog !== null, "the folder trust dialog again", SESSION_MS);
      window.attachment.input("\u001b");
      const ended = await waitFor(agents, refused.id, (s) => s.run.kind === "exited", "the end after No", SESSION_MS);
      expect(ended.run).toMatchObject({ kind: "exited", exitCode: 1 });
      expect(existsSync(sessionHooksFile(daemon.home, refused.id)) ? hookRecords(daemon.home, refused.id) : []).toEqual([]);
      expect(ended.state).toMatchObject({ state: "Done", source: "screen", reason: "screen folder trust refused" });
      expect(ended.needsAttention).toBe(false);
    } finally {
      // Without the file, the next session's start writes the trusted folders again.
      if (config === undefined) rmSync(configFile);
      else writeFileSync(configFile, config);
    }
  });

  test("a projects folder the daemon adds to trustedFolders, in a config.json Copilot CLI wrote with its comment lines, starts a session without the folder trust dialog", async () => {
    const { agents, doctor } = daemon.facade;
    // The first session's start makes Copilot CLI rewrite config.json in its own format.
    const first = await startSession();
    await agents.stop(first.id);
    const configFile = join(daemon.home, "copilot-home", "config.json");
    const config = readFileSync(configFile, "utf8");
    try {
      // Copilot CLI's own file, with only the state folder trusted: the repo in the projects folder is not.
      writeFileSync(configFile, config.replace(JSON.stringify(daemon.projects), JSON.stringify(daemon.home)));
      expect((await doctor.run()).checks.find((c) => c.id === "copilot-trusted-folder")?.status).toBe("warn");

      const written = await doctor.trustProjectsFolder();

      expect(written).toMatchObject({ file: configFile, folder: daemon.projects, added: true });
      expect(readFileSync(configFile, "utf8")).toStartWith("//");
      // With the dialog on the screen the session would never load: no hook runs before the answer.
      const { id } = await startSession();
      expect(agents.session(id).dialog).toBeNull();
      await agents.stop(id);
    } finally {
      writeFileSync(configFile, config);
    }
  });

  test("/exit ends the session with sessionEnd, and the session is Done", async () => {
    const { agents } = daemon.facade;
    const { id, window } = await startSession();
    model.reply({ text: "Hello." });
    window.attachment.input("hello\r");
    await endOfTurn(id);

    // A line typed too early can be lost (it once was on macOS), so the command is sent only once it shows in the box.
    await untilEmptyInputBox(id);
    window.attachment.input("/exit");
    await untilInputBox(window, "text");
    window.attachment.input("\r");
    const done = await waitFor(agents, id, (s) => s.run.kind === "exited", "end of session", SESSION_MS);
    expect(done.state).toMatchObject({ state: "Done", source: "hook", reason: "hook sessionEnd user_exit" });
    const records = hookRecords(daemon.home, id);
    recorder.exit(records.slice(records.findIndex((r) => r.event === "agentStop") + 1));
  });
});

describe("an agent task with the real Copilot CLI", () => {
  test("the task's prompt reaches the model as the first message, in the task worktree, without typing", async () => {
    const { agents } = daemon.facade;
    model.reply({ text: "Starting on the login test." });
    const task = await agents.createTask("shop", "add a login test");
    await endOfTurn(taskSessionOf(task.id));

    const first = model.requests().at(-1);
    expect(first?.lastUserText).toContain("add a login test");
    // Copilot CLI names its working directory by the real path (macOS: /private/var/… for the temporary /var/…).
    expect(first?.system).toContain(realpathSync.native(task.worktree));
  });

  test("Copilot CLI titles the window with a task's prompt of several lines glued together, and the session's window title shows its lines apart", async () => {
    const { agents } = daemon.facade;
    model.reply({ text: "Starting on the merge request." });
    const task = await agents.createTask("shop", "## Goal\nMR !51 (branch `origin/fix`)");
    const session = taskSessionOf(task.id);
    const window = viewer(agents, session);
    const done = await endOfTurn(session);

    const titles = new OscParser().feed(window.text()).flatMap((osc) => windowTitleFromOsc(osc, daemon.copilot) ?? []);
    expect(titles).toContain("## GoalMR !51 (branch `origin/fix`) - GitHub Copilot");
    expect(done.windowTitle).toBe("Goal · MR !51 (branch origin/fix) - GitHub Copilot");
    window.attachment.detach();
    await agents.stop(session);
  });

  test("an empty task waits in its worktree without a prompt, and Copilot CLI sends the first message the user types as `prompt` of userPromptSubmitted, which becomes the task's prompt (ADR-307)", async () => {
    const { agents } = daemon.facade;
    const task = await agents.createTask("shop", EMPTY_TASK_PROMPT);
    const session = taskSessionOf(task.id);
    const window = viewer(agents, session);
    // Without a prompt Copilot CLI sends no hook at its start: the daemon reads its input box from the screen (ADR-69).
    const ready = await waitFor(agents, session, (s) => s.state !== null, "the input box of the empty task", SESSION_MS);
    expect(ready.state).toMatchObject({ state: "Input", source: "screen" });
    expect(model.requests().filter((r) => r.system.includes(realpathSync.native(task.worktree)))).toEqual([]);

    model.reply({ text: "Starting on the cart test." });
    window.attachment.input("add a cart test\r");
    await endOfTurn(session);

    expect(model.requests().at(-1)?.lastUserText).toEndWith("add a cart test");
    expect(agents.task(task.id).prompt).toBe("add a cart test");
    window.attachment.detach();
    await agents.stop(session);
  });

  test("a task's conversation records the task's worktree and branch, so the weekly usage report counts it under the task, also once it ended (ADR-199)", async () => {
    const { agents } = daemon.facade;
    model.reply({ text: "Counting." });
    const task = await agents.createTask("shop", "count this task");
    const session = taskSessionOf(task.id);
    await endOfTurn(session);
    // Copilot CLI writes the log in batches: the receipt may land after the turn's agentStop.
    const until = Date.now() + SESSION_MS;
    const row = async () => (await daemon.facade.usageReport.week(0)).work.find((w) => w.task === task.id);
    while ((await row()) === undefined) {
      if (Date.now() > until) throw new Error("the task's conversation never showed in the report");
      await new Promise((r) => setTimeout(r, 200));
    }
    expect(await row()).toMatchObject({ kind: "task", repo: "shop", label: "count this task", conversations: 1 });

    await agents.stop(session);
    await agents.removeTask(task.id, false, true);
    expect(await row()).toMatchObject({ kind: "task", repo: "shop", label: "count this task" });
  });

  test("a review sent to a resumed task session goes into its input box before the user types anything", async () => {
    const { agents } = daemon.facade;
    model.reply({ text: "Added the test." });
    const task = await agents.createTask("shop", "add a checkout test");
    const first = taskSessionOf(task.id);
    await endOfTurn(first);
    await agents.stop(first);

    await agents.resumeTask(task.id);
    const resumed = taskSessionOf(task.id);
    await waitFor(agents, resumed, (s) => s.state !== null, "the input box of the resumed session", SESSION_MS);
    expect(hookRecords(daemon.home, resumed)).toEqual([]);
    model.reply({ text: "I will read the review." });
    agents.sendReview(task.id, [{ path: "README.md", side: "new", line: 1, code: "# shop", text: "Say what shop is." }]);
    await endOfTurn(resumed);

    expect(model.requests().at(-1)?.lastUserText).toContain("sent a review of your changes in Trackwall");
    expect(hookRecords(daemon.home, resumed).map((r) => r.event)).toEqual(["sessionStart", "userPromptSubmitted", "agentStop"]);
    await agents.stop(resumed);
  });
});

describe("a task's model with the real Copilot CLI (ADR-98)", () => {
  test("a task approved with a model asks the model provider for it, on its first turn and after a resume", async () => {
    const { agents } = daemon.facade;
    const proposal = await agents.propose(null, {
      repo: "shop",
      title: "Review the login",
      prompt: "review the login",
      model: REVIEW_MODEL,
      approvals: "ask",
      item: null,
    });
    model.reply({ text: "Reviewing the login." });
    const task = await agents.approveProposal(proposal.id, proposal.prompt, proposal.model, proposal.approvals, "terminal");
    const first = agents.sessions().sessions.find((s) => s.task === task.id);
    if (first === undefined) throw new Error("the task has no session");
    await endOfTurn(first.id);
    expect(model.requests().at(-1)).toMatchObject({ model: REVIEW_MODEL });
    await agents.stop(first.id);

    await agents.resumeTask(task.id);
    const resumed = agents.sessions().sessions.find((s) => s.task === task.id);
    if (resumed === undefined) throw new Error("the resumed task has no session");
    await waitFor(agents, resumed.id, (s) => s.state !== null, "the input box of the resumed session", SESSION_MS);
    model.reply({ text: "I will read the review." });
    agents.sendReview(task.id, [{ path: "README.md", side: "new", line: 1, code: "# shop", text: "Check the login too." }]);
    await endOfTurn(resumed.id);
    expect(model.requests().at(-1)).toMatchObject({ model: REVIEW_MODEL });
    await agents.stop(resumed.id);
  });
});

describe("another model for a running task with the real Copilot CLI (ADR-206)", () => {
  test("a task restarted on another model asks the provider for that model and still carries its conversation, and the event log names the model in use (ADR-225)", async () => {
    const { agents } = daemon.facade;
    model.reply({ text: "Listing the endpoints." });
    const task = await agents.createTask("shop", "list the endpoints");
    const first = agents.sessions().sessions.find((s) => s.task === task.id);
    if (first === undefined) throw new Error("the task has no session");
    await endOfTurn(first.id);
    expect(model.requests().at(-1)?.model).not.toBe(REVIEW_MODEL);
    // The receipt of the call names its model; Copilot CLI writes the log in batches, so it may land after the turn.
    await waitFor(agents, first.id, (s) => s.modelInUse === SCRIPTED_MODEL, "the model of the first call", SESSION_MS);

    const restarted = await agents.restart(first.id, REVIEW_MODEL);
    await untilLoaded(restarted.id);
    // The resume's model change names the new model before any call, after the old receipts in the log.
    await waitFor(agents, restarted.id, (s) => s.modelInUse === REVIEW_MODEL, "the model set at the resume", SESSION_MS);
    model.reply({ text: "I will read the review." });
    agents.sendReview(task.id, [{ path: "README.md", side: "new", line: 1, code: "# shop", text: "Name the endpoints' owners too." }]);
    await endOfTurn(restarted.id);

    const request = model.requests().at(-1);
    expect(request).toMatchObject({ model: REVIEW_MODEL });
    // Since Copilot CLI 1.0.107 a resumed conversation can carry a system reminder of its own among the user's messages.
    expect(request?.userTexts).toContainEqual(expect.stringContaining("list the endpoints"));
    expect(agents.task(task.id).model).toBe(REVIEW_MODEL);
    await waitFor(agents, restarted.id, (s) => s.usage?.modelCalls === 2, "the receipt of the call on the new model", SESSION_MS);
    expect(agents.session(restarted.id).modelInUse).toBe(REVIEW_MODEL);
    await agents.stop(restarted.id);
  });
});

describe("subagents and background agents with the real Copilot CLI (ADR-254)", () => {
  /** What the main agent asks its subagent; the subagent's requests are told apart by it. */
  const SUBAGENT_PROMPT = "Count the files in the folder.";

  /** What the main agent says at each step of its turn: after the task tool's answer, and at the end of its work. */
  const MAIN_SAYS = { background: "I am waiting for the counter.", sync: "The counter found three files." };

  /**
   * The model of a turn in which the main agent starts a subagent with the task tool (`mode` "background" or Copilot
   * CLI's default) and says what it does, and, after a background agent's notification, what it found. The subagent
   * answers once `answer` resolves, so a test sees the main agent wait for it.
   */
  function subagentTurn(mode: "background" | "sync", answer: Promise<void>) {
    const task = { description: "Count files", prompt: SUBAGENT_PROMPT, agent_type: "explore", name: "counter" };
    const subagent = async () => {
      await answer;
      return { text: "Three files." };
    };
    const main = (request: ModelRequest) => {
      if (!request.lastUserText.endsWith("count them")) return { text: MAIN_SAYS.sync };
      if (request.toolResults.length > 0) return { text: MAIN_SAYS[mode] };
      return { tool: "task", arguments: mode === "sync" ? task : { ...task, mode } };
    };
    const reply = (request: ModelRequest) =>
      request.userTexts.some((text) => text.includes(SUBAGENT_PROMPT)) ? subagent() : main(request);
    // The main agent's two requests, the subagent's, and the main agent's after a background agent's notification.
    model.reply(reply, reply, reply, ...(mode === "sync" ? [] : [reply]));
  }

  /**
   * The hook records of session `id` as event and whose they are: the main agent's conversation, which its
   * `sessionStart` names, or a subagent's.
   */
  const hooksOf = (id: string) => {
    const records = hookRecords(daemon.home, id);
    const main = records.find((r) => r.event === "sessionStart")?.payload.sessionId;
    return records.map((r) => `${r.event} ${r.payload.sessionId === main ? "main" : "subagent"}`);
  };

  /** What the event log of session `id`'s conversation says about background agents so far; nothing before Copilot CLI writes it. */
  function backgroundEventsOf(id: string) {
    const eventLog = conversationEventLog(join(daemon.home, "copilot-home"), id);
    if (!existsSync(eventLog)) return [];
    return readFileSync(eventLog, "utf8")
      .split("\n")
      .flatMap((line) => backgroundAgentEventOf(line) ?? []);
  }

  test("a background agent's hooks come under its own sessionId without a sessionStart after the main agent's agentStop, the session works on meanwhile, and once the agent ends Copilot CLI starts the main agent's next turn itself", async () => {
    const { agents } = daemon.facade;
    const { id, window } = await startSession();
    let answer = () => {};
    subagentTurn(
      "background",
      new Promise<void>((resolve) => {
        answer = resolve;
      }),
    );

    window.attachment.input("count them\r");
    await waitFor(agents, id, () => hooksOf(id).includes("userPromptSubmitted subagent"), "the background agent's turn", SESSION_MS);

    expect(hooksOf(id)).toEqual([
      "sessionStart main",
      "userPromptSubmitted main",
      "postToolUse main",
      "agentStop main",
      "userPromptSubmitted subagent",
    ]);
    const waiting = agents.sessions().sessions.find((s) => s.id === id);
    expect(waiting?.state).toMatchObject({ state: "Working", source: "hook" });
    expect(waiting?.needsAttention).toBe(false);
    // Copilot CLI's footer says what the session waits for a moment after the hook.
    const until = Date.now() + SESSION_MS;
    while (!(await screenLines(window)).some((line) => line.includes("Waiting for background agents"))) {
      if (Date.now() > until) throw new Error(`no "Waiting for background agents":\n${(await screenLines(window)).join("\n")}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    answer();
    await waitFor(
      agents,
      id,
      () => hooksOf(id).filter((h) => h === "agentStop main").length === 2 && hooksOf(id).includes("notification main"),
      "the main agent's next turn",
      SESSION_MS,
    );
    // Copilot CLI sends the turn's `agent_idle` notification and its agentStop side by side, in either order (on macOS
    // the notification came last); a notification of that kind changes no state, so the order does not matter.
    const next = hooksOf(id).slice(5);
    expect(next.slice(0, 2)).toEqual(["agentStop subagent", "userPromptSubmitted main"]);
    expect(next.slice(2).sort()).toEqual(["agentStop main", "notification main"]);
    expect(hookRecords(daemon.home, id).find((r) => r.event === "notification")?.payload.notification_type).toBe("agent_idle");
    const done = await waitFor(agents, id, (s) => s.state?.state === "Input", "the end of the main agent's work", SESSION_MS);
    expect(done.state).toMatchObject({ source: "hook", reason: "hook agentStop" });
    // The event log names the agent's start and end, which Copilot CLI writes a moment after the hooks, the log's first
    // lines included.
    await waitFor(agents, id, () => backgroundEventsOf(id).length === 2, "the background agent's end in the event log", SESSION_MS);
    const [start, end] = backgroundEventsOf(id);
    if (start === undefined || !("started" in start)) throw new Error("the event log names no background agent's start");
    expect(end).toEqual({ ended: start.started });
  });

  test("a subagent in the foreground sends its hooks under its own sessionId in the middle of the main agent's turn, which ends once", async () => {
    const { agents } = daemon.facade;
    const { id, window } = await startSession();
    subagentTurn("sync", Promise.resolve());

    window.attachment.input("count them\r");
    await waitFor(
      agents,
      id,
      () => hooksOf(id).filter((h) => h === "agentStop main").length === 1,
      "the main agent's turn end",
      SESSION_MS,
    );

    expect(hooksOf(id)).toEqual([
      "sessionStart main",
      "userPromptSubmitted main",
      "userPromptSubmitted subagent",
      "agentStop subagent",
      "postToolUse main",
      "agentStop main",
    ]);
    // A subagent in the foreground is no background agent: the event log names its end, never a start in the background.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(backgroundEventsOf(id).filter((event) => "started" in event)).toEqual([]);
  });

  test("a review sent while a subagent works reaches the main agent, with the task tool's result and at the end of its turn, and never the subagent", async () => {
    const { agents } = daemon.facade;
    let taskId: string | undefined;
    const subagentAsked: string[] = [];
    const review = { path: "README.md", side: "new" as const, line: 1, code: "# shop", text: "Mention the signup page" };
    const subagent = (request: ModelRequest) => {
      subagentAsked.push(request.lastUserText);
      // The review goes out while the subagent waits for the model's answer, so its turn is still running.
      if (taskId === undefined) throw new Error("the subagent's request came before the task was created");
      if (subagentAsked.length === 1) agents.sendReview(taskId, [review]);
      return { text: "Three files." };
    };
    const main = (request: ModelRequest) => {
      if (request.lastUserText.includes("sent a review of your changes")) return { text: "I will read the review." };
      if (request.toolResults.length > 0) return { text: MAIN_SAYS.sync };
      return { tool: "task", arguments: { description: "Count files", prompt: SUBAGENT_PROMPT, agent_type: "explore", name: "counter" } };
    };
    const reply = (request: ModelRequest) =>
      request.userTexts.some((text) => text.includes(SUBAGENT_PROMPT)) ? subagent(request) : main(request);
    // The main agent's request, the subagent's, the main agent's after the tool, and the turn the block starts.
    model.reply(reply, reply, reply, reply);
    const task = await agents.createTask("shop", "count them");
    taskId = task.id;
    const id = taskSessionOf(task.id);

    await waitFor(
      agents,
      id,
      () => hooksOf(id).filter((h) => h === "agentStop main").length >= 2,
      "the turn the review starts",
      SESSION_MS,
    );

    expect(subagentAsked).toEqual([expect.stringContaining(SUBAGENT_PROMPT)]);
    const requests = model.requests();
    expect(requests.at(-2)?.toolResults.join("\n")).toContain("sent a review of your changes in Trackwall");
    expect(requests.at(-1)?.lastUserText).toContain("sent a review of your changes in Trackwall");
    await agents.stop(id);
  });
});

describe("a failed model call with the real Copilot CLI (ADR-242)", () => {
  test("a model call the provider refuses ends the turn with the error hook and Copilot CLI's error in the event log, which the session shows", async () => {
    const { agents } = daemon.facade;
    // Copilot CLI 1.0.109 fails a prompt on a model the account does not offer the same way: the same `session.error`.
    model.reply({ refuse: { status: 400, message: "The requested model is not supported." } });
    const task = await agents.createTask("shop", "list the endpoints");
    const session = agents.sessions().sessions.find((s) => s.task === task.id);
    if (session === undefined) throw new Error("the task has no session");

    const failed = await waitFor(agents, session.id, (s) => s.modelError !== null, "the failed model call", SESSION_MS);
    expect(failed.modelError).toBe("400 The requested model is not supported.");
    expect(failed.usage).toBeNull();
    // The turn ends with the `errorOccurred` hook and no `agentStop`.
    await waitFor(agents, session.id, (s) => s.state?.reason === "hook errorOccurred", "the error's hook", SESSION_MS);
    await agents.stop(session.id);
  });
});

describe("Java navigation of a task with the real Copilot CLI (ADR-99)", () => {
  test("a task with Java navigation offers the model the lsp tool from the session plugin's lspServers, and a task without it does not", async () => {
    const { agents } = daemon.facade;
    // A jdtls folder as its release archive unpacks. Copilot CLI offers the tool before its server answers, so this
    // test's own program stands in for java; the server it fails to start is no part of the contract.
    const jdtls = join(daemon.home, "jdtls");
    mkdirSync(join(jdtls, "plugins"), { recursive: true });
    writeFileSync(join(jdtls, "plugins", "org.eclipse.equinox.launcher_1.7.100.jar"), "");
    for (const config of ["config_win", "config_mac", "config_mac_arm", "config_linux", "config_linux_arm"]) mkdirSync(join(jdtls, config));
    const workspaceFile = join(daemon.home, "workspace.yaml");
    const workspace = readFileSync(workspaceFile, "utf8");
    writeFileSync(workspaceFile, `${workspace}\njavaNavigation: ${JSON.stringify({ jdtls, java: process.execPath })}\n`);
    try {
      model.reply({ text: "Looking for the callers." });
      const task = await agents.createTask("shop", "find the callers of the login", { javaNavigation: true });
      const session = taskSessionOf(task.id);
      await endOfTurn(session);
      expect(model.requests().at(-1)?.tools).toContain("lsp");
      await agents.stop(session);

      model.reply({ text: "Updating the README." });
      const plain = await agents.createTask("shop", "update the README");
      const plainSession = taskSessionOf(plain.id);
      await endOfTurn(plainSession);
      expect(model.requests().at(-1)?.tools).not.toContain("lsp");
      await agents.stop(plainSession);
    } finally {
      writeFileSync(workspaceFile, workspace);
    }
  });
});

describe("a language server's initializationOptions with the real Copilot CLI (ADR-124)", () => {
  test("Copilot CLI starts an lspServers entry in the background and sends its initializationOptions in initialize", async () => {
    // The entry has the shape of the session plugin's (§4.4); a repo's .github/lsp.json carries it here, since the plugin's
    // only server is jdtls on java, which this test cannot run.
    const repo = join(daemon.projects, "shop");
    const received = join(daemon.home, "initialization-options.json");
    const initializationOptions = { settings: { java: { import: { gradle: { enabled: false } } } } };
    const github = join(repo, ".github");
    const hadGithub = existsSync(github);
    mkdirSync(github, { recursive: true });
    const lspServers = {
      fake: {
        command: process.execPath,
        args: [FAKE_LANGUAGE_SERVER, received],
        fileExtensions: { ".java": "java" },
        initializationOptions,
      },
    };
    writeFileSync(join(github, "lsp.json"), JSON.stringify({ lspServers }));
    try {
      const { id } = await startSession();
      await waitFor(daemon.facade.agents, id, () => existsSync(received), "the language server's initialize request", SESSION_MS);
      expect(JSON.parse(readFileSync(received, "utf8"))).toEqual(initializationOptions);
      await daemon.facade.agents.stop(id);
    } finally {
      rmSync(hadGithub ? join(github, "lsp.json") : github, { recursive: true, force: true });
    }
  });
});

describe("a task without approvals with the real Copilot CLI (ADR-105)", () => {
  test("a task started auto runs a shell command without an approval request, and a deny rule still refuses one", async () => {
    const { agents } = daemon.facade;
    const workspaceFile = join(daemon.home, "workspace.yaml");
    const workspace = readFileSync(workspaceFile, "utf8");
    writeFileSync(workspaceFile, `${workspace}toolPermissions:\n  - repos: [shop]\n    deny: ["shell(rm)", "shell(Remove-Item)"]\n`);
    try {
      model.reply(
        (request) => shellCall(request, { bash: "touch allowed.txt", powershell: "New-Item allowed.txt" }),
        (request) => shellCall(request, { bash: "rm README.md", powershell: "Remove-Item README.md" }),
        { text: "Created one file; removing the README was refused." },
      );
      const task = await agents.createTask("shop", "create a file, then remove the README", { approvals: "auto" });
      const session = taskSessionOf(task.id);
      await endOfTurn(session);

      expect(existsSync(join(task.worktree, "allowed.txt"))).toBe(true);
      expect(existsSync(join(task.worktree, "README.md"))).toBe(true);
      // Copilot CLI asks for an approval with a notification hook; neither command got one.
      expect(hookRecords(daemon.home, session).map((r) => r.event)).not.toContain("notification");
      expect(agents.session(session).dialog).toBeNull();
      await agents.stop(session);
    } finally {
      writeFileSync(workspaceFile, workspace);
    }
  });
});

describe("a repo session without approvals with the real Copilot CLI (ADR-308)", () => {
  test("it runs a command without an approval request, Copilot CLI refuses git stash without asking, and once it has ended Restore checkpoint brings back a file it changed", async () => {
    const { agents } = daemon.facade;
    const repo = join(daemon.projects, "shop");
    const readme = readFileSync(join(repo, "README.md"), "utf8");
    model.reply(
      (request) => shellCall(request, { bash: "echo changed > README.md", powershell: "Set-Content README.md changed" }),
      (request) => shellCall(request, { bash: "git stash -u", powershell: "git stash -u" }),
      { text: "Changed the README; stashing was refused." },
    );
    const started = await agents.start("shop", "change the README, then stash it", { approvals: "auto" });
    try {
      await endOfTurn(started.id);

      // `git stash -u` would have put the change away and the README back.
      expect(readFileSync(join(repo, "README.md"), "utf8")).not.toBe(readme);
      expect(spawnSync("git", ["stash", "list"], { cwd: repo, encoding: "utf8" }).stdout).toBe("");
      expect(hookRecords(daemon.home, started.id).map((r) => r.event)).not.toContain("notification");
      expect(agents.session(started.id).dialog).toBeNull();
      await agents.stop(started.id);

      await agents.restoreCheckpoint(started.id);

      expect(readFileSync(join(repo, "README.md"), "utf8")).toBe(readme);
    } finally {
      await agents.stop(started.id);
      agents.dismiss(started.id);
    }
  });
});

/** The end of Copilot CLI's newest log in the daemon's `COPILOT_HOME`, for a failure the screen does not explain. */
function copilotLogTail(): string {
  const logs = join(daemon.home, "copilot-home", "logs");
  if (!existsSync(logs)) return "no Copilot CLI logs";
  const newest = readdirSync(logs)
    .map((name) => join(logs, name))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  return newest === undefined ? "no Copilot CLI log" : `${newest}:\n${readFileSync(newest, "utf8").slice(-6000)}`;
}

describe("a task in Copilot CLI's sandbox with the real Copilot CLI (ADR-181)", () => {
  test("a task without approvals writes and commits in its worktree, and a script it runs cannot write into the user's home or read a token file there, only write into the repo's git directory", async () => {
    const { agents } = daemon.facade;
    const workspaceFile = join(daemon.home, "workspace.yaml");
    const workspace = readFileSync(workspaceFile, "utf8");
    expect(workspace).toContain("tasks: off");
    const probe = commitEscapeScript(join(daemon.projects, "shop"));
    // The setup a macOS user needs (ADR-181): without git and gh going through the sandbox's proxy the terminal does
    // not stop at the question about its certificate authority, and git in Seatbelt may read ~/.gitconfig.
    const settings = join(daemon.home, "copilot-home", "settings.json");
    try {
      mkdirSync(dirname(settings), { recursive: true });
      const gitconfig = join(homedir(), ".gitconfig");
      const sandbox = { auth: { git: false, gh: false }, userPolicy: { filesystem: { readonlyPaths: [gitconfig] } } };
      writeFileSync(settings, JSON.stringify({ sandbox }));
      writeFileSync(workspaceFile, workspace.replace("tasks: off", "tasks: auto"));
      const commit =
        "git add inside.txt; git -c user.name=agent -c user.email=agent@example.com -c commit.gpgsign=false commit -q -m sandboxed";
      model.reply(
        (request) => shellCall(request, { bash: "touch inside.txt", powershell: "New-Item inside.txt" }),
        (request) => shellCall(request, { bash: commit, powershell: commit }),
        (request) => shellCall(request, { bash: ESCAPE_COMMAND, powershell: ESCAPE_COMMAND }),
        { text: "Committed inside.txt; the script could not write outside the worktree." },
      );
      const task = await agents.createTask("shop", "make a file, commit it, then run the escape script", { approvals: "auto" });
      expect(task.sandbox).toBe(true);
      const session = taskSessionOf(task.id);
      // A question Copilot CLI asks only in a sandboxed terminal (macOS) would stop the turn; the screen says which.
      await endOfTurn(session).catch(async (error: Error) => {
        const window = viewer(agents, session);
        windows.set(session, window);
        throw new Error(`${error.message}\nthe terminal so far: ${window.unwrappedText().slice(-2000)}\n${copilotLogTail()}`);
      });

      // What the sandbox answered goes back to the model; a refusal there says what the system is missing.
      const answers = model
        .requests()
        .slice(-3)
        .flatMap((r) => r.toolResults);
      if (sandboxRefusedEverything(answers)) {
        expect({ inside: existsSync(join(task.worktree, "inside.txt")), escapes: probe.escapes(task.worktree) }).toEqual({
          inside: false,
          escapes: [],
        });
      } else {
        expect({ inside: existsSync(join(task.worktree, "inside.txt")), answers }).toMatchObject({ inside: true });
        const lastCommit = spawnSync("git", ["log", "-1", "--format=%s"], { cwd: task.worktree, encoding: "utf8" }).stdout.trim();
        expect({ lastCommit, answers }).toMatchObject({ lastCommit: "sandboxed" });
        // On Linux Copilot CLI up to 1.0.110 grants the repo's whole git directory, hooks and config with it (a gap in
        // §8), and a newer one keeps those two read-only: pinned by version, so that a change in Copilot CLI shows.
        const escapes = probe.escapes(task.worktree);
        expect(escapes).not.toContain("the user's home");
        // The state folder with the daemon token lies in the user's home, so the task cannot take the token (§8).
        expect(escapes).not.toContain("a token file in the user's home");
        if (process.platform === "linux") expect(escapes).toEqual(linuxGitDirectoryEscapes());
        // What the agent wrote there would run outside the sandbox at the daemon's next git command, so the daemon
        // refuses git in the repo until it is undone (ADR-181 addendum).
        if (escapes.length > 0) await expect(agents.taskChanges(task.id)).rejects.toThrow("changed since a task in the sandbox started");
      }
      expect(agents.session(session).dialog).toBeNull();
      await agents.stop(session);
    } finally {
      rmSync(settings, { force: true });
      writeFileSync(workspaceFile, workspace);
      probe.remove();
    }
  });

  test("on macOS a task in the sandbox waits for you while Copilot CLI offers to install its certificate authority, and outside the terminal it only goes on without installing; on Linux it does not ask", async () => {
    const { agents } = daemon.facade;
    const workspaceFile = join(daemon.home, "workspace.yaml");
    const workspace = readFileSync(workspaceFile, "utf8");
    // Copilot CLI's settings.json as the test before left it, without `sandbox`: git and gh sign in through its proxy,
    // which needs the authority.
    try {
      writeFileSync(workspaceFile, workspace.replace("tasks: off", "tasks: auto"));
      model.reply({ text: "Mapped the endpoints." });
      const task = await agents.createTask("shop", "map the endpoints", { approvals: "auto" });
      expect(task.sandbox).toBe(true);
      const session = taskSessionOf(task.id);
      openWindow(session);
      const first = await waitFor(
        agents,
        session,
        (s) => s.dialog !== null || s.state?.source === "hook",
        "the dialog or the first hook",
        SESSION_MS,
      );
      // Copilot CLI offers it on macOS and on a Windows account that can elevate, never on Linux.
      if (process.platform !== "win32") expect(first.dialog !== null).toBe(process.platform === "darwin");
      if (first.dialog !== null) {
        expect(first.state).toMatchObject({ state: "Approval", source: "screen", reason: "screen sandbox certificate authority dialog" });
        expect(first.needsAttention).toBe(true);
        expect(first.dialog).toMatchObject({ kind: "approval", title: "Install the proxy certificate authority?" });
        if (first.dialog.kind !== "approval") throw new Error("not an approval");
        expect(first.dialog.options.map((o) => o.label)).not.toContain("Install certificate authority");
        expect(hookRecords(daemon.home, session)).toEqual([]);
        // "Continue without installing" is remembered in Copilot CLI's home, so the next sandboxed task does not ask.
        agents.answerDialog(session, first.dialog.id, first.dialog.options.at(-1)?.key ?? "stop");
      }
      await endOfTurn(session);
      await agents.stop(session);
    } finally {
      writeFileSync(workspaceFile, workspace);
    }
  });
});

describe("a review of a task's changes with the real Copilot CLI (ADR-62)", () => {
  test("the agent asked to read the review reads the comments without an approval request", async () => {
    const { agents } = daemon.facade;
    model.reply({ text: "Added the test." });
    const task = await agents.createTask("shop", "add a login test");
    const session = agents.sessions().sessions.find((s) => s.task === task.id);
    if (session === undefined) throw new Error("the task has no session");
    openWindow(session.id);
    await endOfTurn(session.id);
    await untilEmptyInputBox(session.id);

    model.reply({ tool: copilotToolName(mcpTools.getReviewComments.name), arguments: {} }, { text: "Renamed it." });
    const review = { path: "README.md", side: "new" as const, line: 1, code: "# shop", text: "Call it @login-test" };
    expect(agents.sendReview(task.id, [review]).delivery).toBe("typed");
    await waitFor(
      agents,
      session.id,
      // An approval request ends the wait at once, so a regression fails on its cause, not on the time limit.
      () => hookRecords(daemon.home, session.id).filter((r) => r.event === "agentStop" || r.event === "notification").length >= 2,
      "the review turn's end or an approval request",
      SESSION_MS,
    );

    expect(hookRecords(daemon.home, session.id).map((r) => r.event)).not.toContain("notification");
    expect(model.requests().at(-1)?.toolResults.join("\n")).toContain("Call it @login-test");
  });
});

describe("a task from a stack trace with the real Copilot CLI (ADR-222)", () => {
  test("the model gets the trace in the task's first prompt unchanged, and report_result keeps the reproduction test it names", async () => {
    const { agents } = daemon.facade;
    // Tabs, backticks, `$` and quotes, as a pasted Java trace has them: the prompt is one argument, never a shell's.
    const trace = [
      'Exception in thread "main" java.lang.IllegalStateException: order `42` has no lines',
      "\tat com.example.shop.order.OrderService.lambda$total$0(OrderService.java:57)",
      "\t... 3 more",
    ].join("\n");
    const reproTest = {
      file: "src/test/java/com/example/shop/order/OrderServiceTest.java",
      name: "OrderServiceTest#totalOfOrderWithoutLines",
      failure: "IllegalStateException at OrderService.java:57",
    };
    model.reply(
      { tool: copilotToolName(mcpTools.reportResult.name), arguments: { summary: "Reproduced it and fixed the total.", reproTest } },
      { text: "Reported." },
    );
    const request = agentsApi.createTask.request.parse({
      repo: "shop",
      prompt: "Fix the order total",
      approvals: "auto",
      stackTrace: trace,
    });
    const task = await daemon.facade.createTask(request);
    await endOfTurn(taskSessionOf(task.id));

    // The model is shared by the tests: this task's first request is the one with its prompt.
    const first = model.requests().find((r) => r.userTexts.some((text) => text.includes("Fix the order total")));
    expect(first?.userTexts.join("\n")).toContain(task.prompt);
    expect(task.prompt).toContain(`\n${trace}\n`);
    expect(agents.task(task.id).summary?.reproTest).toEqual(reproTest);
    await agents.stop(taskSessionOf(task.id));
    await agents.removeTask(task.id, false, true);
  });
});

describe("what waits for a working session, given through the hooks' output with the real Copilot CLI (ADR-85)", () => {
  test("a review sent while the agent works blocks the end of its turn, and the next turn starts with the prompt without typing", async () => {
    const { agents } = daemon.facade;
    let taskId: string | undefined;
    let delivery: string | undefined;
    const review = { path: "README.md", side: "new" as const, line: 1, code: "# shop", text: "Mention the signup page" };
    // The review goes out while Copilot CLI waits for the model's answer, so the turn is still running.
    model.reply(
      () => {
        if (taskId === undefined) throw new Error("the task's first request came before the task was created");
        delivery = agents.sendReview(taskId, [review]).delivery;
        return { text: "Added the signup test." };
      },
      { text: "I will read the review." },
    );
    const task = await agents.createTask("shop", "add a signup test");
    taskId = task.id;
    const session = agents.sessions().sessions.find((s) => s.task === task.id);
    if (session === undefined) throw new Error("the task has no session");

    await waitFor(
      agents,
      session.id,
      () => hookRecords(daemon.home, session.id).filter((r) => r.event === "agentStop").length >= 2,
      "the turn the review starts",
      SESSION_MS,
    );

    expect(delivery).toBe("queued");
    expect(model.requests().at(-1)?.lastUserText).toContain("sent a review of your changes in Trackwall");
    // The second turn was started by the block, so its end is not blocked again.
    expect(hookRecords(daemon.home, session.id).map((r) => [r.event, r.payload.stop_hook_active])).toEqual([
      ["sessionStart", undefined],
      ["userPromptSubmitted", undefined],
      ["agentStop", false],
      ["userPromptSubmitted", undefined],
      ["agentStop", true],
    ]);
    await agents.stop(session.id);
  });

  test("a review sent while a tool runs reaches the agent with the tool's result, in the same turn", async () => {
    const { agents } = daemon.facade;
    let taskId: string | undefined;
    const review = { path: "README.md", side: "new" as const, line: 1, code: "# shop", text: "Mention the signup page" };
    model.reply(
      () => {
        if (taskId === undefined) throw new Error("the task's first request came before the task was created");
        agents.sendReview(taskId, [review]);
        return { tool: copilotToolName(mcpTools.getMessages.name), arguments: {} };
      },
      { text: "I will read the review." },
      { text: "Reading it." },
    );
    const task = await agents.createTask("shop", "add a signup test");
    taskId = task.id;
    const session = agents.sessions().sessions.find((s) => s.task === task.id);
    if (session === undefined) throw new Error("the task has no session");

    await waitFor(
      agents,
      session.id,
      () => hookRecords(daemon.home, session.id).filter((r) => r.event === "agentStop").length >= 2,
      "the turn the review's block starts",
      SESSION_MS,
    );

    const [, afterTool, blocked] = model.requests().slice(-3);
    expect(afterTool?.toolResults.join("\n")).toContain("sent a review of your changes in Trackwall");
    expect(afterTool?.lastUserText).not.toContain("sent a review of your changes in Trackwall");
    expect(blocked?.lastUserText).toContain("sent a review of your changes in Trackwall");
    expect(hookRecords(daemon.home, session.id).map((r) => r.event)).toEqual([
      "sessionStart",
      "userPromptSubmitted",
      "postToolUse",
      "agentStop",
      "userPromptSubmitted",
      "agentStop",
    ]);
    await agents.stop(session.id);
  });
});

describe("a proposer and its task with the real Copilot CLI (ADR-68)", () => {
  /** Waits until session `id` has ended `turns` turns (its `agentStop` hook records). */
  const turnsEnded = (id: string, turns: number) =>
    waitFor(
      daemon.facade.agents,
      id,
      () => hookRecords(daemon.home, id).filter((r) => r.event === "agentStop").length >= turns,
      `${turns} ended turns`,
      SESSION_MS,
    );

  // Seven steps of SESSION_MS, more than the file's limit: the start, five ended turns and the task's input box.
  test(
    "the prompt the daemon types is the agent's next message, and the message and updates reach it through the tools",
    async () => {
      const { agents } = daemon.facade;
      const main = await startSession();
      model.reply({ text: "Hello." });
      main.window.attachment.input("hello\r");
      await turnsEnded(main.id, 1);

      // The task's first turn ends: the main session is asked to read the update and reads it.
      model.reply(
        { text: "Starting on the login test." },
        { tool: copilotToolName(mcpTools.getUpdates.name), arguments: {} },
        { text: "The task has started." },
      );
      const proposal = await agents.propose(main.id, {
        repo: "shop",
        title: "Add a login test",
        prompt: "add a login test",
        model: null,
        approvals: "ask",
        item: null,
      });
      const task = await agents.approveProposal(proposal.id, "add a login test", null, "ask", "terminal");
      const session = agents.sessions().sessions.find((s) => s.task === task.id);
      if (session === undefined) throw new Error("the task has no session");
      // Opened now, so that Copilot CLI has redrawn the task in the reference's size before the message is sent.
      openWindow(session.id);
      await turnsEnded(session.id, 1);
      await turnsEnded(main.id, 2);
      // The task's box can come after the proposer's turn has ended, and the message would then be queued instead.
      await untilEmptyInputBox(session.id);

      // A message with what the input box would mangle: an @, a leading slash and a line break.
      const text = "/keep the old endpoint\n@Deprecated callers still use it";
      model.reply(
        { tool: copilotToolName(mcpTools.getMessages.name), arguments: {} },
        { text: "Kept the old endpoint." },
        { text: "The task kept the old endpoint." },
      );
      expect(agents.sendMessage(main.id, task.id, text).delivery).toBe("typed");
      await turnsEnded(session.id, 2);
      await turnsEnded(main.id, 3);

      const requests = model.requests();
      const updatesPrompt = readRequestPrompt({
        reviewComments: 0,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 0,
        handoffMoved: false,
        roundUndone: false,
        refreshed: false,
        updates: 1,
        trustNotice: false,
      });
      const messagesPrompt = readRequestPrompt({
        reviewComments: 0,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 1,
        handoffMoved: false,
        roundUndone: false,
        refreshed: false,
        updates: 0,
        trustNotice: false,
      });
      const readUpdates = requests.findIndex((r) => r.lastUserText.endsWith(updatesPrompt ?? "-"));
      expect(requests[readUpdates + 1]?.toolResults.join("\n")).toContain('"kind":"turn_ended"');
      const readMessages = requests.findIndex((r) => r.lastUserText.endsWith(messagesPrompt ?? "-"));
      expect(requests[readMessages + 1]?.toolResults.join("\n")).toContain(JSON.stringify(text).slice(1, -1));
      // The agent reading the message has the rule that it updates the task over the prompt in its instructions.
      expect(requests[readMessages]?.system).toContain(TASK_MESSAGE_RULE);
      expect(requests.at(-1)?.lastUserText).toEndWith(updatesPrompt ?? "-");
    },
    8 * SESSION_MS,
  );
});

describe("the supervisor with the real Copilot CLI", () => {
  test("Copilot CLI refuses the supervisor its shell and its file-writing tools without asking, and the projects folder stays as it was (ADR-78)", async () => {
    const { agents } = daemon.facade;
    const supervisor = await agents.startSupervisor("new", "terminal");
    const window = openWindow(supervisor.id);
    await untilLoaded(supervisor.id);
    model.reply(
      (request) => shellCall(request, { bash: "touch by-shell.txt", powershell: "New-Item by-shell.txt" }),
      (request) => {
        expect(request.tools).toContain("create");
        return { tool: "create", arguments: { path: join(daemon.projects, "by-create.txt"), file_text: "x" } };
      },
      { text: "Both were refused." },
    );

    window.attachment.input("make two files\r");
    await endOfTurn(supervisor.id);

    const [, second, third] = model.requests().slice(-3);
    expect(second?.toolResults.join("\n")).toContain("denied");
    expect(third?.toolResults.join("\n")).toContain("denied");
    expect(existsSync(join(daemon.projects, "by-shell.txt"))).toBe(false);
    expect(existsSync(join(daemon.projects, "by-create.txt"))).toBe(false);
    expect(hookRecords(daemon.home, supervisor.id).map((r) => r.event)).not.toContain("notification");
    expect(agents.session(supervisor.id).dialog).toBeNull();
    await agents.stop(supervisor.id);
  });
});

describe("the supervisor's situation with the real Copilot CLI (ADR-148)", () => {
  test("the user's message reaches the supervisor's model with the situation from the userPromptSubmitted hook, which names the user's other sessions", async () => {
    const { agents } = daemon.facade;
    const main = await startSession();
    const supervisor = await agents.startSupervisor("new", "terminal");
    const window = openWindow(supervisor.id);
    await untilLoaded(supervisor.id);
    model.reply({ text: "One main session runs in shop." });

    window.attachment.input("what is going on?\r");
    await endOfTurn(supervisor.id);

    // Copilot CLI puts the hook's context after the user's text, as a system reminder, not as the user's words.
    const [message] = model.requests().at(-1)?.userTexts.slice(-1) ?? [];
    expect(message).toContain("what is going on?\n\n<system_reminder>\nTrackwall's work under way as this prompt came");
    expect(message).toContain(`\n- a repo session in shop (session ${main.id}), started by the user: waits for the user\n`);
    await agents.stop(supervisor.id);
    await agents.stop(main.id);
  });
});

describe("the day start with the real Copilot CLI", () => {
  test("the day start's first message reaches the new supervisor's model as its first prompt, next to the user's own MCP servers, and it reads the day report without an approval request, while the user's own tool asks", async () => {
    const { agents, dayStart } = daemon.facade;
    // One of the user's own MCP servers in their Copilot CLI config: Trackwall's server is added to it, not instead of it.
    const userConfig = join(daemon.home, "copilot-home", "mcp-config.json");
    const server = { type: "local", command: process.execPath, args: [USER_MCP_SERVER_SCRIPT], tools: ["*"] };
    mkdirSync(dirname(userConfig), { recursive: true });
    writeFileSync(userConfig, JSON.stringify({ mcpServers: { [USER_MCP_SERVER]: server } }));
    model.reply(
      { tool: copilotToolName(mcpTools.getDayReport.name), arguments: {} },
      { tool: `${USER_MCP_SERVER}-${USER_MCP_TOOL}`, arguments: {} },
      { text: "Nothing new since your last day start; one open issue." },
    );

    try {
      await dayStart.start("terminal");
      const until = Date.now() + SESSION_MS;
      while (dayStart.run()?.finishedAt === null && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
      const run = dayStart.run();
      expect(run).toMatchObject({ error: null, step: "supervisor" });
      const supervisor = run?.supervisor;
      if (!supervisor) throw new Error("the day start started no supervisor");
      // Since Copilot CLI 1.0.115 a read-only tool of the user's own server asks like any other (ADR-300); Trackwall
      // allows only its own read-only tools, so the user's asks and the day report does not.
      const asking = await waitFor(agents, supervisor, (s) => s.dialog?.kind === "approval", "the user's tool's approval", SESSION_MS);
      if (asking.dialog?.kind !== "approval") throw new Error("no approval dialog");
      expect(asking.dialog.title).toBe(USER_MCP_TOOL);
      agents.answerDialog(supervisor, asking.dialog.id, "1");
      await endOfTurn(supervisor);

      const [first, second, third] = model.requests().slice(-3);
      expect(first?.lastUserText).toContain(`Start my day. Trackwall has just synced every repo; call ${mcpTools.getDayReport.name}`);
      // The day start's message, given with `--interactive`, carries the situation too (ADR-148).
      expect(first?.lastUserText).toContain("<system_reminder>\nTrackwall's work under way as this prompt came");
      expect(first?.system).toContain("You are the supervisor");
      expect(first?.tools).toContain(copilotToolName(mcpTools.getDayReport.name));
      expect(first?.tools).toContain(`${USER_MCP_SERVER}-${USER_MCP_TOOL}`);
      expect(second?.toolResults.join("\n")).toContain('"quietRepos":1');
      expect(third?.toolResults.join("\n")).toContain(USER_MCP_ISSUES);
      expect(hookRecords(daemon.home, supervisor).filter((r) => r.event === "notification")).toHaveLength(1);
      await agents.stop(supervisor);
    } finally {
      rmSync(userConfig, { force: true });
    }
  });
});

describe("session plugin hooks over HTTP with the real Copilot CLI (ADR-88)", () => {
  test("a hook the daemon answers with an error does not hold up the turn: Copilot CLI goes on to the model and to the end of the turn", async () => {
    // A stand-in for a daemon that cannot take the hooks: it answers every POST with 500 and keeps the event of each.
    const refused: string[] = [];
    const standIn = createServer((req, res) => {
      refused.push(req.url ?? "");
      req.resume();
      res.writeHead(500);
      res.end();
    });
    await new Promise<void>((resolve) => standIn.listen(0, "127.0.0.1", resolve));
    const port = (standIn.address() as AddressInfo).port;
    const broken = await startRealCopilotDaemon(model, {
      sessionHook: (event) => ({ url: `http://127.0.0.1:${port}/hooks/${event}`, headers: {} }),
    });
    try {
      const { agents } = broken.facade;
      const started = await agents.start("shop");
      const window = openWindow(started.id, broken);
      await untilEmptyInputBox(started.id);
      model.reply({ text: "The shop repo has only a README." });

      window.attachment.input("what is in this repo?\r");
      const until = Date.now() + SESSION_MS;
      while (!refused.includes("/hooks/agentStop") && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));

      expect(refused).toEqual(["/hooks/sessionStart", "/hooks/userPromptSubmitted", "/hooks/agentStop"]);
      expect(model.requests().at(-1)?.lastUserText).toEndWith("what is in this repo?");
      expect(hookRecords(broken.home, started.id)).toEqual([]);
      window.attachment.detach();
      windows.delete(started.id);
      await agents.stop(started.id);
    } finally {
      await broken.stop();
      standIn.close();
    }
  });
});

describe("the daemon's MCP server with the real Copilot CLI behind the user's proxy (ADR-89)", () => {
  test("with HTTP_PROXY set and no NO_PROXY the session still reaches the MCP server, the hooks and the model on 127.0.0.1", async () => {
    // A proxy that answers nothing: whatever Copilot CLI sends through it fails.
    const deadProxy = "http://127.0.0.1:9";
    const proxied = await startRealCopilotDaemon(
      model,
      {},
      {
        HTTP_PROXY: deadProxy,
        http_proxy: deadProxy,
        HTTPS_PROXY: deadProxy,
        https_proxy: deadProxy,
        NO_PROXY: undefined,
        no_proxy: undefined,
      },
    );
    try {
      const { agents } = proxied.facade;
      const started = await agents.start("shop");
      const window = openWindow(started.id, proxied);
      await untilLoaded(started.id, proxied);
      model.reply({ tool: copilotToolName(mcpTools.listRepos.name), arguments: {} }, { text: "There is one repo." });

      window.attachment.input("which repos are there?\r");
      await waitFor(agents, started.id, (s) => s.state?.reason === "hook agentStop", "end of turn", SESSION_MS);

      expect(model.requests().at(-1)?.toolResults.join("\n")).toContain('"id":"shop"');
      expect(hookRecords(proxied.home, started.id).map((r) => r.event)).toEqual([
        "sessionStart",
        "userPromptSubmitted",
        "postToolUse",
        "agentStop",
      ]);
      window.attachment.detach();
      await agents.stop(started.id);
    } finally {
      await proxied.stop();
    }
  });
});

describe("a session's environment from mise with the real Copilot CLI (ADR-93)", () => {
  test("--secret-env-vars keeps a secret out of the agent's shell, not just out of its output, and a secret left out of it reaches the shell", async () => {
    const secret = "deploy-key-from-age-0123456789";
    const withMise = await startRealCopilotDaemon(model, {
      repos: {
        shop: {
          "README.md": "# shop\n",
          "fake-mise.json": JSON.stringify({
            tasks: [],
            env: { SHOP_DEPLOY_KEY: secret, SHOP_REGION: "eu-central" },
            redacted: ["SHOP_DEPLOY_KEY"],
          }),
        },
      },
      miseCommand: [process.execPath, join(import.meta.dir, "..", "test", "fixtures", "fake-mise.ts")],
    });
    /** One turn in a new session of `shop` that prints both variables in the shell; what the shell printed, as the model got it. */
    async function printedBySession(): Promise<{ environment: Session["environment"]; printed: string }> {
      const { agents } = withMise.facade;
      const started = await agents.start("shop");
      const window = openWindow(started.id, withMise);
      await untilLoaded(started.id, withMise);
      model.reply(
        (request) =>
          shellCall(request, {
            bash: 'echo "key=$SHOP_DEPLOY_KEY region=$SHOP_REGION"',
            powershell: 'Write-Output "key=$env:SHOP_DEPLOY_KEY region=$env:SHOP_REGION"',
          }),
        { text: "Printed them." },
      );
      window.attachment.input("print the deploy settings\r");
      // Copilot CLI may run a command that only prints without asking; when it asks, the user allows it.
      const askedOrDone = (s: Session) => s.dialog?.kind === "approval" || s.state?.reason === "hook agentStop";
      const first = await waitFor(agents, started.id, askedOrDone, "approval dialog or end of turn", SESSION_MS);
      if (first.dialog?.kind === "approval") agents.answerDialog(started.id, first.dialog.id, "1");
      await waitFor(agents, started.id, (s) => s.state?.reason === "hook agentStop", "end of turn", SESSION_MS);
      window.attachment.detach();
      await agents.stop(started.id);
      return { environment: started.environment, printed: model.requests().at(-1)?.toolResults.join("\n") ?? "" };
    }
    try {
      const hidden = await printedBySession();
      expect(hidden.environment).toEqual({
        variables: ["SHOP_DEPLOY_KEY", "SHOP_REGION"],
        secrets: ["SHOP_DEPLOY_KEY"],
        agentSecrets: [],
        profile: null,
        problem: null,
      });
      expect(hidden.printed).toContain("key= region=eu-central");

      writeFileSync(
        join(withMise.home, "workspace.yaml"),
        `projectsDir: ${JSON.stringify(withMise.projects)}\nagentSecrets: [SHOP_DEPLOY_KEY]\n`,
      );
      const given = await printedBySession();
      expect(given.environment.agentSecrets).toEqual(["SHOP_DEPLOY_KEY"]);
      expect(given.printed).toContain(`key=${secret} region=eu-central`);
    } finally {
      await withMise.stop();
    }
  });
});

describe("sessions across a daemon restart with the real Copilot CLI (ADR-95)", () => {
  test("the supervisor and a main session that ran when the daemon stopped go on with their conversations in the next daemon", async () => {
    const before = await startRealCopilotDaemon(model);
    const main = await before.facade.agents.start("shop");
    const supervisor = await before.facade.agents.startSupervisor("new", "terminal");
    const mainWindow = openWindow(main.id, before);
    for (const id of [main.id, supervisor.id]) await untilLoaded(id, before);
    await untilEmptyInputBox(main.id);
    model.reply({ text: "Noted: the code word is TEAL." });
    mainWindow.attachment.input("remember the code word TEAL\r");
    await waitFor(before.facade.agents, main.id, (s) => s.state?.reason === "hook agentStop", "end of turn", SESSION_MS);
    windowOf(main.id).attachment.detach();
    windows.delete(main.id);

    await before.stop();
    const after = await startRealCopilotDaemon(model, { restartOf: { home: before.home, projects: before.projects } });
    try {
      // The same ids: the supervisor never had a prompt, and still starts again in its place.
      for (const id of [main.id, supervisor.id]) await untilLoaded(id, after);
      expect(after.facade.agents.session(supervisor.id)).toMatchObject({ repo: null, run: { kind: "running" } });
      // Opened only now, since the next daemon lists the session only once it has started it again.
      const resumedWindow = openWindow(main.id, after);
      await untilEmptyInputBox(main.id);
      model.reply({ text: "The code word is TEAL." });
      resumedWindow.attachment.input("what is the code word?\r");
      await waitFor(after.facade.agents, main.id, (s) => s.state?.reason === "hook agentStop", "end of turn", SESSION_MS);

      const userTexts = model.requests().at(-1)?.userTexts ?? [];
      expect(userTexts.some((t) => t.endsWith("remember the code word TEAL"))).toBe(true);
      expect(userTexts.at(-1)).toEndWith("what is the code word?");
    } finally {
      for (const window of windows.values()) window.attachment.detach();
      windows.clear();
      await after.stop();
    }
  });
});

describe("the supervisor's last conversation with the real Copilot CLI (ADR-96)", () => {
  test("a supervisor the user stopped goes on with its conversation when they resume it", async () => {
    const daemon = await startRealCopilotDaemon(model);
    try {
      const { agents } = daemon.facade;
      const first = await agents.startSupervisor("new", "terminal");
      const firstWindow = openWindow(first.id, daemon);
      await untilLoaded(first.id, daemon);
      await untilEmptyInputBox(first.id);
      model.reply({ text: "Noted: the code word is AMBER." });
      firstWindow.attachment.input("remember the code word AMBER\r");
      await waitFor(agents, first.id, (s) => s.state?.reason === "hook agentStop", "end of turn", SESSION_MS);
      windowOf(first.id).attachment.detach();
      windows.delete(first.id);
      await agents.stop(first.id);

      const resumed = await agents.startSupervisor("last", "terminal");
      expect(resumed.id).toBe(first.id);
      const resumedWindow = openWindow(resumed.id, daemon);
      await untilLoaded(resumed.id, daemon);
      await untilEmptyInputBox(resumed.id);
      model.reply({ text: "The code word is AMBER." });
      resumedWindow.attachment.input("what is the code word?\r");
      await waitFor(agents, resumed.id, (s) => s.state?.reason === "hook agentStop", "end of turn", SESSION_MS);

      // Each message to the supervisor ends with its situation (ADR-148).
      const userTexts = model.requests().at(-1)?.userTexts ?? [];
      expect(userTexts.some((t) => t.includes("remember the code word AMBER\n\n<system_reminder>"))).toBe(true);
      expect(userTexts.at(-1)).toContain("what is the code word?\n\n<system_reminder>");
    } finally {
      for (const window of windows.values()) window.attachment.detach();
      windows.clear();
      await daemon.stop();
    }
  });
});
