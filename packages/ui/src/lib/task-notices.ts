import {
  countLabel,
  type HostedProject,
  type MergeRequest,
  mergeRequestNumber,
  type Task,
  type TaskMessage,
  type TaskMiseConfig,
  type TaskRunSettings,
  type Verification,
} from "@trackwall/protocol";
import { mergeRequestStatus } from "./merge-request.ts";
import type { StatusTone } from "./repo-status.ts";
import { verificationOutdatedLabel } from "./verification.ts";

/**
 * The notices of a task: one short line for each section above its terminal (ADR-91), for the strip in the one-entry
 * layout and for the badge and overlay of a grid tile, so both layouts say the same thing. Warnings come first.
 */

/** The task panel's sections above its terminal; a notice names the one it opens. */
export type TaskSection =
  | "git-settings"
  | "included"
  | "shared-files"
  | "mise-config"
  | "messages"
  | "summary"
  | "verification"
  | "merge-request"
  | "service"
  | "mise-runs";

/** `warning` asks the user to act; the others say how something went or that it is there. */
export type TaskNoticeTone = "warning" | "failed" | "passed" | "running" | "info";

export interface TaskNotice {
  section: TaskSection;
  /** Stable while the notice says the same thing; a new key for a warning is a new warning (`newWarnings`). */
  key: string;
  tone: TaskNoticeTone;
  label: string;
  /**
   * The text of a chip of its own in a grid tile's header, for what matters at a glance there: the repo's git settings,
   * with which no git runs there until the user accepts or undoes them, the mise config, whose tasks stop until the user trusts it, a running, passed or failed verification, and the merge request with its
   * pipeline (ADR-154). The rest counts on the badge.
   */
  chip?: string;
}

export interface TaskNoticeInput {
  task: Pick<Task, "included" | "summary">;
  messages: readonly Pick<TaskMessage, "readAt">[];
  /** The other tasks that change the same files, with their names, and how many of the files a merge of the two would conflict in (ADR-230). */
  sharedWith: readonly { task: string; name: string; files: number; conflicts: number }[];
  /**
   * The run settings of the task's repo against those its sandboxed tasks keep (ADR-181 addendum), `undefined` while not
   * checked: while they differ, Trackwall runs no git in the repo.
   */
  runSettings: TaskRunSettings | undefined;
  /** The mise config as the panel shows it: `unavailable` when mise cannot run in the worktree at all. */
  miseConfig: TaskMiseConfig | "unavailable" | undefined;
  verification: Verification | null;
  /** Whether the merge request section shows (the task has a commit). */
  mergeRequest: boolean;
  /** The merge request from the task branch, once the repo host named one. */
  foundMergeRequest: { project: HostedProject; mergeRequest: MergeRequest } | null;
  /** The mise tasks running in the worktree that the panel lists. */
  miseRuns: readonly string[];
}

export function taskNotices(input: TaskNoticeInput): TaskNotice[] {
  const notices = [
    ...runSettingsNotices(input.runSettings),
    ...includedNotices(input.task.included),
    ...input.sharedWith.map(sharedFilesNotice),
    ...miseConfigNotices(input.miseConfig),
    ...messageNotices(input.messages),
    ...(input.task.summary ? [{ section: "summary", key: "summary", tone: "info", label: "Summary" } as const] : []),
    ...verificationNotices(input.verification),
    ...mergeRequestNotices(input.mergeRequest, input.foundMergeRequest),
    ...input.miseRuns.map(
      (name): TaskNotice => ({ section: "mise-runs", key: `mise-run:${name}`, tone: "running", label: `${name} running` }),
    ),
  ];
  return [...notices.filter((n) => n.tone === "warning"), ...notices.filter((n) => n.tone !== "warning")];
}

/** A conflict is a new warning even where the shared files already were one, so a grid tile shows it as a banner again. */
function sharedFilesNotice(shared: TaskNoticeInput["sharedWith"][number]): TaskNotice {
  if (shared.conflicts > 0)
    return {
      section: "shared-files",
      key: `shared-files:${shared.task}:conflict`,
      tone: "warning",
      label: `${countLabel(shared.conflicts, { one: "conflicting file", other: "conflicting files" })} with “${shared.name}”`,
    };
  return {
    section: "shared-files",
    key: `shared-files:${shared.task}`,
    tone: "warning",
    label: `${countLabel(shared.files, { one: "file", other: "files" })} also in “${shared.name}”`,
  };
}

function includedNotices({ files, problems }: Task["included"]): TaskNotice[] {
  const notices: TaskNotice[] = [];
  if (problems.length > 0)
    notices.push({
      section: "included",
      key: "included:problems",
      tone: "warning",
      label: `${countLabel(problems.length, { one: "file", other: "files" })} not copied`,
    });
  if (files.length > 0)
    notices.push({
      section: "included",
      key: "included",
      tone: "info",
      label: countLabel(files.length, { one: "included file", other: "included files" }),
    });
  return notices;
}

/**
 * Git paused in the task's repo by changed run settings: the first warning, since no change, review or merge request
 * works until the user accepts or undoes them. It says hooks when only hooks changed, which a package install writes.
 */
function runSettingsNotices(review: TaskRunSettings | undefined): TaskNotice[] {
  if (!review || review.matches) return [];
  const hooks = review.changes.every((c) => c.place.startsWith(".git/hooks/"));
  const what = hooks ? countLabel(review.changes.length, { one: "hook", other: "hooks" }) : "git settings";
  return [
    {
      section: "git-settings",
      key: `git-settings:${review.digest}`,
      tone: "warning",
      label: `Git paused: ${what} changed`,
      chip: "Git paused",
    },
  ];
}

function miseConfigNotices(config: TaskNoticeInput["miseConfig"]): TaskNotice[] {
  if (config === "unavailable")
    return [{ section: "mise-config", key: "mise-config:unavailable", tone: "warning", label: "mise tasks cannot run here", chip: "mise" }];
  if (!config || config.changes.length === 0) return [];
  return [
    {
      section: "mise-config",
      key: `mise-config:${config.digest}`,
      tone: "warning",
      label: config.neverTrusted ? "mise config not trusted yet" : "The agent changed the mise config",
      chip: "Trust mise",
    },
  ];
}

function messageNotices(messages: TaskNoticeInput["messages"]): TaskNotice[] {
  if (messages.length === 0) return [];
  const unread = messages.filter((m) => m.readAt === null).length;
  const count = countLabel(messages.length, { one: "message", other: "messages" });
  return [{ section: "messages", key: "messages", tone: "info", label: unread > 0 ? `${count}, ${unread} not read` : count }];
}

const VERIFICATION_NOTICE: Record<Verification["state"], { tone: TaskNoticeTone; label: string; chip?: string }> = {
  running: { tone: "running", label: "Verifying", chip: "Verifying" },
  passed: { tone: "passed", label: "Verification passed", chip: "Passed" },
  failed: { tone: "failed", label: "Verification failed", chip: "Failed" },
  cancelled: { tone: "info", label: "Verification cancelled" },
};

function verificationNotices(verification: Verification | null): TaskNotice[] {
  if (!verification) return [];
  // An outdated verdict is about earlier changes (ADR-209): it says so, without the colour of a pass or a failure.
  if (verification.outdated)
    return [
      {
        section: "verification",
        key: "verification",
        tone: "info",
        label: verificationOutdatedLabel(verification.state),
        chip: "Outdated",
      },
    ];
  return [{ section: "verification", key: "verification", ...VERIFICATION_NOTICE[verification.state] }];
}

/**
 * The warnings a grid tile shows on its banner: those the user has not seen yet. `seen` holds the keys of the warnings
 * the tile had when its data first came, and of those the user closed or read in the overlay since.
 */
export function newWarnings(notices: readonly TaskNotice[], seen: ReadonlySet<string>): TaskNotice[] {
  return notices.filter((n) => n.tone === "warning" && !seen.has(n.key));
}

/** `!12 · pipeline failed` with the pipeline's tone while it is open, the merge request's state once merged or closed. */
function mergeRequestNotices(shown: boolean, found: TaskNoticeInput["foundMergeRequest"]): TaskNotice[] {
  if (!shown) return [];
  if (!found) return [{ section: "merge-request", key: "merge-request", tone: "info", label: "Merge request" }];
  const { project, mergeRequest } = found;
  const number = mergeRequestNumber(project, mergeRequest.number);
  const status = mergeRequestStatus(mergeRequest);
  // The chip's word is the bare state, short enough for a narrow tile's header.
  const word = mergeRequest.state === "open" && mergeRequest.pipeline ? mergeRequest.pipeline.state : mergeRequest.state;
  const tone = status.tone ? STATUS_NOTICE_TONE[status.tone] : "info";
  return [{ section: "merge-request", key: "merge-request", tone, label: `${number} · ${status.label}`, chip: `${number} ${word}` }];
}

/** The row's and the panel's tones as notice tones, so the chip and the row never disagree. */
const STATUS_NOTICE_TONE: Record<StatusTone, TaskNoticeTone> = { ok: "passed", warning: "running", error: "failed", review: "info" };

/** A grid tile's header: the notices with a chip of their own, and the rest for the badge. */
export function tileNotices(notices: readonly TaskNotice[]): { chips: TaskNotice[]; others: TaskNotice[] } {
  return { chips: notices.filter((n) => n.chip !== undefined), others: notices.filter((n) => n.chip === undefined) };
}
