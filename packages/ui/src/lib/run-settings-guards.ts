import type { Task } from "@trackwall/protocol";

/**
 * The tasks in Copilot CLI's sandbox of repo `repo` (ADR-181): their start's git settings guard git in the repo, so
 * these are the tasks a "Git paused" repo names, and the first one is the task its review and acceptance go through,
 * which cover every task of the repo. Empty when nothing guards the repo, so there is nothing to check.
 */
export function runSettingsGuards(repo: string, tasks: readonly Task[] | undefined): Task[] {
  return (tasks ?? []).filter((t) => t.repo === repo && t.sandbox);
}
