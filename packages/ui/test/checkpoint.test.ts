import { describe, expect, test } from "bun:test";
import type { Session } from "@trackwall/protocol";
import { checkpointNote, restoredNote } from "../src/lib/checkpoint.ts";

const CHECKPOINT = { commit: "0123456789abcdef0123456789abcdef01234567", takenAt: "2026-12-01T09:05:00Z" };
const running: Session["run"] = { kind: "running", runId: "r", startedAt: "2026-12-01T09:05:01Z", pid: 10 };
const exited: Session["run"] = {
  kind: "exited",
  runId: "r",
  startedAt: "2026-12-01T09:05:01Z",
  endedAt: "2026-12-01T09:30:00Z",
  exitCode: 0,
  signal: null,
  stoppedByUser: true,
  lastLines: [],
};

function session(checkpoint: Session["checkpoint"], run: Session["run"], view: Session["view"] = "terminal"): Session {
  return {
    id: "s1",
    repo: "shop",
    supervisor: false,
    startedAt: "2026-12-01T09:05:00Z",
    run,
    state: null,
    windowTitle: null,
    needsAttention: false,
    waitingSince: null,
    stuck: null,
    task: null,
    dialog: null,
    environment: { variables: [], secrets: [], agentSecrets: [], profile: null, problem: null },
    view,
    readRequest: null,
    copyRequest: null,
    handoffDraft: null,
    usage: null,
    model: null,
    modelInUse: null,
    modelError: null,
    tokenBudget: null,
    checkpoint,
  };
}

describe("the strip of a repo session without approvals (ADR-308)", () => {
  test("while it runs in a terminal, says when its checkpoint was taken, that it can be restored once the session has ended, and why Copilot CLI's footer still says Manual Approval", () => {
    expect(checkpointNote(session(CHECKPOINT, running))).toEqual({
      kind: "running",
      detail: expect.stringMatching(/^Checkpoint of your working copy from \d\d:\d\d: restore it once the session has ended\.$/),
      footer: 'Copilot CLI\'s footer still says "Manual Approval": it asks only before files outside this folder and before URLs.',
    });
  });

  test("in the conversation view, which has no Copilot CLI footer, says nothing about it", () => {
    expect(checkpointNote(session(CHECKPOINT, running, "conversation"))).toMatchObject({ kind: "running", footer: null });
  });

  test("once the session has ended, offers to restore its checkpoint", () => {
    expect(checkpointNote(session(CHECKPOINT, exited))).toEqual({
      kind: "ended",
      detail: expect.stringMatching(/^Checkpoint of your working copy from \d\d:\d\d\.$/),
      checkpoint: CHECKPOINT,
    });
  });

  test("a session that asks for approvals has none", () => {
    expect(checkpointNote(session(null, running))).toBeNull();
    expect(checkpointNote(session(null, exited))).toBeNull();
  });

  test("after the restore, names the checkpoint that keeps the files as they were before it", () => {
    expect(restoredNote(CHECKPOINT)).toBe("Restored. Your files as they were before the restore are kept in checkpoint 0123456789.");
  });
});
