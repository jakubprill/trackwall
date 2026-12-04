import type { Session } from "@trackwall/protocol";
import { CheckCheck } from "lucide-react";
import { useContext } from "react";
import { Button } from "@/components/ui/button";
import { type AskedItem, answerCloseRequest, itemsAskedBySession } from "@/lib/close-requests";
import type { Connection } from "@/lib/connection";
import { SessionCloseRequestsContext } from "@/lib/session-close-requests";
import { useAction } from "@/lib/use-action";

/**
 * The strip under a session whose agent asks to close Plan items (ADR-306): each item's title opens it in Plan, and
 * Close and Keep open answer right there. Trackwall shows it itself, since a model may tell the user to close "the
 * item" without naming it or giving its link.
 */
export function SessionCloseRequestNotice({ conn, session }: { conn: Connection; session: Session }) {
  const requests = useContext(SessionCloseRequestsContext);
  if (requests === undefined) return null;
  const asked = itemsAskedBySession(requests.items, session.id);
  if (asked.length === 0) return null;
  return (
    <section aria-label="The agent asks to close Plan items" className="flex min-w-0 flex-col gap-1 border-b px-4 py-1.5 text-xs">
      <ul className="flex min-w-0 flex-col gap-1">
        {asked.map((item) => (
          <AskedItemLine
            key={item.id}
            item={item}
            onOpen={() => requests.onOpenItem(item.id)}
            answer={(close) => answerCloseRequest(conn, item, close)}
            onAnswered={requests.onAnswered}
          />
        ))}
      </ul>
    </section>
  );
}

function AskedItemLine({
  item,
  onOpen,
  answer,
  onAnswered,
}: {
  item: AskedItem;
  onOpen: () => void;
  answer: (close: boolean) => Promise<unknown>;
  onAnswered: () => void;
}) {
  const action = useAction(answer, onAnswered);
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      <CheckCheck className="text-primary size-3.5 shrink-0" aria-hidden />
      <span className="shrink-0">Asks to close in Plan:</span>
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 truncate font-medium underline-offset-2 hover:underline"
        title={`${item.title}: ${item.closeRequest.reason}`}
      >
        {item.title}
      </button>
      <span className="ml-auto flex shrink-0 gap-1">
        <Button variant="outline" size="sm" onClick={() => action.run(true)} disabled={action.pending}>
          Close item
        </Button>
        <Button variant="ghost" size="sm" onClick={() => action.run(false)} disabled={action.pending}>
          Keep open
        </Button>
      </span>
      {action.error && <span className="text-destructive basis-full break-words">{action.error}</span>}
    </li>
  );
}
