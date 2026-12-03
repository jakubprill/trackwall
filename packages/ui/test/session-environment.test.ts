import { describe, expect, test } from "bun:test";
import {
  ENVIRONMENT_CARD_CLOSED,
  EnvironmentCard,
  type EnvironmentCardState,
  HOVER_CLOSE_MS,
  HOVER_OPEN_MS,
  sessionEnvironmentLines,
  tileEnvironment,
} from "../src/lib/session-environment.ts";

describe("the environment a session got from mise", () => {
  test("groups the names into secrets the agent's tools get, secrets hidden from them and the other variables", () => {
    expect(
      sessionEnvironmentLines({
        variables: ["GITLAB_TOKEN", "JIRA_TOKEN", "MAVEN_OPTS"],
        secrets: ["GITLAB_TOKEN", "JIRA_TOKEN"],
        agentSecrets: ["JIRA_TOKEN"],
        profile: null,
        identities: [],
        problem: null,
      }),
    ).toEqual({
      summary: "3 variables from mise",
      badgeLabel: "3 variables from mise",
      count: 3,
      shared: ["JIRA_TOKEN"],
      hidden: ["GITLAB_TOKEN"],
      other: ["MAVEN_OPTS"],
      writesAs: null,
      problem: null,
    });
  });

  test("says whose name the agent's GitLab tools write under when an agent identity gave them a bot's token (ADR-309)", () => {
    const lines = sessionEnvironmentLines({
      variables: ["GITLAB_TOKEN"],
      secrets: ["GITLAB_TOKEN"],
      agentSecrets: ["GITLAB_TOKEN"],
      profile: null,
      identities: [{ host: "gitlab.example.com", account: "jprill.ai", variables: ["GITLAB_TOKEN"] }],
      problem: null,
    });
    expect(lines?.writesAs).toBe("gitlab.example.com as jprill.ai");
  });

  test("shows nothing when mise gave the session nothing and nothing went wrong", () => {
    expect(
      sessionEnvironmentLines({ variables: [], secrets: [], agentSecrets: [], profile: null, identities: [], problem: null }),
    ).toBeNull();
  });

  test("names the session profile the session started with, also when the profile gave no variable", () => {
    expect(
      sessionEnvironmentLines({
        variables: ["COPILOT_PROVIDER_API_KEY", "COPILOT_PROVIDER_BASE_URL"],
        secrets: ["COPILOT_PROVIDER_API_KEY"],
        agentSecrets: [],
        profile: "byok",
        identities: [],
        problem: null,
      }),
    ).toMatchObject({ summary: "2 variables from mise, profile byok", hidden: ["COPILOT_PROVIDER_API_KEY"] });
    expect(
      sessionEnvironmentLines({ variables: [], secrets: [], agentSecrets: [], profile: "byok", identities: [], problem: null }),
    ).toMatchObject({
      summary: "0 variables from mise, profile byok",
    });
  });

  test("shows why the session lacks mise's environment even when it got no variable", () => {
    expect(
      sessionEnvironmentLines({
        variables: [],
        secrets: [],
        agentSecrets: [],
        profile: null,
        identities: [],
        problem: "shop: mise.toml is not trusted",
      }),
    ).toMatchObject({
      summary: "0 variables from mise",
      badgeLabel: "0 variables from mise, some are missing",
      count: 0,
      problem: "shop: mise.toml is not trusted",
    });
  });
});

/** Timers the test runs by hand: `run(ms)` fires every pending timer due within `ms` of now. */
describe("the environment badge and card on a grid tile (ADR-93, ADR-178)", () => {
  const PROFILE = "Started with no profile; sessions now start with profile byok";
  const lines = sessionEnvironmentLines({
    variables: ["SHOP_REGION"],
    secrets: [],
    agentSecrets: [],
    profile: null,
    identities: [],
    problem: null,
  });

  test("shows no badge when mise gave nothing and the session runs with the current profile", () => {
    expect(tileEnvironment(null, null)).toBeNull();
  });

  test("turns the badge yellow and puts the profile change first on the card", () => {
    expect(tileEnvironment(lines, PROFILE)).toEqual({
      warn: true,
      label: "1 variable from mise, the session profile changed",
      count: 1,
      summary: "1 variable from mise",
      notes: [`${PROFILE}. Open the session to restart it.`],
    });
    expect(tileEnvironment(lines, null)).toMatchObject({ warn: false, label: "1 variable from mise", notes: [] });
  });

  test("shows a badge without a count when only the profile changed", () => {
    expect(tileEnvironment(null, PROFILE)).toEqual({
      warn: true,
      label: "no variables, the session profile changed",
      count: null,
      summary: "No variables from mise",
      notes: [`${PROFILE}. Open the session to restart it.`],
    });
  });
});

function handTimers() {
  let now = 0;
  const pending = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  return {
    timers: {
      set: (run: () => void, ms: number) => {
        next += 1;
        pending.set(next, { at: now + ms, run });
        return next;
      },
      clear: (id: number) => void pending.delete(id),
    },
    run(ms: number) {
      now += ms;
      for (const [id, timer] of [...pending]) {
        if (timer.at > now) continue;
        pending.delete(id);
        timer.run();
      }
    },
  };
}

function card() {
  const clock = handTimers();
  const states: EnvironmentCardState[] = [];
  const environmentCard = new EnvironmentCard((state) => states.push(state), clock.timers);
  return { environmentCard, clock, last: () => states.at(-1) ?? ENVIRONMENT_CARD_CLOSED };
}

describe("the environment card on a grid tile", () => {
  test("passing the mouse over the badge does not show the card", () => {
    const { environmentCard, clock, last } = card();
    environmentCard.enter();
    clock.run(100);
    environmentCard.leave();
    clock.run(1000);
    expect(last()).toEqual({ open: false, pinned: false });
  });

  test("resting the mouse on the badge shows the card, and leaving it hides the card after a moment", () => {
    const { environmentCard, clock, last } = card();
    environmentCard.enter();
    clock.run(HOVER_OPEN_MS);
    expect(last()).toEqual({ open: true, pinned: false });
    environmentCard.leave();
    clock.run(HOVER_CLOSE_MS);
    expect(last()).toEqual({ open: false, pinned: false });
  });

  test("moving the mouse from the badge onto the card keeps the card open", () => {
    const { environmentCard, clock, last } = card();
    environmentCard.enter();
    clock.run(HOVER_OPEN_MS);
    environmentCard.leave();
    clock.run(50);
    environmentCard.enter();
    clock.run(1000);
    expect(last()).toEqual({ open: true, pinned: false });
  });

  test("a click pins the card at once, so that leaving it with the mouse keeps it open", () => {
    const { environmentCard, clock, last } = card();
    environmentCard.enter();
    environmentCard.click();
    expect(last()).toEqual({ open: true, pinned: true });
    environmentCard.leave();
    clock.run(1000);
    expect(last()).toEqual({ open: true, pinned: true });
  });

  test("a second click or Escape closes a pinned card", () => {
    const { environmentCard, last } = card();
    environmentCard.click();
    environmentCard.click();
    expect(last()).toEqual({ open: false, pinned: false });
    environmentCard.click();
    environmentCard.close();
    expect(last()).toEqual({ open: false, pinned: false });
  });
});
