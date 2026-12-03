import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Client } from "@modelcontextprotocol/client";
import {
  AskToCloseItemResult,
  agentsApi,
  BoardItemResult,
  boardApi,
  GetItemResult,
  ListItemsResult,
  ProposeTaskResult,
} from "@trackwall/protocol";
import { loopbackRequest } from "../src/infra/loopback.ts";
import { viewer, waitFor } from "./support/agents.ts";
import { connectHttpClient, connectSessionClient } from "./support/mcp-client.ts";
import { startSessionApi } from "./support/session-api.ts";
import { SLOW_TEST_TIMEOUT_MS } from "./support/test-timeouts.ts";

const TOKEN = "b".repeat(43);
let daemon: Awaited<ReturnType<typeof startSessionApi>>;
const clients: Client[] = [];

beforeAll(async () => {
  daemon = await startSessionApi(TOKEN);
}, SLOW_TEST_TIMEOUT_MS);

afterAll(async () => {
  for (const client of clients) await client.close();
  await daemon.stop();
}, 30_000);

async function call(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(JSON.stringify(result.content));
  return result.structuredContent;
}

async function outsideAgent(): Promise<Client> {
  const client = await connectHttpClient(daemon.api.port, TOKEN);
  clients.push(client);
  return client;
}

/** The board item follows a review in the background, so its column is waited for. */
async function waitForColumn(item: string, column: string): Promise<void> {
  const until = Date.now() + 5_000;
  while ((await daemon.facade.board.item(item)).column !== column) {
    if (Date.now() > until) throw new Error(`item ${item} did not move to ${column}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** The fake ends a turn after a line and an approval, so the agent is no longer in a turn. */
async function endTurn(session: string): Promise<void> {
  const window = viewer(daemon.facade.agents, session);
  await waitFor(daemon.facade.agents, session, () => window.text().includes("--interactive="), "the screen image");
  window.attachment.input("start\r");
  await approveTurn(session, window);
}

/** Approves the command of the turn under way, or of the one about to start, and waits for the turn to end. */
async function approveTurn(session: string, window = viewer(daemon.facade.agents, session)): Promise<void> {
  await waitFor(daemon.facade.agents, session, (s) => s.state?.state === "Approval", "the approval request");
  window.attachment.input("1");
  await waitFor(daemon.facade.agents, session, (s) => s.state?.reason === "hook agentStop", "the end of the turn");
}

function sessionOf(task: string): string {
  const session = daemon.facade.agents.sessions().sessions.find((s) => s.task === task && s.run.kind === "running");
  if (!session) throw new Error(`task ${task} has no running session`);
  return session.id;
}

describe.skipIf(process.versions.bun === undefined)("the board over MCP (ADR-133, real PTY and git, fake Copilot CLI)", () => {
  test("an agent writes an idea into the inbox, finds it there and moves it to ready, but not further", async () => {
    const agent = await outsideAgent();
    const { item } = BoardItemResult.parse(
      await call(agent, "create_item", { title: "Retry the invoice export", body: "It times out at night.", repos: ["shop"] }),
    );
    expect(item).toMatchObject({ kind: "item", parent: null, column: "ideas", repos: ["shop"], createdBy: { kind: "agent", task: null } });

    const inbox = ListItemsResult.parse(await call(agent, "list_items", { inbox: true, query: "invoice" }));
    expect(inbox.items.map((it) => [it.title, it.excerpt, it.children, it.tasks])).toEqual([
      ["Retry the invoice export", "It times out at night.", 0, 0],
    ]);

    const ready = BoardItemResult.parse(await call(agent, "update_item", { item: item.id, column: "ready" }));
    expect(ready.item.column).toBe("ready");
    await expect(call(agent, "update_item", { item: item.id, column: "done" })).rejects.toThrow("column");
  });

  test("the user's Save from a form opened before an agent's update_item is refused, so the agent's notes stay (ADR-232)", async () => {
    const agent = await outsideAgent();
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Retry the export", body: "Plan: retry three times." });
    // The user presses Edit: the form holds the item as it is now and renames it.
    const form = { title: "Retry the invoice export", body: item.body, link: item.link };
    await call(agent, "update_item", { item: item.id, body: "Plan: retry three times.\n\nFound: the job runs at 02:00." });

    // A save of every field of the form, on the version the edit started from.
    const refused = await loopbackRequest(daemon.api.port, boardApi.update.path, {
      method: "POST",
      token: TOKEN,
      body: JSON.stringify({ item: item.id, ...form, expectedUpdatedAt: item.updatedAt }),
    });

    expect(refused.status).toBe(409);
    expect(JSON.parse(refused.body)).toMatchObject({ ok: false, error: { code: "item_changed" } });
    const kept = await daemon.facade.board.item(item.id);
    expect(kept).toMatchObject({ title: "Retry the export", body: "Plan: retry three times.\n\nFound: the job runs at 02:00." });
    // The user loads the new text, renames it again and saves on that version.
    const saved = await daemon.post(boardApi.update, { item: item.id, ...form, body: kept.body, expectedUpdatedAt: kept.updatedAt });
    expect(saved).toMatchObject({ title: "Retry the invoice export", body: "Plan: retry three times.\n\nFound: the job runs at 02:00." });
  });

  test("a task started on an item works on it, and what its agent writes down lands under that item", async () => {
    const project = await daemon.post(boardApi.create, { kind: "project", title: "Order history", column: "ready" });
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Endpoint in the BFF", parent: project.id, repos: ["shop"] });
    const task = await daemon.post(agentsApi.createTask, { repo: "shop", prompt: "add the endpoint", approvals: "ask", item: item.id });
    expect(task.item).toBe(item.id);

    const session = sessionOf(task.id);
    await waitFor(daemon.facade.agents, session, (s) => s.state !== null, "sessionStart");
    const agent = await connectSessionClient(daemon.api.port, daemon.home, session);
    clients.push(agent);
    const { item: found } = BoardItemResult.parse(await call(agent, "create_item", { title: "Paging is missing in the DTO" }));
    expect(found).toMatchObject({ parent: item.id, column: "ideas", createdBy: { kind: "agent", task: task.id } });

    const read = GetItemResult.parse(await call(agent, "get_item", { item: item.id }));
    expect(read.path).toEqual([{ id: project.id, kind: "project", title: "Order history" }]);
    expect(read.children.map((c) => c.title)).toEqual(["Paging is missing in the DTO"]);
    expect(read.tasks.map((t) => t.id)).toEqual([task.id]);

    await daemon.facade.agents.stop(session);
    await daemon.post(agentsApi.removeTask, { task: task.id, keepBranch: false, discardChanges: true });
  }, 60_000);

  test("a task on an item moves it to In progress, its report_result to In review, and the user's review back; Done stays the user's (ADR-213)", async () => {
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Order list endpoint", column: "ready", repos: ["shop"] });
    const task = await daemon.post(agentsApi.createTask, { repo: "shop", prompt: "add the endpoint", approvals: "ask", item: item.id });
    await waitForColumn(item.id, "in_progress");
    expect(task.inReview).toBe(false);

    const session = sessionOf(task.id);
    await waitFor(daemon.facade.agents, session, (s) => s.state !== null, "sessionStart");
    const agent = await connectSessionClient(daemon.api.port, daemon.home, session);
    clients.push(agent);
    await expect(call(agent, "update_item", { item: item.id, column: "review" })).rejects.toThrow();
    await call(agent, "report_result", { summary: "Added GET /orders with a test." });
    expect(daemon.facade.agents.task(task.id).inReview).toBe(true);
    await waitForColumn(item.id, "review");

    const comment = { path: "README.md", side: "new" as const, line: 1, code: "# shop", text: "Page the list" };
    await daemon.post(agentsApi.sendReview, { task: task.id, comments: [comment] });
    expect(daemon.facade.agents.task(task.id).inReview).toBe(false);
    await waitForColumn(item.id, "in_progress");

    await daemon.post(boardApi.update, { item: item.id, column: "done" });
    await call(agent, "report_result", { summary: "Paged the list." });
    expect((await daemon.facade.board.item(item.id)).column).toBe("done");

    await daemon.facade.agents.stop(session);
    await daemon.post(agentsApi.removeTask, { task: task.id, keepBranch: false, discardChanges: true });
  }, 60_000);

  test("an item with two tasks goes to In review once both have reported, or once the one still at work ends (ADR-213)", async () => {
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Discount in cart and checkout", column: "ready" });
    const first = await daemon.post(agentsApi.createTask, {
      repo: "shop",
      prompt: "discount in the cart",
      approvals: "ask",
      item: item.id,
    });
    const second = await daemon.post(agentsApi.createTask, {
      repo: "shop",
      prompt: "discount at checkout",
      approvals: "ask",
      item: item.id,
    });
    const agents = [];
    for (const task of [first, second]) {
      const session = sessionOf(task.id);
      await waitFor(daemon.facade.agents, session, (s) => s.state !== null, "sessionStart");
      const agent = await connectSessionClient(daemon.api.port, daemon.home, session);
      clients.push(agent);
      agents.push({ agent, session, task });
    }
    const [one, two] = agents;
    if (one === undefined || two === undefined) throw new Error("two task sessions were expected");

    await waitForColumn(item.id, "in_progress");
    await call(one.agent, "report_result", { summary: "The cart shows the discount." });
    await call(two.agent, "report_result", { summary: "Checkout applies the discount." });
    await waitForColumn(item.id, "review");

    await daemon.post(agentsApi.sendReview, {
      task: two.task.id,
      comments: [{ path: "README.md", side: "new" as const, line: 1, code: "# shop", text: "Round the discount" }],
    });
    await waitForColumn(item.id, "in_progress");
    await daemon.facade.agents.stop(two.session);
    await daemon.post(agentsApi.removeTask, { task: two.task.id, keepBranch: false, discardChanges: true });
    await waitForColumn(item.id, "review");

    for (const { session, task } of [one]) {
      await daemon.facade.agents.stop(session);
      await daemon.post(agentsApi.removeTask, { task: task.id, keepBranch: false, discardChanges: true });
    }
  }, 60_000);

  test("removing the last task on an item still in progress puts it back in Ready; one in review stays there (ADR-213)", async () => {
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Fix README typo", column: "ready", repos: ["shop"] });
    const working = await daemon.post(agentsApi.createTask, { repo: "shop", prompt: "fix the typo", approvals: "ask", item: item.id });
    await waitForColumn(item.id, "in_progress");
    await daemon.facade.agents.stop(sessionOf(working.id));
    await daemon.post(agentsApi.removeTask, { task: working.id, keepBranch: false, discardChanges: true });
    await waitForColumn(item.id, "ready");

    const reported = await daemon.post(agentsApi.createTask, { repo: "shop", prompt: "fix the typo", approvals: "ask", item: item.id });
    const session = sessionOf(reported.id);
    await waitFor(daemon.facade.agents, session, (s) => s.state !== null, "sessionStart");
    const agent = await connectSessionClient(daemon.api.port, daemon.home, session);
    clients.push(agent);
    await call(agent, "report_result", { summary: "Fixed the typo." });
    await waitForColumn(item.id, "review");
    await daemon.facade.agents.stop(session);
    await daemon.post(agentsApi.removeTask, { task: reported.id, keepBranch: true, discardChanges: true });
    // The board writes one at a time, so a move the removal asked for would land before this read.
    await daemon.post(boardApi.update, { item: item.id, title: "Fix README typo" });
    expect((await daemon.facade.board.item(item.id)).column).toBe("review");
  }, 60_000);

  test("an agent says its work is over with report_result, and only the user's Close ends the task, keeps its branch and makes its item done (ADR-282)", async () => {
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Order history page", column: "ready", repos: ["shop"] });
    const task = await daemon.post(agentsApi.createTask, { repo: "shop", prompt: "add the page", approvals: "ask", item: item.id });
    expect(task.readyToClose).toBe(false);
    await expect(daemon.post(agentsApi.closeTask, { task: task.id })).rejects.toThrow("has not said its work is over");

    const session = sessionOf(task.id);
    await waitFor(daemon.facade.agents, session, (s) => s.state !== null, "sessionStart");
    const agent = await connectSessionClient(daemon.api.port, daemon.home, session);
    clients.push(agent);
    const { tools } = await agent.listTools();
    expect(tools.map((tool) => tool.name).filter((name) => /close_task|remove_task|end_task/.test(name))).toEqual([]);
    await call(agent, "report_result", { summary: "Added the order history page; the user accepted it.", readyToClose: true });
    expect(daemon.facade.agents.task(task.id)).toMatchObject({ inReview: true, readyToClose: true });
    await waitForColumn(item.id, "review");
    // The agent reports inside its turn: Close waits for the turn to end, so it never cuts the agent's work.
    await expect(daemon.post(agentsApi.closeTask, { task: task.id })).rejects.toThrow("is working again");
    await endTurn(session);

    await daemon.post(agentsApi.closeTask, { task: task.id });

    expect(daemon.facade.agents.findTask(task.id)).toBeUndefined();
    expect(daemon.facade.agents.sessions().sessions.filter((s) => s.task === task.id && s.run.kind !== "exited")).toEqual([]);
    const branches = execFileSync("git", ["branch", "--list", task.branch], { cwd: join(daemon.projects, "shop"), encoding: "utf8" });
    expect(branches.trim()).toBe(task.branch);
    await waitForColumn(item.id, "done");
  }, 60_000);

  test("new work for the agent takes back that its work is over, Keep open leaves the task in review, and Close refuses work it would lose (ADR-282)", async () => {
    const task = await daemon.post(agentsApi.createTask, { repo: "shop", prompt: "fix the footer", approvals: "ask" });
    const session = sessionOf(task.id);
    await endTurn(session);
    const agent = await connectSessionClient(daemon.api.port, daemon.home, session);
    clients.push(agent);

    await call(agent, "report_result", { summary: "Fixed the footer.", readyToClose: true });
    const comment = { path: "README.md", side: "new" as const, line: 1, code: "# shop", text: "Also the header" };
    await daemon.post(agentsApi.sendReview, { task: task.id, comments: [comment] });
    expect(daemon.facade.agents.task(task.id)).toMatchObject({ inReview: false, readyToClose: false });
    // The review reaches the agent as a turn of its own; it ends before Close is tried below, since Close refuses a turn
    // under way, and how soon the review is typed differs between systems.
    await approveTurn(session);

    await call(agent, "report_result", { summary: "Fixed the header too.", readyToClose: true });
    const kept = await daemon.post(agentsApi.keepTaskOpen, { task: task.id });
    expect(kept).toMatchObject({ inReview: true, readyToClose: false });
    await expect(daemon.post(agentsApi.closeTask, { task: task.id })).rejects.toThrow("has not said its work is over");

    await call(agent, "report_result", { summary: "Nothing more to do.", readyToClose: true });
    writeFileSync(join(task.worktree, "notes.txt"), "not committed\n");
    await expect(daemon.post(agentsApi.closeTask, { task: task.id })).rejects.toThrow("uncommitted changes");
    // Refused before anything stopped: the task and its session are as they were.
    expect(daemon.facade.agents.task(task.id).readyToClose).toBe(true);
    expect(daemon.facade.agents.session(session).run.kind).toBe("running");

    await daemon.facade.agents.stop(session);
    await daemon.post(agentsApi.removeTask, { task: task.id, keepBranch: false, discardChanges: true });
  }, 60_000);

  test("a task proposed for an item keeps the item once the user starts it", async () => {
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Health endpoint" });
    const agent = await outsideAgent();
    const { proposal } = ProposeTaskResult.parse(
      await call(agent, "propose_task", { repo: "shop", title: "Add a health endpoint", prompt: "add /health", item: item.id }),
    );
    expect(proposal.item).toBe(item.id);

    const task = await daemon.post(agentsApi.approveProposal, {
      proposal: proposal.id,
      prompt: proposal.prompt,
      model: null,
      approvals: "ask",
    });
    expect(task.item).toBe(item.id);
    // The user started the work by approving it, so the idea is now in progress (ADR-213).
    await waitForColumn(item.id, "in_progress");
    await daemon.facade.agents.stop(sessionOf(task.id));
    await daemon.post(agentsApi.removeTask, { task: task.id, keepBranch: false, discardChanges: true });
  }, 60_000);

  test("an agent asks to close an item with ask_to_close_item; it closes only on the user's Close item, and Keep open only takes the question back", async () => {
    const project = await daemon.post(boardApi.create, { kind: "project", title: "Checkout redesign", column: "ready" });
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Cache product prices", parent: project.id, column: "review" });
    const agent = await outsideAgent();
    // The agent cannot close it itself: update_item moves an item only between ideas and ready.
    await expect(call(agent, "update_item", { item: item.id, column: "done" })).rejects.toThrow();

    const asked = BoardItemResult.parse(
      await call(agent, "ask_to_close_item", { item: item.id, reason: "The cache and its test are merged; review passed." }),
    );
    expect(asked.item).toMatchObject({
      column: "review",
      closeRequest: { reason: "The cache and its test are merged; review passed.", task: null },
    });
    const first = asked.item.closeRequest;
    if (first === null) throw new Error("the item has no close request");
    await daemon.post(boardApi.answerCloseRequest, { item: item.id, requestedAt: first.at, close: false });
    expect(await daemon.facade.board.item(item.id)).toMatchObject({ column: "review", closeRequest: null });

    const again = BoardItemResult.parse(await call(agent, "ask_to_close_item", { item: item.id, reason: "Merged into main now." }));
    const second = again.item.closeRequest;
    if (second === null) throw new Error("the item has no close request");
    // The user answers the question they read: an answer to an older one is refused.
    await expect(daemon.post(boardApi.answerCloseRequest, { item: item.id, requestedAt: first.at, close: true })).rejects.toThrow(
      "the agent asked again",
    );
    await daemon.post(boardApi.answerCloseRequest, { item: item.id, requestedAt: second.at, close: true });
    expect(await daemon.facade.board.item(item.id)).toMatchObject({ column: "done", closeRequest: null });

    await expect(call(agent, "ask_to_close_item", { item: item.id, reason: "Done." })).rejects.toThrow("is already done");
    await expect(call(agent, "ask_to_close_item", { item: project.id, reason: "Done." })).rejects.toThrow("not projects");
  });

  test("a task's agent asks to close an item in its own name, so the user sees which task asks", async () => {
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Make the cache expiry a setting", column: "ready" });
    const task = await daemon.post(agentsApi.createTask, { repo: "shop", prompt: "make the expiry a setting", approvals: "ask" });
    const session = sessionOf(task.id);
    await waitFor(daemon.facade.agents, session, (s) => s.state !== null, "sessionStart");
    const agent = await connectSessionClient(daemon.api.port, daemon.home, session);
    clients.push(agent);

    await call(agent, "ask_to_close_item", { item: item.id, reason: "The expiry is read from pricing.cache-ttl." });

    expect((await daemon.facade.board.item(item.id)).closeRequest).toMatchObject({ task: task.id });
    await daemon.facade.agents.stop(session);
    await daemon.post(agentsApi.removeTask, { task: task.id, keepBranch: false, discardChanges: true });
  }, 60_000);

  test("ask_to_close_item hands back the item as a ready Markdown link and records the asking session, so the user can find the item without the agent's words", async () => {
    const item = await daemon.post(boardApi.create, { kind: "item", title: "Show [beta] prices", column: "review" });
    const repoSession = await daemon.post(agentsApi.start, { repo: "shop" });
    await waitFor(daemon.facade.agents, repoSession.id, (s) => s.state !== null, "sessionStart");
    const agent = await connectSessionClient(daemon.api.port, daemon.home, repoSession.id);
    clients.push(agent);

    const asked = AskToCloseItemResult.parse(await call(agent, "ask_to_close_item", { item: item.id, reason: "Merged; tests pass." }));

    expect(asked.link).toBe(`[Show \\[beta\\] prices](trackwall://item/${item.id})`);
    expect(asked.item.closeRequest).toMatchObject({ task: null, session: repoSession.id });
    await daemon.facade.agents.stop(repoSession.id);
  }, 60_000);

  test("a task or a proposal for an item that is not on the board is refused before anything starts", async () => {
    const missing = "5b0c6a7e-0000-4000-8000-0000000000ff";
    await expect(
      daemon.post(agentsApi.createTask, { repo: "shop", prompt: "add the endpoint", approvals: "ask", item: missing }),
    ).rejects.toThrow(`no board item ${missing}`);
    const agent = await outsideAgent();
    await expect(call(agent, "propose_task", { repo: "shop", title: "Add", prompt: "add", item: missing })).rejects.toThrow("not_found");
    expect(daemon.facade.agents.sessions().tasks).toEqual([]);
  });
});
