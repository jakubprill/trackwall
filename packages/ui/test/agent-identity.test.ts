import { describe, expect, test } from "bun:test";
import { expiryWarning, identitiesText, parseVariables } from "../src/lib/agent-identity.ts";

const IDENTITY = { host: "gitlab.example.com", account: "jprill.ai", variables: ["GITLAB_TOKEN"], expiresAt: "2026-12-20" };

describe("agent identities in Settings (ADR-309)", () => {
  test("the variables field takes names split by commas or spaces, each once", () => {
    expect(parseVariables("GITLAB_TOKEN, GITLAB_PERSONAL_ACCESS_TOKEN GITLAB_TOKEN")).toEqual({
      variables: ["GITLAB_TOKEN", "GITLAB_PERSONAL_ACCESS_TOKEN"],
    });
  });

  test("an empty field or a name Copilot CLI cannot hide is refused with the reason", () => {
    expect(parseVariables(" , ")).toEqual({ problem: "Name at least one variable, e.g. GITLAB_TOKEN." });
    expect(parseVariables("GITLAB_TOKEN, gitlab-token")).toEqual({ problem: "Not a variable name: gitlab-token." });
  });

  test("a saved token warns two weeks before its end, and once it ended", () => {
    expect(expiryWarning(IDENTITY, "2026-12-01")).toBeNull();
    expect(expiryWarning(IDENTITY, "2026-12-19")).toBe("The token expires in 1 day (2026-12-20). Paste a new one before then.");
    expect(expiryWarning(IDENTITY, "2026-12-21")).toBe(
      "The token ended on 2026-12-20, so agents fail to talk to gitlab.example.com. Paste a new one.",
    );
    expect(expiryWarning({ ...IDENTITY, expiresAt: null }, "2026-12-21")).toBeNull();
  });

  test("the folded row names the account on each host, and nothing without one", () => {
    expect(identitiesText([IDENTITY])).toBe("jprill.ai on gitlab.example.com");
    expect(identitiesText([])).toBeNull();
  });
});
