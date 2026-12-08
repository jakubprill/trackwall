import { describe, expect, test } from "bun:test";
import { PARKED_TITLE_MAX, parkedTitleOf } from "../src/parked.ts";

describe("the name of a parked session (ADR-310)", () => {
  test("is the window title on one line, or the place when the agent named nothing", () => {
    expect(parkedTitleOf({ repo: "shop", supervisor: false, windowTitle: "Fix the cart\ntotal" })).toBe("Fix the cart total");
    expect(parkedTitleOf({ repo: "shop", supervisor: false, windowTitle: null })).toBe("shop");
    expect(parkedTitleOf({ repo: null, supervisor: false, windowTitle: "  " })).toBe("Free session");
  });

  test("is the place while Copilot CLI shows only its own name as the title", () => {
    expect(parkedTitleOf({ repo: "shop", supervisor: false, windowTitle: "GitHub Copilot" })).toBe("shop");
    expect(parkedTitleOf({ repo: "shop", supervisor: false, windowTitle: " - GitHub Copilot" })).toBe("shop");
  });

  test("leaves out the name Copilot CLI adds after the prompt in its title", () => {
    expect(parkedTitleOf({ repo: "shop", supervisor: false, windowTitle: "Fix the coupon total - GitHub Copilot" })).toBe(
      "Fix the coupon total",
    );
  });

  test("is cut to fit the Parked list", () => {
    expect(parkedTitleOf({ repo: "shop", supervisor: false, windowTitle: "x".repeat(500) }).length).toBeLessThanOrEqual(PARKED_TITLE_MAX);
  });
});
