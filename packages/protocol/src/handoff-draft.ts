import { z } from "zod";

/**
 * The handoff of a session the user parks (ADR-310): a few lines on what the session found, the next step and what is
 * left uncommitted. The user writes it in Park, or asks the session's agent to write it (`write_park_handoff`, ADR-311),
 * which puts a draft beside the session for the user to read, change and park with.
 */

export const PARKED_HANDOFF_MAX = 4000;

/**
 * The handoff an agent writes: line breaks and tabs but no other control characters, so the draft shows as the agent
 * wrote it and a later "Start from handoff" types nothing the agent did not mean as text.
 */
export const HandoffText = z
  .string()
  .trim()
  .min(1)
  .max(PARKED_HANDOFF_MAX)
  // `refine` instead of `regex`: the pattern would go into the MCP tool's JSON Schema.
  .refine((text) => !/[^\P{Cc}\n\r\t]/u.test(text), {
    message: "the handoff must not contain control characters other than line breaks and tabs",
  });

/** A handoff the user asked the session's agent for: `asked` until the agent writes it, then `written` with its text. */
export const HandoffDraft = z.discriminatedUnion("state", [
  z.object({ state: z.literal("asked"), at: z.iso.datetime() }),
  z.object({ state: z.literal("written"), text: HandoffText, at: z.iso.datetime() }),
]);
export type HandoffDraft = z.infer<typeof HandoffDraft>;
