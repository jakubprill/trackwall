import { FREE_SESSION, type ParkedSession, type Repo, type Task } from "@trackwall/protocol";
import type { SessionRow, SessionSelection } from "./session-entries.ts";

/**
 * Parked sessions in the Sessions view (ADR-310): the Open and Parked lists, and what changed in
 * a parked session's repo since, which the user should know before Resume.
 */

/** Which list the Sessions view shows: the sessions on the list, or those parked and closed recently. */
export type SessionShelf = "open" | "parked";

/** The parked sessions, which stay until the user removes them, and the ones closed recently, each newest first. */
export function parkedShelves(list: readonly ParkedSession[]): { parked: ParkedSession[]; closed: ParkedSession[] } {
  return { parked: list.filter((e) => e.kind === "parked"), closed: list.filter((e) => e.kind === "closed") };
}

/** Where the parked session worked: its repo and the branch it had, or the projects folder. */
export function parkedPlace(entry: Pick<ParkedSession, "repo" | "branch">): string {
  if (entry.repo === null) return `${FREE_SESSION} · projects folder`;
  return entry.branch === null ? entry.repo : `${entry.repo} · ${entry.branch}`;
}

/**
 * What the user should know before Resume about the repo the session worked in: gone from the projects folder, or on
 * another branch than when it was parked. `undefined` when nothing changed or the repo's status is not known yet.
 * `repos` is the answer for the session's repo: empty when the repo is no longer in the projects folder.
 */
export function parkedRepoChange(entry: Pick<ParkedSession, "repo" | "branch">, repos: readonly Repo[] | undefined): string | undefined {
  if (entry.repo === null || repos === undefined) return undefined;
  const repo = repos.find((r) => r.id === entry.repo);
  if (repo === undefined) return `${entry.repo} is no longer in your projects folder, so the session cannot start there again.`;
  if (repo.status.kind !== "ok" || repo.status.branch === entry.branch) return undefined;
  const now = repo.status.branch ?? "a detached HEAD";
  const then = entry.branch ?? "a detached HEAD";
  return `${entry.repo} is now on ${now}; it was on ${then} when the session left the list. Trackwall tells the agent to look at the repo again when it resumes.`;
}

/**
 * Whether the agent's handoff (ADR-311) goes into the Park form's handoff: while the user has written nothing of their
 * own there, that is while it is empty or still holds the agent's previous handoff, so the user's own words are never
 * replaced.
 */
export function takesAgentHandoff(current: string, lastFromAgent: string | undefined): boolean {
  return current.trim() === "" || current === lastFromAgent;
}

/** The tasks the user paused (ADR-253), which the Parked side lists with the parked sessions, newest pause first. */
export function pausedTasks(tasks: readonly Task[]): Task[] {
  return tasks.filter((t) => t.paused !== null).sort((a, b) => (b.paused?.at ?? "").localeCompare(a.paused?.at ?? ""));
}

/**
 * The rows of the Open side (ADR-312): a paused task is put aside like a parked session, so it leaves the list for the
 * Parked side, except while it is selected (the user opened it there, to read it or press Resume) or while work it
 * delegated sits under it, which would lose its place.
 */
export function openRows(rows: readonly SessionRow[], selection: SessionSelection): SessionRow[] {
  const selected = selection?.kind === "task" ? selection.id : undefined;
  return rows.filter(
    ({ entry, children }) => entry.kind !== "task" || entry.task.paused === null || children > 0 || entry.task.id === selected,
  );
}
