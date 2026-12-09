import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { taskName } from "@trackwall/protocol";
import { daemonSandboxHost } from "../src/modules/agents/copilot-sandbox.ts";
import { ONE_REPO } from "../test/support/session-api.ts";
import { showSessions, useTrackwall, waitForTerminal } from "./support/trackwall-ui.ts";

const PROMPT = "Add a discount to the cart";

// The tasks run in Copilot CLI's sandbox as the daemon sees it, whatever this runner allows (its container runs as root,
// which the sandbox refuses there): the fake Copilot CLI only notes `--sandbox`, and the guard is the daemon's own.
const trackwall = useTrackwall({
  ...ONE_REPO,
  sandboxTasks: "all",
  sandboxHost: { ...daemonSandboxHost(false), platform: "win32" },
});

describe("git paused by hooks a task in the sandbox wrote (ADR-181 addendum)", () => {
  test("the task shows a Git paused notice while its session runs, which shows the hooks and accepts them, and git runs again without ending the task", async () => {
    const { daemon } = trackwall();
    const page = await trackwall().open();
    await showSessions(page);
    await page.getByRole("textbox", { name: "Prompt for the agent" }).fill(PROMPT);
    await page.getByRole("button", { name: "Create task" }).click();
    await waitForTerminal(page, `--interactive=${PROMPT}`);
    const task = daemon.facade.agents.sessions().tasks.find((t) => t.prompt === PROMPT);
    if (task === undefined) throw new Error("the task is not on the list");
    expect(task.sandbox).toBe(true);

    // What husky does on `npm install` in the task: hooks in the git directory every worktree of the repo shares.
    const hooks = join(daemon.projects, "shop", ".git", "hooks");
    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nnpx lint-staged\n");
    writeFileSync(join(hooks, "pre-push"), "#!/bin/sh\nnpm test\n");
    await expect(daemon.facade.agents.taskChanges(task.id)).rejects.toThrow("is paused");

    const notice = page.getByRole("list", { name: "Task notices" }).getByRole("button", { name: "Git paused: 2 hooks changed" });
    await notice.click();
    const section = page.getByRole("region", { name: "Git paused" });
    // Each hook's text folds under its name, to be read before accepting it.
    await section.getByText("added .git/hooks/pre-commit").click();
    await section.getByText("npx lint-staged").waitFor();
    await section.getByText("added .git/hooks/pre-push").click();
    await section.getByText("npm test").waitFor();
    await section.getByRole("button", { name: "Accept these settings" }).click();

    await section.waitFor({ state: "detached" });
    await notice.waitFor({ state: "detached" });
    expect(await daemon.facade.agents.taskChanges(task.id)).toBeDefined();
    expect(existsSync(task.worktree)).toBe(true);
    expect(daemon.facade.agents.sessions().sessions.some((s) => s.task === task.id && s.run.kind === "running")).toBe(true);
  }, 60_000);

  test("the repo's details name the task that paused git and accept the hooks there, so the repo is available again", async () => {
    const { daemon } = trackwall();
    const page = await trackwall().open();
    const task = daemon.facade.agents.sessions().tasks.find((t) => t.prompt === PROMPT);
    if (task === undefined) throw new Error("the task of the first test is not on the list");
    const hooks = join(daemon.projects, "shop", ".git", "hooks");
    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nnpx lint-staged --quiet\n");

    await page
      .getByRole("navigation", { name: "Views" })
      .getByRole("button", { name: /^Repos/ })
      .click();
    await page.getByRole("navigation", { name: "Repo list" }).getByText("shop", { exact: true }).click();
    const section = page.getByRole("main").getByRole("region", { name: "Git paused" });
    await section.getByText("Paused by the task in the sandbox:").waitFor();
    await section.getByText("changed .git/hooks/pre-commit").click();
    await section.getByText("npx lint-staged --quiet").waitFor();
    await section.getByRole("button", { name: "Accept these settings" }).click();
    await section.waitFor({ state: "detached" });
    expect(await daemon.facade.agents.taskChanges(task.id)).toBeDefined();

    // The task's name opens it in Sessions, where the user can also review the next change.
    writeFileSync(join(hooks, "pre-push"), "#!/bin/sh\nnpm run lint\n");
    await section.getByText("changed .git/hooks/pre-push").waitFor();
    await section.getByRole("button", { name: taskName(task) }).click();
    await page.getByRole("list", { name: "Task notices" }).getByRole("button", { name: "Git paused: 1 hook changed" }).waitFor();
  }, 60_000);
});
