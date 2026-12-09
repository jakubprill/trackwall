import type { TaskRunSettings as Review } from "@trackwall/protocol";
import { ShieldAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Connection } from "@/lib/connection";
import { changedSinceShown, shownReview } from "@/lib/shown-review";
import type { RemoteHandle } from "@/lib/use-remote";
import { RunSettingsReview } from "./RunSettingsReview.tsx";

/**
 * The "Git paused" section above a task's terminal and in its repo's details (ADR-181 addendum): the git settings of the repo changed since
 * a task in the sandbox started (a hook a package install wrote, most often), so Trackwall runs no git there until the
 * user accepts or undoes them, which needs no ending of the task, nor stopping its session. Like the mise config
 * (`TaskMiseConfig`), it keeps showing the version it first showed, and a newer one only after the user asks for it, so
 * the acceptance names the text on screen. The data comes from `useTaskDetails` or `RepoGitPaused`, for one sandboxed
 * task of the repo: the review and the acceptance cover every task of the repo.
 */
export function GitPaused({
  conn,
  task,
  remote,
  guardedBy,
  onAccepted,
}: {
  conn: Connection;
  task: string;
  remote: RemoteHandle<Review>;
  /** Which tasks keep the guard, where the view does not say it itself (the repo's details). */
  guardedBy?: ReactNode;
  /** Git runs again: what failed while it was paused and polls slowly (the merge request) loads again now. */
  onAccepted: () => void;
}) {
  const [shown, setShown] = useState<Review>();
  const [acceptedDigest, setAcceptedDigest] = useState<string>();
  const latest = remote.error ? undefined : remote.data;
  // Adjusting state during render, as React documents for state derived from props: no extra render with stale text.
  // Settings that match have no changes (`TaskRunSettings`), which ends the section.
  const next = shownReview(shown, latest, acceptedDigest);
  if (next !== shown) setShown(next);
  // The acceptance is shown as done only until the daemon reports matching settings, so a later return to that version warns.
  if (acceptedDigest !== undefined && latest?.matches) setAcceptedDigest(undefined);
  if (!next) return null;
  const changedAgain = changedSinceShown(next, latest);
  return (
    <section aria-label="Git paused" className="border-warning/40 bg-warning/10 flex items-start gap-3 border-b px-4 py-3">
      <ShieldAlert className="text-warning mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        {guardedBy}
        <RunSettingsReview
          key={next.digest}
          conn={conn}
          task={task}
          review={next}
          changedAgain={changedAgain}
          onAccepted={() => {
            setAcceptedDigest(next.digest);
            remote.reload();
            onAccepted();
          }}
        />
        {changedAgain && latest && (
          <div className="flex items-center gap-2">
            <p className="text-warning text-xs">The git settings changed again since this was shown.</p>
            <Button variant="ghost" size="sm" onClick={() => setShown(latest)}>
              Show the new version
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
