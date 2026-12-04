import { describe, expect, test } from "bun:test";
import type { BoardItem, Task } from "@trackwall/protocol";
import { closeRequestAsker, itemPlace, itemsAskedBySession, itemsAskedToClose, openUnder } from "../src/lib/close-requests";

const TASK = "6f1c0a52-5c1f-4c55-9a4e-2f1d7c3b9e10";
const SESSION = "0b7e3f4a-2d6c-4e8b-9a1f-5c3d2e1b0a99";

function item(id: string, fields: Partial<BoardItem>): BoardItem {
  return {
    id,
    kind: "item",
    title: id,
    body: "",
    parent: null,
    column: "ready",
    order: 1,
    repos: [],
    link: null,
    createdBy: { kind: "user" },
    closeRequest: null,
    createdAt: "2026-11-30T09:00:00.000Z",
    updatedAt: "2026-11-30T09:00:00.000Z",
    ...fields,
  };
}

const project = item("checkout", { kind: "project", title: "Checkout redesign" });
const pricing = item("pricing", { title: "Pricing", parent: "checkout" });
const cache = item("cache", {
  title: "Cache product prices",
  parent: "pricing",
  column: "review",
  closeRequest: { reason: "merged", task: TASK, session: SESSION, at: "2026-11-30T10:05:00.000Z" },
});
const expiry = item("expiry", { title: "Make the expiry a setting", parent: "cache" });
const warm = item("warm", { title: "Warm the cache", parent: "cache", column: "done" });
const estimate = item("estimate", {
  title: "Show the delivery estimate",
  closeRequest: { reason: "done in a task", task: null, session: null, at: "2026-11-30T10:01:00.000Z" },
});
const ITEMS = [project, pricing, cache, expiry, warm, estimate];

describe("an agent's question whether to close a Plan item (ADR-306)", () => {
  test("the items asked about come in the order they were asked, and the others are left out", () => {
    expect(itemsAskedToClose(ITEMS).map((it) => it.id)).toEqual(["estimate", "cache"]);
  });

  test("an item's place is the path from its project down to its parent, and an idea's is the inbox", () => {
    expect(itemPlace(ITEMS, cache)).toBe("Checkout redesign › Pricing");
    expect(itemPlace(ITEMS, estimate)).toBe("Inbox");
  });

  test("the asker is the agent of the task named in the request while the task is listed, otherwise an agent", () => {
    const task = { id: TASK, title: "Cache prices", prompt: "cache the prices" } as Task;
    expect(closeRequestAsker({ reason: "merged", task: TASK, session: null, at: "" }, [task])).toBe("The agent of “Cache prices”");
    expect(closeRequestAsker({ reason: "merged", task: TASK, session: null, at: "" }, [])).toBe("An agent");
    expect(closeRequestAsker({ reason: "merged", task: null, session: null, at: "" }, [task])).toBe("An agent");
  });

  test("what stays open under an item is its open children, not the done ones", () => {
    expect(openUnder(ITEMS, cache).map((it) => it.title)).toEqual(["Make the expiry a setting"]);
  });
});

describe("the items a session asked to close, which its strip in the session shows (ADR-306)", () => {
  test("only the questions this session asked, and none for another session or an agent outside Trackwall", () => {
    expect(itemsAskedBySession(ITEMS, SESSION).map((it) => it.title)).toEqual(["Cache product prices"]);
    expect(itemsAskedBySession(ITEMS, "5e2a7c1b-0d3f-4a6e-8b9c-1f2e3d4c5b6a")).toEqual([]);
  });
});
