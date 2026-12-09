import type { Session, SessionCheckpoint } from "@trackwall/protocol";
import { clockTime } from "./format.ts";
import { copilotFooterNote } from "./no-approvals.ts";
import { isLive } from "./session-state.ts";

/**
 * The strip of a repo session without approvals (ADR-308): while it runs it says the session runs without asking and
 * when its checkpoint was taken, and in a terminal why Copilot CLI's footer still says "Manual Approval"; once it has
 * ended it offers to restore that checkpoint. `null` for every session that asks for approvals.
 */
export type CheckpointNote =
  | { kind: "running"; detail: string; footer: string | null }
  | { kind: "ended"; detail: string; checkpoint: SessionCheckpoint };

export function checkpointNote(session: Session): CheckpointNote | null {
  const { checkpoint } = session;
  if (checkpoint === null) return null;
  const taken = `Checkpoint of your working copy from ${clockTime(checkpoint.takenAt)}`;
  if (isLive(session))
    return { kind: "running", detail: `${taken}: restore it once the session has ended.`, footer: copilotFooterNote(session.view) };
  return { kind: "ended", detail: `${taken}.`, checkpoint };
}

/** What Restore checkpoint does, before the user confirms it. */
export const RESTORE_CONSEQUENCE =
  "Files the agent changed or deleted come back as they were in the checkpoint; files it added stay. Your commits and branch stay as they are, and Trackwall first keeps your working copy as it is now in another checkpoint.";

/** After the restore: where the files as they were before it are kept. */
export function restoredNote(before: SessionCheckpoint): string {
  return `Restored. Your files as they were before the restore are kept in checkpoint ${before.commit.slice(0, 10)}.`;
}
