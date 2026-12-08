import { describe, expect, setSystemTime, test } from "bun:test";
import type { ProposedBy, Session, Task, TaskState, Verification } from "@trackwall/protocol";
import { DomainError } from "../src/infra/errors.ts";
import { proposedByOf, proposerExists, proposerKeyOf } from "../src/modules/agents/proposer.ts";
import { readRequestPrompt } from "../src/modules/agents/read-request-prompt.ts";
import { type CoordinatedSession, StoredCoordination, TaskCoordination } from "../src/modules/agents/task-coordination.ts";
import { TaskMessages } from "../src/modules/agents/task-messages.ts";
import { TaskUpdates } from "../src/modules/agents/task-updates.ts";

const MAIN = "11111111-1111-4111-8111-111111111111";
const SUPERVISOR = "22222222-2222-4222-8222-222222222222";
const NEW_SUPERVISOR = "33333333-3333-4333-8333-333333333333";
const TASK_SESSION = "44444444-4444-4444-8444-444444444444";
/** The session of task `by-main` after the user resumed it: the same task, a new session id. */
const RESUMED_TASK_SESSION = "66666666-6666-4666-8666-666666666666";
const BY_MAIN: ProposedBy = { session: MAIN, supervisor: false, task: null };
const BY_SUPERVISOR: ProposedBy = { session: SUPERVISOR, supervisor: true, task: null };
const BY_TASK_SESSION: ProposedBy = { session: TASK_SESSION, supervisor: false, task: "by-main" };

function task(id: string, proposedBy: ProposedBy | null): Task {
  return {
    id,
    repo: "shop",
    prompt: "fix login",
    branch: `trackwall/fix-login-${id}`,
    baseBranch: "main",
    base: "a".repeat(40),
    worktree: `/state/worktrees/shop/${id}`,
    createdAt: "2026-10-25T12:00:00.000Z",
    title: "Fix login",
    proposedBy,
    model: null,
    approvals: "ask",
    plan: null,
    javaNavigation: false,
    sandbox: false,
    item: null,
    view: "terminal",
    summary: null,
    inReview: false,
    readyToClose: false,
    port: 41000,
    included: { files: [], problems: [] },
    change: null,
    retryOf: null,
    paused: null,
  };
}

function view(id: string, taskId: string | null, state: TaskState | null, run: Session["run"] = RUNNING): Session {
  return {
    id,
    repo: taskId === null && id !== MAIN ? null : "shop",
    supervisor: taskId === null && id !== MAIN,
    startedAt: "2026-10-25T12:00:00.000Z",
    run,
    state: state && { state, source: "hook", confidence: "high", reason: "hook", at: "2026-10-25T12:00:00.000Z" },
    windowTitle: null,
    needsAttention: false,
    waitingSince: null,
    stuck: null,
    task: taskId,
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

const RUNNING: Session["run"] = { kind: "running", runId: "r1", startedAt: "2026-10-25T12:00:00.000Z", pid: 1 };

/**
 * Coordination on fakes of the rest of `agents`: tasks `by-main` (proposed by the main session), `by-supervisor` (by an
 * earlier supervisor), `by-user` (typed in the UI) and `by-task` (by the first session of `by-main`); sessions MAIN,
 * SUPERVISOR and the task session of `by-main`, whose resumed session RESUMED_TASK_SESSION is listed but not running.
 * Every `askToRead` is recorded by session.
 */
function setup() {
  const tasks = new Map([
    ["by-main", task("by-main", BY_MAIN)],
    ["by-supervisor", task("by-supervisor", BY_SUPERVISOR)],
    ["by-user", task("by-user", null)],
    ["by-outside", task("by-outside", { session: null, supervisor: false, task: null })],
    ["by-task", task("by-task", BY_TASK_SESSION)],
  ]);
  const sessions = new Map([
    [MAIN, view(MAIN, null, "Input")],
    [SUPERVISOR, view(SUPERVISOR, null, "Input")],
    [NEW_SUPERVISOR, view(NEW_SUPERVISOR, null, "Input")],
    [TASK_SESSION, view(TASK_SESSION, "by-main", "Working")],
    [RESUMED_TASK_SESSION, view(RESUMED_TASK_SESSION, "by-main", "Input")],
  ]);
  const asked: string[] = [];
  const running = new Set([MAIN, TASK_SESSION, SUPERVISOR]);
  const live = (id: string): CoordinatedSession => ({
    id,
    askToRead: () => {
      asked.push(id);
      return "queued";
    },
  });
  const coordination = new TaskCoordination({
    task: (id) => {
      const found = tasks.get(id);
      if (!found) throw new DomainError("not_found", `no task ${id}`);
      return found;
    },
    findTask: (id) => tasks.get(id),
    proposedBy: (id) => {
      const found = sessions.get(id);
      if (!found) throw new DomainError("not_found", `no session ${id}`);
      return proposedByOf(found);
    },
    proposerKey: (id) => {
      const found = sessions.get(id);
      if (!found) throw new DomainError("not_found", `no session ${id}`);
      return proposerKeyOf(found);
    },
    runningOfTask: (id) => (id === "by-main" && running.has(TASK_SESSION) ? live(TASK_SESSION) : undefined),
    runningProposer: (key) => [...sessions.values()].filter((s) => running.has(s.id) && proposerKeyOf(s) === key).map((s) => live(s.id))[0],
    hasProposer: (key) => proposerExists(key, { hasTask: (id) => tasks.has(id), hasSession: (id) => sessions.has(id) }),
    changed: () => {},
    log: () => {},
  });
  return { coordination, tasks, asked, running };
}

describe("messages to a task's session", () => {
  test("the proposer's message is queued for the task's session, which is asked to read it, and it is read once", () => {
    const { coordination, asked } = setup();

    const sent = coordination.send(MAIN, "by-main", "Also keep the old endpoint.");

    expect(sent).toMatchObject({
      delivery: "queued",
      message: { task: "by-main", from: BY_MAIN, text: "Also keep the old endpoint.", readAt: null },
    });
    expect(asked).toEqual([TASK_SESSION]);
    expect(coordination.unread({ id: TASK_SESSION, supervisor: false, task: "by-main" }).messages).toBe(1);
    expect(coordination.takeMessages("by-main").map((m) => m.text)).toEqual(["Also keep the old endpoint."]);
    expect(coordination.takeMessages("by-main")).toEqual([]);
    expect(coordination.messages()).toEqual([expect.objectContaining({ text: "Also keep the old endpoint.", readAt: expect.any(String) })]);
  });

  test("a task without a running session gets the message when the user resumes it", () => {
    const { coordination, running } = setup();
    running.delete(TASK_SESSION);

    expect(coordination.send(MAIN, "by-main", "Rebase first.").delivery).toBe("on_resume");
  });

  test("only the proposer sends: another session, an agent outside Trackwall and anyone writing to a task the user started are refused", () => {
    const { coordination } = setup();

    expect(() => coordination.send(SUPERVISOR, "by-main", "Hi")).toThrow("task by-main was proposed by another session");
    expect(() => coordination.send(null, "by-main", "Hi")).toThrow("an agent outside Trackwall sends no messages");
    expect(() => coordination.send(null, "by-outside", "Hi")).toThrow("an agent outside Trackwall sends no messages");
    expect(() => coordination.send(MAIN, "by-user", "Hi")).toThrow("the user started task by-user");
    expect(() => coordination.send(MAIN, "missing", "Hi")).toThrow("no task missing");
  });

  test("the supervisor's work takes messages from whichever supervisor runs now", () => {
    const { coordination } = setup();

    expect(coordination.send(NEW_SUPERVISOR, "by-supervisor", "Use the new DTO.").message.from).toEqual({
      session: NEW_SUPERVISOR,
      supervisor: true,
      task: null,
    });
    expect(() => coordination.send(MAIN, "by-supervisor", "Hi")).toThrow("proposed by another session");
  });

  test("a task's work takes messages from whichever session of that task runs now, and from no other session (ADR-140)", () => {
    const { coordination } = setup();

    expect(coordination.send(RESUMED_TASK_SESSION, "by-task", "Keep the package names.").message.from).toEqual({
      session: RESUMED_TASK_SESSION,
      supervisor: false,
      task: "by-main",
    });
    expect(() => coordination.send(MAIN, "by-task", "Hi")).toThrow("task by-task was proposed by another session");
    expect(() => coordination.send(SUPERVISOR, "by-task", "Hi")).toThrow("task by-task was proposed by another session");
  });

  test("after five messages without the user the sixth is refused, until the user types into the sender's session", () => {
    const { coordination } = setup();
    for (let i = 1; i <= 5; i++) coordination.send(MAIN, "by-main", `Step ${i}`);

    expect(() => coordination.send(MAIN, "by-main", "Step 6")).toThrow(
      "5 messages went to task by-main since the user last took part; ask the user before you send more",
    );
    try {
      tenMillisecondsLater();
      coordination.userTyped({ id: MAIN, task: null });
      tenMillisecondsLater();
      expect(coordination.send(MAIN, "by-main", "Step 6").message.text).toBe("Step 6");
    } finally {
      setSystemTime();
    }
  });

  test("typing into the task's session or a review of the task also counts as the user taking part", () => {
    const { coordination } = setup();
    const fill = () => {
      for (let i = 0; i < 5; i++) coordination.send(MAIN, "by-main", "More");
      coordination.takeMessages("by-main");
    };
    try {
      fill();
      tenMillisecondsLater();
      coordination.userTyped({ id: TASK_SESSION, task: "by-main" });
      // The task's session closed and resumed in a new one: the user still took part in the task.
      coordination.sessionClosed({ id: TASK_SESSION, supervisor: false, task: "by-main" });
      tenMillisecondsLater();
      fill();
      tenMillisecondsLater();
      coordination.reviewed("by-main");
      tenMillisecondsLater();
      expect(coordination.send(MAIN, "by-main", "Last").message.text).toBe("Last");
    } finally {
      setSystemTime();
    }
  });

  test("an ended task takes its messages with it", () => {
    const { coordination } = setup();
    coordination.send(MAIN, "by-main", "Hi");

    coordination.taskEnded("by-main");

    expect(coordination.messages()).toEqual([]);
    expect(coordination.unread({ id: TASK_SESSION, supervisor: false, task: "by-main" }).messages).toBe(0);
  });
});

describe("updates on delegated work", () => {
  test("a turn the agent worked on ends, the proposer is asked to read it, and the updates are read once", () => {
    const { coordination, asked } = setup();
    coordination.sessionEvent({ id: TASK_SESSION, task: "by-main" }, { kind: "turn_ended" });

    expect(asked).toEqual([MAIN]);
    expect(coordination.unread({ id: MAIN, supervisor: false, task: null }).updates).toBe(1);
    expect(coordination.takeUpdates(MAIN)).toEqual({
      updates: [{ kind: "turn_ended", task: "by-main", session: TASK_SESSION, at: expect.any(String) }],
      dropped: 0,
    });
    expect(coordination.takeUpdates(MAIN)).toEqual({ updates: [], dropped: 0 });
  });

  test("a result, a verdict and a rejection go to the proposer; the supervisor's to the supervisor running now", async () => {
    const { coordination, tasks, asked, running } = setup();
    const reported = {
      ...task("by-main", BY_MAIN),
      summary: { text: "Fixed and tested.", checkSteps: [], reproTest: null, reportedAt: "2026-10-25T13:00:00.000Z" },
    };
    tasks.set("by-main", reported);
    running.delete(SUPERVISOR);
    running.add(NEW_SUPERVISOR);

    await coordination.resultReported(
      reported,
      TASK_SESSION,
      Promise.resolve({ commits: 2, uncommitted: 0, files: 3, filesTruncated: false }),
    );
    coordination.verificationFinished({ ...verification("by-supervisor"), state: "running" });
    coordination.verificationFinished({ ...verification("by-supervisor"), state: "failed", message: "mise task test exited with code 1" });
    coordination.proposalRejected({ id: "p1", proposedBy: BY_SUPERVISOR }, "Not now");

    expect(asked).toEqual([MAIN, NEW_SUPERVISOR, NEW_SUPERVISOR]);
    expect(coordination.takeUpdates(MAIN).updates).toEqual([
      {
        kind: "result_reported",
        task: "by-main",
        session: TASK_SESSION,
        summary: "Fixed and tested.",
        checkSteps: [],
        changes: { commits: 2, uncommitted: 0, files: 3, filesTruncated: false },
        at: "2026-10-25T13:00:00.000Z",
      },
    ]);
    expect(coordination.takeUpdates(NEW_SUPERVISOR).updates).toEqual([
      {
        kind: "verified",
        task: "by-supervisor",
        session: null,
        state: "failed",
        message: "mise task test exited with code 1",
        at: expect.any(String),
      },
      { kind: "proposal_rejected", task: "p1", session: null, reason: "Not now", at: expect.any(String) },
    ]);
  });

  test("the end of the turn in which the task reported does not wake the proposer again; its exit and later turns do", async () => {
    const { coordination, tasks, asked } = setup();
    const reported = {
      ...task("by-main", BY_MAIN),
      summary: { text: "Fixed.", checkSteps: ["Open /login: the form shows"], reproTest: null, reportedAt: "2026-10-25T13:00:00.000Z" },
    };
    tasks.set("by-main", reported);

    await coordination.resultReported(reported, TASK_SESSION, Promise.resolve(null));
    coordination.sessionEvent({ id: TASK_SESSION, task: "by-main" }, { kind: "turn_ended" });
    expect(asked).toEqual([MAIN]);
    expect(coordination.takeUpdates(MAIN).updates).toEqual([
      {
        kind: "result_reported",
        task: "by-main",
        session: TASK_SESSION,
        summary: "Fixed.",
        checkSteps: ["Open /login: the form shows"],
        changes: null,
        at: "2026-10-25T13:00:00.000Z",
      },
    ]);

    // The turn may end while git still counts the changes: that end does not wake the proposer either.
    let counted: (changes: null) => void = () => {};
    const report = coordination.resultReported(reported, TASK_SESSION, new Promise((resolve) => (counted = resolve)));
    coordination.sessionEvent({ id: TASK_SESSION, task: "by-main" }, { kind: "turn_ended" });
    counted(null);
    await report;
    expect(coordination.takeUpdates(MAIN).updates.map((update) => update.kind)).toEqual(["result_reported"]);

    // The next turn's end is news again.
    coordination.sessionEvent({ id: TASK_SESSION, task: "by-main" }, { kind: "turn_ended" });
    // A report in a turn the user drove (which gives no turn_ended) no longer counts once another turn starts.
    await coordination.resultReported(reported, TASK_SESSION, Promise.resolve(null));
    coordination.turnStarted(TASK_SESSION);
    coordination.sessionEvent({ id: TASK_SESSION, task: "by-main" }, { kind: "turn_ended" });
    // An exit after a report is news.
    await coordination.resultReported(reported, TASK_SESSION, Promise.resolve(null));
    coordination.sessionEvent({ id: TASK_SESSION, task: "by-main" }, { kind: "exited", exitCode: 0, stoppedByUser: false });
    expect(coordination.takeUpdates(MAIN).updates.map((update) => update.kind)).toEqual([
      "turn_ended",
      "result_reported",
      "turn_ended",
      "result_reported",
      "exited",
    ]);
  });

  test("a failed pipeline goes to the proposer with the jobs that failed it; a task the user started tells nobody", () => {
    const { coordination, asked } = setup();
    const mergeRequest = (failedJobs: { name: string; url: string | null; id: string | null }[]) => ({
      number: 12,
      title: "Fix login",
      url: "https://gitlab.example.com/shop/-/merge_requests/12",
      state: "open" as const,
      pipeline: { state: "failed" as const, url: "https://gitlab.example.com/shop/-/pipelines/41", commit: "b".repeat(40), failedJobs },
    });

    coordination.pipelineFailed(
      "by-main",
      mergeRequest([{ name: "unit-tests", url: "https://gitlab.example.com/shop/-/jobs/7", id: "7" }]),
    );
    coordination.pipelineFailed("by-user", mergeRequest([]));

    expect(asked).toEqual([MAIN]);
    expect(coordination.takeUpdates(MAIN).updates).toEqual([
      {
        kind: "pipeline_failed",
        task: "by-main",
        session: TASK_SESSION,
        mergeRequest: "https://gitlab.example.com/shop/-/merge_requests/12",
        pipeline: "https://gitlab.example.com/shop/-/pipelines/41",
        failedJobs: [{ name: "unit-tests", url: "https://gitlab.example.com/shop/-/jobs/7", id: "7" }],
        at: expect.any(String),
      },
    ]);
  });

  test("work nobody in Trackwall proposed gives no updates, and an agent outside Trackwall cannot read any", () => {
    const { coordination, asked } = setup();
    coordination.sessionEvent({ id: TASK_SESSION, task: "by-user" }, { kind: "turn_ended" });
    coordination.proposalRejected({ id: "p2", proposedBy: { session: null, supervisor: false, task: null } }, null);

    expect(asked).toEqual([]);
    expect(() => coordination.takeUpdates(null)).toThrow(
      "an agent outside Trackwall gets no updates; follow its tasks with wait_for_session",
    );
  });

  test("an error and the end of the process go to the proposer", () => {
    const { coordination } = setup();
    const session = { id: TASK_SESSION, task: "by-main" };

    coordination.sessionEvent(session, { kind: "error" });
    coordination.sessionEvent(session, { kind: "exited", exitCode: null, stoppedByUser: true });

    expect(coordination.takeUpdates(MAIN).updates).toEqual([
      { kind: "error", task: "by-main", session: TASK_SESSION, at: expect.any(String) },
      { kind: "exited", exitCode: null, stoppedByUser: true, task: "by-main", session: TASK_SESSION, at: expect.any(String) },
    ]);
  });

  test("a proposer the user has closed gets nothing queued", () => {
    const gone = "55555555-5555-4555-8555-555555555555";
    const tasks = new Map([["by-gone", task("by-gone", { session: gone, supervisor: false, task: null })]]);
    const coordination = new TaskCoordination({
      task: () => task("by-gone", null),
      findTask: (id) => tasks.get(id),
      proposedBy: () => BY_MAIN,
      proposerKey: () => MAIN,
      runningOfTask: () => undefined,
      runningProposer: () => undefined,
      hasProposer: () => false,
      changed: () => {},
      log: () => {},
    });

    coordination.sessionEvent({ id: TASK_SESSION, task: "by-gone" }, { kind: "turn_ended" });

    expect(coordination.unread({ id: gone, supervisor: false, task: null }).updates).toBe(0);
  });

  test("a task's updates outlive its closed session and reach its next one, and go when the task ends (ADR-140)", () => {
    const { coordination, asked, running, tasks } = setup();
    running.delete(TASK_SESSION);
    coordination.sessionClosed({ id: TASK_SESSION, supervisor: false, task: "by-main" });

    coordination.proposalRejected({ id: "p1", proposedBy: BY_TASK_SESSION }, "Not now");
    running.add(RESUMED_TASK_SESSION);
    coordination.sessionEvent({ id: "77777777-7777-4777-8777-777777777777", task: "by-task" }, { kind: "turn_ended" });

    expect(asked).toEqual([RESUMED_TASK_SESSION]);
    expect(coordination.takeUpdates(RESUMED_TASK_SESSION).updates.map((u) => [u.kind, u.task])).toEqual([
      ["proposal_rejected", "p1"],
      ["turn_ended", "by-task"],
    ]);
    coordination.proposalRejected({ id: "p2", proposedBy: BY_TASK_SESSION }, null);
    tasks.delete("by-main");
    coordination.taskEnded("by-main");
    expect(coordination.unread({ id: RESUMED_TASK_SESSION, supervisor: false, task: "by-main" }).updates).toBe(0);
  });

  test("a closed main session's updates go with it, the supervisor's stay for the next supervisor", () => {
    const { coordination } = setup();
    coordination.proposalRejected({ id: "p1", proposedBy: BY_MAIN }, null);
    coordination.proposalRejected({ id: "p2", proposedBy: BY_SUPERVISOR }, null);

    coordination.sessionClosed({ id: MAIN, supervisor: false, task: null });
    coordination.sessionClosed({ id: SUPERVISOR, supervisor: true, task: null });

    expect(coordination.unread({ id: MAIN, supervisor: false, task: null }).updates).toBe(0);
    expect(coordination.takeUpdates(NEW_SUPERVISOR).updates.map((u) => u.task)).toEqual(["p2"]);
  });
});

describe("questions from a task to its proposer (ADR-160)", () => {
  test("the question goes to the proposer as an update, which its running session is asked to read", () => {
    const { coordination, asked } = setup();

    expect(coordination.ask("by-main", TASK_SESSION, "Keep the old endpoint or remove it?")).toBe("queued");

    expect(asked).toEqual([MAIN]);
    expect(coordination.takeUpdates(MAIN).updates).toEqual([
      { kind: "question", text: "Keep the old endpoint or remove it?", task: "by-main", session: TASK_SESSION, at: expect.any(String) },
    ]);
  });

  test("a question waits for the proposer's next session when none runs now", () => {
    const { coordination, running } = setup();
    running.delete(SUPERVISOR);

    expect(coordination.ask("by-supervisor", TASK_SESSION, "Which port?")).toBe("on_resume");
    expect(coordination.unread({ id: NEW_SUPERVISOR, supervisor: true, task: null }).updates).toBe(1);
  });

  test("a task handed to the supervisor asks the supervisor, and a task another task proposed asks that task's session", () => {
    const { coordination, tasks, asked } = setup();
    tasks.set("handed", task("handed", { session: null, supervisor: true, task: null }));

    expect(coordination.ask("handed", TASK_SESSION, "Which port?")).toBe("queued");
    expect(coordination.ask("by-task", TASK_SESSION, "Where do the DTOs go?")).toBe("queued");

    expect(asked).toEqual([SUPERVISOR, TASK_SESSION]);
    expect(coordination.takeUpdates(SUPERVISOR).updates.map((u) => u.task)).toEqual(["handed"]);
    expect(coordination.takeUpdates(TASK_SESSION).updates.map((u) => u.task)).toEqual(["by-task"]);
  });

  test("a task the user started, or whose proposer nobody in Trackwall stands behind, is told to ask the user", () => {
    const { coordination } = setup();

    expect(() => coordination.ask("by-user", TASK_SESSION, "Which port?")).toThrow(
      "the user started task by-user, so no session answers its questions; ask the user in your answer instead",
    );
    expect(() => coordination.ask("by-outside", TASK_SESSION, "Which port?")).toThrow(
      "no session in Trackwall answers task by-outside now (its proposer was closed or is an agent outside Trackwall); ask the user in your answer instead",
    );
  });

  test("after five questions without the user the sixth is refused, until the user takes part in the task or the proposer's session", () => {
    const { coordination } = setup();
    for (let i = 1; i <= 5; i++) coordination.ask("by-main", TASK_SESSION, `Question ${i}`);

    expect(() => coordination.ask("by-main", TASK_SESSION, "Question 6")).toThrow(
      "task by-main asked its proposer 5 questions since the user last took part; ask the user instead",
    );
    try {
      tenMillisecondsLater();
      coordination.userTyped({ id: TASK_SESSION, task: "by-main" });
      tenMillisecondsLater();
      expect(coordination.ask("by-main", TASK_SESSION, "Question 6")).toBe("queued");
      for (let i = 7; i <= 10; i++) coordination.ask("by-main", TASK_SESSION, `Question ${i}`);
      tenMillisecondsLater();
      // A review of the task counts, and so does the user's text in the proposer's session that answers.
      coordination.reviewed("by-main");
      tenMillisecondsLater();
      for (let i = 11; i <= 15; i++) coordination.ask("by-main", TASK_SESSION, `Question ${i}`);
      expect(() => coordination.ask("by-main", TASK_SESSION, "Question 16")).toThrow("asked its proposer 5 questions");
      tenMillisecondsLater();
      coordination.userTyped({ id: MAIN, task: null });
      tenMillisecondsLater();
      expect(coordination.ask("by-main", TASK_SESSION, "Question 16")).toBe("queued");
    } finally {
      setSystemTime();
    }
  });

  test("the questions asked count on after a daemon restart, and an ended task's go with it", () => {
    const { coordination } = setup();
    for (let i = 1; i <= 5; i++) coordination.ask("by-main", TASK_SESSION, `Question ${i}`);
    coordination.ask("by-task", TASK_SESSION, "Where do the DTOs go?");
    coordination.taskEnded("by-task");
    const stored = coordination.stored();

    const { coordination: after } = setup();
    after.restore(stored, { hasTask: () => true, hasSession: () => true });

    expect(Object.keys(stored.questions)).toEqual(["by-main"]);
    expect(() => after.ask("by-main", TASK_SESSION, "Question 6")).toThrow("asked its proposer 5 questions");
    expect(StoredCoordination.parse({ messages: [], updates: [], userInTask: {}, userInSession: {} }).questions).toEqual({});
  });
});

describe("the kept messages and updates", () => {
  test("read messages make room for new ones; with 20 unread a new one is refused", () => {
    const messages = new TaskMessages(() => {});
    for (let i = 0; i < 20; i++) messages.add("t1", BY_MAIN, `m${i}`, Number.POSITIVE_INFINITY);
    messages.take("t1");
    messages.add("t1", BY_MAIN, "m20", Number.POSITIVE_INFINITY);

    expect(messages.list().map((m) => m.text)).toEqual([...Array.from({ length: 19 }, (_, i) => `m${i + 1}`), "m20"]);
    for (let i = 21; i < 40; i++) messages.add("t1", BY_MAIN, `m${i}`, Number.POSITIVE_INFINITY);
    expect(() => messages.add("t1", BY_MAIN, "m40", Number.POSITIVE_INFINITY)).toThrow("20 messages to task t1 are still unread");
  });

  test("beyond 50 unread updates the oldest drop out and are counted", () => {
    const updates = new TaskUpdates(() => {});
    for (let i = 0; i < 53; i++) updates.add(MAIN, { kind: "turn_ended", task: `t${i}`, session: null, at: "2026-10-25T12:00:00.000Z" });

    const taken = updates.take(MAIN);

    expect(taken.dropped).toBe(3);
    expect(taken.updates.map((u) => u.task)).toEqual(Array.from({ length: 50 }, (_, i) => `t${i + 3}`));
    expect(updates.take(MAIN)).toEqual({ updates: [], dropped: 0 });
  });
});

describe("the coordination across a daemon restart", () => {
  test("the next daemon gets back the messages of the tasks still there and the updates of the proposers it has (ADR-115)", () => {
    const [kept, ended] = ["6f1d0a52-2c41-4a8e-9a3f-0c5a1b2d3e4f", "0b6c9e1a-7d2f-4c3b-8e5a-9f1d2c3b4a5e"];
    const before = new TaskCoordination({
      task: (id) => task(id, BY_MAIN),
      findTask: (id) => task(id, BY_MAIN),
      proposedBy: () => BY_MAIN,
      proposerKey: () => MAIN,
      runningOfTask: () => undefined,
      runningProposer: () => undefined,
      hasProposer: () => true,
      changed: () => {},
      log: () => {},
    });
    before.send(MAIN, kept, "use the v2 API");
    before.send(MAIN, ended, "stop");
    before.userTyped({ id: MAIN, task: kept });
    before.userTyped({ id: TASK_SESSION, task: ended });
    before.proposalRejected({ id: kept, proposedBy: BY_MAIN }, "Not now");
    before.proposalRejected({ id: ended, proposedBy: BY_SUPERVISOR }, null);
    before.proposalRejected({ id: ended, proposedBy: { session: TASK_SESSION, supervisor: false, task: null } }, null);
    before.proposalRejected(
      { id: "7a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d", proposedBy: { session: TASK_SESSION, supervisor: false, task: kept } },
      null,
    );
    before.proposalRejected(
      { id: "8b2c3d4e-5f6a-4b7c-9d8e-9f0a1b2c3d4e", proposedBy: { session: TASK_SESSION, supervisor: false, task: ended } },
      null,
    );
    const stored = StoredCoordination.parse(JSON.parse(JSON.stringify(before.stored())));
    expect(Object.keys(stored.userInSession)).toEqual([MAIN, TASK_SESSION]);

    const { coordination: after } = setup();
    after.restore(stored, { hasTask: (id) => id === kept, hasSession: (id) => id === MAIN });

    expect(after.messages().map((m) => [m.task, m.text])).toEqual([[kept, "use the v2 API"]]);
    expect(after.takeMessages(kept).map((m) => m.text)).toEqual(["use the v2 API"]);
    expect(after.takeUpdates(MAIN).updates).toEqual([
      { kind: "proposal_rejected", task: kept, session: null, reason: "Not now", at: expect.any(String) },
    ]);
    expect(after.takeUpdates(NEW_SUPERVISOR).updates.map((u) => u.task)).toEqual([ended]);
    // A task's work waits for the task's next session, also across the restart, while the task is there (ADR-140).
    expect(after.unread({ id: RESUMED_TASK_SESSION, supervisor: false, task: kept }).updates).toBe(1);
    expect(after.unread({ id: RESUMED_TASK_SESSION, supervisor: false, task: ended }).updates).toBe(0);
    // When the user last typed counts on for the sessions and tasks still there.
    expect(after.stored()).toMatchObject({ userInSession: { [MAIN]: expect.any(Number) }, userInTask: { [kept]: expect.any(Number) } });
    expect(Object.keys(after.stored().userInSession)).toEqual([MAIN]);
    expect(Object.keys(after.stored().userInTask)).toEqual([kept]);
  });
});

describe("what the agent queues file hears about (ADR-115)", () => {
  test("a message or an update that comes or is read is a change, and so is a review's time; typing is not", () => {
    let changes = 0;
    const coordination = new TaskCoordination({
      task: (id) => task(id, BY_MAIN),
      findTask: (id) => task(id, BY_MAIN),
      proposedBy: () => BY_MAIN,
      proposerKey: () => MAIN,
      runningOfTask: () => undefined,
      runningProposer: () => undefined,
      hasProposer: () => true,
      changed: () => changes++,
      log: () => {},
    });

    coordination.send(MAIN, "by-main", "use the v2 API");
    coordination.takeMessages("by-main");
    coordination.takeMessages("by-main");
    expect(changes).toBe(2);
    coordination.proposalRejected({ id: "p1", proposedBy: BY_MAIN }, null);
    coordination.takeUpdates(MAIN);
    coordination.takeUpdates(MAIN);
    expect(changes).toBe(4);
    coordination.userTyped({ id: MAIN, task: "by-main" });
    expect(changes).toBe(4);
    coordination.reviewed("by-main");
    coordination.taskEnded("by-main");
    expect(changes).toBe(6);
  });
});

describe("the prompt the daemon types for what waits", () => {
  test("names the tool of everything that waits, in one line, and nothing when nothing waits", () => {
    expect(
      readRequestPrompt({
        reviewComments: 0,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 0,
        handoffMoved: false,
        roundUndone: false,
        refreshed: false,
        updates: 0,
        trustNotice: false,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBeUndefined();
    expect(
      readRequestPrompt({
        reviewComments: 2,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 0,
        handoffMoved: false,
        roundUndone: false,
        refreshed: false,
        updates: 0,
        trustNotice: false,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBe(
      "The user sent a review of your changes in Trackwall: call get_review_comments (the trackwall MCP server) and address every comment.",
    );
    expect(
      readRequestPrompt({
        reviewComments: 0,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 1,
        handoffMoved: false,
        roundUndone: false,
        refreshed: false,
        updates: 3,
        trustNotice: false,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBe(
      "The session that proposed your task, or the supervisor the user handed it to, sent you a message in Trackwall: call get_messages (the trackwall MCP server) and follow it as an update of your task. " +
        "There is news about the work you delegated in Trackwall: call get_updates (the trackwall MCP server) and act on it.",
    );
  });

  test("asks a task to fix its failed pipeline with the logs from get_review_comments, after a review in the same call (ADR-197)", () => {
    expect(
      readRequestPrompt({
        reviewComments: 1,
        pipelineFix: true,
        testFix: false,
        mergeRequestThreads: false,
        messages: 0,
        handoffMoved: false,
        roundUndone: false,
        refreshed: false,
        updates: 0,
        trustNotice: false,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBe(
      "The user sent a review of your changes in Trackwall: call get_review_comments (the trackwall MCP server) and address every comment. " +
        "The user asks you to fix the failed pipeline of your merge request: call get_review_comments (the trackwall MCP server) for the end of the failed jobs' logs.",
    );
  });

  test("asks a task to address the merge request threads the user handed over, after the pipeline fix (ADR-256)", () => {
    expect(
      readRequestPrompt({
        reviewComments: 0,
        pipelineFix: true,
        testFix: false,
        mergeRequestThreads: true,
        messages: 0,
        handoffMoved: false,
        roundUndone: false,
        refreshed: false,
        updates: 0,
        trustNotice: false,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBe(
      "The user asks you to fix the failed pipeline of your merge request: call get_review_comments (the trackwall MCP server) for the end of the failed jobs' logs. " +
        "The user hands you unresolved comments from the reviewers of your merge request: call get_review_comments (the trackwall MCP server) and address every thread.",
    );
  });

  test("asks a task to read where the work it builds on is now when the handing task's branch moved (ADR-144)", () => {
    expect(
      readRequestPrompt({
        reviewComments: 0,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 0,
        handoffMoved: true,
        roundUndone: false,
        refreshed: false,
        updates: 0,
        trustNotice: false,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBe(
      "The task that handed you your work has new commits in Trackwall: call get_handoff (the trackwall MCP server) and check whether they change what you build on.",
    );
  });

  test("says that the user trusted the mise config that refused the agent's run, which needs no tool to read", () => {
    expect(
      readRequestPrompt({
        reviewComments: 0,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 0,
        handoffMoved: false,
        roundUndone: false,
        refreshed: false,
        updates: 0,
        trustNotice: true,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBe(
      "The user trusted the mise config that refused your last run_mise_task, verify_task or start_service in Trackwall: run it again if you still need it.",
    );
  });

  test("says first that the user undid the agent's last round, before what it reads next refers to the changes that are gone (ADR-168)", () => {
    expect(
      readRequestPrompt({
        reviewComments: 1,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 0,
        handoffMoved: false,
        roundUndone: true,
        refreshed: false,
        updates: 0,
        trustNotice: false,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBe(
      "The user undid your last round of changes in Trackwall: the worktree and the task branch are back where they were before that round, so check them with git status and git log before you go on, and do not redo the undone changes unless the user asks. " +
        "The user sent a review of your changes in Trackwall: call get_review_comments (the trackwall MCP server) and address every comment.",
    );
  });

  test("says that the user merged the newest commits of the base branch into the task branch, so the agent reads its files again (ADR-245)", () => {
    expect(
      readRequestPrompt({
        reviewComments: 0,
        pipelineFix: false,
        testFix: false,
        mergeRequestThreads: false,
        messages: 0,
        handoffMoved: false,
        roundUndone: false,
        refreshed: true,
        updates: 0,
        trustNotice: false,
        parkHandoff: false,
        parkedBranchMoved: false,
      }),
    ).toBe(
      "The user merged the newest commits of your task's base branch into your task branch in Trackwall: files in the worktree may have changed, so check git log and read again the files you work on before you go on.",
    );
  });
});

/** Moves the clock on, so what happens next is later than what happened before, also within one millisecond. */
function tenMillisecondsLater(): void {
  setSystemTime(new Date(Date.now() + 10));
}

function verification(taskId: string): Verification {
  return {
    task: taskId,
    repo: "shop",
    miseTask: "test",
    state: "passed",
    runId: "run-1",
    startedAt: "2026-10-25T12:00:00.000Z",
    finishedAt: "2026-10-25T12:01:00.000Z",
    exitCode: 1,
    message: null,
    tests: null,
    failures: [],
    errors: [],
    lastLines: [],
    outdated: false,
  };
}
