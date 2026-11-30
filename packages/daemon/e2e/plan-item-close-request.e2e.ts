import { describe, expect, test } from "bun:test";
import { agentsApi, boardApi } from "@trackwall/protocol";
import { waitFor } from "../test/support/agents.ts";
import { showHome, useTrackwall } from "./support/trackwall-ui.ts";

const trackwall = useTrackwall({ repos: { shop: { "README.md": "# shop\n" } }, miseCommand: ["mise"] });

describe("an agent asks to close a Plan item (ADR-306)", () => {
  test("the question waits on Home, an item's link opens it in Plan, and only the user's Close item closes it", async () => {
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
    await showHome(page);
    const asks = page.getByRole("list", { name: "Plan items an agent asks to close" });
    await asks.getByText("Checkout redesign").waitFor();
    await asks.getByText("An agent: The cache is merged and its tests pass.").waitFor();
    await asks.getByRole("button", { name: "Cache product prices" }).click();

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
  }, 60_000);
});
