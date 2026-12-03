import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dropCheckpoints, restoreCheckpoint, takeCheckpoint } from "../src/modules/vcs/checkpoint.ts";
import { gitIn, makeRepo } from "./support/git-repo.ts";

// Checkpoints of a repo's working copy (ADR-308), with real git.

const SESSION = "6f1d0a52-2c41-4a8e-9a3f-0c5a1b2d3e4f";
const scratch = () => mkdtempSync(join(tmpdir(), "trackwall-checkpoint-scratch-"));

function shopWithWork(): string {
  const repo = makeRepo({ "README.md": "# shop\n", ".gitignore": "build/\n", "src/cart.ts": "export const cart = 1;\n" }, "shop");
  writeFileSync(join(repo, "src/cart.ts"), "export const cart = 2; // not committed\n");
  writeFileSync(join(repo, "notes.md"), "untracked notes\n");
  gitIn(repo, "add", "notes.md");
  writeFileSync(join(repo, "draft.md"), "an untracked draft\n");
  mkdirSync(join(repo, "build"));
  writeFileSync(join(repo, "build", "out.bin"), "ignored\n");
  return repo;
}

describe("a checkpoint of a repo's working copy", () => {
  test("holds every file as it is, tracked and untracked but not ignored, and leaves the index, branch and files alone", async () => {
    const repo = shopWithWork();
    const statusBefore = gitIn(repo, "status", "--porcelain=v1");
    const headBefore = gitIn(repo, "rev-parse", "HEAD").trim();

    const checkpoint = await takeCheckpoint(repo, SESSION, "start", scratch());

    expect(gitIn(repo, "rev-parse", `refs/trackwall/checkpoints/${SESSION}/start`).trim()).toBe(checkpoint.commit);
    expect(gitIn(repo, "rev-parse", `${checkpoint.commit}^`).trim()).toBe(headBefore);
    expect(gitIn(repo, "show", `${checkpoint.commit}:src/cart.ts`)).toBe("export const cart = 2; // not committed\n");
    expect(gitIn(repo, "show", `${checkpoint.commit}:draft.md`)).toBe("an untracked draft\n");
    expect(gitIn(repo, "show", `${checkpoint.commit}:notes.md`)).toBe("untracked notes\n");
    expect(gitIn(repo, "ls-tree", "-r", "--name-only", checkpoint.commit)).not.toContain("build/");
    expect(gitIn(repo, "status", "--porcelain=v1")).toBe(statusBefore);
    expect(gitIn(repo, "rev-parse", "HEAD").trim()).toBe(headBefore);
    expect(gitIn(repo, "stash", "list")).toBe("");
  });

  test("of a repo without a commit has no parent", async () => {
    const repo = makeRepo({}, "empty");
    writeFileSync(join(repo, "first.md"), "first\n");

    const checkpoint = await takeCheckpoint(repo, SESSION, "start", scratch());

    expect(gitIn(repo, "show", `${checkpoint.commit}:first.md`)).toBe("first\n");
    expect(gitIn(repo, "rev-list", "--count", checkpoint.commit).trim()).toBe("1");
  });

  test("restored, brings back changed and deleted files, keeps new ones, and the working copy before it is another checkpoint", async () => {
    const repo = shopWithWork();
    const start = await takeCheckpoint(repo, SESSION, "start", scratch());
    // What an agent without approvals did since.
    writeFileSync(join(repo, "src/cart.ts"), "export const cart = 3; // the agent's\n");
    rmSync(join(repo, "draft.md"));
    writeFileSync(join(repo, "agent.md"), "a file the agent made\n");
    gitIn(repo, "commit", "-q", "-am", "the agent's commit");
    const headAfterAgent = gitIn(repo, "rev-parse", "HEAD").trim();

    const before = await restoreCheckpoint(repo, SESSION, start.commit, "before-restore-1", scratch());

    expect(readFileSync(join(repo, "src/cart.ts"), "utf8")).toBe("export const cart = 2; // not committed\n");
    expect(readFileSync(join(repo, "draft.md"), "utf8")).toBe("an untracked draft\n");
    expect(readFileSync(join(repo, "agent.md"), "utf8")).toBe("a file the agent made\n");
    expect(gitIn(repo, "rev-parse", "HEAD").trim()).toBe(headAfterAgent);
    expect(gitIn(repo, "show", `${before.commit}:src/cart.ts`)).toBe("export const cart = 3; // the agent's\n");
    expect(gitIn(repo, "rev-parse", `refs/trackwall/checkpoints/${SESSION}/before-restore-1`).trim()).toBe(before.commit);
    expect(existsSync(join(repo, "build", "out.bin"))).toBe(true);
  });

  test("restored with core.autocrlf on, as on Windows, brings back every file's line endings byte for byte", async () => {
    const repo = makeRepo({ "README.md": "# shop\n" }, "shop");
    gitIn(repo, "config", "core.autocrlf", "true");
    writeFileSync(join(repo, "README.md"), "# shop\nwith LF\n");
    writeFileSync(join(repo, "windows.md"), "# made on Windows\r\nwith CRLF\r\n");
    const start = await takeCheckpoint(repo, SESSION, "start", scratch());
    writeFileSync(join(repo, "README.md"), "the agent's\n");
    writeFileSync(join(repo, "windows.md"), "the agent's\r\n");

    await restoreCheckpoint(repo, SESSION, start.commit, "before-restore-1", scratch());

    expect(readFileSync(join(repo, "README.md"), "utf8")).toBe("# shop\nwith LF\n");
    expect(readFileSync(join(repo, "windows.md"), "utf8")).toBe("# made on Windows\r\nwith CRLF\r\n");
  });

  test("dropped, every checkpoint of the session leaves the repo and those of another session stay", async () => {
    const repo = shopWithWork();
    const other = "0b6c9e1a-7d2f-4c3b-8e5a-9f1d2c3b4a5e";
    await takeCheckpoint(repo, SESSION, "start", scratch());
    await takeCheckpoint(repo, SESSION, "before-restore-1", scratch());
    await takeCheckpoint(repo, other, "start", scratch());

    await dropCheckpoints(repo, SESSION);

    expect(gitIn(repo, "for-each-ref", "--format=%(refname)", "refs/trackwall/checkpoints/")).toBe(
      `refs/trackwall/checkpoints/${other}/start\n`,
    );
  });

  test("runs none of the repo's hooks, which an agent may have written", async () => {
    const repo = shopWithWork();
    const ran = join(repo, "..", "hook-ran");
    writeFileSync(join(repo, ".git", "hooks", "reference-transaction"), `#!/bin/sh\ntouch "${ran}"\n`, { mode: 0o755 });
    writeFileSync(join(repo, ".git", "hooks", "post-index-change"), `#!/bin/sh\ntouch "${ran}"\n`, { mode: 0o755 });

    const start = await takeCheckpoint(repo, SESSION, "start", scratch());
    await restoreCheckpoint(repo, SESSION, start.commit, "before-restore-1", scratch());
    await dropCheckpoints(repo, SESSION);

    expect(existsSync(ran)).toBe(false);
  });
});
