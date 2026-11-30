import type { BoardItem, Task } from "@trackwall/protocol";
import { CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type AskedItem, answerCloseRequest, closeRequestAsker, openUnder } from "@/lib/close-requests";
import type { Connection } from "@/lib/connection";
import { relativeTime } from "@/lib/format";
import { useAction } from "@/lib/use-action";

/**
 * On top of an item's panel, an agent's question whether to close it (ADR-306): who asks and when, the agent's reason,
 * the items under it that stay open, "Close item" (to Done) and "Keep open" (the question goes, the item stays).
 */
export function CloseRequestNotice({
  conn,
  items,
  item,
  tasks,
  onAnswered,
}: {
  conn: Connection;
  items: readonly BoardItem[];
  item: AskedItem;
  tasks: readonly Task[];
  onAnswered: () => void;
}) {
  const answer = useAction((close: boolean) => answerCloseRequest(conn, item, close), onAnswered);
  const open = openUnder(items, item);
  return (
    <section
      aria-label="The agent asks to close this item"
      className="border-success/40 bg-success/10 flex flex-col gap-2 rounded-md border p-3 text-sm"
    >
      <p>
        <span className="font-medium">The agent asks to close this item</span>
        <span className="text-muted-foreground text-xs">
          {" "}
          · {closeRequestAsker(item.closeRequest, tasks)} · {relativeTime(item.closeRequest.at, new Date())}
        </span>
      </p>
      <p className="break-words whitespace-pre-wrap">{item.closeRequest.reason}</p>
      {open.length > 0 && (
        <p className="text-muted-foreground text-xs break-words">
          {open.length === 1 ? "1 item under it stays open" : `${open.length} items under it stay open`}:{" "}
          {open.map((child) => child.title).join(", ")}.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => answer.run(true)} disabled={answer.pending}>
          <CheckCheck /> Close item
        </Button>
        <Button variant="ghost" size="sm" onClick={() => answer.run(false)} disabled={answer.pending}>
          Keep open
        </Button>
      </div>
      {answer.error && <p className="text-destructive text-xs whitespace-pre-wrap">{answer.error}</p>}
    </section>
  );
}
