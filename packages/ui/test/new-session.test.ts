import { describe, expect, test } from "bun:test";
import { agentsApi, type Session } from "@trackwall/protocol";
import {
  approvalsPlace,
  approvalsToSend,
  changeRequest,
  changeStart,
  firstListedRepo,
  formChangeStart,
  formStart,
  formTaskRepos,
  mayAddPart,
  newSessionForm,
  newSessionStart,
  offersStackTrace,
  opensEmptyTask,
  sessionsInSameFolder,
  stackTraceToSend,
  startWithOptions,
} from "../src/lib/new-session.ts";

function session(id: string, over: Partial<Session>): Session {
  return {
    id,
    repo: "shop",
    supervisor: false,
    startedAt: "2026-10-27T10:00:00Z",
    run: { kind: "running", runId: id, startedAt: "2026-10-27T10:00:00Z", pid: 1 },
    state: null,
    windowTitle: null,
    needsAttention: false,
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
    ...over,
  };
}

describe("what the New session form starts (ADR-100)", () => {
  test("a repo with its own worktree is a task with the trimmed prompt, and without a prompt an empty task (ADR-307)", () => {
    expect(newSessionStart("shop", true, "  Add a test \n")).toEqual({ kind: "task", repo: "shop", prompt: "Add a test" });
    expect(newSessionStart("shop", true, "   ")).toEqual({ kind: "task", repo: "shop", prompt: null });
    expect(opensEmptyTask(newSessionStart("shop", true, "   "))).toBe(true);
    expect(opensEmptyTask(newSessionStart("shop", true, "Add a test"))).toBe(false);
  });

  test("an empty task with Plan first or a stack trace needs a prompt, since the plan is of the prompt and the trace goes into it", () => {
    const empty = newSessionStart("shop", true, "");
    expect(startWithOptions(empty, { planFirst: false, stackTrace: false })).toEqual({ kind: "task", repo: "shop", prompt: null });
    expect(startWithOptions(empty, { planFirst: true, stackTrace: false })).toEqual({ kind: "needs-prompt" });
    expect(startWithOptions(empty, { planFirst: false, stackTrace: true })).toEqual({ kind: "needs-prompt" });
    const typed = newSessionStart("shop", true, "Fix the order total");
    expect(startWithOptions(typed, { planFirst: true, stackTrace: true })).toEqual(typed);
  });

  test("a repo without its own worktree is a session in its working copy, with the prompt as its first message when there is one", () => {
    expect(newSessionStart("shop", false, "Fix the build")).toEqual({ kind: "session", repo: "shop", prompt: "Fix the build" });
    expect(newSessionStart("shop", false, "")).toEqual({ kind: "session", repo: "shop", prompt: undefined });
  });

  test("the projects folder is a free session whatever the worktree choice says, since it has no worktree", () => {
    expect(newSessionStart(null, true, "")).toEqual({ kind: "session", repo: null, prompt: undefined });
    expect(newSessionStart(null, false, "Compare the two APIs")).toEqual({
      kind: "session",
      repo: null,
      prompt: "Compare the two APIs",
    });
  });
});

describe("the running sessions a new session without its own worktree would share a folder with", () => {
  const exited: Session["run"] = {
    kind: "exited",
    runId: "r",
    startedAt: "2026-10-27T10:00:00Z",
    endedAt: "2026-10-27T10:05:00Z",
    exitCode: 0,
    signal: null,
    stoppedByUser: true,
    lastLines: [],
  };
  const sessions = [
    session("main", {}),
    session("ended", { run: exited }),
    session("task", { task: "t1" }),
    session("other-repo", { repo: "billing" }),
    session("free", { repo: null }),
    session("supervisor", { repo: null, supervisor: true }),
  ];

  test("in a repo: the running sessions in its root, not its tasks, ended sessions or other repos", () => {
    expect(sessionsInSameFolder(sessions, "shop").map((s) => s.id)).toEqual(["main"]);
  });

  test("in the projects folder: the running free sessions, not the supervisor", () => {
    expect(sessionsInSameFolder(sessions, null).map((s) => s.id)).toEqual(["free"]);
  });
});

describe("the repo a task for a board item starts in (ADR-133)", () => {
  test("is the item's first repo the projects folder still has", () => {
    expect(firstListedRepo(["gone", "orders-api", "billing"], [{ id: "billing" }, { id: "orders-api" }])).toBe("orders-api");
  });

  test("is none when no repo of the item is listed, or the list has not loaded", () => {
    expect(firstListedRepo(["gone"], [{ id: "billing" }])).toBeUndefined();
    expect(firstListedRepo(["orders-api"], undefined)).toBeUndefined();
  });
});

describe("what the form started from a board item starts (ADR-133)", () => {
  const form = newSessionForm({ item: "5b0c6a7e-0000-4000-8000-000000000001", repos: ["shop"], prompt: "Add the history endpoint" });

  test("opens with the item's prompt, and the item goes on the task", () => {
    expect(form).toEqual({
      heading: "New task for this item",
      item: "5b0c6a7e-0000-4000-8000-000000000001",
      repos: ["shop"],
      prompt: "Add the history endpoint",
      sessions: false,
    });
  });

  test("is only a task, also when the remembered choice for the repo is no worktree", () => {
    expect(formStart(form, "shop", false, " Add the history endpoint ")).toEqual({
      kind: "task",
      repo: "shop",
      prompt: "Add the history endpoint",
    });
    expect(formStart(form, "shop", false, "")).toEqual({ kind: "task", repo: "shop", prompt: null });
  });

  test("is nothing in the projects folder, where only a session could run", () => {
    expect(formStart(form, null, true, "Add the history endpoint")).toEqual({ kind: "needs-repo" });
  });
});

describe("a task with more repos is a change (ADR-171)", () => {
  const task = { kind: "task" as const, repo: "payments", prompt: "Add refunds" };

  test("the task's repo is the first part, then the added repos in order with their notes trimmed, under the title", () => {
    expect(
      changeStart(
        task,
        [
          { repo: "orders-api", note: " call POST /api/refunds " },
          { repo: "shop-web", note: "" },
        ],
        " Refund API ",
      ),
    ).toEqual({
      kind: "change",
      title: "Refund API",
      prompt: "Add refunds",
      parts: [
        { repo: "payments", note: "" },
        { repo: "orders-api", note: "call POST /api/refunds" },
        { repo: "shop-web", note: "" },
      ],
    });
  });

  test("the task's own repo, one added twice or one not chosen yet counts once or not at all, and a lone task stays a task", () => {
    const added = [
      { repo: "payments", note: "again" },
      { repo: "", note: "" },
      { repo: "orders-api", note: "" },
      { repo: "orders-api", note: "twice" },
    ];
    const start = changeStart(task, added, "Refunds");
    expect(start.kind === "change" && start.parts.map((p) => p.repo)).toEqual(["payments", "orders-api"]);
    expect(changeStart(task, [{ repo: "payments", note: "" }], "Refunds")).toEqual(task);
  });

  test("a change needs a title, which names its branch", () => {
    expect(changeStart(task, [{ repo: "orders-api", note: "" }], "  ")).toEqual({ kind: "needs-title" });
  });

  test("only a task in its own worktree takes more repos, not a session or the projects folder", () => {
    const form = newSessionForm(undefined);
    const added = [{ repo: "orders-api", note: "" }];
    expect(formChangeStart(form, "payments", true, "Add refunds", added, "Refunds").firstPart).toBe("payments");
    expect(formChangeStart(form, "payments", true, "", added, "Refunds")).toEqual({
      start: { kind: "needs-prompt" },
      firstPart: "payments",
    });
    expect(formChangeStart(form, "payments", false, "Add refunds", added, "Refunds")).toEqual({
      start: { kind: "session", repo: "payments", prompt: "Add refunds" },
      firstPart: null,
    });
    expect(formChangeStart(form, null, true, "", added, "Refunds").firstPart).toBeNull();
  });

  test("each repo a task would start in gets its own line about its default branch (ADR-297): the task's, then each added one once, and none for a session", () => {
    const added = [
      { repo: "orders-api", note: "" },
      { repo: "", note: "not chosen yet" },
      { repo: "payments", note: "" },
    ];
    expect(formTaskRepos("payments", [])).toEqual(["payments"]);
    expect(formTaskRepos("payments", added)).toEqual(["payments", "orders-api"]);
    expect(formTaskRepos(null, added)).toEqual([]);
  });

  test("a change has at most six parts, the task's own repo among them, and each other repo once", () => {
    const added = (n: number) => Array.from({ length: n }, (_, i) => ({ repo: `repo-${i}`, note: "" }));
    expect(mayAddPart(added(4), 20)).toBe(true);
    expect(mayAddPart(added(5), 20)).toBe(false);
    // With two other repos in the projects folder, a third row would have no repo left to pick.
    expect(mayAddPart(added(2), 2)).toBe(false);
  });
});

describe("the request that starts a change (ADR-171)", () => {
  test("carries the change's title, prompt and parts with the form's options, and the daemon's schema takes it", () => {
    const start = {
      kind: "change" as const,
      title: "OTP in e2e tests",
      prompt: "Read one-time codes in the e2e tests",
      parts: [
        { repo: "auth", note: "" },
        { repo: "web", note: "the e2e tests are here" },
      ],
    };
    const request = changeRequest(start, { approvals: "ask", model: null, item: null, view: "terminal" });
    expect(request).toEqual({
      title: "OTP in e2e tests",
      prompt: "Read one-time codes in the e2e tests",
      parts: [
        { repo: "auth", note: "" },
        { repo: "web", note: "the e2e tests are here" },
      ],
      approvals: "ask",
      model: null,
      item: null,
      view: "terminal",
      sessions: "shared",
    });
    expect(agentsApi.createChange.request.safeParse(request).error?.issues).toBeUndefined();
  });
});

describe("the stack trace of a new task (ADR-222)", () => {
  test("is offered for a task in its own worktree, also before its prompt is typed, but not for a session or a change", () => {
    expect(offersStackTrace(newSessionStart("shop", true, "Fix the order total"))).toBe(true);
    expect(offersStackTrace(newSessionStart("shop", true, ""))).toBe(true);
    expect(offersStackTrace(newSessionStart("shop", false, "Fix the order total"))).toBe(false);
    expect(offersStackTrace({ kind: "change", title: "Refunds", prompt: "Add refunds", parts: [] })).toBe(false);
    expect(offersStackTrace({ kind: "needs-title" })).toBe(false);
  });

  test("goes with the task as pasted while its field is open, and a folded, empty or blank field sends none", () => {
    const trace = "java.lang.NullPointerException\n\tat com.example.shop.Order.total(Order.java:42)\n";
    expect(stackTraceToSend(trace, true)).toBe(trace);
    expect(stackTraceToSend(trace, false)).toBeNull();
    expect(stackTraceToSend("", true)).toBeNull();
    expect(stackTraceToSend(" \n\t ", true)).toBeNull();
  });
});

describe("No approvals on the New session form (ADR-105, ADR-308)", () => {
  test("a task runs without approvals in its own worktree, a repo session in the repo's working copy", () => {
    expect(approvalsPlace(newSessionStart("shop", true, "fix the login"))).toBe("worktree");
    expect(approvalsPlace(newSessionStart("shop", true, ""))).toBe("worktree");
    expect(approvalsPlace(newSessionStart("shop", false, ""))).toBe("working copy");
    expect(approvalsToSend(newSessionStart("shop", false, ""), "auto")).toBe("auto");
  });

  test("a free session always asks, so the pill is not offered and a choice made for a repo does not go with it", () => {
    const free = newSessionStart(null, false, "look around");

    expect(approvalsPlace(free)).toBeNull();
    expect(approvalsToSend(free, "auto")).toBe("ask");
  });
});
