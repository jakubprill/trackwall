import type { DialogAnswer, Session, SessionView } from "@trackwall/protocol";

/** A session as it runs; the list adds what it started with (`ListedSessions`, ADR-308). */
export type SessionRunView = Omit<Session, "checkpoint">;

import type { CopilotHookOutput } from "./copilot-hook-output.ts";
import type { CopilotHookRecord } from "./copilot-hook-record.ts";
import type { CopyRequestSlot } from "./copy-request.ts";
import type { HandoffDraftSlot } from "./handoff-draft.ts";

/**
 * What `Agents` needs of a session in either view (§4.4): `LiveSession` in a terminal (ADR-26) and `AcpSession` in the
 * conversation view (ADR-107). Only attaching a terminal or a conversation view needs to know which one it is.
 */
export interface AgentSession {
  readonly id: string;
  readonly repo: string | null;
  readonly supervisor: boolean;
  readonly task: string | null;
  /** How the session shows; a restart starts it again in the same view. */
  readonly sessionView: SessionView;
  /** Copilot CLI keeps a conversation the session can go on with (ADR-95). */
  readonly hasConversation: boolean;
  /** Copilot CLI's id of the conversation, once there is one (ADR-107). */
  readonly conversation: string | undefined;
  /** What the agent asked to copy (ADR-180); the view shows it while the session runs. */
  readonly copyRequest: CopyRequestSlot;
  /** The handoff the user asked the agent to write for Park (ADR-311); the view shows it while the session runs. */
  readonly handoffDraft: HandoffDraftSlot;
  /** Reads what the session did since the last call; returns whether it is alive. */
  tick(): boolean;
  view(): SessionRunView | undefined;
  /** The daemon's prompt for what waits unread goes to the agent as soon as it can take it (ADR-62, ADR-68). */
  askToRead(): "typed" | "queued";
  /** The user's Deliver now (ADR-159): the prompt is asked for again, even though nothing new arrived. */
  deliverNow(): void;
  /** What a hook of the session answers (ADR-85; the supervisor's situation, ADR-148). */
  hookOutput(record: CopilotHookRecord | undefined): CopilotHookOutput;
  answerDialog(id: string, answer: DialogAnswer): void;
  dispose(): void;
}
