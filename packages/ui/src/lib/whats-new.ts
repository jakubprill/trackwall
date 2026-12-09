import { z } from "zod";
import type { PaletteAction } from "./command-palette.ts";
import type { TipId } from "./tips.ts";

/**
 * What's new (ADR-296): after an update, a strip above the views lists the changes a user should look at, each with
 * "Show", which opens the place it lives in and, for a change with a tip, shows that tip. The strip shows the entries
 * this computer has not seen; "Dismiss" counts every entry as seen. A new computer sees none, as its user meets
 * everything for the first time anyway: Trackwall without a projects folder is a new install.
 *
 * The seen entries are a convenience of this computer in `localStorage`, like the seen tips. Storage can be missing,
 * refuse access or hold anything, so what cannot be read counts as never stored, and a write that fails is forgotten.
 */

/** Where "Show" takes the user: a command of the command palette, which `App` carries out as it does the palette's. */
export type WhatsNewPlace = Extract<PaletteAction<"sessions" | "repos" | "plan">, { kind: "view" | "settings" | "new-session" }>;

/** What "Show" of an entry does: opens the place, and shows the tip there. */
export interface WhatsNewShow {
  place: WhatsNewPlace;
  tip?: TipId;
}

export interface WhatsNewEntry {
  /** Never reused: a computer that saw an entry with this id never shows another one with it. */
  id: string;
  title: string;
  text: string;
  /** None for a change with no place of its own. */
  show?: WhatsNewShow;
}

/**
 * The changes worth a look, newest first. A feature a user should notice after an update adds its entry at the top in
 * the same PR (AGENTS.md), and the oldest entries go when the list would hold more than `WHATS_NEW_MOST`: a computer
 * that skipped that many changes reads the release notes. "Tips" stays last: it is the entry whose Show brings back a
 * tip, which `tips.e2e.ts` checks, so the list always has one.
 */
export const WHATS_NEW: readonly WhatsNewEntry[] = [
  {
    id: "git-paused-notice",
    title: "Git paused shows in the task",
    text: "When an install in a task in the sandbox changes the repo's git hooks, the task and the repo's page in Repos show a yellow Git paused notice naming the task: open it to read the hooks and accept them, without ending the task or stopping its session.",
    show: { place: { kind: "view", view: "sessions" } },
  },
  {
    id: "park-sessions",
    title: "Park a session and come back to it",
    text: "Park puts a session aside with a name and a handoff on where it stopped, which its agent can write for you; it leaves the list, does not come back after an update, and Resume in the Parked tab starts it again with its conversation. A session you close stays under Closed recently for 7 days, and a paused task waits there too.",
    show: { place: { kind: "view", view: "sessions" } },
  },
  {
    id: "session-shows-plan-items-asked-to-close",
    title: "The session names the Plan item its agent asks to close",
    text: "When a session's agent asks you to close a Plan item, a strip under the session's header names it, with Close item and Keep open; its title opens the item in Plan, even when the agent's answer gives no link.",
    show: { place: { kind: "view", view: "sessions" } },
  },
  {
    id: "repo-session-no-approvals",
    title: "No approvals in a repo session",
    text: "A session in a repo's own working copy can run without approvals: Trackwall first saves every file there as a checkpoint you can restore once it has ended, and refuses git push, reset, clean, checkout, restore, switch, stash and rebase.",
    show: { place: { kind: "new-session" } },
  },
  {
    id: "empty-task",
    title: "A task without a prompt",
    text: "Leave the prompt empty and press Open empty task: the task gets its worktree, its agent waits for you, and your first message in its session becomes its prompt.",
    show: { place: { kind: "new-session" } },
  },
  {
    id: "tips",
    title: "Tips",
    text: "A tip explains a feature where you meet it for the first time, such as Own worktree in the New session form.",
    show: { place: { kind: "new-session" }, tip: "own-worktree" },
  },
];

/** The most entries `WHATS_NEW` holds (a test keeps it so): more would push the views down too far. */
export const WHATS_NEW_MOST = 6;

/** Whether the computer is new, from the daemon's projects folder (`undefined` until the daemon says): none is set yet. */
export function isNewComputer(projectsDir: string | null | undefined): boolean | undefined {
  return projectsDir === undefined ? undefined : projectsDir === null;
}

/**
 * The entries the strip lists: the ones this computer has not seen, newest first; none on a new computer that never
 * stored any; `undefined` while it is not known yet whether the computer is new.
 */
export function whatsNewEntries(seen: ReadonlySet<string> | null, newComputer: boolean | undefined): readonly WhatsNewEntry[] | undefined {
  if (seen === null && newComputer === undefined) return undefined;
  if (seen === null && newComputer === true) return [];
  return WHATS_NEW.filter((entry) => !seen?.has(entry.id));
}

/** The `localStorage` key; the `storage` event carries it to the other windows. */
export const WHATS_NEW_SEEN_KEY = "trackwall.whats-new.seen";

const SeenEntries = z.array(z.string());

/** The entries seen on this computer, `null` when it never stored any. */
export function readSeenWhatsNew(storage: () => Pick<Storage, "getItem">): ReadonlySet<string> | null {
  try {
    const stored = storage().getItem(WHATS_NEW_SEEN_KEY);
    if (stored === null) return null;
    const parsed = SeenEntries.safeParse(JSON.parse(stored));
    return parsed.success ? new Set(parsed.data) : null;
  } catch {
    return null;
  }
}

/** Counts every entry of this version as seen; ids of entries gone from the list are not kept. */
export function saveAllWhatsNewSeen(storage: () => Pick<Storage, "setItem">): void {
  try {
    storage().setItem(WHATS_NEW_SEEN_KEY, JSON.stringify(WHATS_NEW.map((entry) => entry.id)));
  } catch {
    // The strip goes away in this window; only the next start shows it again.
  }
}
