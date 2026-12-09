import type { HandoffDraft } from "@trackwall/protocol";

/**
 * A session's handoff draft (ADR-311): the user asked its agent to write the handoff for Park, and the agent's
 * `write_park_handoff` fills it in. It lives as long as the session, so a parked or closed session leaves none behind.
 */
export class HandoffDraftSlot {
  #draft: HandoffDraft | null = null;

  get draft(): HandoffDraft | null {
    return this.#draft;
  }

  /** Whether the agent was asked and has not written it yet, so the daemon's prompt still asks for it. */
  get asked(): boolean {
    return this.#draft?.state === "asked";
  }

  ask(now: Date): void {
    this.#draft = { state: "asked", at: now.toISOString() };
  }

  /** The agent's handoff; a newer one replaces it, asked or not, as the agent may correct itself. */
  write(text: string, now: Date): void {
    this.#draft = { state: "written", text, at: now.toISOString() };
  }
}
