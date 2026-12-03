import { describe, expect, test } from "bun:test";
import { promptLine, readableWindowTitle } from "../src/modules/agents/window-title.ts";

describe("a prompt in one line", () => {
  test("its lines stay apart, each with single spaces, without the Markdown marks of a heading, a list, a quote, code and bold", () => {
    const prompt = "## Goal\r\nMR !51 (branch `origin/fix`)\n\n- keep  **all** tests\n1. run them\n> as before";
    expect(promptLine(prompt)).toBe("Goal · MR !51 (branch origin/fix) · keep all tests · run them · as before");
  });

  test("a prompt of one line stays as it is", () => {
    expect(promptLine("fix the login test")).toBe("fix the login test");
  });
});

describe("a window title Copilot CLI made from the first prompt", () => {
  test("the prompt it glued together shows in one line, and the rest of the title stays", () => {
    expect(readableWindowTitle("## GoalMR!51 - GitHub Copilot", "## Goal\nMR\t!51")).toBe("Goal · MR !51 - GitHub Copilot");
  });

  test("a title that does not start with the prompt, or comes before it, stays as it is", () => {
    expect(readableWindowTitle("Fixing the login - GitHub Copilot", "## Goal\nMR !51")).toBe("Fixing the login - GitHub Copilot");
    expect(readableWindowTitle("## GoalMR !51 - GitHub Copilot", undefined)).toBe("## GoalMR !51 - GitHub Copilot");
  });
});
