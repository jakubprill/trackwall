import { CLOSED_RECENTLY_DAYS, type ParkedSession, type Task, taskName } from "@trackwall/protocol";
import type { ReactNode } from "react";
import { ErrorWithRetry } from "@/components/ErrorWithRetry";
import { relativeTime } from "@/lib/format";
import { parkedPlace, parkedShelves, type SessionShelf } from "@/lib/parked-sessions";
import type { Remote } from "@/lib/use-remote";
import { cn } from "@/lib/utils";

/**
 * The switch above the Sessions list between the sessions on it and the ones parked or closed recently (ADR-310), each
 * with its count, so a parked session is one click away but never mixed with the open ones.
 */
export function ShelfSwitch({
  shelf,
  open,
  parked,
  onShelf,
}: {
  shelf: SessionShelf;
  /** The entries on the Sessions list. */
  open: number;
  /** The parked and recently closed sessions; `undefined` while they load. */
  parked: number | undefined;
  onShelf: (shelf: SessionShelf) => void;
}) {
  const options: { value: SessionShelf; label: string; count: number | undefined }[] = [
    { value: "open", label: "Open", count: open },
    { value: "parked", label: "Parked", count: parked },
  ];
  return (
    <fieldset aria-label="Show sessions" className="mx-4 mb-2 flex gap-1 rounded-md border p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === shelf}
          onClick={() => onShelf(o.value)}
          className={cn(
            "flex-1 rounded-sm px-2 py-1 text-xs transition-colors",
            o.value === shelf ? "bg-accent text-foreground" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.label}
          {o.count !== undefined && <span className="text-muted-foreground ml-1 font-mono text-2xs">{` ${o.count}`}</span>}
        </button>
      ))}
    </fieldset>
  );
}

/** The Sessions list's column on its Parked side: its heading, the switch back to the open sessions, and the list. */
export function ParkedListPanel({
  shelfSwitch,
  ...list
}: {
  shelfSwitch: ReactNode;
} & Parameters<typeof ParkedList>[0]) {
  return (
    <aside className="bg-card flex min-h-0 flex-col border-r">
      <div className="flex items-center justify-between px-4 pt-3 pb-2">
        <h2 className="hud-label">Sessions</h2>
      </div>
      {shelfSwitch}
      <ParkedList {...list} />
    </aside>
  );
}

/** The parked sessions, then the ones closed recently, as the Sessions list's Parked side shows them. */
function ParkedList({
  parked,
  paused,
  selected,
  onSelect,
  onSelectTask,
  onRetry,
}: {
  parked: Remote<ParkedSession[]>;
  /** The paused tasks (ADR-253, ADR-312), newest pause first; selecting one opens it on the Open side with Resume. */
  paused: readonly Task[];
  /** The selected entry's session id. */
  selected: string | undefined;
  onSelect: (session: string) => void;
  onSelectTask: (task: string) => void;
  onRetry: () => void;
}) {
  const now = new Date();
  const shelves = parkedShelves(parked.data ?? []);
  return (
    <nav aria-label="Parked sessions" className="flex-1 overflow-y-auto px-2 pb-4">
      {parked.error && <ErrorWithRetry message={parked.error} onRetry={onRetry} />}
      {paused.length > 0 && <h3 className="hud-label px-2 pt-1 pb-1">Paused tasks</h3>}
      {paused.map((task) => (
        <button
          key={task.id}
          type="button"
          onClick={() => onSelectTask(task.id)}
          className="hover:bg-accent/40 flex w-full min-w-0 flex-col gap-0.5 rounded-md border border-transparent px-2 py-2 text-left text-xs"
        >
          <span className="line-clamp-2 text-sm font-medium break-words">{taskName(task)}</span>
          <span className="text-muted-foreground flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate">{`${task.repo} · ${task.branch}`}</span>
            {task.paused && <span className="shrink-0 font-mono text-2xs">{relativeTime(task.paused.at, now)}</span>}
          </span>
        </button>
      ))}
      {paused.length > 0 && shelves.parked.length + shelves.closed.length > 0 && <h3 className="hud-label px-2 pt-3 pb-1">Sessions</h3>}
      {parked.data && parked.data.length === 0 && paused.length === 0 && (
        <p className="text-muted-foreground px-2 text-sm">
          Nothing parked. Park a session from its header to put it away with a handoff, pause a task to put it here, and close a session to
          keep it here for {CLOSED_RECENTLY_DAYS} days.
        </p>
      )}
      {shelves.parked.map((entry) => (
        <ParkedListItem key={entry.session} entry={entry} now={now} active={entry.session === selected} onSelect={onSelect} />
      ))}
      {shelves.closed.length > 0 && (
        <h3 className="hud-label flex justify-between px-2 pt-3 pb-1">
          <span>Closed recently</span>
          <span>{`${CLOSED_RECENTLY_DAYS} days`}</span>
        </h3>
      )}
      {shelves.closed.map((entry) => (
        <ParkedListItem key={entry.session} entry={entry} now={now} active={entry.session === selected} onSelect={onSelect} />
      ))}
    </nav>
  );
}

function ParkedListItem({
  entry,
  now,
  active,
  onSelect,
}: {
  entry: ParkedSession;
  now: Date;
  active: boolean;
  onSelect: (session: string) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSelect(entry.session)}
      aria-current={active ? "true" : undefined}
      className={cn(
        "flex w-full min-w-0 flex-col gap-0.5 rounded-md border border-transparent px-2 py-2 text-left text-xs",
        active ? "bg-accent border-primary/25 hud-active-edge" : "hover:bg-accent/40",
      )}
    >
      <span className={cn("line-clamp-2 text-sm break-words", entry.kind === "parked" ? "font-medium" : "font-normal")}>{entry.title}</span>
      <span className="text-muted-foreground truncate">{parkedPlace(entry)}</span>
      <span className="text-muted-foreground flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 flex-1 truncate">{entry.conversationKept ? entry.handoff : "Conversation gone"}</span>
        <span className="shrink-0 font-mono text-2xs">{relativeTime(entry.at, now)}</span>
      </span>
    </button>
  );
}
