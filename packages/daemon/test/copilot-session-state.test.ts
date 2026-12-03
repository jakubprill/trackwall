import { describe, expect, test } from "bun:test";
import type { CopilotHookRecord } from "../src/modules/agents/copilot-hook-record.ts";
import { CopilotSessionState } from "../src/modules/agents/copilot-session-state.ts";

const approvalRequest: CopilotHookRecord = {
  event: "notification",
  receivedAt: 0,
  payload: { notification_type: "permission_prompt" },
  omitted: [],
};
const postToolUse: CopilotHookRecord = { event: "postToolUse", receivedAt: 0, payload: { toolName: "bash" }, omitted: [] };
const promptSubmitted: CopilotHookRecord = { event: "userPromptSubmitted", receivedAt: 0, payload: {}, omitted: [] };

/** A session in the middle of a turn, at the time `clock.now`. */
function sessionInTurn(clock = { now: 0 }): CopilotSessionState {
  const session = new CopilotSessionState({ now: () => clock.now, staleAfterMs: 60_000, promptOnStart: false, program: null });
  session.hook(promptSubmitted);
  return session;
}

const states = (changes: readonly { state: string; reason: string }[]) => changes.map((c) => `${c.state} ${c.reason}`);

describe("approvals of tools the agent called at once (ADR-66)", () => {
  test("an answer to the first of two approval requests keeps the session waiting, and the answer to the second starts work", () => {
    const session = sessionInTurn();
    session.hook(approvalRequest);
    session.hook(approvalRequest);

    expect(session.key("choice")).toEqual([]);
    expect(states(session.key("choice"))).toEqual(["Working key choice"]);
  });

  test("the postToolUse of another tool keeps the session waiting while the screen shows the approval", () => {
    const clock = { now: 0 };
    const session = sessionInTurn(clock);
    session.hook(approvalRequest);

    expect(session.hook(postToolUse)).toEqual([]);
    session.approvalOnScreen();
    clock.now = 10_000;

    expect(session.tick()).toBeUndefined();
    expect(states(session.key("choice"))).toEqual(["Working key choice"]);
  });

  test("a postToolUse whose approval the screen does not show within 3 s is work, as when the answer was not seen", () => {
    const clock = { now: 0 };
    const session = sessionInTurn(clock);
    session.hook(approvalRequest);
    expect(session.hook(postToolUse)).toEqual([]);

    clock.now = 2999;
    expect(session.tick()).toBeUndefined();
    clock.now = 3000;
    expect(session.tick()).toMatchObject({ state: "Working", reason: "hook postToolUse" });
  });

  test("the postToolUse of the first approved of two keeps waiting while the second dialog is drawn", () => {
    const clock = { now: 0 };
    const session = sessionInTurn(clock);
    session.hook(approvalRequest);
    session.hook(approvalRequest);
    session.key("choice");

    expect(session.hook(postToolUse)).toEqual([]);
    clock.now = 500;
    session.approvalOnScreen();
    clock.now = 10_000;

    expect(session.tick()).toBeUndefined();
    expect(states(session.key("choice"))).toEqual(["Working key choice"]);
  });

  test("an approval guessed from a notification's text ends with the next postToolUse at once, as before", () => {
    const session = sessionInTurn();
    session.hook({ event: "notification", receivedAt: 0, payload: { message: "Allow bash to run the tests?" }, omitted: [] });

    expect(states(session.hook(postToolUse))).toEqual(["Working hook postToolUse"]);
  });

  test("Esc at the first of two approval requests ends the turn, and a later request needs only one answer", () => {
    const session = sessionInTurn();
    session.hook(approvalRequest);
    session.hook(approvalRequest);
    expect(states(session.key("escape"))).toEqual(["Input key escape"]);

    session.hook(promptSubmitted);
    session.hook(approvalRequest);

    expect(states(session.key("choice"))).toEqual(["Working key choice"]);
  });

  test("a refusal of the first of two approval requests that cancels the turn ends waiting, although no hook comes", () => {
    const session = sessionInTurn();
    session.hook(approvalRequest);
    session.hook(approvalRequest);
    expect(session.key("enter")).toEqual([]);

    expect(states(session.output("● Operation cancelled by user\r\n"))).toEqual(["Input screen operation cancelled"]);
  });
});

describe("a failed model call from the conversation's event log (ADR-243)", () => {
  const sessionStart: CopilotHookRecord = { event: "sessionStart", receivedAt: 0, payload: {}, omitted: [] };
  const errorOccurred: CopilotHookRecord = { event: "errorOccurred", receivedAt: 0, payload: {}, omitted: [] };

  test("ends the Working of a starting prompt after which Copilot CLI sends no hook", () => {
    const session = new CopilotSessionState({ now: () => 0, staleAfterMs: 60_000, promptOnStart: true, program: null });
    expect(states(session.hook(sessionStart))).toEqual(["Working hook sessionStart with a prompt"]);

    expect(states(session.modelCallFailed())).toEqual(["Error log session.error (model call failed)"]);
  });

  test("leaves the error hook its say, and the next prompt's hook starts work again", () => {
    const session = sessionInTurn();
    session.hook(errorOccurred);

    expect(session.modelCallFailed()).toEqual([]);
    expect(states(session.hook(promptSubmitted))).toEqual(["Working hook userPromptSubmitted"]);
  });
});

describe("the main agent waiting for its background agents (ADR-254)", () => {
  const agentStop: CopilotHookRecord = { event: "agentStop", receivedAt: 0, payload: { stopReason: "end_turn" }, omitted: [] };
  /** OSC 9;4;0: Copilot CLI removes the progress bar at the end of its main agent's turn. */
  const progressRemoved = "\u001b]9;4;0;0\u0007";

  test("an agentStop while background agents run keeps the session working, also when the progress bar goes", () => {
    const session = sessionInTurn();

    expect(session.hook(agentStop, true)).toEqual([]);
    expect(session.output(progressRemoved)).toEqual([]);
  });

  test("the agentStop of a turn after which no background agent runs is the end of the turn", () => {
    const session = sessionInTurn();

    expect(states(session.hook(agentStop, false))).toEqual(["Input hook agentStop"]);
  });

  test("Ctrl+C stops the background agents, and the session waits for you", () => {
    const session = sessionInTurn();
    session.hook(agentStop, true);

    expect(states(session.key("interrupt"))).toEqual(["Input key interrupt"]);
  });
});

describe("the window title (§4.4)", () => {
  const titleOsc = (text: string) => `\x1b]0;${text}\x07`;

  test("a title Copilot CLI made from a prompt of several lines, which it glues together, shows the prompt's lines apart", () => {
    const session = new CopilotSessionState({ now: () => 0, staleAfterMs: 60_000, promptOnStart: true, program: null });
    session.promptSubmitted("## Goal\nMR !5171 (branch `origin/fix`)\n\n- keep the tests");
    session.output(titleOsc("## GoalMR !5171 (branch `origin/fix`)- keep the tests - GitHub Copilot"));

    expect(session.windowTitle).toBe("Goal · MR !5171 (branch origin/fix) · keep the tests - GitHub Copilot");
  });

  test("the title can come before the prompt's hook", () => {
    const session = new CopilotSessionState({ now: () => 0, staleAfterMs: 60_000, promptOnStart: false, program: null });
    session.output(titleOsc("## GoalMR !5171 - GitHub Copilot"));
    session.promptSubmitted("## Goal\nMR !5171");

    expect(session.windowTitle).toBe("Goal · MR !5171 - GitHub Copilot");
  });

  test("a title that is not made from the first prompt stays as Copilot CLI set it", () => {
    const session = new CopilotSessionState({ now: () => 0, staleAfterMs: 60_000, promptOnStart: false, program: null });
    session.promptSubmitted("## Goal\nMR !5171");
    session.promptSubmitted("## Other\nwork");
    session.output(titleOsc("Fixing the ## login - GitHub Copilot"));

    expect(session.windowTitle).toBe("Fixing the ## login - GitHub Copilot");
  });
});
