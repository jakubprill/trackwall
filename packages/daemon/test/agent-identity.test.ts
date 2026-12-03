import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { agentTokenSecret } from "@trackwall/protocol";
import { DomainError } from "../src/infra/errors.ts";
import { viewer, waitFor } from "./support/agents.ts";
import { fakeHostingClis } from "./support/hosting.ts";
import { startSessionApi } from "./support/session-api.ts";
import { SLOW_TEST_TIMEOUT_MS } from "./support/test-timeouts.ts";

const TOKEN = "f".repeat(43);
const FAKE_MISE = [process.execPath, join(import.meta.dir, "fixtures", "fake-mise.ts")];
const FAKE_COPILOT = [process.execPath, join(import.meta.dir, "fixtures", "fake-copilot-session.ts")];
const HOST = "gitlab.example.com";
const SECRET = agentTokenSecret(HOST);

/** The user's own token, which mise gives every session today and their GitLab tools get through `agentSecrets`. */
const USER_TOKEN = "glpat-user-own-token";
/** The token of a group access token's bot, which the user pastes in Settings. */
const BOT_TOKEN = "glpat-bot-of-a-group-token";

const hosting = fakeHostingClis({
  // Without a token in its environment, glab answers as the account it is signed in as.
  apiResponses: { user: { username: "jprill", bot: false } },
  apiResponsesByToken: {
    [BOT_TOKEN]: {
      user: { username: "jprill.ai", bot: true },
      "personal_access_tokens/self": { scopes: ["api"], expires_at: "2099-05-31" },
    },
    [USER_TOKEN]: {
      user: { username: "jprill", bot: false },
      "personal_access_tokens/self": { scopes: ["api", "write_repository"], expires_at: "2099-01-01" },
    },
  },
});

let daemon: Awaited<ReturnType<typeof startSessionApi>>;

beforeAll(async () => {
  daemon = await startSessionApi(TOKEN, {
    repos: { shop: { "README.md": "# shop\n" } },
    miseCommand: FAKE_MISE,
    hostingClis: hosting.clis,
    copilot: { command: FAKE_COPILOT, env: () => ({ ...process.env, FAKE_COPILOT_SHOW_ENV: "GITLAB_TOKEN" }) },
  });
}, SLOW_TEST_TIMEOUT_MS);

afterAll(async () => {
  await daemon.stop();
});

/** The projects folder's mise config: the user's token as an age value, which mise redacts. */
function projectsMise(config: object = {}): void {
  const file = { tasks: [], env: { GITLAB_TOKEN: USER_TOKEN }, redacted: ["GITLAB_TOKEN"], ...config };
  writeFileSync(join(daemon.projects, "fake-mise.json"), JSON.stringify(file));
}

function workspaceYaml(lines: string): void {
  writeFileSync(
    join(daemon.home, "workspace.yaml"),
    `projectsDir: ${JSON.stringify(daemon.projects)}\nrepoHosts: [{kind: gitlab, host: ${HOST}}]\n${lines}`,
  );
}

/**
 * Starts a free session in the projects folder, where the projects folder's mise config is the whole environment (the
 * fake mise reads one folder), returns what its tools got as `GITLAB_TOKEN` and its instructions, and stops it.
 */
async function sessionSees() {
  const started = await daemon.facade.agents.start(null);
  const window = viewer(daemon.facade.agents, started.id);
  await waitFor(daemon.facade.agents, started.id, () => window.text().includes("Env GITLAB_TOKEN"), "the environment on the screen");
  const line = window.text().match(/Env GITLAB_TOKEN=(\S+)/)?.[1];
  const instructions = readFileSync(join(daemon.home, "sessions", started.id, "instructions", "trackwall.instructions.md"), "utf8");
  window.attachment.detach();
  await daemon.facade.agents.stop(started.id);
  const ended = daemon.facade.agents.session(started.id).run;
  return { token: line, environment: started.environment, instructions, ended };
}

describe.skipIf(process.versions.bun === undefined)("agent identity (ADR-309; real PTY and git, fake mise, glab and Copilot CLI)", () => {
  test("before an identity the session's GitLab tools get the user's token; after one they get the bot's, and the agent signs what it writes", async () => {
    projectsMise();
    workspaceYaml("agentSecrets: [GITLAB_TOKEN]\n");

    const before = await sessionSees();
    expect(before.token).toBe(USER_TOKEN);
    expect(before.environment.identities).toEqual([]);
    expect(before.instructions).not.toContain("Writing on GitLab and GitHub");

    const check = await daemon.facade.agentIdentity.check(HOST, BOT_TOKEN);
    expect(check).toEqual({
      account: "jprill.ai",
      bot: true,
      scopes: ["api"],
      expiresAt: "2099-05-31",
      refusal: null,
      warnings: [],
    });
    const saved = await daemon.facade.agentIdentity.save(HOST, BOT_TOKEN, ["GITLAB_TOKEN", "GITLAB_PERSONAL_ACCESS_TOKEN"]);
    daemon.facade.agentIdentity.setSignature("🤖 AI review, requested by @jprill");
    expect(saved.identities).toEqual([
      { host: HOST, account: "jprill.ai", variables: ["GITLAB_TOKEN", "GITLAB_PERSONAL_ACCESS_TOKEN"], expiresAt: "2099-05-31" },
    ]);
    // The token went to mise through stdin and is kept only there: never in workspace.yaml.
    expect(readFileSync(join(daemon.projects, "calls.log"), "utf8")).toContain(`set ${SECRET}\n`);
    expect(readFileSync(join(daemon.home, "workspace.yaml"), "utf8")).not.toContain(BOT_TOKEN);
    // glab got the token in its environment only, never as an argument.
    expect(JSON.stringify(hosting.calls())).not.toContain(BOT_TOKEN);

    const after = await sessionSees();
    expect(after.token).toBe(BOT_TOKEN);
    expect(after.environment.identities).toEqual([
      { host: HOST, account: "jprill.ai", variables: ["GITLAB_TOKEN", "GITLAB_PERSONAL_ACCESS_TOKEN"] },
    ]);
    expect(after.environment.agentSecrets).toEqual(["GITLAB_PERSONAL_ACCESS_TOKEN", "GITLAB_TOKEN"]);
    expect(after.instructions).toContain(`On ${HOST} your GitLab tools act as jprill.ai`);
    expect(after.instructions).toContain("  🤖 AI review, requested by @jprill");
    // What the daemon keeps of the ended session masks the bot's token like any secret.
    if (after.ended.kind !== "exited") throw new Error(`the session did not end: ${after.ended.kind}`);
    expect(after.ended.lastLines.join("\n")).toContain("Env GITLAB_TOKEN=***");
    expect(after.ended.lastLines.join("\n")).not.toContain(BOT_TOKEN);

    // Removing the identity gives the session the user's token again.
    daemon.facade.agentIdentity.remove(HOST);
    expect((await sessionSees()).token).toBe(USER_TOKEN);
  }, 90_000);

  test("the user's own token is refused before anything is kept", async () => {
    projectsMise();
    workspaceYaml("");
    const check = await daemon.facade.agentIdentity.check(HOST, USER_TOKEN);
    expect(check.refusal).toBe(
      "This token belongs to you (@jprill), so agents would still write as you. Create a project or group access token instead.",
    );
    await expect(daemon.facade.agentIdentity.save(HOST, USER_TOKEN, ["GITLAB_TOKEN"])).rejects.toBeInstanceOf(DomainError);
    expect(readFileSync(join(daemon.projects, "fake-mise.json"), "utf8")).not.toContain(SECRET);
    expect(daemon.facade.agentIdentity.state().identities).toEqual([]);
  });

  test("a token the repo host does not know is refused with the repo host's answer", async () => {
    workspaceYaml("");
    await expect(daemon.facade.agentIdentity.check(HOST, "glpat-unknown-token")).rejects.toThrow(`${HOST} did not accept the token: `);
  });

  test("when mise cannot encrypt the token, nothing is saved and the user reads mise's reason", async () => {
    projectsMise({ setError: "no age recipients: create ~/.config/mise/age.txt" });
    workspaceYaml("");
    await expect(daemon.facade.agentIdentity.save(HOST, BOT_TOKEN, ["GITLAB_TOKEN"])).rejects.toThrow(
      "no age recipients: create ~/.config/mise/age.txt",
    );
    expect(daemon.facade.agentIdentity.state().identities).toEqual([]);
  });

  test("an identity whose token mise does not give the session leaves it on the user's token and says so", async () => {
    projectsMise();
    workspaceYaml(
      `agentSecrets: [GITLAB_TOKEN]\nagentIdentity:\n  - {host: ${HOST}, account: jprill.ai, variables: [GITLAB_TOKEN], expiresAt: null}\n`,
    );
    const seen = await sessionSees();
    expect(seen.token).toBe(USER_TOKEN);
    expect(seen.environment.identities).toEqual([]);
    expect(seen.environment.problem).toBe(`mise gives no token of jprill.ai here, so agents talk to ${HOST} as you`);
  }, 60_000);
});
