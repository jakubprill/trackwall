import { describe, expect, test } from "bun:test";
import { agentsApi, boardApi } from "@trackwall/protocol";
import { waitFor } from "../test/support/agents.ts";
import { sessionRow, showHome, showSessions, useTrackwall } from "./support/trackwall-ui.ts";

const trackwall = useTrackwall({ repos: { shop: { "README.md": "# shop\n" } }, miseCommand: ["mise"] });

describe("an agent asks to close a Plan item (ADR-306)", () => {
  test("Plan's icon counts the question, Plan lists it, an item's link opens it, and only the user's Close item closes it", async () => {
    const { daemon } = trackwall();
    const project = await daemon.post(boardApi.create, { kind: "project", title: "Checkout redesign", column: "ready" });
    const cache = await daemon.post(boardApi.create, { kind: "item", title: "Cache product prices", parent: project.id, column: "review" });
    // An agent's answer names an item as a link; here the link stands in an idea's notes, which Plan shows as Markdown too.
    await daemon.post(boardApi.create, {
      kind: "item",
      title: "Show the delivery estimate",
      body: `Needs [the price cache](trackwall://item/${cache.id}) first.`,
    });
    const main = await daemon.post(agentsApi.start, { repo: "shop" });
    await waitFor(daemon.facade.agents, main.id, (s) => s.state !== null, "the repo session's first state");
    const agent = await trackwall().agentOf(main.id);
    await agent.callTool({ name: "ask_to_close_item", arguments: { item: cache.id, reason: "The cache is merged and its tests pass." } });

    const page = await trackwall().open();
    // Home is off the view bar by default, so Plan's icon counts the question and Plan lists it first among its places.
    await page.getByRole("button", { name: "Plan (needs you: 1)" }).click();
    const places = page.getByRole("navigation", { name: "Inbox and projects" });
    await places.getByRole("button", { name: /^Asks to close/ }).click();
    const inPlan = page.getByRole("list", { name: "Plan items an agent asks to close" });
    await inPlan.getByText("Checkout redesign").waitFor();
    await inPlan.getByRole("button", { name: "Cache product prices" }).click();
    const question = page.getByRole("region", { name: "The agent asks to close this item" });
    await question.getByText("The cache is merged and its tests pass.").waitFor();
    await page.getByRole("button", { name: /^Inbox/ }).click();
    await page.getByRole("link", { name: "the price cache" }).click();
    await question.waitFor();
    await page.getByRole("heading", { name: "Cache product prices" }).waitFor();
    expect((await daemon.facade.board.item(cache.id)).column).toBe("review");

    await question.getByRole("button", { name: "Close item" }).click();

    await question.waitFor({ state: "detached" });
    expect(await daemon.facade.board.item(cache.id)).toMatchObject({ column: "done", closeRequest: null });
    await page.getByRole("button", { name: "Plan", exact: true }).waitFor();
    await places.getByRole("button", { name: /^Asks to close/ }).waitFor({ state: "detached" });
  }, 60_000);

  test("the session whose agent asks shows the item under its header, even when the agent's answer names none, and its title opens it in Plan", async () => {
    const { daemon } = trackwall();
    const cache = await daemon.post(boardApi.create, { kind: "item", title: "Cache product prices", column: "review" });
    const main = await daemon.post(agentsApi.start, { repo: "shop" });
    await waitFor(daemon.facade.agents, main.id, (s) => s.state !== null, "the repo session's first state");
    const agent = await trackwall().agentOf(main.id);
    // As a real model did: it asks with the tool, then answers only "The Plan item can now be closed in Trackwall."
    await agent.callTool({ name: "ask_to_close_item", arguments: { item: cache.id, reason: "The cache is merged." } });

    const page = await trackwall().open();
    await showSessions(page);
    await sessionRow(page, "shop").first().click();
    const strip = page.getByRole("region", { name: "The agent asks to close Plan items" });
    await strip.getByText("Asks to close in Plan:").waitFor();
    await strip.getByRole("button", { name: "Cache product prices" }).click();

    await page.getByRole("region", { name: "The agent asks to close this item" }).waitFor();
    await page.getByRole("heading", { name: "Cache product prices" }).waitFor();
    const { closeRequest } = await daemon.facade.board.item(cache.id);
    expect(closeRequest).toMatchObject({ session: main.id });
    // The next test reads every question on Home, so this one is answered.
    await daemon.post(boardApi.answerCloseRequest, { item: cache.id, requestedAt: closeRequest?.at ?? "", close: false });
  }, 60_000);

  test("Home, once the user shows it, lists the question with Close and Keep open in the row", async () => {
    const { daemon } = trackwall();
    const idea = await daemon.post(boardApi.create, { kind: "item", title: "Show the delivery estimate" });
    const main = await daemon.post(agentsApi.start, { repo: "shop" });
    await waitFor(daemon.facade.agents, main.id, (s) => s.state !== null, "the repo session's first state");
    const agent = await trackwall().agentOf(main.id);
    await agent.callTool({ name: "ask_to_close_item", arguments: { item: idea.id, reason: "The estimate is on the cart page." } });

    const page = await trackwall().open();
    await showHome(page);
    const asks = page.getByRole("list", { name: "Plan items an agent asks to close" });
    await asks.getByText("Inbox").waitFor();
    await asks.getByText("An agent: The estimate is on the cart page.").waitFor();
    await asks.getByRole("button", { name: "Keep open" }).click();

    await asks.waitFor({ state: "detached" });
    expect(await daemon.facade.board.item(idea.id)).toMatchObject({ column: "ideas", closeRequest: null });
  }, 60_000);
});
