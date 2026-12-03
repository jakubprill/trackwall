import { describe, expect, test } from "bun:test";
import { judgeToken } from "../src/modules/agent-identity/token-judgement.ts";

const TODAY = "2026-12-03";
const BOT = { account: "jprill.ai", bot: true, scopes: ["api"], expiresAt: "2027-05-31" };

describe("what Trackwall makes of a GitLab token for agents (ADR-309)", () => {
  test("a bot's token with only api and an end date passes without a word", () => {
    expect(judgeToken(BOT, "jprill", TODAY)).toEqual({ ...BOT, refusal: null, warnings: [] });
  });

  test("the user's own token is refused, whatever the case of the name", () => {
    expect(judgeToken({ ...BOT, account: "JPrill", bot: false }, "jprill", TODAY).refusal).toBe(
      "This token belongs to you (@jprill), so agents would still write as you. Create a project or group access token instead.",
    );
  });

  test("a token that can act as another user or as an administrator is refused", () => {
    expect(judgeToken({ ...BOT, scopes: ["api", "sudo", "admin_mode"] }, "jprill", TODAY).refusal).toBe(
      "The token has sudo and admin_mode, which lets it act as another user or as an administrator. An agent needs only api.",
    );
  });

  test("a read-only token is refused, since agents could not comment with it", () => {
    expect(judgeToken({ ...BOT, scopes: ["read_api"] }, "jprill", TODAY).refusal).toBe(
      "The token lacks the api scope, so agents could not comment with it.",
    );
  });

  test("a refused token gets no warnings, so the user reads the one thing to fix", () => {
    expect(judgeToken({ ...BOT, scopes: ["read_api"], expiresAt: null }, null, TODAY).warnings).toEqual([]);
  });

  test("an ordinary account, a token without an end and an unknown signed-in user are warnings the user may accept", () => {
    expect(judgeToken({ ...BOT, bot: false, expiresAt: null }, null, TODAY).warnings).toEqual([
      "glab is not signed in to this host, so Trackwall could not check that the token is not yours.",
      "@jprill.ai is an ordinary account, not the bot of a project or group access token: fine only if it is a separate account for agents.",
      "The token never expires. Give it an end date and replace it when it ends.",
    ]);
  });

  test("a token that ends within 14 days is a warning with the day it ends", () => {
    expect(judgeToken({ ...BOT, expiresAt: "2026-12-09" }, "jprill", TODAY).warnings).toEqual([
      "The token expires in 6 days (2026-12-09). Create a new one and paste it here.",
    ]);
    expect(judgeToken({ ...BOT, expiresAt: "2026-12-17" }, "jprill", TODAY).warnings).toEqual([]);
  });
});
