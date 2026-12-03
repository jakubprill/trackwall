import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import type { SessionCheckpoint } from "@trackwall/protocol";
import { existingCommit, git } from "./git.ts";
import { NO_HOOKS } from "./no-hooks.ts";

/**
 * Checkpoints of a repo's working copy (§4.5, ADR-308): before a repo session runs without approvals, every file of
 * the working copy (tracked and untracked, without the ignored ones) goes into a commit through an index of its own, so
 * the user's index, files, branch and stash stay untouched, and the commit is kept under a ref of the session's in
 * `refs/trackwall/checkpoints/`, which no `gc` removes. Restoring writes the checkpoint's files back over the working
 * copy after taking the working copy as it is into another checkpoint, so nothing is lost either way. No command here
 * runs the repo's hooks (`NO_HOOKS`), which the session's agent may have written.
 */

const CHECKPOINT_REFS = "refs/trackwall/checkpoints";

/** `git add -A` of a large working copy on Windows with a scanning antivirus can take a dozen seconds. */
const CHECKPOINT_TIMEOUT_MS = 60_000;

/**
 * Trackwall makes the commit, not the user, and a machine without `user.name` must not stop it. A replace ref the agent
 * writes must not swap the checkpoint's content for another commit's on a restore. A checkpoint keeps the files' bytes:
 * with `core.autocrlf` on, as Git for Windows sets it, a restore would write CRLF into a file the user had with LF.
 */
const CONFIG = [
  NO_HOOKS,
  "user.name=Trackwall",
  "user.email=trackwall@localhost",
  "commit.gpgSign=false",
  "gc.auto=0",
  "core.useReplaceRefs=false",
  "core.autocrlf=false",
];

/** The ref of a session's checkpoint `name`; a session id and Trackwall's own names have no characters a ref refuses. */
function checkpointRef(session: string, name: string): string {
  return `${CHECKPOINT_REFS}/${session}/${name}`;
}

/** The working copy of `dir` as checkpoint `name` of `session`. */
export async function takeCheckpoint(dir: string, session: string, name: string, scratchDir: string): Promise<SessionCheckpoint> {
  const takenAt = new Date().toISOString();
  const scratch = await mkdtemp(join(scratchDir, "checkpoint-"));
  const opts = { indexFile: join(scratch, "index"), config: CONFIG, timeoutMs: CHECKPOINT_TIMEOUT_MS };
  try {
    const head = (await existingCommit(dir, "HEAD")) ?? null;
    await git(dir, head === null ? ["read-tree", "--empty"] : ["read-tree", head], opts);
    await git(dir, ["add", "--all", "--", ":/"], opts);
    const tree = (await git(dir, ["write-tree"], opts)).stdout.toString("utf8").trim();
    const parent = head === null ? [] : ["-p", head];
    const message = `Trackwall checkpoint ${name} of session ${session}`;
    const commit = (await git(dir, ["commit-tree", tree, ...parent, "-m", message], opts)).stdout.toString("utf8").trim();
    await git(dir, ["update-ref", checkpointRef(session, name), commit], { config: CONFIG });
    return { commit, takenAt };
  } finally {
    await rm(scratch, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Writes the files of `checkpoint` back into the working copy of `dir`, after taking the working copy as it is into the
 * checkpoint `before` of `session`, which it returns. A file the checkpoint has comes back as it was; a file it does not
 * have stays, and the index, the branch and the commits stay as they are.
 */
export async function restoreCheckpoint(
  dir: string,
  session: string,
  checkpoint: string,
  before: string,
  scratchDir: string,
): Promise<SessionCheckpoint> {
  const kept = await takeCheckpoint(dir, session, before, scratchDir);
  await git(dir, ["restore", "--overlay", `--source=${checkpoint}`, "--worktree", "--", ":/"], {
    config: CONFIG,
    timeoutMs: CHECKPOINT_TIMEOUT_MS,
  });
  return kept;
}

/** Removes every checkpoint of `session` from `dir`; the user closed the session, so nothing can restore them any more. */
export async function dropCheckpoints(dir: string, session: string): Promise<void> {
  const prefix = `${CHECKPOINT_REFS}/${session}/`;
  const listed = (await git(dir, ["for-each-ref", "--format=%(refname)", prefix])).stdout.toString("utf8");
  const refs = listed.split("\n").filter((ref) => ref.startsWith(prefix));
  for (const ref of refs) await git(dir, ["update-ref", "-d", ref], { config: CONFIG });
}
