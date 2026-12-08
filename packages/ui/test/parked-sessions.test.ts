import { describe, expect, test } from "bun:test";
import type { ParkedSession, Repo } from "@trackwall/protocol";
import { parkedPlace, parkedRepoChange, parkedShelves, takesAgentHandoff } from "../src/lib/parked-sessions.ts";

function parked(session: string, kind: ParkedSession["kind"], of: Partial<ParkedSession> = {}): ParkedSession {
  return {
    session,
    kind,
    repo: "shop",
    title: "Checkout total",
    handoff: null,
    at: "2026-12-08T09:00:00.000Z",
    branch: "main",
    view: "terminal",
    model: null,
    conversationKept: true,
    ...of,
  };
}

function repoOn(branch: string | null): Repo {
  return {
    id: "shop",
    path: "/projects/shop",
    remote: null,
    status: {
      kind: "ok",
      branch,
      head: null,
      changes: 0,
      untracked: 0,
      upstream: null,
      fetchedAt: null,
    },
  };
}

describe("parked sessions in the Sessions view (ADR-310)", () => {
  test("the parked sessions and the ones closed recently are two lists, each in the daemon's order", () => {
    const list = [parked("a", "closed"), parked("b", "parked"), parked("c", "closed")];

    expect(parkedShelves(list)).toEqual({ parked: [parked("b", "parked")], closed: [parked("a", "closed"), parked("c", "closed")] });
  });

  test("the place names the repo and the branch it was on, or the projects folder", () => {
    expect(parkedPlace({ repo: "shop", branch: "feature/checkout" })).toBe("shop · feature/checkout");
    expect(parkedPlace({ repo: "shop", branch: null })).toBe("shop");
    expect(parkedPlace({ repo: null, branch: null })).toBe("Free session · projects folder");
  });

  test("Resume warns when the repo is on another branch now, and when it left the projects folder", () => {
    const entry = parked("a", "parked", { branch: "main" });

    expect(parkedRepoChange(entry, [repoOn("release/2.4")])).toBe(
      "shop is now on release/2.4; it was on main when the session left the list. Trackwall tells the agent to look at the repo again when it resumes.",
    );
    expect(parkedRepoChange(entry, [])).toBe("shop is no longer in your projects folder, so the session cannot start there again.");
  });

  test("nothing to warn about on the same branch, while the status loads, or for a free session", () => {
    const entry = parked("a", "parked", { branch: "main" });

    expect(parkedRepoChange(entry, [repoOn("main")])).toBeUndefined();
    expect(parkedRepoChange(entry, undefined)).toBeUndefined();
    expect(parkedRepoChange({ repo: null, branch: null }, [])).toBeUndefined();
  });

  test("the agent's handoff fills the form while the user has written none of their own", () => {
    expect(takesAgentHandoff("", undefined)).toBe(true);
    expect(takesAgentHandoff("  ", undefined)).toBe(true);
    expect(takesAgentHandoff("Found it in applyCoupon().", "Found it in applyCoupon().")).toBe(true);
    expect(takesAgentHandoff("Found it in applyCoupon(). Also check the tax.", "Found it in applyCoupon().")).toBe(false);
    expect(takesAgentHandoff("My own note", undefined)).toBe(false);
  });
});
