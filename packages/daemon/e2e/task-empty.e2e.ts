import { describe, test } from "bun:test";
import { EMPTY_TASK_NAME } from "@trackwall/protocol";
import { ONE_REPO } from "../test/support/session-api.ts";
import { sessionList, showSessions, typeInTerminal, useTrackwall, waitForTerminal } from "./support/trackwall-ui.ts";

const MESSAGE = "Add a discount to the cart";

const trackwall = useTrackwall(ONE_REPO);

describe("an empty task (ADR-307)", () => {
  test("the user leaves the prompt empty, opens the task, and the first message typed in its terminal names it on the list", async () => {
    const page = await trackwall().open();
    await showSessions(page);

    await page.getByRole("button", { name: "Open empty task" }).click();
    await waitForTerminal(page, "Argument: --session-id=");
    await sessionList(page).getByText(EMPTY_TASK_NAME).first().waitFor();

    await typeInTerminal(page, `${MESSAGE}\r`);
    await waitForTerminal(page, `Thinking about: ${MESSAGE}`);
    await sessionList(page).getByText(MESSAGE).first().waitFor();
    await sessionList(page).getByText(EMPTY_TASK_NAME).waitFor({ state: "detached" });
  });
});
