import { describe, expect, test } from "bun:test";
import {
  agentsApi,
  copyableText,
  EMPTY_TASK_NAME,
  REJECTION_REASON_MAX,
  TaskPrompt,
  TaskTitle,
  taskName,
  visibleText,
} from "../src/agents.ts";

describe("text from an agent", () => {
  test("a task title is one line without control characters", () => {
    expect(TaskTitle.parse("  Add e-mail validation  ")).toBe("Add e-mail validation");
    expect(TaskTitle.safeParse("Add\nvalidation").success).toBe(false);
  });

  test("a prompt from an agent refuses characters a person would not see in the panel, and plain text with emoji passes", () => {
    const fromAgent = visibleText(TaskPrompt);
    expect(fromAgent.parse("Fix the test ✅\nCheck `pnpm test`.")).toBe("Fix the test ✅\nCheck `pnpm test`.");
    for (const hidden of ["\u{E0049}\u{E0047}\u{E004E}", "a\u200Bb", "abc\u202Edef", "line\u2028second", "\u{F0000}"]) {
      expect(fromAgent.safeParse(`Fix the test ${hidden}`).success).toBe(false);
    }
  });

  test("the tool's JSON schema gets no pattern a client without the u flag would not understand", () => {
    const schema = JSON.stringify(visibleText(TaskTitle).toJSONSchema());
    expect(schema).not.toContain("pattern");
  });
});

describe("rejecting a task proposal", () => {
  test("the reason is trimmed, and an empty or missing reason is no reason", () => {
    const parse = (reason?: string) => agentsApi.rejectProposal.request.parse({ proposal: "11111111-1111-4111-8111-111111111111", reason });
    expect(parse("  Do it in billing  ").reason).toBe("Do it in billing");
    expect(parse("   ").reason).toBeUndefined();
    expect(parse().reason).toBeUndefined();
  });

  test(`a reason longer than ${REJECTION_REASON_MAX} characters is refused`, () => {
    const request = { proposal: "11111111-1111-4111-8111-111111111111", reason: "x".repeat(REJECTION_REASON_MAX + 1) };
    expect(agentsApi.rejectProposal.request.safeParse(request).success).toBe(false);
  });
});

describe("text an agent may put on the clipboard (ADR-180)", () => {
  test("line breaks and tabs pass, so a command or a snippet copies as it is", () => {
    expect(copyableText("cd orders\r\n\tmvn verify")).toBe(true);
    expect(copyableText("zażółć gęślą jaźń")).toBe(true);
  });

  test("an escape sequence, DEL, a C1 control or an invisible character is refused, so a paste carries only what the user read", () => {
    // ESC [ 2 0 1 ~ ends a bracketed paste in a terminal, and the rest of the paste would run as typed keys.
    expect(copyableText("ls\u001b[201~rm -rf ~")).toBe(false);
    expect(copyableText("ls\u007f")).toBe(false);
    expect(copyableText(`ls${String.fromCodePoint(0x9b)}2J`)).toBe(false);
    expect(copyableText(`ls${String.fromCodePoint(0x202e)}rm`)).toBe(false);
    expect(copyableText(`ls${String.fromCodePoint(0x2028)}rm`)).toBe(false);
  });
});

describe("an empty task (ADR-307)", () => {
  test("create-task takes no prompt, but not an empty one, which would be a typo", () => {
    const request = { repo: "shop", approvals: "ask" };
    expect(agentsApi.createTask.request.safeParse({ ...request, prompt: null }).success).toBe(true);
    expect(agentsApi.createTask.request.safeParse({ ...request, prompt: "   " }).success).toBe(false);
  });

  test("is named as waiting for its first message until it has a prompt, and a title wins over both", () => {
    expect(taskName({ title: null, prompt: "" })).toBe(EMPTY_TASK_NAME);
    expect(taskName({ title: null, prompt: "Fix the order total" })).toBe("Fix the order total");
    expect(taskName({ title: "Nightly review", prompt: "" })).toBe("Nightly review");
  });
});
