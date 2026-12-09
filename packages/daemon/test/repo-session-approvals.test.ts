import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { agentsApi } from "@trackwall/protocol";
import { makeAgents, viewer, waitFor } from "./support/agents.ts";
import { gitIn, makeRepo } from "./support/git-repo.ts";
import { sandboxProgramsFolder } from "./support/sandbox-programs.ts";
import { untilInputBox } from "./support/screen-lines.ts";
import { FAKE_COPILOT, ONE_REPO, startSessionApi } from "./support/session-api.ts";
import { SLOW_TEST_TIMEOUT_MS } from "./support/test-timeouts.ts";

// A repo session without approvals (ADR-308): before its first start the daemon takes a checkpoint of the working copy,
// and every start runs Copilot CLI with --allow-all-tools, the git commands that throw work away refused, and in the
// sandbox where `sandbox.tasks` puts a task without approvals. Real git and PTY, the fake Copilot CLI.

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups) await cleanup();
});

const DENIED = [
  "shell(git push)",
  "shell(git reset)",
  "shell(git clean)",
  "shell(git checkout)",
  "shell(git restore)",
  "shell(git switch)",
  "shell(git stash)",
  "shell(git rebase)",
];

function shopWithWork(): string {
  const repo = makeRepo({ "README.md": "# shop\n", "src/cart.ts": "export const cart = 1;\n" }, "shop");
  writeFileSync(join(repo, "src/cart.ts"), "export const cart = 2; // the user's, not committed\n");
  writeFileSync(join(repo, "draft.md"), "the user's untracked draft\n");
  return repo;
}

function startAgents(repo: string) {
  const projects = mkdtempSync(join(tmpdir(), "trackwall-projects-"));
  const made = makeAgents({ shop: repo }, undefined, projects);
  cleanups.push(() => made.procs.stopAll());
  return made;
}

const checkpointRefs = (repo: string) => gitIn(repo, "for-each-ref", "--format=%(refname) %(objectname)", "refs/trackwall/");

describe.skipIf(process.versions.bun === undefined)("a repo session without approvals (ADR-308)", () => {
  test("takes a checkpoint of the working copy and starts without asking, the git commands that throw work away refused", async () => {
    const repo = shopWithWork();
    const status = gitIn(repo, "status", "--porcelain=v1");
    const { agents } = startAgents(repo);

    const started = await agents.start("shop", undefined, { approvals: "auto" });

    const checkpoint = started.checkpoint;
    if (checkpoint === null) throw new Error("the session has no checkpoint");
    expect(checkpointRefs(repo)).toBe(`refs/trackwall/checkpoints/${started.id}/start ${checkpoint.commit}\n`);
    expect(gitIn(repo, "show", `${checkpoint.commit}:src/cart.ts`)).toBe("export const cart = 2; // the user's, not committed\n");
    expect(gitIn(repo, "show", `${checkpoint.commit}:draft.md`)).toBe("the user's untracked draft\n");
    expect(gitIn(repo, "status", "--porcelain=v1")).toBe(status);
    const window = viewer(agents, started.id);
    await untilInputBox(window, "empty");
    window.attachment.input("tidy the cart\r");
    await waitFor(agents, started.id, (s) => s.state?.reason === "hook agentStop", "the end of the turn without an approval");
    expect(window.text()).toContain("Argument: --allow-all-tools");
    for (const denied of DENIED) expect(window.text()).toContain(`Argument: --deny-tool=${denied}`);
    expect(window.text()).not.toContain("Argument: --sandbox");
    window.attachment.detach();
    await agents.stop(started.id);
  }, 60_000);

  test("a repo session that asks takes no checkpoint and gets none of it", async () => {
    const repo = shopWithWork();
    const { agents } = startAgents(repo);

    const started = await agents.start("shop");

    expect(started.checkpoint).toBeNull();
    expect(checkpointRefs(repo)).toBe("");
    const window = viewer(agents, started.id);
    await waitFor(agents, started.id, () => window.text().includes("Argument: --session-id="), "the arguments");
    expect(window.text()).not.toContain("--allow-all-tools");
    expect(window.text()).not.toContain("--deny-tool=shell(git reset)");
    window.attachment.detach();
    await agents.stop(started.id);
  }, 60_000);

  test("a free session always asks, so one without approvals is refused before anything starts", async () => {
    const { agents } = startAgents(shopWithWork());

    await expect(agents.start(null, undefined, { approvals: "auto" })).rejects.toThrow(
      "a free session always asks for approvals; start it in a repo to run without",
    );
    expect(agents.sessions().sessions).toEqual([]);
  });

  test("restarted, it runs without approvals again with the same checkpoint, and takes no new one", async () => {
    const repo = shopWithWork();
    const { agents } = startAgents(repo);
    const started = await agents.start("shop", undefined, { approvals: "auto" });
    const refs = checkpointRefs(repo);
    const first = viewer(agents, started.id);
    await waitFor(agents, started.id, () => first.text().includes("Argument: --session-id="), "the first start");
    first.attachment.detach();

    const restarted = await agents.restart(started.id);

    expect(restarted.checkpoint).toEqual(started.checkpoint);
    expect(checkpointRefs(repo)).toBe(refs);
    const window = viewer(agents, restarted.id);
    await waitFor(agents, restarted.id, () => window.text().includes("Argument: --allow-all-tools"), "no approvals after the restart");
    window.attachment.detach();
    await agents.stop(restarted.id);
  }, 60_000);

  test("once it has ended, Restore checkpoint brings the user's files back and keeps the agent's in another checkpoint", async () => {
    const repo = shopWithWork();
    const { agents } = startAgents(repo);
    const started = await agents.start("shop", undefined, { approvals: "auto" });
    // What the agent did meanwhile.
    writeFileSync(join(repo, "src/cart.ts"), "export const cart = 3; // the agent's\n");
    await expect(agents.restoreCheckpoint(started.id)).rejects.toThrow(
      "the session is still running; stop it before restoring its checkpoint",
    );

    await agents.stop(started.id);
    const { before } = await agents.restoreCheckpoint(started.id);

    expect(readFileSync(join(repo, "src/cart.ts"), "utf8")).toBe("export const cart = 2; // the user's, not committed\n");
    expect(gitIn(repo, "show", `${before.commit}:src/cart.ts`)).toBe("export const cart = 3; // the agent's\n");
    expect(checkpointRefs(repo)).toContain(`refs/trackwall/checkpoints/${started.id}/before-restore-`);
  }, 60_000);

  test("a session that asks has no checkpoint to restore", async () => {
    const { agents } = startAgents(shopWithWork());
    const started = await agents.start("shop");
    await agents.stop(started.id);

    await expect(agents.restoreCheckpoint(started.id)).rejects.toThrow("the session has no checkpoint");
  }, 60_000);

  test("closed, its checkpoints leave the repo", async () => {
    const repo = shopWithWork();
    const { agents } = startAgents(repo);
    const started = await agents.start("shop", undefined, { approvals: "auto" });
    await agents.stop(started.id);
    expect(checkpointRefs(repo)).toContain(`refs/trackwall/checkpoints/${started.id}/start`);

    await agents.dismiss(started.id);

    const deadline = Date.now() + 10_000;
    while (checkpointRefs(repo) !== "" && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    expect(checkpointRefs(repo)).toBe("");
  }, 60_000);
});

const TOKEN = "s".repeat(43);
let daemon: Awaited<ReturnType<typeof startSessionApi>> | undefined;
afterEach(async () => {
  await daemon?.stop();
  daemon = undefined;
}, 30_000);

const fakeCopilotWithPath = (path: string) => ({ command: FAKE_COPILOT.command, env: () => ({ ...process.env, PATH: path }) });

describe.skipIf(process.versions.bun === undefined)("a repo session without approvals in Copilot CLI's sandbox (ADR-308, ADR-181)", () => {
  test(
    "where sandbox.tasks puts a task without approvals, it runs in the sandbox, as such a task does",
    async () => {
      const path = `${sandboxProgramsFolder()}${delimiter}${process.env.PATH ?? ""}`;
      daemon = await startSessionApi(TOKEN, { ...ONE_REPO, sandboxTasks: "auto", copilot: fakeCopilotWithPath(path) });

      const started = await daemon.post(agentsApi.start, { repo: "shop", approvals: "auto" });

      const window = viewer(daemon.facade.agents, started.id);
      await waitFor(daemon.facade.agents, started.id, () => window.text().includes("Argument: --sandbox"), "the sandbox");
      window.attachment.detach();
    },
    SLOW_TEST_TIMEOUT_MS,
  );

  test(
    "in the sandbox, its repo's run settings guard git there: a hook written into .git after the start refuses git, a restore included",
    async () => {
      const path = `${sandboxProgramsFolder()}${delimiter}${process.env.PATH ?? ""}`;
      daemon = await startSessionApi(TOKEN, { ...ONE_REPO, sandboxTasks: "auto", copilot: fakeCopilotWithPath(path) });
      const { agents } = daemon.facade;
      const repo = join(daemon.projects, "shop");
      const started = await daemon.post(agentsApi.start, { repo: "shop", approvals: "auto" });
      await agents.stop(started.id);
      // What a sandboxed agent could write where Copilot CLI's sandbox grants the repo's git directory (§8).
      writeFileSync(
        join(repo, ".git", "config"),
        `${readFileSync(join(repo, ".git", "config"), "utf8")}[core]\n\tfsmonitor = touch /tmp/ran\n`,
      );

      const refused = agents.restoreCheckpoint(started.id);
      await expect(refused).rejects.toThrow(`git in ${repo} is paused: the repo's git settings that make git run a program changed`);
      // A repo session's guard has no review in the UI, so the way out it names is undoing the change or closing the session.
      await expect(refused).rejects.toThrow(`Undo the change in the repo, or close the repo session ${started.id}, whose guard this is.`);
      expect(checkpointRefs(repo)).not.toContain("before-restore-");
    },
    SLOW_TEST_TIMEOUT_MS,
  );

  test.if(process.platform === "linux")(
    "where the sandbox should run but cannot, it is refused before a checkpoint is taken",
    async () => {
      const noBwrap = mkdtempSync(join(tmpdir(), "trackwall-empty-path-"));
      daemon = await startSessionApi(TOKEN, { ...ONE_REPO, sandboxTasks: "auto", copilot: fakeCopilotWithPath(noBwrap) });

      await expect(daemon.post(agentsApi.start, { repo: "shop", approvals: "auto" })).rejects.toThrow(
        "this session should run in Copilot CLI's sandbox (sandbox.tasks: auto in workspace.yaml)",
      );
      expect(daemon.facade.agents.sessions().sessions).toEqual([]);
      expect(checkpointRefs(join(daemon.projects, "shop"))).toBe("");
    },
    SLOW_TEST_TIMEOUT_MS,
  );
});
