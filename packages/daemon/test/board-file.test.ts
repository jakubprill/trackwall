import { describe, expect, test } from "bun:test";
import type { BoardItem } from "@trackwall/protocol";
import { itemIdOfFile, readItemFile, writeItemFile } from "../src/modules/board/board-file.ts";

const ITEM: BoardItem = {
  id: "5b0c6a7e-0000-4000-8000-000000000001",
  kind: "item",
  title: "History endpoint in the BFF",
  body: "GET /orders/history\n\n- paging like invoices\n",
  parent: "5b0c6a7e-0000-4000-8000-000000000000",
  column: "ready",
  order: 2.5,
  repos: ["orders-bff"],
  link: "https://tracker.example/browse/SHOP-412",
  createdBy: { kind: "agent", task: null },
  closeRequest: null,
  createdAt: "2026-10-29T20:00:00.000Z",
  updatedAt: "2026-10-29T20:05:00.000Z",
};

describe("a board item's file", () => {
  test("is YAML frontmatter with the fields and the body below it, and reads back as the same item", () => {
    const text = writeItemFile(ITEM);
    expect(text.startsWith("---\nid: 5b0c6a7e-0000-4000-8000-000000000001\n")).toBe(true);
    expect(text.endsWith("---\nGET /orders/history\n\n- paging like invoices\n")).toBe(true);
    expect(readItemFile(ITEM.id, text)).toEqual({ item: ITEM });
  });

  test("keeps an agent's close request in the frontmatter, and a file without one reads as an item nobody asked about (ADR-306)", () => {
    const asked: BoardItem = {
      ...ITEM,
      closeRequest: {
        reason: "Merged; tests pass.",
        task: "6f1c0a52-5c1f-4c55-9a4e-2f1d7c3b9e10",
        session: "0b7e3f4a-2d6c-4e8b-9a1f-5c3d2e1b0a99",
        at: "2026-11-30T10:00:00.000Z",
      },
    };
    const text = writeItemFile(asked);
    expect(text).toContain("closeRequest:");
    expect(readItemFile(ITEM.id, text)).toEqual({ item: asked });
    expect(writeItemFile(ITEM)).not.toContain("closeRequest");
  });

  test("a close request written before the request named its session reads as asked by no session (ADR-306)", () => {
    const asked: BoardItem = { ...ITEM, closeRequest: { reason: "Merged.", task: null, session: null, at: "2026-11-30T10:00:00.000Z" } };
    const older = writeItemFile(asked).replace(/^ {2}session: null\n/m, "");
    expect(older).not.toContain("session:");
    expect(readItemFile(ITEM.id, older)).toEqual({ item: asked });
  });

  test("edited by hand on Windows, with CRLF line ends and nothing after the frontmatter, it still reads", () => {
    const text = writeItemFile({ ...ITEM, body: "" })
      .replace(/\n/g, "\r\n")
      .replace(/---\r\n$/, "---");
    expect(readItemFile(ITEM.id, text)).toEqual({ item: { ...ITEM, body: "" } });
  });

  test("a file whose frontmatter names another item, has no frontmatter or breaks the schema holds no item", () => {
    expect(readItemFile("5b0c6a7e-0000-4000-8000-0000000000ff", writeItemFile(ITEM))).toEqual({
      problem: "the frontmatter names item 5b0c6a7e-0000-4000-8000-000000000001, not the file's 5b0c6a7e-0000-4000-8000-0000000000ff",
    });
    expect(readItemFile(ITEM.id, "# just notes\n")).toEqual({ problem: "the file does not start with --- and its frontmatter" });
    expect(readItemFile(ITEM.id, "---\nid: x\n")).toEqual({ problem: "the frontmatter has no closing ---" });
    expect(readItemFile(ITEM.id, writeItemFile(ITEM).replace("column: ready", "column: someday"))).toMatchObject({
      problem: expect.stringContaining("column"),
    });
  });

  test("a file written by hand holds no more than the board itself accepts: one-line title, an http(s) link, a body within its limit", () => {
    expect(readItemFile(ITEM.id, writeItemFile({ ...ITEM, title: "two\nlines" }))).toMatchObject({
      problem: expect.stringContaining("title"),
    });
    expect(readItemFile(ITEM.id, writeItemFile({ ...ITEM, link: "javascript:alert(1)" }))).toMatchObject({
      problem: expect.stringContaining("link"),
    });
    expect(readItemFile(ITEM.id, writeItemFile({ ...ITEM, body: "x".repeat(20_001) }))).toMatchObject({
      problem: expect.stringContaining("20000"),
    });
  });

  test("only <uuid>.md files in the folder are items", () => {
    expect(itemIdOfFile(`${ITEM.id}.md`)).toBe(ITEM.id);
    expect(itemIdOfFile(`${ITEM.id}.md.4242.tmp`)).toBeUndefined();
    expect(itemIdOfFile("README.md")).toBeUndefined();
  });
});
