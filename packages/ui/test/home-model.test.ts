import { describe, expect, test } from "bun:test";
import type { GraphEdge, Repo, RepoGraph, Service, Session } from "@trackwall/protocol";
import { repoNeedsYou } from "@trackwall/scene/model";
import {
  daemonWork,
  homeDaemonRunning,
  homeHasObject,
  homeModel,
  homeRepoStatus,
  homeServiceStatus,
  homeSessionState,
} from "../src/lib/home-model.ts";

const running = { kind: "running", runId: "r", startedAt: "2026-10-24T10:00:00Z", pid: 10 } as const;

function repo(id: string, status: Partial<{ changes: number; behind: number; unavailable: boolean }> = {}): Repo {
  if (status.unavailable)
    return { id, path: `/p/${id}`, remote: null, status: { kind: "unavailable", message: "git cannot read the repo" } };
  const upstream = status.behind === undefined ? null : { name: "origin/main", ahead: 0, behind: status.behind };
  return {
    id,
    path: `/p/${id}`,
    remote: null,
    status: { kind: "ok", branch: "main", head: null, changes: status.changes ?? 0, untracked: 0, upstream, fetchedAt: null },
  };
}

function session(id: string, repoId: string, over: Partial<Session> = {}): Session {
  return {
    id,
    repo: repoId,
    supervisor: false,
    startedAt: "2026-10-24T10:00:00Z",
    run: running,
    state: { state: "Working", source: "hook", confidence: "high", at: "2026-10-24T10:01:00Z", reason: "hook" },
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

function service(repoId: string, state: Service["state"], over: Partial<Service> = {}): Service {
  return { repo: repoId, task: null, lease: false, state, port: 8080, portSource: "log", run: running, since: "", reason: null, ...over };
}

function edge(from: string, to: string, source: GraphEdge["source"], key = "k"): GraphEdge {
  const kind = source === "package" ? "depends-on" : "calls";
  return { from, to, kind, source, key, confidence: "exact", evidence: [{ repo: from, path: "pom.xml", line: 1, detail: "dependency" }] };
}

function graph(edges: GraphEdge[]): RepoGraph {
  return { nodes: [], edges, problems: [], drift: [], configProblems: [], configFile: "/home/workspace.yaml" };
}

function exited(exitCode: number, stoppedByUser = false): Session["run"] {
  return { kind: "exited", runId: "r", startedAt: "", endedAt: "", exitCode, signal: null, stoppedByUser, lastLines: [] };
}

describe("dashboard snapshot", () => {
  test("repo state: unavailable, then local changes, then commits to pull, with their count", () => {
    const model = homeModel({
      repos: [repo("a", { unavailable: true }), repo("b", { changes: 3, behind: 2 }), repo("c", { behind: 2 }), repo("d", { behind: 0 })],
      sessions: [],
      graph: undefined,
      running: [],
      services: [],
      daemonRunning: true,
    });

    expect(model.repos.map((r) => [r.id, r.state, r.count])).toEqual([
      ["a", "unavailable", 0],
      ["b", "changed", 3],
      ["c", "behind", 2],
      ["d", "clean", 0],
    ]);
  });

  test("a repo whose status has not come yet is loading and does not need you", () => {
    const model = homeModel({
      repos: [{ id: "a", path: "/p/a", remote: null, status: { kind: "loading" } }],
      sessions: [],
      graph: undefined,
      running: [],
      services: [],
      daemonRunning: true,
    });

    expect(model.repos.map((r) => [r.id, r.state, r.count, repoNeedsYou(r.state)])).toEqual([["a", "loading", 0, false]]);
  });

  test("a repo's layer is its column from the Overview view, and a repo without connections has no layer", () => {
    const model = homeModel({
      repos: [repo("web"), repo("api"), repo("lib"), repo("docs")],
      sessions: [],
      graph: graph([edge("web", "api", "http"), edge("api", "lib", "package"), edge("web", "lib", "package")]),
      running: [],
      services: [],
      daemonRunning: true,
    });

    expect(model.layerCount).toBe(3);
    expect(model.repos.map((r) => [r.id, r.layer])).toEqual([
      ["web", 0],
      ["api", 1],
      ["lib", 2],
      ["docs", null],
    ]);
  });

  test("several edges of the same pair and source are one connection; edges to repos outside the list disappear", () => {
    const model = homeModel({
      repos: [repo("web"), repo("api")],
      sessions: [],
      graph: graph([
        edge("web", "api", "http", "orders"),
        edge("web", "api", "http", "users"),
        edge("web", "api", "package"),
        edge("web", "gone", "http"),
      ]),
      running: [],
      services: [],
      daemonRunning: true,
    });

    expect(model.links).toEqual([
      { from: "web", to: "api", source: "http" },
      { from: "web", to: "api", source: "package" },
    ]);
  });

  test("a repo's service is ready, on its way while it starts or stops, failing when it stops answering or crashes, and none once stopped", () => {
    const states: Service["state"][] = ["healthy", "starting", "stopping", "unhealthy", "crashed", "stopped"];
    const model = homeModel({
      repos: states.map((state) => repo(state)),
      sessions: [],
      graph: undefined,
      running: [],
      services: states.map((state) => service(state, state)),
      daemonRunning: true,
    });

    expect(model.repos.map((r) => r.service)).toEqual([
      { state: "ready", port: 8080 },
      { state: "starting", port: 8080 },
      { state: "starting", port: 8080 },
      { state: "failing", port: 8080 },
      { state: "failing", port: 8080 },
      null,
    ]);
  });

  test("a task's service on a repo's port stands for the repo, as it is the one that answers there", () => {
    const model = homeModel({
      repos: [repo("api")],
      sessions: [],
      graph: undefined,
      running: [],
      services: [service("api", "stopped"), service("api", "starting", { task: "t1", lease: true, port: null })],
      daemonRunning: true,
    });

    expect(model.repos[0]?.service).toEqual({ state: "starting", port: null });
  });

  test("a repo's service in one line names its port once ready", () => {
    expect(homeServiceStatus({ state: "ready", port: 8080 })).toEqual({ tone: "ok", label: "service ready on port 8080" });
    expect(homeServiceStatus({ state: "ready", port: null })).toEqual({ tone: "ok", label: "service ready" });
    expect(homeServiceStatus({ state: "starting", port: null })).toEqual({ tone: "warning", label: "service starting" });
    expect(homeServiceStatus({ state: "failing", port: 8080 })).toEqual({ tone: "error", label: "service failing" });
  });

  test("a running mise task goes to its repo; a session of a repo outside the list does not reach the dashboard", () => {
    const model = homeModel({
      repos: [repo("api")],
      sessions: [session("s1", "api"), session("s2", "gone")],
      graph: undefined,
      running: [{ repo: "api", task: null, miseTask: "dev", run: running }],
      services: [],
      daemonRunning: false,
    });

    expect(model.repos[0]?.runningTask).toBe("dev");
    expect(model.sessions.map((s) => s.id)).toEqual(["s1"]);
    expect(model.daemonRunning).toBe(false);
  });
});

describe("session state on the dashboard", () => {
  test("waiting for you, working and unresponsive", () => {
    expect(homeSessionState(session("s", "a", { needsAttention: true }))).toBe("attention");
    expect(homeSessionState(session("s", "a"))).toBe("working");
    expect(homeSessionState(session("s", "a", { state: { state: "Stale", source: "osc", confidence: "low", at: "", reason: "" } }))).toBe(
      "working",
    );
  });

  test("Input that no longer waits for you is idle", () => {
    expect(homeSessionState(session("s", "a", { state: { state: "Input", source: "hook", confidence: "high", at: "", reason: "" } }))).toBe(
      "idle",
    );
  });

  test("ended with an error or normally; stopped by you counts as ended", () => {
    expect(homeSessionState(session("s", "a", { run: exited(1) }))).toBe("error");
    expect(homeSessionState(session("s", "a", { run: exited(0) }))).toBe("done");
    expect(homeSessionState(session("s", "a", { run: exited(1, true) }))).toBe("done");
  });
});

describe("repo state on the dashboard in words", () => {
  test("number of changes and commits to pull as in the repo list; a repo with commits to pull is not clean", () => {
    const repo = { id: "api", layer: null, runningTask: null, service: null };
    expect(homeRepoStatus({ ...repo, state: "changed", count: 1 })).toEqual({ tone: "warning", label: "1 change" });
    expect(homeRepoStatus({ ...repo, state: "behind", count: 1 })).toEqual({ tone: "warning", label: "1 commit to pull" });
    expect(homeRepoStatus({ ...repo, state: "behind", count: 3 })).toEqual({ tone: "warning", label: "3 commits to pull" });
    expect(homeRepoStatus({ ...repo, state: "unavailable", count: 0 })).toEqual({ tone: "error", label: "unavailable" });
    expect(homeRepoStatus({ ...repo, state: "clean", count: 0 })).toEqual({ tone: "ok", label: "clean" });
  });
});

describe("selection and daemon state on the dashboard", () => {
  test("the selection points to an object from the dashboard snapshot; a repo or session that disappeared is not in it", () => {
    const model = homeModel({
      repos: [repo("api")],
      sessions: [session("s1", "api")],
      graph: undefined,
      running: [],
      services: [],
      daemonRunning: true,
    });

    expect(homeHasObject(model, "repo:api")).toBe(true);
    expect(homeHasObject(model, "session:s1")).toBe(true);
    expect(homeHasObject(model, "daemon")).toBe(true);
    expect(homeHasObject(model, "repo:gone")).toBe(false);
    expect(homeHasObject(model, "session:gone")).toBe(false);
  });

  test("the daemon is running while it answers: an error with its code counts, a broken connection and a response outside the contract do not", () => {
    expect(homeDaemonRunning(undefined, undefined, false)).toBe(true);
    expect(homeDaemonRunning("workspace.yaml: bad key", "invalid_config", false)).toBe(true);
    expect(homeDaemonRunning("Failed to fetch", undefined, false)).toBe(false);
    expect(homeDaemonRunning("unexpected response 502", "bad_response", false)).toBe(false);
  });

  test("the daemon is not running once its events connection is lost, even while the last repo list still answered", () => {
    expect(homeDaemonRunning(undefined, undefined, true)).toBe(false);
  });

  test("once the events connection is lost, the daemon's last sessions and running mise tasks are gone", () => {
    const sessions = [session("s1", "api")];
    const tasks = [{ repo: "api", task: null, miseTask: "dev", run: running }];
    expect(daemonWork(true, sessions, tasks, [service("api", "healthy")])).toEqual({ sessions: [], running: [], services: [] });
  });

  test("a failed poll alone keeps the last sessions, running mise tasks and services, and sessions not loaded yet stay unloaded", () => {
    const sessions = [session("s1", "api")];
    const tasks = [{ repo: "api", task: null, miseTask: "dev", run: running }];
    const services = [service("api", "healthy")];
    expect(daemonWork(false, sessions, tasks, services)).toEqual({ sessions, running: tasks, services });
    expect(daemonWork(false, undefined, undefined, undefined)).toEqual({ sessions: undefined, running: [], services: [] });
  });
});
