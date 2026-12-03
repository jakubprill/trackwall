import { afterEach, describe, expect, setSystemTime, test } from "bun:test";
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DomainError } from "../src/infra/errors.ts";
import { readAgentDialog } from "../src/modules/agents/copilot-dialog.ts";
import { CopilotUsageLog } from "../src/modules/agents/copilot-usage-log.ts";
import { LiveSession } from "../src/modules/agents/live-session.ts";
import { NO_COPILOT_HOME, screenProcessed } from "./support/live-session.ts";

/**
 * Screens of Copilot CLI 1.0.103 taken from the real binary in tmux (paths replaced, lengths kept); the `mcp-compact`
 * ones are of 1.0.112, as the daemon's terminal emulator held them in the contract test of a short terminal.
 */
function screen(name: string): string[] {
  return readFileSync(join(import.meta.dir, "fixtures", "copilot", `dialog-${name}.txt`), "utf8").split("\n");
}

describe("an agent dialog read from the session's screen (ADR-66)", () => {
  test("a command approval gives its heading, the command, the question and the options without the one that needs text", () => {
    expect(readAgentDialog(screen("shell-120"), "approval")).toEqual({
      kind: "approval",
      title: "Write a file",
      detail: ["touch /src/app-outside/x.txt"],
      question: "Do you want to run this command?",
      options: [
        { key: "1", label: "Yes" },
        { key: "2", label: "Yes, and don't ask again for `touch` in this repo (/src/app-repo)" },
      ],
    });
  });

  test("a file approval gives the file and its lines as the detail", () => {
    expect(readAgentDialog(screen("create-120"), "approval")).toMatchObject({
      title: "Create file",
      detail: ["notes-with-a-rather-long-name-for-wrapping.txt +2 -0", "/src/app-outside", "", "1 +   hi", "2 +   there"],
      question: "Do you want to create /src/app-outside/notes-with-a-rather-long-name-for-wrapping.txt?",
      options: [
        { key: "1", label: "Yes" },
        { key: "2", label: "Yes, and don't ask again for file operations when in this repo (/src/app-repo)" },
      ],
    });
  });

  test("an approval with Yes as its only digit option, as for a PowerShell command on Windows, gives that one option", () => {
    const onlyYes = screen("shell-120").filter((l) => !l.includes("2. Yes, and don't ask again"));

    expect(readAgentDialog(onlyYes, "approval")).toMatchObject({ options: [{ key: "1", label: "Yes" }] });
  });

  test("the screen of a new session waiting for its first prompt has no question dialog", () => {
    expect(
      readAgentDialog(readFileSync(join(import.meta.dir, "fixtures", "copilot", "prompt-box-120.txt"), "utf8").split("\n"), "question"),
    ).toBeUndefined();
  });

  test("lines Copilot CLI wrapped in a narrow terminal are joined into the same dialog", () => {
    expect(readAgentDialog(screen("shell-72"), "approval")).toEqual(readAgentDialog(screen("shell-120"), "approval"));
    expect(readAgentDialog(screen("create-72"), "approval")).toEqual(readAgentDialog(screen("create-120"), "approval"));
  });

  test("a question from the agent gives only its text", () => {
    expect(readAgentDialog(screen("question-120"), "question")).toEqual({
      kind: "question",
      question: "Which database should the service use?",
    });
  });

  test("only the kind asked for is read, so an approval left above a question does not hide it", () => {
    expect(readAgentDialog(screen("question-120"), "approval")).toBeUndefined();
    expect(readAgentDialog([...screen("shell-120"), ...screen("question-120")], "question")).toMatchObject({ kind: "question" });
  });

  test("with the selection moved to the option that takes text, the approval cannot be answered with a digit", () => {
    const moved = screen("shell-120").map((l) => l.replace("❯ 1.", "  1.").replace("  3. No", "❯ 3. No"));

    expect(moved.some((l) => l.includes("❯ 3. No"))).toBe(true);
    expect(readAgentDialog(moved, "approval")).toBeUndefined();
  });

  test("a box the agent's output draws, indented as all its output is, is not a dialog", () => {
    const indented = screen("shell-120").map((l) => (l.startsWith("╭") ? ` ${l}` : l));

    expect(readAgentDialog(indented, "approval")).toBeUndefined();
  });

  test("an approval taller than the terminal, cut above its heading, is read with the notification's text as its heading", () => {
    const full = readAgentDialog(screen("mcp-45"), "approval");
    const cut = readAgentDialog(screen("mcp-cut-14"), "approval", "Use MCP tool: trackwall/verify_task");

    expect(full).toMatchObject({ title: "verify_task" });
    expect(cut).toEqual({
      kind: "approval",
      title: "Use MCP tool: trackwall/verify_task",
      detail: ["…", "}"],
      question: "Do you want to use this tool?",
      options: full?.kind === "approval" ? full.options : [],
    });
  });

  test("a cut approval without a notification's text gets a plain heading", () => {
    expect(readAgentDialog(screen("mcp-cut-14"), "approval")).toMatchObject({ title: "Approval request" });
  });

  test("a box cut above counts only with nothing but the tab bar and blank lines above it", () => {
    const lines = screen("mcp-cut-14");
    const withOutput = lines.map((l, i) => (i === 1 ? " ● The agent's output" : l));

    expect(readAgentDialog(withOutput, "approval")).toBeUndefined();
  });

  test("an approval Copilot CLI 1.0.112 squeezes into a short terminal, without blank lines and with only the selected option, is read with its heading", () => {
    expect(readAgentDialog(screen("mcp-compact-14"), "approval", "Use MCP tool: trackwall/verify_task")).toEqual({
      kind: "approval",
      title: "verify_task",
      detail: [
        "{",
        '  "task": "no-such-task",',
        String.raw`  "note": "step 0\nstep 1\nstep 2\nstep 3\nstep 4\nstep 5\nstep 6\nstep 7\nstep 8\nstep`,
        "…",
      ],
      question: "Do you want to use this tool?",
      options: [{ key: "1", label: "Yes" }],
    });
  });

  test("a squeezed approval that is also cut above its heading gets the notification's text as its heading", () => {
    expect(readAgentDialog(screen("mcp-compact-cut-8"), "approval", "Use MCP tool: trackwall/verify_task")).toEqual({
      kind: "approval",
      title: "Use MCP tool: trackwall/verify_task",
      detail: ["…"],
      question: "Do you want to use this tool?",
      options: [{ key: "1", label: "Yes" }],
    });
  });

  test("a squeezed approval's question wrapped over two lines is joined, and the lines of a file above it stay the detail", () => {
    const squeezed = [
      " [Current]  Sessions",
      "",
      "╭──────────────────────────────────────────╮",
      "│ Create file                              │",
      "│ ──────────────────────────────────────── │",
      "│ notes.txt +2 -0                          │",
      "│ 1 +   Do you want tea?                   │",
      "│ Do you want to create /src/app-outside/  │",
      "│ notes.txt?                               │",
      "│ ❯ 2. Yes, and don't ask again for file   │",
      "│   operations when in this repo           │",
      "│ ↑/↓ to navigate · pgup/pgdn to scroll · enter to select · esc to cancel │",
      "╰──────────────────────────────────────────╯",
    ];

    expect(readAgentDialog(squeezed, "approval")).toEqual({
      kind: "approval",
      title: "Create file",
      detail: ["notes.txt +2 -0", "1 +   Do you want tea?", "…"],
      question: "Do you want to create /src/app-outside/notes.txt?",
      options: [{ key: "2", label: "Yes, and don't ask again for file operations when in this repo" }],
    });
  });

  test("a squeezed approval whose question wraps into a line that reads as an option, or as a second question, is no dialog", () => {
    const squeezed = (wrapped: string) => [
      " [Current]  Sessions",
      "",
      "╭──────────────────────────────────────────╮",
      "│ Create file                              │",
      "│ ──────────────────────────────────────── │",
      "│ Do you want to create /src/a long name   │",
      `│ ${wrapped.padEnd(40)} │`,
      "│ ❯ 1. Yes                                 │",
      "│ ↑/↓ to navigate · pgup/pgdn to scroll · enter to select · esc to cancel │",
      "╰──────────────────────────────────────────╯",
    ];

    expect(readAgentDialog(squeezed("of a file.txt?"), "approval")).toMatchObject({ options: [{ key: "1", label: "Yes" }] });
    // The file's name puts "2. Yes, …" at the start of a line: a button for it would type the real option 2.
    expect(readAgentDialog(squeezed("2. Yes, only this one file.txt?"), "approval")).toBeUndefined();
    expect(readAgentDialog(squeezed("❯ 2. Yes, only this one file.txt?"), "approval")).toBeUndefined();
    expect(readAgentDialog(squeezed("Do you want to read notes.txt?"), "approval")).toBeUndefined();
  });

  test("a squeezed box whose question does not start as Copilot CLI's approvals do is no dialog", () => {
    const unknown = screen("mcp-compact-14").map((l) => l.replace("Do you want to use this tool?", "Shall this tool be used now?  "));

    expect(readAgentDialog(unknown, "approval")).toBeUndefined();
  });

  test("a screen without a dialog, or with a numbered list that is not one, gives none", () => {
    expect(readAgentDialog(["❯ write the file", " ● done", "", "❯"], "approval")).toBeUndefined();
    expect(readAgentDialog(["╭────╮", "│ Plan │", "│ 1. Read the code │", "│ 2. Fix it │", "╰────╯"], "approval")).toBeUndefined();
  });
});

const sessions: LiveSession[] = [];
afterEach(() => {
  for (const s of sessions.splice(0)) s.dispose();
  setSystemTime();
});

/** A session in a 120×30 terminal (or `terminal`) whose screen shows `name` and whose last hook record is `notification`. */
async function sessionShowing(
  name: string,
  notificationType: string,
  prompt: () => string | undefined = () => undefined,
  terminal: { cols: number; rows: number; message?: string } = { cols: 120, rows: 30 },
  place: { task: string | null; alwaysAllowed: () => readonly string[] } = { task: null, alwaysAllowed: () => [] },
) {
  const typedText = { count: 0 };
  const hooksFile = join(mkdtempSync(join(tmpdir(), "trackwall-dialog-")), "hooks.jsonl");
  writeFileSync(hooksFile, "");
  const session = new LiveSession({
    id: "s1",
    repo: "shop",
    supervisor: false,
    task: place.task,
    cols: terminal.cols,
    rows: terminal.rows,
    hooksFile,
    promptOnStart: false,
    hasConversation: false,
    program: "copilot",
    environment: { variables: [], secrets: [], agentSecrets: [], profile: null, identities: [], problem: null },
    model: null,
    run: () => ({ kind: "running", runId: "r1", startedAt: "2026-10-25T12:00:00.000Z", pid: 1 }),
    prompt,
    situation: () => undefined,
    onPromptSent: () => {},
    onUserText: () => {
      typedText.count++;
    },
    onEvent: () => {},
    onTurnOver: () => {},
    onTurnStart: () => {},
    usage: new CopilotUsageLog(NO_COPILOT_HOME),
    tokenBudget: null,
    alwaysAllowed: place.alwaysAllowed,
  });
  sessions.push(session);
  const written: string[] = [];
  session.connect({ write: (data) => written.push(data), resize: () => {} });
  session.output(new TextEncoder().encode(screen(name).join("\r\n")));
  const notify = (type: string) => {
    const notification = {
      event: "notification",
      receivedAt: 0,
      payload: { notification_type: type, message: terminal.message },
      omitted: [],
    };
    appendFileSync(hooksFile, `${JSON.stringify(notification)}\n`);
    session.tick();
  };
  notify(notificationType);
  await screenProcessed(session);
  return { session, written, notify, hooksFile, typedText };
}

/** Copilot CLI clears the screen and draws `lines`, e.g. the next dialog in place of the answered one. */
async function redraw(session: LiveSession, lines: readonly string[]): Promise<void> {
  session.output(new TextEncoder().encode(`\u001b[2J\u001b[H${lines.join("\r\n")}`));
  await screenProcessed(session);
}

function dialogError(answer: () => void): string | undefined {
  try {
    answer();
  } catch (err) {
    if (err instanceof DomainError) return err.code;
    throw err;
  }
  return undefined;
}

describe("answering an agent dialog from outside the terminal (ADR-66)", () => {
  test("a session asking for approval shows its dialog, and an option types its digit as a key would", async () => {
    const { session, written } = await sessionShowing("shell-120", "permission_prompt");
    const dialog = session.view()?.dialog;
    expect(dialog).toMatchObject({ kind: "approval", question: "Do you want to run this command?" });

    session.answerDialog(dialog?.id ?? "", "2");

    expect(written).toEqual(["2"]);
    expect(session.view()).toMatchObject({ state: { state: "Working", source: "keyboard" }, dialog: null });
  });

  test("an approval cut above in a short terminal shows with the text of its notification as the heading", async () => {
    const terminal = { cols: 100, rows: 14, message: "Use MCP tool: trackwall/verify_task" };
    const { session, written } = await sessionShowing("mcp-cut-14", "permission_prompt", undefined, terminal);
    const dialog = session.view()?.dialog;
    expect(dialog).toMatchObject({
      kind: "approval",
      title: "Use MCP tool: trackwall/verify_task",
      question: "Do you want to use this tool?",
    });

    session.answerDialog(dialog?.id ?? "", "1");

    expect(written).toEqual(["1"]);
  });

  test("stop types Esc, which ends the agent's turn", async () => {
    const { session, written } = await sessionShowing("create-120", "permission_prompt");

    session.answerDialog(session.view()?.dialog?.id ?? "", "stop");

    expect(written).toEqual(["\u001b"]);
    expect(session.view()?.state).toMatchObject({ state: "Input", reason: "key escape" });
  });

  test("an answer to a dialog that is no longer on the screen types nothing", async () => {
    const { session, written } = await sessionShowing("shell-120", "permission_prompt");
    const id = session.view()?.dialog?.id ?? "";
    session.input("1");

    expect(dialogError(() => session.answerDialog(id, "1"))).toBe("dialog_changed");
    expect(dialogError(() => session.answerDialog("another dialog", "1"))).toBe("dialog_changed");
    expect(written).toEqual(["1"]);
  });

  test("the same request asked again is a new dialog, which an answer to the first one does not reach", async () => {
    const { session, written, notify } = await sessionShowing("shell-120", "permission_prompt");
    const first = session.view()?.dialog?.id ?? "";
    session.answerDialog(first, "1");
    // Copilot CLI clears the dialog and runs the command, then draws the same request again.
    await redraw(session, [" $ Shell Write a file", "   touch /src/app-outside/x.txt"]);
    session.tick();
    await redraw(session, screen("shell-120"));
    notify("permission_prompt");

    const again = session.view()?.dialog;
    expect(again).toMatchObject({ kind: "approval", question: "Do you want to run this command?" });
    expect(again?.id).not.toBe(first);
    expect(dialogError(() => session.answerDialog(first, "1"))).toBe("dialog_changed");
    expect(written).toEqual(["1"]);
  });

  test("an option the dialog does not offer outside the terminal is refused", async () => {
    const { session, written } = await sessionShowing("shell-120", "permission_prompt");

    expect(dialogError(() => session.answerDialog(session.view()?.dialog?.id ?? "", "3"))).toBe("bad_request");
    expect(written).toEqual([]);
  });

  test("a question is shown while the session waits for input, but it cannot be answered from outside", async () => {
    const { session, written } = await sessionShowing("question-120", "elicitation_dialog");
    const dialog = session.view()?.dialog;
    expect(dialog).toMatchObject({ kind: "question", question: "Which database should the service use?" });

    expect(dialogError(() => session.answerDialog(dialog?.id ?? "", "1"))).toBe("bad_request");
    expect(written).toEqual([]);
  });

  test("a dialog left on the screen after the state moved on is not shown", async () => {
    const { session } = await sessionShowing("shell-120", "elicitation_dialog");

    expect(session.view()).toMatchObject({ state: { state: "Input" }, dialog: null });
  });
});

describe("approvals of tools the agent called at once (ADR-66)", () => {
  test("after the first answer the session waits for the second, whose dialog is shown once it is drawn", async () => {
    const { session, written, notify } = await sessionShowing("shell-120", "permission_prompt");
    notify("permission_prompt");
    const first = session.view()?.dialog;
    expect(first).toMatchObject({ kind: "approval", title: "Write a file" });

    session.answerDialog(first?.id ?? "", "1");
    // The answered dialog is still on the screen for a moment; it is not offered again, so no answer reaches the next unseen.
    expect(session.view()).toMatchObject({ state: { state: "Approval" }, dialog: null });

    await redraw(session, screen("create-120"));
    const second = session.view()?.dialog;
    expect(second).toMatchObject({ kind: "approval", title: "Create file" });
    expect(second?.id).not.toBe(first?.id);
    session.answerDialog(second?.id ?? "", "1");

    expect(written).toEqual(["1", "1"]);
    expect(session.view()).toMatchObject({ state: { state: "Working", source: "keyboard" }, dialog: null });
  });

  test("an answered approval cut above stays answered while its dialog is still on the screen", async () => {
    const terminal = { cols: 100, rows: 14, message: "Use MCP tool: trackwall/verify_task" };
    const { session, written, notify, hooksFile } = await sessionShowing("mcp-cut-14", "permission_prompt", undefined, terminal);
    notify("permission_prompt");
    const first = session.view()?.dialog;
    expect(first).toMatchObject({ kind: "approval", title: "Approval request" });
    session.answerDialog(first?.id ?? "", "1");

    // The answered tool's postToolUse, read while its dialog is still on the screen.
    appendFileSync(hooksFile, `${JSON.stringify({ event: "postToolUse", receivedAt: 0, payload: { toolName: "view" }, omitted: [] })}\n`);
    session.tick();

    expect(session.view()).toMatchObject({ state: { state: "Approval" }, dialog: null });
    expect(written).toEqual(["1"]);
  });

  test("an approval cut above, with a second request of the same wait, gets a plain heading and keeps its id", async () => {
    const terminal = { cols: 100, rows: 14, message: "Use MCP tool: trackwall/verify_task" };
    const { session, hooksFile } = await sessionShowing("mcp-cut-14", "permission_prompt", undefined, terminal);
    const alone = session.view()?.dialog;
    expect(alone).toMatchObject({ kind: "approval", title: "Use MCP tool: trackwall/verify_task" });

    // The requests come at once and in either order, so neither text can stand for the heading of the dialog shown.
    const second = { notification_type: "permission_prompt", message: "Use MCP tool: trackwall/call_endpoint" };
    appendFileSync(hooksFile, `${JSON.stringify({ event: "notification", receivedAt: 0, payload: second, omitted: [] })}\n`);
    session.tick();

    const shown = session.view()?.dialog;
    expect(shown).toMatchObject({ kind: "approval", title: "Approval request" });
    expect(shown?.id).toBe(alone?.id);
  });

  test("an approval cut above keeps its heading when another tool's postToolUse comes while it waits", async () => {
    const terminal = { cols: 100, rows: 14, message: "Use MCP tool: trackwall/verify_task" };
    const { session, hooksFile } = await sessionShowing("mcp-cut-14", "permission_prompt", undefined, terminal);
    const before = session.view()?.dialog;

    appendFileSync(hooksFile, `${JSON.stringify({ event: "postToolUse", receivedAt: 0, payload: { toolName: "view" }, omitted: [] })}\n`);
    session.tick();

    expect(session.view()).toMatchObject({ state: { state: "Approval" }, dialog: { title: "Use MCP tool: trackwall/verify_task" } });
    expect(session.view()?.dialog?.id).toBe(before?.id);
  });

  test("the postToolUse of another tool does not end waiting for an approval still on the screen", async () => {
    const { session, hooksFile } = await sessionShowing("shell-120", "permission_prompt");

    appendFileSync(hooksFile, `${JSON.stringify({ event: "postToolUse", receivedAt: 0, payload: { toolName: "view" }, omitted: [] })}\n`);
    session.tick();

    expect(session.view()).toMatchObject({ state: { state: "Approval" }, dialog: { kind: "approval", title: "Write a file" } });
  });

  test("the postToolUse of another tool that comes before the approval is drawn does not end waiting for it", async () => {
    const { session, hooksFile } = await sessionShowing("shell-120", "permission_prompt");
    await redraw(session, [" ⠋ Thinking"]);
    appendFileSync(hooksFile, `${JSON.stringify({ event: "postToolUse", receivedAt: 0, payload: { toolName: "view" }, omitted: [] })}\n`);
    session.tick();

    await redraw(session, screen("shell-120"));
    session.tick();
    setSystemTime(new Date(Date.now() + 10_000));
    session.tick();

    expect(session.view()).toMatchObject({ state: { state: "Approval" }, dialog: { kind: "approval", title: "Write a file" } });
  });

  test("the postToolUse after the approval left the screen without a key the daemon saw is work 3 s later, as before", async () => {
    const { session, hooksFile } = await sessionShowing("shell-120", "permission_prompt");
    await redraw(session, [" $ Shell Write a file", "   touch /src/app-outside/x.txt"]);
    appendFileSync(hooksFile, `${JSON.stringify({ event: "postToolUse", receivedAt: 0, payload: { toolName: "bash" }, omitted: [] })}\n`);
    session.tick();
    expect(session.view()?.state).toMatchObject({ state: "Approval" });

    setSystemTime(new Date(Date.now() + 3000));
    session.tick();

    expect(session.view()).toMatchObject({ state: { state: "Working", reason: "hook postToolUse" }, dialog: null });
  });

  test("the same command asked twice at once gets another id after the first answer, so a second click on the first types nothing", async () => {
    const { session, written, notify } = await sessionShowing("shell-120", "permission_prompt");
    notify("permission_prompt");
    const first = session.view()?.dialog?.id ?? "";
    session.answerDialog(first, "1");
    await redraw(session, [" $ Shell Write a file"]);
    session.tick();
    await redraw(session, screen("shell-120"));

    expect(session.view()?.dialog?.id).not.toBe(first);
    expect(dialogError(() => session.answerDialog(first, "1"))).toBe("dialog_changed");
    expect(written).toEqual(["1"]);
  });

  test("a digit the approval does not offer answers nothing, so the session still waits for both", async () => {
    const { session, notify } = await sessionShowing("shell-120", "permission_prompt");
    notify("permission_prompt");
    const dialog = session.view()?.dialog;

    session.input("9");
    expect(session.view()).toMatchObject({ state: { state: "Approval" }, dialog: { id: dialog?.id } });
    session.answerDialog(dialog?.id ?? "", "1");

    expect(session.view()?.state).toMatchObject({ state: "Approval" });
  });

  test("a cut approval waiting after an early answer, whose request came at once with the answered one's, gets a plain heading", async () => {
    const terminal = { cols: 100, rows: 14 };
    const { session, hooksFile } = await sessionShowing("mcp-cut-14", "agent_idle", undefined, terminal);
    appendFileSync(hooksFile, `${JSON.stringify({ event: "userPromptSubmitted", receivedAt: 0, payload: {}, omitted: [] })}\n`);
    session.tick();

    // The first approval, drawn before its hook, is answered; Copilot CLI draws the second.
    session.input("1");
    await redraw(
      session,
      screen("mcp-cut-14").map((line) => line.replace("│ │ }", "│ │ ]")),
    );
    // Both requests come now, the second one's first: its hook takes the early answer, the first one's waits.
    const request = (message: string) => ({
      event: "notification",
      receivedAt: 0,
      payload: { notification_type: "permission_prompt", message },
      omitted: [],
    });
    const hooks = [request("Use MCP tool: trackwall/call_endpoint"), request("Use MCP tool: trackwall/verify_task")];
    appendFileSync(hooksFile, `${hooks.map((h) => JSON.stringify(h)).join("\n")}\n`);
    session.tick();

    expect(session.view()).toMatchObject({ state: { state: "Approval" }, dialog: { kind: "approval", title: "Approval request" } });
  });

  test("two approvals answered before their hooks came are both answered when the hooks come (ADR-71)", async () => {
    const { session, hooksFile, typedText, written } = await sessionShowing("shell-120", "agent_idle");
    appendFileSync(hooksFile, `${JSON.stringify({ event: "userPromptSubmitted", receivedAt: 0, payload: {}, omitted: [] })}\n`);
    session.tick();

    session.input("1");
    await redraw(session, screen("create-120"));
    session.input("1");
    const request = { event: "notification", receivedAt: 0, payload: { notification_type: "permission_prompt" }, omitted: [] };
    appendFileSync(hooksFile, `${JSON.stringify(request)}\n${JSON.stringify(request)}\n`);
    session.tick();

    expect(session.view()?.state).toMatchObject({ state: "Working", source: "keyboard" });
    expect(typedText.count).toBe(0);
    expect(written).toEqual(["1", "1"]);
  });
});

describe("the daemon's prompt and a dialog on the screen (ADR-62, ADR-68)", () => {
  test("is not typed while the screen shows the agent's question, although the hooks put the session in its input box", async () => {
    const { session, written, hooksFile } = await sessionShowing("question-120", "elicitation_dialog", () => "read the message");
    // An end of the turn whose hook came while the question is still open: the hooks say input box, the screen the question.
    appendFileSync(hooksFile, `${JSON.stringify({ event: "agentStop", receivedAt: 0, payload: {}, omitted: [] })}\n`);
    session.tick();
    expect(session.view()?.dialog).toMatchObject({ kind: "question" });

    expect(session.askToRead()).toBe("queued");

    expect(written).toEqual([]);
  });

  test("an answer typed into the agent's question is not text the user left in the input box", async () => {
    const { session, written, typedText } = await sessionShowing("question-120", "elicitation_dialog", () => "read the message");

    session.input("PostgreSQL");

    expect(typedText.count).toBe(0);
    expect(written).toEqual(["PostgreSQL"]);
  });
});

describe("Always allow in a task's approval (ADR-249)", () => {
  const WIDE = { cols: 120, rows: 30 };
  const inTask = (alwaysAllowed: readonly string[] = []) => ({ task: "t1", alwaysAllowed: () => alwaysAllowed });

  test("a task's command approval offers the command Copilot CLI would not ask about again as a shell pattern", async () => {
    const { session } = await sessionShowing("shell-120", "permission_prompt", undefined, WIDE, inTask());

    expect(session.view()?.dialog).toMatchObject({ kind: "approval", alwaysAllow: "shell(touch)" });
  });

  test("a task's MCP tool approval offers the server's tool, and a file change offers nothing", async () => {
    const mcp = await sessionShowing("mcp-45", "permission_prompt", undefined, { cols: 100, rows: 45 }, inTask());
    const create = await sessionShowing("create-120", "permission_prompt", undefined, WIDE, inTask());

    expect(mcp.session.view()?.dialog).toMatchObject({ kind: "approval", alwaysAllow: "trackwall(verify_task)" });
    expect(create.session.view()?.dialog).toMatchObject({
      kind: "approval",
      question: "Do you want to create /src/app-outside/notes-with-a-rather-long-name-for-wrapping.txt?",
    });
    expect(create.session.view()?.dialog).not.toHaveProperty("alwaysAllow");
  });

  test("a session in the repo root offers nothing: its folder is the repo itself, not a worktree you review", async () => {
    const { session } = await sessionShowing("shell-120", "permission_prompt");

    expect(session.view()?.dialog).toMatchObject({ kind: "approval", question: "Do you want to run this command?" });
    expect(session.view()?.dialog).not.toHaveProperty("alwaysAllow");
  });

  test("a running task answers Yes itself to an approval of a tool already always allowed in its repo", async () => {
    const { session, written } = await sessionShowing("shell-120", "permission_prompt", undefined, WIDE, inTask(["shell(touch)"]));
    // The session's next read cycle.
    session.tick();

    expect(written).toEqual(["1"]);
    expect(session.view()).toMatchObject({ state: { state: "Working", source: "keyboard" }, dialog: null });
  });

  test("a tool always allowed in the repo is not answered in a session outside a task, nor another tool in a task", async () => {
    const root = await sessionShowing("shell-120", "permission_prompt", undefined, WIDE, {
      task: null,
      alwaysAllowed: () => ["shell(touch)"],
    });
    const other = await sessionShowing("shell-120", "permission_prompt", undefined, WIDE, inTask(["shell(npm test)"]));
    root.session.tick();
    other.session.tick();

    expect(root.written).toEqual([]);
    expect(other.written).toEqual([]);
    expect(other.session.view()?.state).toMatchObject({ state: "Approval" });
  });
});
