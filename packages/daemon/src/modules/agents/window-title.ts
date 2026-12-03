/**
 * A session's window title as one readable line (§4.4). Copilot CLI titles a terminal session with its first prompt, from
 * which it deletes line breaks and other control characters without leaving a space: "## Goal\nMR !51" becomes
 * "## GoalMR !51 - GitHub Copilot" (the contract test in `copilot-session.contract.ts` pins it). The daemon knows the
 * prompt from its `userPromptSubmitted` hook, so it puts it back as one line (`promptLine`). The conversation view's title
 * keeps the line breaks and goes through `promptLine` whole.
 */

/** The prompt's separate lines in one line. */
const LINE_SEPARATOR = " · ";
/** Markdown marks at the start of a line: quotes, a heading, a list item. */
const LINE_MARKS = /^(>\s*)*(#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)?/;
/** Inline Markdown marks that only say how text looks: code backticks and bold. */
const INLINE_MARKS = /`|\*\*/g;

/**
 * `text` in one line: its non-empty lines, each with its runs of spaces and tabs as one space, joined with " · ",
 * without the Markdown marks of a line's start, backticks and bold.
 */
export function promptLine(text: string): string {
  return text
    .split(/\r?\n|\r/)
    .map((line) => line.trim().replace(LINE_MARKS, "").replace(INLINE_MARKS, "").replace(/\s+/g, " ").trim())
    .filter((line) => line !== "")
    .join(LINE_SEPARATOR);
}

/**
 * `title` with the start that is `firstPrompt` as Copilot CLI glues it replaced by `promptLine(firstPrompt)`; any other
 * title, or one before the prompt is known, as it is.
 */
export function readableWindowTitle(title: string, firstPrompt: string | undefined): string {
  if (firstPrompt === undefined) return title;
  const glued = withoutControlCharacters(firstPrompt);
  if (glued.trim() === "" || !title.startsWith(glued)) return title;
  return promptLine(firstPrompt) + title.slice(glued.length);
}

/** Copilot CLI's title text: C0 control characters (line breaks, tabs) and DEL deleted. */
function withoutControlCharacters(text: string): string {
  return [...text].filter((ch) => (ch.codePointAt(0) ?? 0) >= 0x20 && ch !== "\x7f").join("");
}
