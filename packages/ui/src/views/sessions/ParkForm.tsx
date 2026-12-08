import { PARKED_HANDOFF_MAX, PARKED_TITLE_MAX, parkedApi, parkedTitleOf, type Session } from "@trackwall/protocol";
import { Archive } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { post } from "@/lib/api";
import type { Connection } from "@/lib/connection";
import { useAction } from "@/lib/use-action";

/**
 * Park under a session's header (ADR-310): a name for the Parked list and a few lines on what the session found and what
 * comes next, so the work is easy to tell apart later. Park stops the session, takes it off the list and keeps the way
 * back to its conversation; only the user's Resume starts it again, never an update.
 */
export function ParkForm({
  conn,
  session,
  onParked,
  onCancel,
}: {
  conn: Connection;
  session: Session;
  onParked: () => void;
  onCancel: () => void;
}) {
  const titleId = useId();
  const handoffId = useId();
  const [title, setTitle] = useState(() => parkedTitleOf(session));
  const [handoff, setHandoff] = useState("");
  const park = useAction(() => post(conn, parkedApi.park, { session: session.id, title: title.trim(), handoff }), onParked);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (title.trim() !== "") park.run();
  }
  return (
    <form onSubmit={submit} aria-label="Park this session" className="bg-card flex flex-col gap-2 border-b px-4 py-3 text-xs">
      <span className="flex items-center gap-2 text-sm font-medium">
        <Archive className="text-muted-foreground size-4" aria-hidden /> Park this session for later
      </span>
      <div className="flex flex-col gap-1">
        <label htmlFor={titleId} className="text-muted-foreground">
          Name in the Parked list
        </label>
        <Input
          id={titleId}
          className="h-8 text-sm"
          value={title}
          onChange={(e) => setTitle(e.target.value.replace(/\p{Cc}+/gu, " "))}
          maxLength={PARKED_TITLE_MAX}
          autoFocus
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={handoffId} className="text-muted-foreground">
          Handoff: what you found, the next step, anything left uncommitted
        </label>
        <Textarea
          id={handoffId}
          className="min-h-20 text-sm"
          value={handoff}
          onChange={(e) => setHandoff(e.target.value)}
          maxLength={PARKED_HANDOFF_MAX}
          placeholder="Optional"
        />
      </div>
      <span className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={park.pending || title.trim() === ""}>
          Park
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={park.pending}>
          Cancel
        </Button>
        <span className="text-muted-foreground">
          Stops the session and keeps its conversation; it comes back only when you press Resume in Parked.
        </span>
      </span>
      {park.error && <span className="text-destructive break-words">{park.error}</span>}
    </form>
  );
}
