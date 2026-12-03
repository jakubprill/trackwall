import { describe, expect, test } from "bun:test";
import { AgentIdentities, AgentSignature, agentTokenSecret, tokenDaysLeft } from "../src/agent-identity.ts";

const ENTRY = { host: "gitlab.example.com", account: "jprill.ai", variables: ["GITLAB_TOKEN"], expiresAt: null };

describe("agent identities in workspace.yaml (ADR-309)", () => {
  test("each host's token has its own mise variable, with a name mise and Copilot CLI accept and the daemon masks", () => {
    expect(agentTokenSecret("gitlab.example.com")).toBe("TRACKWALL_AGENT_TOKEN_GITLAB_EXAMPLE_COM");
    expect(agentTokenSecret("git.local:8443")).toBe("TRACKWALL_AGENT_TOKEN_GIT_LOCAL_8443");
  });

  test("a host appears once, and a variable is named by one host only, so a session gets one token under it", () => {
    expect(AgentIdentities.safeParse([ENTRY, { ...ENTRY, variables: ["OTHER"] }]).success).toBe(false);
    expect(AgentIdentities.safeParse([ENTRY, { ...ENTRY, host: "gitlab.other.example" }]).success).toBe(false);
    expect(AgentIdentities.safeParse([ENTRY, { ...ENTRY, host: "gitlab.other.example", variables: ["OTHER"] }]).success).toBe(true);
  });

  test("the signature is one line of text", () => {
    expect(AgentSignature.parse("  🤖 AI review  ")).toBe("🤖 AI review");
    expect(AgentSignature.safeParse("two\nlines").success).toBe(false);
    expect(AgentSignature.safeParse("   ").success).toBe(false);
  });

  test("a token's days left are counted between calendar days, and go below zero once it ended", () => {
    expect(tokenDaysLeft("2027-01-01", "2026-12-31")).toBe(1);
    expect(tokenDaysLeft("2026-12-03", "2026-12-03")).toBe(0);
    expect(tokenDaysLeft("2026-12-01", "2026-12-03")).toBe(-2);
  });
});
