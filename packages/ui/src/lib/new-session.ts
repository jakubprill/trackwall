import {
  CHANGE_PARTS_MAX,
  type ChangePart,
  type ChangeRequest,
  DEFAULT_CHANGE_SESSIONS,
  isFreeSession,
  type Session,
  type TaskApprovals,
} from "@trackwall/protocol";
import { isLive } from "./session-state.ts";

/**
 * What the New session form starts (ADR-100): a task in its own worktree (ADR-31), a repo session in a repo's own
 * working copy, or a free session in the projects folder; all three with the prompt as their first message when there
 * is one. A task without one is empty (ADR-307): the user writes its prompt in its session. A change needs a prompt.
 */

export type NewSessionStart =
  /** `prompt` is `null` for an empty task (ADR-307). */
  | { kind: "task"; repo: string; prompt: string | null }
  | { kind: "change"; title: string; prompt: string; parts: ChangePart[] }
  | { kind: "needs-title" }
  | { kind: "session"; repo: string | null; prompt: string | undefined }
  | { kind: "needs-prompt" }
  | { kind: "needs-repo" };

/** `repo` is `null` for the projects folder; `worktree` is the form's choice, which the projects folder does not have. */
export function newSessionStart(repo: string | null, worktree: boolean, prompt: string): NewSessionStart {
  const text = prompt.trim();
  if (repo !== null && worktree) return { kind: "task", repo, prompt: text === "" ? null : text };
  return { kind: "session", repo, prompt: text === "" ? undefined : text };
}

/** The board item the form starts a task for (ADR-133): its id for `Task.item`, its repos and the prompt to start from. */
export interface FromItem {
  item: string;
  repos: readonly string[];
  prompt: string;
}

/** The form as it opens: in Sessions for a task or a session, from a board item only for a task on that item. */
export interface NewSessionForm {
  heading: string;
  item: string | null;
  repos: readonly string[];
  prompt: string;
  /** Whether the form may start a session, which has no place for an item, and so offers the projects folder. */
  sessions: boolean;
}

export function newSessionForm(fromItem: FromItem | undefined): NewSessionForm {
  return fromItem
    ? { heading: "New task for this item", ...fromItem, sessions: false }
    : { heading: "New task or session for the agent", item: null, repos: [], prompt: "", sessions: true };
}

/** What the form starts; a form for an item only a task, so in the projects folder nothing until a repo is chosen. */
export function formStart(form: NewSessionForm, repo: string | null, worktree: boolean, prompt: string): NewSessionStart {
  if (form.sessions) return newSessionStart(repo, worktree, prompt);
  return repo === null ? { kind: "needs-repo" } : newSessionStart(repo, true, prompt);
}

/**
 * The running sessions that already work where a new session without its own worktree would: the repo sessions in the
 * repo's root, or the free sessions in the projects folder. Two agents in one working copy change each other's files.
 */
export function sessionsInSameFolder(sessions: readonly Session[], repo: string | null): Session[] {
  return sessions.filter((s) => isLive(s) && s.task === null && (repo === null ? isFreeSession(s) : s.repo === repo));
}

/** The first of a board item's repos that the projects folder has (ADR-133), where a task for the item starts. */
export function firstListedRepo(repos: readonly string[], listed: readonly { id: string }[] | undefined): string | undefined {
  return repos.find((id) => listed?.some((r) => r.id === id));
}

/** A repo the user added to a task to make it a change (ADR-171), with what that repo has to do; the repo may be unchosen. */
export interface ChangePartDraft {
  repo: string;
  note: string;
}

/**
 * A task with other repos added is a change (ADR-171): the task's repo is its first part, then the added ones in the
 * order the user put them, which is the order their merge requests are to be merged. The task's repo or one added twice
 * counts once. A change needs a title, which names its branch in every repo.
 */
export function changeStart(start: NewSessionStart, added: readonly ChangePartDraft[], title: string): NewSessionStart {
  if (start.kind !== "task") return start;
  const parts = changePartsOfForm(start.repo, added);
  if (parts.length === 1) return start;
  // Each part's session starts with the change's prompt and its part's note.
  if (start.prompt === null) return { kind: "needs-prompt" };
  const text = title.trim();
  return text === ""
    ? { kind: "needs-title" }
    : { kind: "change", title: text, prompt: start.prompt, parts: parts.slice(0, CHANGE_PARTS_MAX) };
}

/**
 * What the form starts once its options are known: an empty task (ADR-307) with Plan first or a stack trace needs a
 * prompt, since the plan is of the prompt and the trace goes into it.
 */
export function startWithOptions(start: NewSessionStart, options: { planFirst: boolean; stackTrace: boolean }): NewSessionStart {
  const needsPrompt = options.planFirst || options.stackTrace;
  return start.kind === "task" && start.prompt === null && needsPrompt ? { kind: "needs-prompt" } : start;
}

/** Whether the form opens an empty task (ADR-307), which the start button and the note under the options say. */
export function opensEmptyTask(start: NewSessionStart): boolean {
  return start.kind === "task" && start.prompt === null;
}

/** The form's options that every part of a change starts with. */
export type ChangeOptions = Omit<ChangeRequest, "title" | "prompt" | "parts" | "sessions">;

/**
 * The request that starts a change: the change's own fields, without the form's `kind`, which the daemon's strict
 * schema refuses as an unknown key. A change the form starts runs in one session (ADR-265), the daemon's default,
 * named here so the request says what it starts.
 */
export function changeRequest(start: Extract<NewSessionStart, { kind: "change" }>, options: ChangeOptions): ChangeRequest {
  return { title: start.title, prompt: start.prompt, parts: start.parts, ...options, sessions: DEFAULT_CHANGE_SESSIONS };
}

/** The parts the form makes: the task's repo first, then each chosen repo once, in the order the user put them. */
export function changePartsOfForm(first: string, added: readonly ChangePartDraft[]): ChangePart[] {
  const parts: ChangePart[] = [{ repo: first, note: "" }];
  for (const { repo, note } of added) if (repo !== "" && !parts.some((p) => p.repo === repo)) parts.push({ repo, note: note.trim() });
  return parts;
}

/**
 * Whether the form may add one more repo: a change has at most `CHANGE_PARTS_MAX` parts, the task's own repo among them,
 * and each of the `others` repos once.
 */
export function mayAddPart(added: readonly ChangePartDraft[], others: number): boolean {
  return added.length + 1 < CHANGE_PARTS_MAX && added.length < others;
}

/**
 * What the form starts with the repos the user added (`changeStart`), and the repo that is the change's first part, `null`
 * where the form adds no repos: only a task in its own worktree becomes a change, not a session, nor a form waiting for a repo.
 */
export function formChangeStart(
  form: NewSessionForm,
  repo: string | null,
  worktree: boolean,
  prompt: string,
  added: readonly ChangePartDraft[],
  title: string,
): { start: NewSessionStart; firstPart: string | null } {
  const start = formStart(form, repo, worktree, prompt);
  const firstPart = start.kind === "task" ? repo : null;
  return { start: changeStart(start, firstPart === null ? [] : added, title), firstPart };
}

/**
 * The repos the form would start a task in, each from its own default branch (ADR-297): the task's repo (`firstPart`, also
 * before the prompt is typed) and the repos added to make a change; none for a session.
 */
export function formTaskRepos(firstPart: string | null, added: readonly ChangePartDraft[]): string[] {
  return firstPart === null ? [] : changePartsOfForm(firstPart, added).map((part) => part.repo);
}

/**
 * How many tasks the form would start (ADR-248), for the running tasks warning: one for a task, also before its prompt is
 * typed, one per repo for a change (at least the first while its title is missing), none for a session.
 */
export function tasksStarting(start: NewSessionStart): number {
  if (start.kind === "change") return start.parts.length;
  return start.kind === "task" || start.kind === "needs-prompt" || start.kind === "needs-title" ? 1 : 0;
}

/** Whether the form starts a change, with or without its title yet. */
export function startsChange(start: NewSessionStart): boolean {
  return start.kind === "change" || start.kind === "needs-title";
}

/**
 * Whether the form offers a stack trace (ADR-222): only for one task in its own worktree, whose agent writes a failing
 * test first; not for a session, which has no review of its changes, nor for a change across repos.
 */
export function offersStackTrace(start: NewSessionStart): boolean {
  return start.kind === "task" || start.kind === "needs-prompt";
}

/**
 * The pasted stack trace to send with the task: only while its field is open, so a trace the user folded away and no
 * longer sees does not go into the prompt; `null` also when the field is empty or only blank.
 */
export function stackTraceToSend(text: string, open: boolean): string | null {
  return !open || text.trim() === "" ? null : text;
}

/**
 * Where a start without approvals would run (ADR-105, ADR-308): a task or change in its own worktree, a repo session in
 * the repo's working copy, guarded by a checkpoint; `null` for a free session, which always asks.
 */
export function approvalsPlace(start: NewSessionStart): ApprovalsPlace | null {
  if (start.kind !== "session") return "worktree";
  return start.repo === null ? null : "working copy";
}

export type ApprovalsPlace = "worktree" | "working copy";

/** The approvals mode a start sends: the pill's where the form offers it, asking otherwise, so a choice never goes along unseen. */
export function approvalsToSend(start: NewSessionStart, chosen: TaskApprovals): TaskApprovals {
  return approvalsPlace(start) === null ? "ask" : chosen;
}
