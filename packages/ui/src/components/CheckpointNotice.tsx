import { agentsApi, type Session, type SessionCheckpoint } from "@trackwall/protocol";
import { History, ShieldOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { post } from "@/lib/api";
import { checkpointNote, RESTORE_CONSEQUENCE, restoredNote } from "@/lib/checkpoint";
import type { Connection } from "@/lib/connection";
import { useAction } from "@/lib/use-action";

/**
 * The strip under a repo session without approvals (ADR-308): it runs without asking, after a checkpoint of the working
 * copy, and once it has ended Restore checkpoint brings that working copy back, after a confirmation that says what
 * stays. `SessionNotices` mounts it again with each session, so a restore's answer never stays next to another one.
 */
export function CheckpointNotice({ conn, session }: { conn: Connection; session: Session }) {
  const [confirming, setConfirming] = useState(false);
  const [before, setBefore] = useState<SessionCheckpoint>();
  const restore = useAction(
    () => post(conn, agentsApi.restoreCheckpoint, { session: session.id }),
    (restored) => {
      setConfirming(false);
      setBefore(restored.before);
    },
  );
  const note = checkpointNote(session);
  if (note === null) return null;
  return (
    <section aria-label="No approvals" className="flex min-w-0 flex-col gap-2 border-b px-4 py-1.5 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <ShieldOff className="text-warning size-3.5 shrink-0" aria-hidden />
        <span className="shrink-0">No approvals</span>
        <span className="text-muted-foreground min-w-0">{note.detail}</span>
        {note.kind === "ended" && !confirming && (
          <Button className="ml-auto" variant="outline" size="sm" disabled={restore.pending} onClick={() => setConfirming(true)}>
            <History /> Restore checkpoint
          </Button>
        )}
      </div>
      {note.kind === "running" && note.footer !== null && <p className="text-muted-foreground">{note.footer}</p>}
      {confirming && (
        <div role="alertdialog" aria-label="Restore checkpoint" className="bg-card flex flex-col gap-2 rounded-md border p-3">
          <p className="text-sm">{RESTORE_CONSEQUENCE}</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" size="sm" disabled={restore.pending} onClick={() => restore.run()}>
              Restore checkpoint
            </Button>
            <Button variant="ghost" size="sm" disabled={restore.pending} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {before && <p className="text-muted-foreground">{restoredNote(before)}</p>}
      {restore.error && <p className="text-destructive whitespace-pre-wrap">{restore.error}</p>}
    </section>
  );
}
