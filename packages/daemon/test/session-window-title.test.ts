import { afterAll, describe, expect, test } from "bun:test";
import { makeAgents, waitFor } from "./support/agents.ts";
import { makeRepo } from "./support/git-repo.ts";

// The window title of a task whose prompt has several lines (§4.4), in both views, through the daemon with the fake
// Copilot CLI; `contract/copilot-session.contract.ts` shows the real one gluing the lines together in a terminal.

const cleanups: (() => Promise<void>)[] = [];
afterAll(async () => {
  for (const cleanup of cleanups) await cleanup();
});

const PROMPT = "## Goal\nMR !51 (branch `origin/fix`)";

function startAgents() {
  const made = makeAgents({ shop: makeRepo({ "README.md": "# shop\n" }, "shop") });
  cleanups.push(() => made.procs.stopAll());
  return made.agents;
}

describe.skipIf(process.versions.bun === undefined)("the window title of a task with a prompt of several lines", () => {
  test("in a terminal it shows the prompt's lines apart, not glued together as Copilot CLI titles the window", async () => {
    const agents = startAgents();
    const task = await agents.createTask("shop", PROMPT);
    const session = agents.sessions().sessions.find((s) => s.task === task.id)?.id ?? "";

    const titled = await waitFor(agents, session, (s) => s.windowTitle?.includes("MR") === true, "the prompt's window title");
    expect(titled.windowTitle).toBe("Goal · MR !51 (branch origin/fix) - GitHub Copilot");
  });

  test("in the conversation view it shows the prompt in one line", async () => {
    const agents = startAgents();
    const task = await agents.createTask("shop", PROMPT, { view: "conversation" });
    const session = agents.sessions().sessions.find((s) => s.task === task.id)?.id ?? "";

    const titled = await waitFor(agents, session, (s) => s.windowTitle !== null, "the conversation's title");
    expect(titled.windowTitle).toBe("Goal · MR !51 (branch origin/fix)");
  });
});
