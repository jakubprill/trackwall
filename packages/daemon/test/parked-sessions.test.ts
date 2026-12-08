import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ParkedEntry, ParkedSessions } from "../src/modules/agents/parked-sessions.ts";

function entry(session: string, kind: ParkedEntry["kind"], at: string): ParkedEntry {
  return {
    kind,
    title: `session ${session.slice(0, 4)}`,
    handoff: null,
    at,
    branch: "main",
    start: {
      session,
      repo: "shop",
      supervisor: false,
      task: null,
      hasConversation: true,
      view: "terminal",
      model: null,
      javaNavigation: false,
      approvals: "ask",
      checkpoint: null,
      runSettings: null,
    },
  };
}

function id(n: number): string {
  return `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
}

function newFile(now: string) {
  const dir = mkdtempSync(join(tmpdir(), "trackwall-parked-"));
  const path = join(dir, "parked-sessions.json");
  return {
    dir,
    path,
    parked: new ParkedSessions(
      path,
      () => {},
      () => new Date(now),
    ),
  };
}

describe("parked sessions file (ADR-310)", () => {
  test("entries come newest first and survive a new reader of the same file", () => {
    const { path, parked } = newFile("2026-12-08T10:00:00.000Z");
    parked.put(entry(id(1), "parked", "2026-12-01T10:00:00.000Z"));
    parked.put(entry(id(2), "closed", "2026-12-08T09:00:00.000Z"));

    const again = new ParkedSessions(
      path,
      () => {},
      () => new Date("2026-12-08T10:00:00.000Z"),
    );

    expect(again.list().map((e) => e.start.session)).toEqual([id(2), id(1)]);
  });

  test("a closed session goes after seven days, a parked one stays until it is removed", () => {
    const { parked } = newFile("2026-12-08T10:00:00.000Z");
    parked.put(entry(id(1), "parked", "2026-10-01T10:00:00.000Z"));
    parked.put(entry(id(2), "closed", "2026-12-01T09:59:00.000Z"));
    parked.put(entry(id(3), "closed", "2026-12-01T10:01:00.000Z"));

    expect(parked.list().map((e) => e.start.session)).toEqual([id(3), id(1)]);
  });

  test("at most twenty closed sessions stay, the newest, beside any number of parked ones", () => {
    const { parked } = newFile("2026-12-08T10:00:00.000Z");
    for (let n = 1; n <= 25; n++) parked.put(entry(id(n), "closed", `2026-12-08T09:${String(n).padStart(2, "0")}:00.000Z`));
    parked.put(entry(id(99), "parked", "2026-11-01T10:00:00.000Z"));

    const kept = parked.list();

    expect(kept.filter((e) => e.kind === "closed").map((e) => e.start.session)).toEqual(Array.from({ length: 20 }, (_, i) => id(25 - i)));
    expect(kept.at(-1)?.start.session).toBe(id(99));
  });

  test("parking a session again replaces its earlier entry", () => {
    const { parked } = newFile("2026-12-08T10:00:00.000Z");
    parked.put(entry(id(1), "closed", "2026-12-08T09:00:00.000Z"));

    parked.put({ ...entry(id(1), "parked", "2026-12-08T09:30:00.000Z"), title: "Named now" });

    expect(parked.list()).toEqual([expect.objectContaining({ kind: "parked", title: "Named now" })]);
  });

  test("an entry of the supervisor, a task or a session without approvals is a broken file, moved aside", () => {
    const { dir, path, parked } = newFile("2026-12-08T10:00:00.000Z");
    const task = entry(id(1), "parked", "2026-12-08T09:00:00.000Z");
    writeFileSync(path, JSON.stringify({ version: 1, entries: [{ ...task, start: { ...task.start, task: id(2) } }] }));

    expect(parked.list()).toEqual([]);
    expect(existsSync(path)).toBe(false);
    expect(readdirSync(dir).some((name) => name.startsWith("parked-sessions.json.broken-"))).toBe(true);
  });
});
