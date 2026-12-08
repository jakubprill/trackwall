import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parkedApi, WriteParkHandoffResult } from "@trackwall/protocol";
import { conversationsDir } from "../src/infra/copilot-home.ts";
import { viewer, waitFor } from "./support/agents.ts";
import { gitIn } from "./support/git-repo.ts";
import { connectSessionClient } from "./support/mcp-client.ts";
import { FAKE_COPILOT, startSessionApi } from "./support/session-api.ts";

// Parked sessions (ADR-310) on the real facade, a real PTY and git, and the fake Copilot CLI, which keeps a conversation
// in `$COPILOT_HOME/session-state/<id>/` from the session's first prompt on, as Copilot CLI does.

const TOKEN = "p".repeat(43);
const daemons: Awaited<ReturnType<typeof startSessionApi>>[] = [];

afterEach(async () => {
  for (const daemon of daemons.splice(0)) await daemon.stop();
}, 30_000);

/** A daemon whose sessions keep their conversations in `copilotHome`; `restartOf` starts the next daemon of a previous one. */
async function startDaemon(copilotHome: string, restartOf?: { home: string; projects: string }) {
  const copilot = { command: FAKE_COPILOT.command, env: () => ({ ...process.env, COPILOT_HOME: copilotHome }) };
  const daemon = await startSessionApi(TOKEN, { repos: { shop: { "README.md": "# shop\n" } }, miseCommand: ["mise"], copilot, restartOf });
  daemons.push(daemon);
  return daemon;
}

async function stopDaemon(daemon: Awaited<ReturnType<typeof startSessionApi>>) {
  daemons.splice(daemons.indexOf(daemon), 1);
  await daemon.stop();
}

/** A repo session in `shop` that has had a prompt, so Copilot CLI keeps its conversation. */
async function sessionWithConversation(daemon: Awaited<ReturnType<typeof startSessionApi>>) {
  const { agents } = daemon.facade;
  const session = await agents.start("shop", "why does the checkout total jump?");
  await waitFor(agents, session.id, (s) => s.state !== null, "the first turn");
  return session;
}

/** The session's screen once it shows the Copilot CLI argument that starts with `prefix`. */
async function argumentOnScreen(daemon: Awaited<ReturnType<typeof startSessionApi>>, id: string, prefix: string) {
  await waitFor(daemon.facade.agents, id, (s) => s.run.kind === "running", "the session started again");
  const window = viewer(daemon.facade.agents, id);
  await waitFor(daemon.facade.agents, id, () => window.text().includes(`Argument: ${prefix}`), `${prefix} on the screen`);
  window.attachment.detach();
  return window.text();
}

describe.skipIf(process.versions.bun === undefined)("parked sessions (real PTY and git, fake Copilot CLI, ADR-310)", () => {
  test("a parked session leaves the list, the next daemon does not resume it, and Resume goes on with its conversation under its id", async () => {
    const copilotHome = mkdtempSync(join(tmpdir(), "trackwall-copilot-home-"));
    const before = await startDaemon(copilotHome);
    const session = await sessionWithConversation(before);

    const parked = await before.post(parkedApi.park, {
      session: session.id,
      title: "Checkout total jumps with a double coupon",
      handoff: "Found the cause in applyCoupon(); next: make it idempotent.",
    });

    expect(parked).toEqual({
      session: session.id,
      kind: "parked",
      repo: "shop",
      title: "Checkout total jumps with a double coupon",
      handoff: "Found the cause in applyCoupon(); next: make it idempotent.",
      at: expect.any(String),
      branch: "main",
      view: "terminal",
      model: null,
      conversationKept: true,
    });
    expect(before.facade.agents.sessions().sessions).toEqual([]);

    await stopDaemon(before);
    // What the stop leaves for the next daemon to resume by itself (ADR-95).
    expect(readFileSync(join(before.home, "resumable-sessions.json"), "utf8")).not.toContain(session.id);
    const after = await startDaemon(copilotHome, { home: before.home, projects: before.projects });
    await after.facade.agents.resumeLeftSessions();

    expect(after.facade.agents.sessions().sessions).toEqual([]);
    expect(await after.post(parkedApi.list, {})).toEqual([parked]);

    const resumed = await after.post(parkedApi.resume, { session: session.id });

    expect(resumed).toMatchObject({ id: session.id, repo: "shop", task: null });
    expect(await argumentOnScreen(after, session.id, "--resume=")).toContain(`Argument: --resume=${session.id}`);
    expect(await after.post(parkedApi.list, {})).toEqual([]);
  }, 60_000);

  test("closing a repo session with a conversation keeps it as closed recently under its window title, to be resumed", async () => {
    const copilotHome = mkdtempSync(join(tmpdir(), "trackwall-copilot-home-"));
    const daemon = await startDaemon(copilotHome);
    const { agents } = daemon.facade;
    const session = await sessionWithConversation(daemon);
    await agents.stop(session.id);

    await agents.dismiss(session.id);

    expect(agents.sessions().sessions).toEqual([]);
    expect(agents.parked()).toEqual([
      expect.objectContaining({ session: session.id, kind: "closed", repo: "shop", handoff: null, branch: "main", conversationKept: true }),
    ]);
    await agents.resumeParked(session.id);
    expect(await argumentOnScreen(daemon, session.id, "--resume=")).toContain(`Argument: --resume=${session.id}`);
    expect(agents.parked()).toEqual([]);
  }, 60_000);

  test("closing a session without a conversation, the supervisor or a task's session keeps nothing", async () => {
    const daemon = await startDaemon(mkdtempSync(join(tmpdir(), "trackwall-copilot-home-")));
    const { agents } = daemon.facade;
    const empty = await agents.start("shop");
    await waitFor(agents, empty.id, (s) => s.state !== null, "the input box");
    const supervisor = await agents.startSupervisor("new", "terminal");
    const task = await agents.createTask("shop", "fix the build");
    const taskSession = agents.sessions().sessions.find((s) => s.task === task.id)?.id;
    if (taskSession === undefined) throw new Error(`task ${task.id} has no session`);
    await waitFor(agents, taskSession, (s) => s.state !== null, "the task's first turn");

    for (const id of [empty.id, supervisor.id, taskSession]) {
      await agents.stop(id);
      await agents.dismiss(id);
    }

    expect(agents.parked()).toEqual([]);
  }, 60_000);

  test("Park refuses the supervisor, a task's session and a session without a conversation, and leaves them running", async () => {
    const daemon = await startDaemon(mkdtempSync(join(tmpdir(), "trackwall-copilot-home-")));
    const { agents } = daemon.facade;
    const empty = await agents.start("shop");
    const supervisor = await agents.startSupervisor("new", "terminal");
    const task = await agents.createTask("shop", "fix the build");
    const taskSession = agents.sessions().sessions.find((s) => s.task === task.id)?.id;
    if (taskSession === undefined) throw new Error(`task ${task.id} has no session`);

    await expect(agents.park(empty.id, "Empty", "")).rejects.toThrow("the session has no conversation yet");
    await expect(agents.park(supervisor.id, "Supervisor", "")).rejects.toThrow("the supervisor goes on with Resume in its panel");
    await expect(agents.park(taskSession, "Task", "")).rejects.toThrow("a task stays on the list; pause it instead");

    expect(agents.parked()).toEqual([]);
    for (const id of [empty.id, supervisor.id, taskSession]) expect(agents.session(id).run.kind).toBe("running");
  }, 60_000);

  test("Resume refuses a session whose conversation Copilot CLI no longer keeps, and keeps its entry with the handoff", async () => {
    const copilotHome = mkdtempSync(join(tmpdir(), "trackwall-copilot-home-"));
    const daemon = await startDaemon(copilotHome);
    const { agents } = daemon.facade;
    const session = await sessionWithConversation(daemon);
    await agents.park(session.id, "Old spike", "Ruled out the batch size.");
    const conversation = join(conversationsDir(copilotHome), session.id);
    expect(existsSync(conversation)).toBe(true);

    rmSync(conversation, { recursive: true, force: true });

    expect(agents.parked()).toEqual([expect.objectContaining({ session: session.id, conversationKept: false })]);
    await expect(agents.resumeParked(session.id)).rejects.toThrow("Copilot CLI no longer keeps this session's conversation");
    expect(agents.parked()).toEqual([expect.objectContaining({ session: session.id, handoff: "Ruled out the batch size." })]);
    expect(agents.sessions().sessions).toEqual([]);
  }, 60_000);

  test("a repo session without approvals is parked asking for them, since its checkpoint goes with it", async () => {
    const copilotHome = mkdtempSync(join(tmpdir(), "trackwall-copilot-home-"));
    const daemon = await startDaemon(copilotHome);
    const { agents } = daemon.facade;
    const session = await agents.start("shop", "map the endpoints", { approvals: "auto" });
    await waitFor(agents, session.id, (s) => s.state !== null, "the first turn");
    await agents.park(session.id, "Endpoint map", "");

    await agents.resumeParked(session.id);

    const screen = await argumentOnScreen(daemon, session.id, "--resume=");
    expect(screen).not.toContain("--allow-all-tools");
    expect(agents.session(session.id).checkpoint).toBeNull();
  }, 60_000);

  test("Remove takes the entry off the list, and a second Resume of a resumed session is refused", async () => {
    const copilotHome = mkdtempSync(join(tmpdir(), "trackwall-copilot-home-"));
    const daemon = await startDaemon(copilotHome);
    const { agents } = daemon.facade;
    const first = await sessionWithConversation(daemon);
    const second = await sessionWithConversation(daemon);
    await agents.park(first.id, "First", "");
    await agents.park(second.id, "Second", "");

    expect(agents.removeParked(first.id).map((e) => e.session)).toEqual([second.id]);
    expect(() => agents.removeParked(first.id)).toThrow(`no parked session ${first.id}`);
    await Promise.all([
      agents.resumeParked(second.id),
      expect(agents.resumeParked(second.id)).rejects.toThrow("the session is already on the Sessions list"),
    ]);
  }, 60_000);

  test("Ask the agent types the request for a handoff, and the agent's write_park_handoff puts it beside the session for Park", async () => {
    const daemon = await startDaemon(mkdtempSync(join(tmpdir(), "trackwall-copilot-home-")));
    const { agents } = daemon.facade;
    const session = await agents.start("shop", "why does the checkout total jump?");
    const window = viewer(agents, session.id);
    // The fake's turn starts with the user's line and asks for an approval; the answer ends it, and the agent waits.
    window.attachment.input("start\r");
    await waitFor(agents, session.id, (s) => s.state?.state === "Approval", "the turn's approval");
    window.attachment.input("1");
    await waitFor(agents, session.id, (s) => s.state?.state === "Input", "the end of the first turn");

    const asked = await daemon.post(parkedApi.askHandoff, { session: session.id });

    expect(asked.handoffDraft).toEqual({ state: "asked", at: expect.any(String) });
    await waitFor(
      agents,
      session.id,
      () =>
        window
          .unwrappedText()
          .includes("The user wants to park this session in Trackwall and come back to it later: call write_park_handoff"),
      "the typed request for a handoff",
    );

    const client = await connectSessionClient(daemon.api.port, daemon.home, session.id);
    const written = await client.callTool({
      name: "write_park_handoff",
      arguments: { handoff: "Found the cause in applyCoupon().\nNext: a test for two coupons; nothing uncommitted." },
    });
    await client.close();
    window.attachment.detach();

    expect(WriteParkHandoffResult.parse(written.structuredContent)).toEqual({ waitsFor: "user_park" });
    expect(agents.session(session.id).handoffDraft).toEqual({
      state: "written",
      text: "Found the cause in applyCoupon().\nNext: a test for two coupons; nothing uncommitted.",
      at: expect.any(String),
    });
  }, 60_000);

  test("Ask the agent is refused where Park is, and write_park_handoff from a task's session is refused", async () => {
    const daemon = await startDaemon(mkdtempSync(join(tmpdir(), "trackwall-copilot-home-")));
    const { agents } = daemon.facade;
    const supervisor = await agents.startSupervisor("new", "terminal");
    const task = await agents.createTask("shop", "fix the build");
    const taskSession = agents.sessions().sessions.find((s) => s.task === task.id)?.id;
    if (taskSession === undefined) throw new Error(`task ${task.id} has no session`);

    await expect(daemon.post(parkedApi.askHandoff, { session: supervisor.id })).rejects.toThrow(
      "the supervisor goes on with Resume in its panel",
    );
    const client = await connectSessionClient(daemon.api.port, daemon.home, taskSession);
    const refused = await client.callTool({ name: "write_park_handoff", arguments: { handoff: "Done." } });
    await client.close();

    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("a task stays on the list; pause it instead");
  }, 60_000);

  test("a session resumed onto another branch than it was parked on is told to look at the repo again, and one on the same branch is not", async () => {
    const copilotHome = mkdtempSync(join(tmpdir(), "trackwall-copilot-home-"));
    const daemon = await startDaemon(copilotHome);
    const { agents } = daemon.facade;
    const moved = await sessionWithConversation(daemon);
    const stayed = await sessionWithConversation(daemon);
    await agents.park(moved.id, "Moved", "");
    await agents.park(stayed.id, "Stayed", "");
    const told = "This session was parked in Trackwall and has just been resumed, and its repo has another branch checked out";

    await agents.resumeParked(stayed.id);
    const stayedWindow = viewer(agents, stayed.id);
    await waitFor(agents, stayed.id, (s) => s.state?.state === "Input", "the resumed session's input box");
    gitIn(join(daemon.projects, "shop"), "checkout", "-q", "-b", "feature/coupons");
    await agents.resumeParked(moved.id);
    const movedWindow = viewer(agents, moved.id);
    await waitFor(agents, moved.id, () => movedWindow.unwrappedText().includes(told), "the typed branch notice");

    expect(stayedWindow.unwrappedText()).not.toContain(told);
    stayedWindow.attachment.detach();
    movedWindow.attachment.detach();
  }, 60_000);
});
