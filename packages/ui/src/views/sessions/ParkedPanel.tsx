import { agentsApi, type ParkedSession, parkedApi, type Session, TASK_PROMPT_MAX, workspaceApi } from "@trackwall/protocol";
import { Play, Trash2 } from "lucide-react";
import { useCallback } from "react";
import { Button } from "@/components/ui/button";
import { post } from "@/lib/api";
import type { Connection } from "@/lib/connection";
import { relativeTime } from "@/lib/format";
import { parkedPlace, parkedRepoChange } from "@/lib/parked-sessions";
import { useAction } from "@/lib/use-action";
import { useRemote } from "@/lib/use-remote";

/**
 * A parked or recently closed session (ADR-310): its name, where and when it left the list, its handoff, and Resume,
 * which starts it again with its conversation. Before Resume it says what changed: the repo on another branch, the repo
 * gone, or a conversation Copilot CLI no longer keeps, when only the handoff is left to start a new session from.
 */
export function ParkedPanel({
  conn,
  entry,
  onResumed,
  onRemoved,
}: {
  conn: Connection;
  entry: ParkedSession;
  /** The session started again, by Resume or from the handoff. */
  onResumed: (session: Session) => void;
  onRemoved: () => void;
}) {
  const now = new Date();
  const { repo } = entry;
  const loadRepo = useCallback(
    () => (repo === null ? Promise.resolve([]) : post(conn, workspaceApi.repos, { repos: [repo], read: "recent" })),
    [conn, repo],
  );
  const repos = useRemote(loadRepo);
  const change = parkedRepoChange(entry, repos.data);
  const resume = useAction(() => post(conn, parkedApi.resume, { session: entry.session }), onResumed);
  const fromHandoff = useAction(
    () => post(conn, agentsApi.start, { repo, prompt: handoffPrompt(entry), view: entry.view, model: entry.model }),
    onResumed,
  );
  const remove = useAction(() => post(conn, parkedApi.remove, { session: entry.session }), onRemoved);
  const pending = resume.pending || fromHandoff.pending || remove.pending;
  const error = resume.error ?? fromHandoff.error ?? remove.error;
  const hasHandoff = entry.handoff !== null && entry.handoff.trim() !== "";
  return (
    <>
      <header className="flex items-center gap-3 border-b px-4 py-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{entry.title}</span>
        <Button size="sm" onClick={resume.run} disabled={pending || !entry.conversationKept}>
          <Play /> Resume
        </Button>
        <Button variant="outline" size="sm" onClick={remove.run} disabled={pending} className="text-destructive">
          <Trash2 /> Remove
        </Button>
      </header>
      <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4 text-sm">
        {error && <p className="text-destructive break-words">{error}</p>}
        {change && <p className="border-warning/40 bg-warning/10 text-warning rounded-md border px-3 py-2">{change}</p>}
        {!entry.conversationKept && (
          <div className="border-destructive/40 bg-destructive/10 text-destructive flex flex-col gap-2 rounded-md border px-3 py-2">
            <p>
              Copilot CLI no longer keeps this conversation, so it cannot go on.
              {hasHandoff && " Start a new session with the handoff as its first message instead."}
            </p>
            {hasHandoff && (
              <Button variant="outline" size="sm" className="self-start" onClick={fromHandoff.run} disabled={pending}>
                Start from handoff
              </Button>
            )}
          </div>
        )}
        <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1.5 text-xs">
          <dt className="text-muted-foreground">Where</dt>
          <dd>{parkedPlace(entry)}</dd>
          <dt className="text-muted-foreground">{entry.kind === "parked" ? "Parked" : "Closed"}</dt>
          <dd>{relativeTime(entry.at, now)}</dd>
          <dt className="text-muted-foreground">Model · view</dt>
          <dd>{`${entry.model ?? "Copilot CLI default"} · ${entry.view === "terminal" ? "terminal" : "chat"}`}</dd>
        </dl>
        {hasHandoff && (
          <section aria-label="Handoff" className="flex flex-col gap-1">
            <h3 className="hud-label">Handoff</h3>
            <p className="border-primary border-l-2 pl-3 whitespace-pre-wrap">{entry.handoff}</p>
          </section>
        )}
        <p className="text-muted-foreground text-xs">
          Resume starts Copilot CLI again in this place with the same conversation, so the agent remembers everything up to where it
          stopped. An update of Trackwall never resumes it by itself.
        </p>
      </div>
    </>
  );
}

/** The first message of a new session started from a handoff whose conversation is gone. */
function handoffPrompt(entry: ParkedSession): string {
  const prompt = `Go on with earlier work, "${entry.title}". The handoff the earlier session left:\n\n${entry.handoff ?? ""}`;
  return prompt.slice(0, TASK_PROMPT_MAX);
}
