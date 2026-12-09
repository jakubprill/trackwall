import { agentsApi, type SessionList, taskName } from "@trackwall/protocol";
import { useCallback } from "react";
import { GitPaused } from "@/components/GitPaused";
import { Button } from "@/components/ui/button";
import { post } from "@/lib/api";
import type { Connection } from "@/lib/connection";
import { runSettingsGuards } from "@/lib/run-settings-guards";
import type { SessionSelection } from "@/lib/session-entries";
import { useRemote } from "@/lib/use-remote";

/** As often as a task's warnings (`useTaskDetails`): the check reads the repo's git settings, not its history. */
const POLL_MS = 5000;

/**
 * "Git paused" in a repo's details (ADR-181 addendum): where the user sees the repo unavailable, the tasks in the
 * sandbox whose guard paused git, each opening in Sessions, and the review with "Accept these settings", so the repo
 * can be unblocked without finding the task first. Nothing without a task in the sandbox in the repo; a repo session's
 * guard has no review, and the repo's error says to undo the change or close that session.
 */
export function RepoGitPaused({
  conn,
  repo,
  sessions,
  onOpenInSessions,
}: {
  conn: Connection;
  repo: string;
  sessions: SessionList | undefined;
  onOpenInSessions: (selection: NonNullable<SessionSelection>) => void;
}) {
  const guards = runSettingsGuards(repo, sessions?.tasks);
  const task = guards[0]?.id;
  const load = useCallback(() => post(conn, agentsApi.taskRunSettings, { task: task ?? "" }), [conn, task]);
  const remote = useRemote(task === undefined ? undefined : load, { pollMs: POLL_MS });
  if (task === undefined) return null;
  return (
    <GitPaused
      conn={conn}
      task={task}
      remote={remote}
      onAccepted={() => {}}
      guardedBy={
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>Paused by {guards.length === 1 ? "the task" : "the tasks"} in the sandbox:</span>
          {guards.map((t) => (
            <Button key={t.id} variant="outline" size="sm" onClick={() => onOpenInSessions({ kind: "task", id: t.id })}>
              {taskName(t)}
            </Button>
          ))}
        </div>
      }
    />
  );
}
