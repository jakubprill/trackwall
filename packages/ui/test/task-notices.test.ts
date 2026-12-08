import { describe, expect, test } from "bun:test";
import type { Verification } from "@trackwall/protocol";
import { newWarnings, type TaskNoticeInput, taskNotices, tileNotices } from "../src/lib/task-notices.ts";

const quiet: TaskNoticeInput = {
  task: { included: { files: [], problems: [] }, summary: null },
  messages: [],
  sharedWith: [],
  runSettings: { guarded: true, matches: true, baselineKnown: true, changes: [], digest: "r0" },
  miseConfig: { neverTrusted: false, changes: [], digest: "d0" },
  verification: null,
  mergeRequest: false,
  foundMergeRequest: null,
  miseRuns: [],
};
const verification = (state: Verification["state"]): Verification => ({
  task: "t1",
  repo: "shop",
  miseTask: "test",
  state,
  runId: "r1",
  startedAt: "2026-10-27T06:00:00.000Z",
  finishedAt: null,
  exitCode: null,
  message: null,
  tests: null,
  failures: [],
  errors: [],
  lastLines: [],
  outdated: false,
});

describe("taskNotices", () => {
  test("a task with nothing to say above its terminal has no notices", () => {
    expect(taskNotices(quiet)).toEqual([]);
  });

  test("changed hooks in the task's repo pause git there: the first warning, with a chip of its own on a grid tile", () => {
    const hooks = (n: number) =>
      [".git/hooks/pre-commit", ".git/hooks/pre-push"].slice(0, n).map((place) => ({
        place,
        change: "added" as const,
        content: "#!/bin/sh\n",
        acceptable: true,
      }));
    const paused = { guarded: true, matches: false, baselineKnown: true, changes: hooks(2), digest: "r1" };
    const notices = taskNotices({
      ...quiet,
      sharedWith: [{ task: "t2", name: "Extend add()", files: 2, conflicts: 0 }],
      runSettings: paused,
    });
    expect(notices.map((n) => [n.section, n.label, n.chip])).toEqual([
      ["git-settings", "Git paused: 2 hooks changed", "Git paused"],
      ["shared-files", "2 files also in “Extend add()”", undefined],
    ]);
    expect(taskNotices({ ...quiet, runSettings: { ...paused, changes: hooks(1) } })[0]?.label).toBe("Git paused: 1 hook changed");
    const filter = { place: ".git/config filter.lfs.clean", change: "added" as const, content: "x", acceptable: false };
    expect(taskNotices({ ...quiet, runSettings: { ...paused, changes: [filter, ...hooks(1)] } })[0]?.label).toBe(
      "Git paused: git settings changed",
    );
  });

  test("warnings come first, then the other notices in the order of the panel's sections", () => {
    const notices = taskNotices({
      task: {
        included: { files: [".env"], problems: [] },
        summary: { text: "Added a discount.", checkSteps: [], reproTest: null, reportedAt: "2026-10-27T06:00:00.000Z" },
      },
      messages: [{ readAt: "2026-10-27T06:01:00.000Z" }, { readAt: null }],
      sharedWith: [{ task: "t2", name: "Extend add()", files: 2, conflicts: 0 }],
      runSettings: undefined,
      miseConfig: { neverTrusted: false, changes: [{ path: "mise.toml", change: "modified", content: "" }], digest: "d1" },
      verification: verification("failed"),
      mergeRequest: true,
      foundMergeRequest: null,
      miseRuns: ["dev"],
    });
    expect(notices.map((n) => [n.section, n.tone, n.label])).toEqual([
      ["shared-files", "warning", "2 files also in “Extend add()”"],
      ["mise-config", "warning", "The agent changed the mise config"],
      ["included", "info", "1 included file"],
      ["messages", "info", "2 messages, 1 not read"],
      ["summary", "info", "Summary"],
      ["verification", "failed", "Verification failed"],
      ["merge-request", "info", "Merge request"],
      ["mise-runs", "running", "dev running"],
    ]);
  });

  test("a mise config that was never trusted, or where mise cannot run, is a warning of its own", () => {
    const never = taskNotices({
      ...quiet,
      miseConfig: { neverTrusted: true, changes: [{ path: "mise.toml", change: "added", content: "" }], digest: "d1" },
    });
    expect(never.map((n) => n.label)).toEqual(["mise config not trusted yet"]);
    expect(taskNotices({ ...quiet, miseConfig: "unavailable" }).map((n) => [n.tone, n.label])).toEqual([
      ["warning", "mise tasks cannot run here"],
    ]);
  });

  test("files the worktree could not copy are a warning", () => {
    const notices = taskNotices({ ...quiet, task: { ...quiet.task, included: { files: [], problems: [".env: too large"] } } });
    expect(notices.map((n) => [n.tone, n.label])).toEqual([["warning", "1 file not copied"]]);
  });

  test("the verification says how it went", () => {
    expect(taskNotices({ ...quiet, verification: verification("running") })[0]).toMatchObject({ tone: "running", label: "Verifying" });
    expect(taskNotices({ ...quiet, verification: verification("passed") })[0]).toMatchObject({
      tone: "passed",
      label: "Verification passed",
    });
  });

  test("a mise config changed again is a new warning: its key carries the config's digest", () => {
    const changed = (digest: string) =>
      taskNotices({
        ...quiet,
        miseConfig: { neverTrusted: false, changes: [{ path: "mise.toml", change: "modified", content: "" }], digest },
      });
    expect(changed("d1")[0]?.key).not.toBe(changed("d2")[0]?.key);
  });
});

describe("newWarnings", () => {
  const notices = taskNotices({
    ...quiet,
    task: { ...quiet.task, summary: { text: "Done.", checkSteps: [], reproTest: null, reportedAt: "2026-10-27T06:00:00.000Z" } },
    sharedWith: [
      { task: "t2", name: "Extend add()", files: 1, conflicts: 0 },
      { task: "t3", name: "Rename cart", files: 3, conflicts: 0 },
    ],
  });

  test("are the warnings not seen yet, never the other notices", () => {
    expect(newWarnings(notices, new Set(["shared-files:t2"])).map((n) => n.key)).toEqual(["shared-files:t3"]);
    expect(newWarnings(notices, new Set(["shared-files:t2", "shared-files:t3"]))).toEqual([]);
  });
});

describe("shared files", () => {
  test("files a merge of the two tasks would conflict in are named as conflicts, the other shared files as files also changed there", () => {
    const notices = taskNotices({
      ...quiet,
      sharedWith: [
        { task: "t2", name: "Discount apples", files: 3, conflicts: 1 },
        { task: "t3", name: "Change the lime price", files: 1, conflicts: 0 },
      ],
    });
    expect(notices.map((n) => [n.key, n.tone, n.label])).toEqual([
      ["shared-files:t2:conflict", "warning", "1 conflicting file with “Discount apples”"],
      ["shared-files:t3", "warning", "1 file also in “Change the lime price”"],
    ]);
  });

  test("shared files that turn into a conflict are a new warning", () => {
    const conflicting = taskNotices({ ...quiet, sharedWith: [{ task: "t2", name: "Discount apples", files: 1, conflicts: 1 }] });
    expect(newWarnings(conflicting, new Set(["shared-files:t2"])).map((n) => n.key)).toEqual(["shared-files:t2:conflict"]);
  });
});

describe("tileNotices", () => {
  const changedConfig = { neverTrusted: false, changes: [{ path: "mise.toml", change: "modified" as const, content: "" }], digest: "d1" };

  test("a mise config to trust and a finished verification get chips of their own, the rest stays on the badge", () => {
    const tile = tileNotices(
      taskNotices({
        ...quiet,
        miseConfig: changedConfig,
        verification: verification("failed"),
        sharedWith: [{ task: "t2", name: "Extend add()", files: 1, conflicts: 0 }],
        mergeRequest: true,
      }),
    );
    expect(tile.chips.map((n) => n.chip)).toEqual(["Trust mise", "Failed"]);
    expect(tile.others.map((n) => n.label)).toEqual(["1 file also in “Extend add()”", "Merge request"]);
  });

  test("an outdated verdict (ADR-209) keeps a chip of its own, which says it is outdated instead of passed", () => {
    const notices = taskNotices({ ...quiet, verification: { ...verification("passed"), outdated: true } });
    expect(notices[0]).toMatchObject({ tone: "info", label: "Verification passed, but the worktree changed since" });
    expect(tileNotices(notices).chips.map((n) => n.chip)).toEqual(["Outdated"]);
  });

  test("mise that cannot run in the worktree keeps its chip, without asking for trust", () => {
    expect(tileNotices(taskNotices({ ...quiet, miseConfig: "unavailable" })).chips.map((n) => n.chip)).toEqual(["mise"]);
  });

  test("the merge request gets a chip with its number and its pipeline once the repo host named one", () => {
    const project = { kind: "gitlab", host: "gitlab.example.com", path: "shop" } as const;
    const mergeRequest = (state: "open" | "merged", pipeline: "failed" | "running" | null) => ({
      number: 12,
      title: "Add a discount",
      url: "https://gitlab.example.com/shop/-/merge_requests/12",
      state,
      pipeline: pipeline && { state: pipeline, url: "u", commit: "a".repeat(40), failedJobs: [] },
    });
    const failed = tileNotices(
      taskNotices({ ...quiet, mergeRequest: true, foundMergeRequest: { project, mergeRequest: mergeRequest("open", "failed") } }),
    );
    expect(failed.chips.map((n) => [n.chip, n.tone, n.label])).toEqual([["!12 failed", "failed", "!12 · pipeline failed"]]);
    const running = taskNotices({
      ...quiet,
      mergeRequest: true,
      foundMergeRequest: { project, mergeRequest: mergeRequest("open", "running") },
    });
    expect(running.map((n) => [n.chip, n.tone])).toEqual([["!12 running", "running"]]);
    // Once merged, the last pipeline no longer matters.
    const merged = taskNotices({
      ...quiet,
      mergeRequest: true,
      foundMergeRequest: { project, mergeRequest: mergeRequest("merged", "failed") },
    });
    expect(merged.map((n) => [n.chip, n.tone, n.label])).toEqual([["!12 merged", "passed", "!12 · merged"]]);
  });

  test("a running verification has a chip, a cancelled one stays on the badge", () => {
    expect(tileNotices(taskNotices({ ...quiet, verification: verification("running") })).chips.map((n) => n.chip)).toEqual(["Verifying"]);
    const cancelled = tileNotices(taskNotices({ ...quiet, verification: verification("cancelled") }));
    expect(cancelled.chips).toEqual([]);
    expect(cancelled.others.map((n) => n.label)).toEqual(["Verification cancelled"]);
  });

  test("a task with nothing to say has no chips and nothing on the badge", () => {
    expect(tileNotices(taskNotices(quiet))).toEqual({ chips: [], others: [] });
  });
});
