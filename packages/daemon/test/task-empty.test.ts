import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { EMPTY_TASK_NAME, EMPTY_TASK_PROMPT, taskName } from "@trackwall/protocol";
import type { Agents } from "../src/modules/agents/agents.ts";
import { makeAgents, viewer, waitFor } from "./support/agents.ts";
import { makeRepo } from "./support/git-repo.ts";
import { untilInputBox } from "./support/screen-lines.ts";

// An empty task (ADR-307): the user opens a task without a prompt, its session starts without a first message, and
// the first message the user writes there becomes its prompt. The fake Copilot CLI sends the typed line as `prompt` in
// `userPromptSubmitted`, as the real one does (`contract/copilot-session.contract.ts`).

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups) await cleanup();
});

function startAgents() {
  const made = makeAgents({ shop: makeRepo({ "README.md": "# shop\n" }, "shop") });
  cleanups.push(() => made.procs.stopAll());
  return made;
}

function sessionOf(agents: Agents, task: string): string {
  const [session, ...more] = agents.sessions().sessions.filter((s) => s.task === task && s.run.kind === "running");
  if (!session || more.length > 0) throw new Error(`task ${task} does not have exactly one running session`);
  return session.id;
}

async function untilPrompt(agents: Agents, task: string, prompt: string): Promise<void> {
  const deadline = Date.now() + 20_000;
  while (agents.task(task).prompt !== prompt) {
    if (Date.now() > deadline) throw new Error(`the task's prompt is still ${JSON.stringify(agents.task(task).prompt)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

const storedPrompt = (home: string) => JSON.parse(readFileSync(join(home, "tasks.json"), "utf8")).tasks[0].prompt;

describe.skipIf(process.versions.bun === undefined)("an empty task (real git and PTY, fake Copilot CLI)", () => {
  test("opens its worktree and a session without a first message, and the user's first message there becomes its prompt", async () => {
    const { agents, home } = startAgents();

    const task = await agents.createTask("shop", EMPTY_TASK_PROMPT);

    expect(taskName(task)).toBe(EMPTY_TASK_NAME);
    expect(task.branch).toMatch(/^trackwall\/task-[0-9a-f]{6}$/);
    expect(existsSync(task.worktree)).toBe(true);
    const session = sessionOf(agents, task.id);
    const window = viewer(agents, session);
    await untilInputBox(window, "empty");
    expect(window.text()).toContain(`Argument: --session-id=${task.id}`);
    expect(window.text()).not.toContain("--interactive=");
    expect((await waitFor(agents, session, (s) => s.state !== null, "the session's state")).state?.state).not.toBe("Working");

    window.attachment.input("Fix the login in the shop\r");
    await untilPrompt(agents, task.id, "Fix the login in the shop");

    expect(taskName(agents.task(task.id))).toBe("Fix the login in the shop");
    expect(storedPrompt(home)).toBe("Fix the login in the shop");
    // The branch keeps its name: its worktree's folder is named after it, and the session runs in that folder.
    expect(agents.task(task.id).branch).toBe(task.branch);
    window.attachment.detach();
    await agents.stop(session);
  }, 60_000);

  test("keeps the first message as its prompt when the user writes more", async () => {
    const { agents } = startAgents();
    const task = await agents.createTask("shop", EMPTY_TASK_PROMPT);
    const session = sessionOf(agents, task.id);
    const window = viewer(agents, session);
    await untilInputBox(window, "empty");
    window.attachment.input("Fix the login\r");
    await untilPrompt(agents, task.id, "Fix the login");
    await waitFor(agents, session, (s) => s.state?.state === "Approval", "the first turn's approval");
    window.attachment.input("1");
    await waitFor(agents, session, (s) => s.state?.reason === "hook agentStop", "the end of the first turn");
    await untilInputBox(window, "empty");

    window.attachment.input("Also add a test\r");
    await waitFor(agents, session, (s) => s.state?.state === "Approval", "the second turn's approval");

    expect(window.text()).toContain("Thinking about: Also add a test");
    expect(agents.task(task.id).prompt).toBe("Fix the login");
    window.attachment.detach();
    await agents.stop(session);
  }, 60_000);

  test("stopped before its first message, it starts again as a new conversation under its id, still empty", async () => {
    const { agents } = startAgents();
    const task = await agents.createTask("shop", EMPTY_TASK_PROMPT);
    await untilInputBox(viewer(agents, sessionOf(agents, task.id)), "empty");
    await agents.stop(sessionOf(agents, task.id));

    await agents.resumeTask(task.id);

    const window = viewer(agents, sessionOf(agents, task.id));
    await untilInputBox(window, "empty");
    expect(window.text()).toContain(`Argument: --session-id=${task.id}`);
    expect(window.text()).not.toContain("--resume=");
    expect(agents.task(task.id).prompt).toBe(EMPTY_TASK_PROMPT);
    window.attachment.detach();
  }, 60_000);

  test("in the conversation view it opens without a message, and the user's first message becomes its prompt", async () => {
    const { agents } = startAgents();
    const task = await agents.createTask("shop", EMPTY_TASK_PROMPT, { view: "conversation" });
    const session = sessionOf(agents, task.id);
    await waitFor(agents, session, (s) => s.state?.state === "Input", "the empty conversation");
    expect(agents.task(task.id).prompt).toBe(EMPTY_TASK_PROMPT);

    agents.say(session, "Fix the login");
    await untilPrompt(agents, task.id, "Fix the login");
    await agents.stop(session);
  }, 60_000);

  test("Plan first needs a prompt, so an empty task with it is refused before its worktree exists", async () => {
    const { agents, home } = startAgents();

    await expect(agents.createTask("shop", EMPTY_TASK_PROMPT, { view: "conversation", planFirst: true })).rejects.toThrow(
      "Plan first needs a prompt",
    );
    expect(agents.tasks()).toEqual([]);
    expect(existsSync(join(home, "task-worktrees", "shop"))).toBe(false);
  }, 60_000);
});
