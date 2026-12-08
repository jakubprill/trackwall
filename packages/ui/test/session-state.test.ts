import { describe, expect, test } from "bun:test";
import type { Session, SessionList } from "@trackwall/protocol";
import {
  entryId,
  nextWaiting,
  nextWaitingShortcut,
  nextWaitingTarget,
  type SessionEntry,
  SUPERVISOR_TARGET,
  type WaitingTarget,
} from "../src/lib/session-entries.ts";
import {
  agentsInTurn,
  closeCutsOffTurn,
  inTurn,
  repoSessionRepo,
  sessionPlace,
  sessionStateLabel,
  taskStateLabel,
  waitingInTab,
} from "../src/lib/session-state.ts";

const running = { kind: "running", runId: "r", startedAt: "2026-10-23T10:00:00Z", pid: 10 } as const;

/** The daemon computes `needsAttention`; here it is given directly, as it comes in the session list. */
function session(id: string, state: Session["state"], run: Session["run"] = running, needsAttention = false): Session {
  return {
    id,
    repo: `repo-${id}`,
    supervisor: false,
    startedAt: "2026-10-23T10:00:00Z",
    run,
    state,
    windowTitle: null,
    needsAttention,
    waitingSince: null,
    stuck: null,
    task: null,
    dialog: null,
    environment: { variables: [], secrets: [], agentSecrets: [], profile: null, problem: null },
    view: "terminal",
    readRequest: null,
    copyRequest: null,
    handoffDraft: null,
    usage: null,
    model: null,
    modelInUse: null,
    modelError: null,
    tokenBudget: null,
    checkpoint: null,
  };
}

function waiting(id: string, state: Session["state"]): Session {
  return session(id, state, running, true);
}

function change(state: NonNullable<Session["state"]>["state"], confidence: NonNullable<Session["state"]>["confidence"] = "high") {
  return { state, source: "hook", confidence, at: "2026-10-23T10:01:00Z", reason: "hook" } as const;
}

function exited(exitCode: number | null, stoppedByUser = false): Session["run"] {
  return { kind: "exited", runId: "r", startedAt: "", endedAt: "", exitCode, signal: null, stoppedByUser, lastLines: [] };
}

describe("session state in one line", () => {
  test("a session waiting for you needs you, in a warning tone; a working one is ok (ADR-261)", () => {
    expect(sessionStateLabel(waiting("a", change("Input")))).toEqual({ tone: "warning", label: "Needs you: answer" });
    expect(sessionStateLabel(waiting("a", change("Approval")))).toEqual({ tone: "warning", label: "Needs you: approval" });
    expect(sessionStateLabel(session("a", change("Working")))).toEqual({ tone: "ok", label: "Working" });
  });

  test("a working session that may be stuck has a warning instead of working (ADR-151)", () => {
    const stuck = { ...session("a", change("Working")), stuck: { lastStepAt: "2026-10-23T10:00:00.000Z" } };

    expect(sessionStateLabel(stuck)).toEqual({ tone: "warning", label: "May be stuck" });
  });

  test("Input the user has already seen is shown as idle, without a warning", () => {
    expect(sessionStateLabel(session("a", change("Input")))).toEqual({ label: "Idle" });
    expect(sessionStateLabel(session("a", change("Input", "medium")))).toEqual({ label: "Idle", guess: true });
  });

  test("a weaker signal is a guess with the same words, not a longer label (ADR-261)", () => {
    expect(sessionStateLabel(waiting("a", change("Input", "low")))).toEqual({ tone: "warning", label: "Needs you: answer", guess: true });
    expect(sessionStateLabel(session("a", change("Working", "medium")))).toEqual({ tone: "ok", label: "Working", guess: true });
    expect(sessionStateLabel(session("a", change("Working", "high"))).guess).toBeUndefined();
  });

  test("without a signal the state is unknown; the process exit wins over the state from hooks", () => {
    expect(sessionStateLabel(session("a", null))).toEqual({ label: "State unknown" });
    expect(sessionStateLabel(session("a", change("Input"), exited(null, true)))).toEqual({ label: "Stopped" });
    expect(sessionStateLabel(session("a", change("Done"), exited(1)))).toEqual({ label: "Finished" });
    expect(sessionStateLabel(session("a", change("Input"), exited(1)))).toEqual({ tone: "error", label: "Error" });
    expect(sessionStateLabel(session("a", change("Error"), exited(0)))).toEqual({ tone: "error", label: "Error" });
  });
});

describe("where a session works", () => {
  test("a repo, or for a session in the projects folder the supervisor or a free session (ADR-100)", () => {
    expect(sessionPlace({ repo: "shop", supervisor: false })).toBe("shop");
    expect(sessionPlace({ repo: null, supervisor: true })).toBe("Supervisor");
    expect(sessionPlace({ repo: null, supervisor: false })).toBe("Free session");
  });
});

describe("closing a session", () => {
  test("asks first while the agent is working or asking for approval of a step or a plan", () => {
    expect(closeCutsOffTurn(session("a", change("Working")))).toBe(true);
    expect(closeCutsOffTurn(waiting("a", change("Approval")))).toBe(true);
    expect(closeCutsOffTurn(waiting("a", change("Plan")))).toBe(true);
  });

  test("closes at once when the agent waits for a prompt, is idle or in an unknown state", () => {
    expect(closeCutsOffTurn(waiting("a", change("Input")))).toBe(false);
    expect(closeCutsOffTurn(session("a", change("Input")))).toBe(false);
    expect(closeCutsOffTurn(session("a", change("Stale")))).toBe(false);
    expect(closeCutsOffTurn(session("a", null))).toBe(false);
  });

  test("closes at once when the session is already stopping or has ended", () => {
    expect(closeCutsOffTurn(session("a", change("Working"), { kind: "stopping", runId: "r", startedAt: "", pid: 10 }))).toBe(false);
    expect(closeCutsOffTurn(session("a", change("Working"), exited(1)))).toBe(false);
  });
});

describe("a turn the conversation view's Stop the turn ends", () => {
  test("is under way while the agent works or asks for approval of a step or a plan", () => {
    expect(inTurn(session("a", change("Working")))).toBe(true);
    expect(inTurn(waiting("a", change("Approval")))).toBe(true);
    expect(inTurn(waiting("a", change("Plan")))).toBe(true);
  });

  test("is not while the agent waits for a prompt, or once the session stops", () => {
    expect(inTurn(waiting("a", change("Input")))).toBe(false);
    expect(inTurn(session("a", change("Working"), { kind: "stopping", runId: "r", startedAt: "", pid: 10 }))).toBe(false);
  });
});

describe("agents in the middle of a turn, which an update waits for (ADR-97)", () => {
  test("counts the running agents that work or ask for approval, not those waiting for a prompt or ended", () => {
    const sessions = [
      session("a", change("Working")),
      waiting("b", change("Approval")),
      waiting("c", change("Input")),
      session("d", null),
      session("e", change("Working"), exited(0)),
    ];

    expect(agentsInTurn(sessions)).toBe(2);
    expect(agentsInTurn([])).toBe(0);
  });
});

/** Session entries of the list, in this order. */
const entries = (...sessions: Session[]): SessionEntry[] => sessions.map((session) => ({ kind: "session", session }));

const proposals: SessionEntry = {
  kind: "proposals",
  proposer: null,
  proposals: [
    {
      id: "p1",
      kind: "task",
      repo: "billing",
      title: "Add refunds",
      prompt: "add refunds",
      proposedBy: { session: null, supervisor: false, task: null },
      model: null,
      approvals: "ask",
      item: null,
      parts: null,
      fromImpact: false,
      createdAt: "",
    },
  ],
};

describe("jump to a waiting session", () => {
  const list = entries(
    session("a", change("Working")),
    waiting("b", change("Input")),
    waiting("c", change("Approval")),
    session("d", change("Working")),
  );
  const at = (id: string) => list.find((e) => entryId(e) === id);

  test("the next waiting one after the current one, round and round", () => {
    expect(entryIdOf(nextWaiting(list, at("a")))).toBe("b");
    expect(entryIdOf(nextWaiting(list, at("b")))).toBe("c");
    expect(entryIdOf(nextWaiting(list, at("c")))).toBe("b");
    expect(entryIdOf(nextWaiting(list, undefined))).toBe("b");
  });

  test("only sessions waiting for you count", () => {
    expect(nextWaiting(entries(session("a", change("Input"), exited(0))), undefined)).toBeUndefined();
  });

  test("task proposals wait for you too, in list order", () => {
    const withProposals = [proposals, ...list];
    expect(entryIdOf(nextWaiting(withProposals, undefined))).toBe("proposals:outside");
    expect(entryIdOf(nextWaiting(withProposals, at("c")))).toBe("proposals:outside");
  });
});

describe("Alt+J", () => {
  test("opens the next waiting entry after the selected one", () => {
    const list = entries(waiting("a", change("Input")), session("b", change("Working")), waiting("c", change("Approval")));
    expect(entryIdOf(nextWaitingShortcut(list, list[0], true, false).open)).toBe("c");
    expect(entryIdOf(nextWaitingShortcut(list, undefined, false, false).open)).toBe("a");
  });

  test("opens task proposals, also outside Sessions", () => {
    expect(nextWaitingShortcut([proposals], undefined, false, false)).toEqual({ open: proposals, taken: true });
  });

  test("in Sessions takes the key also when nothing is waiting, elsewhere leaves it for a text field", () => {
    const list = entries(session("b", change("Working")));
    expect(nextWaitingShortcut(list, list[0], true, false)).toEqual({ open: undefined, taken: true });
    expect(nextWaitingShortcut(list, undefined, false, false)).toEqual({ open: undefined, taken: false });
  });

  test("goes to the supervisor once no entry of the list waits, also outside Sessions", () => {
    const list = entries(waiting("a", change("Input")), session("b", change("Working")));
    expect(entryIdOf(nextWaitingTarget(list, undefined, true))).toBe("a");
    expect(nextWaitingTarget(list.slice(1), undefined, true)).toEqual(SUPERVISOR_TARGET);
    expect(nextWaitingShortcut(list.slice(1), undefined, false, true)).toEqual({ open: SUPERVISOR_TARGET, taken: true });
    expect(nextWaitingTarget(list.slice(1), undefined, false)).toBeUndefined();
  });
});

function entryIdOf(entry: WaitingTarget | undefined): string | undefined {
  return entry && entry.kind !== "supervisor" ? entryId(entry) : entry?.kind;
}

test("a browser tab's title counts sessions waiting for you, the supervisor among them, and every task proposal", () => {
  const supervisor = { ...waiting("s", change("Input")), repo: null, supervisor: true };
  const list = {
    sessions: [waiting("a", change("Approval")), session("b", change("Working")), supervisor],
    tasks: [],
    proposals: [{ id: "p1" }, { id: "p2" }],
    messages: [],
    lastSupervisor: null,
    sessionProfile: { name: null },
  } as unknown as SessionList;
  expect(waitingInTab(list)).toBe(4);
  expect(waitingInTab(undefined)).toBe(0);
});

describe("a task's state (ADR-253)", () => {
  const pause = { at: "2026-11-13T18:00:00Z", service: null };

  test("a paused task reads paused, not stopped, although its session was stopped by the pause", () => {
    expect(
      taskStateLabel({ paused: pause, inReview: false, readyToClose: false }, session("a", change("Working"), exited(null, true))),
    ).toEqual({
      label: "Paused",
    });
  });

  test("a paused task reads paused also without a session, as after a daemon restart", () => {
    expect(taskStateLabel({ paused: pause, inReview: false, readyToClose: false }, undefined)).toEqual({ label: "Paused" });
  });

  test("a task that is not paused reads its session's state, or no session", () => {
    expect(taskStateLabel({ paused: null, inReview: false, readyToClose: false }, session("a", change("Working")))).toEqual({
      tone: "ok",
      label: "Working",
    });
    expect(taskStateLabel({ paused: null, inReview: false, readyToClose: false }, session("a", null, exited(null, true)))).toEqual({
      label: "Stopped",
    });
    expect(taskStateLabel({ paused: null, inReview: false, readyToClose: false }, undefined)).toEqual({ label: "No session" });
  });
  test("a task handed over for review reads Ready for review while its agent is idle, ended or gone (ADR-261)", () => {
    const handedOver = { paused: null, inReview: true, readyToClose: false };
    const ready = { tone: "review", label: "Ready for review" } as const;
    expect(taskStateLabel(handedOver, session("a", change("Input")))).toEqual(ready);
    expect(taskStateLabel(handedOver, session("a", change("Done"), exited(0)))).toEqual(ready);
    expect(taskStateLabel(handedOver, session("a", change("Input"), exited(null, true)))).toEqual(ready);
    expect(taskStateLabel(handedOver, undefined)).toEqual(ready);
  });

  test("a task handed over for review that works again, needs you or failed says that instead (ADR-261)", () => {
    const handedOver = { paused: null, inReview: true, readyToClose: false };
    expect(taskStateLabel(handedOver, session("a", change("Working", "low")))).toEqual({ tone: "ok", label: "Working", guess: true });
    expect(taskStateLabel(handedOver, waiting("a", change("Approval")))).toEqual({ tone: "warning", label: "Needs you: approval" });
    expect(taskStateLabel(handedOver, session("a", change("Error"), exited(1)))).toEqual({ tone: "error", label: "Error" });
  });

  test("a task whose agent said its work is over reads Ready to close while it is idle, ended or gone, and its session's state once it works again (ADR-282)", () => {
    const over = { paused: null, inReview: true, readyToClose: true };
    const toClose = { tone: "review", label: "Ready to close" } as const;
    expect(taskStateLabel(over, session("a", change("Input")))).toEqual(toClose);
    expect(taskStateLabel(over, session("a", change("Input"), exited(null, true)))).toEqual(toClose);
    expect(taskStateLabel(over, undefined)).toEqual(toClose);
    expect(taskStateLabel(over, session("a", change("Working")))).toEqual({ tone: "ok", label: "Working" });
    expect(taskStateLabel({ ...over, paused: pause }, undefined)).toEqual({ label: "Paused" });
  });

  test("a paused task reads Paused even when it was handed over for review", () => {
    expect(taskStateLabel({ paused: pause, inReview: true, readyToClose: false }, undefined)).toEqual({ label: "Paused" });
  });
});

describe("the repo of a repo session, which its VS Code button opens", () => {
  test("a session in a repo's root without its own worktree works in that repo", () => {
    expect(repoSessionRepo({ repo: "shop", task: null })).toBe("shop");
  });

  test("a task's session has none, because the task's own button opens its worktree", () => {
    expect(repoSessionRepo({ repo: "shop", task: "task-1" })).toBeNull();
  });

  test("the supervisor and a free session in the projects folder have none", () => {
    expect(repoSessionRepo({ repo: null, task: null })).toBeNull();
  });
});
