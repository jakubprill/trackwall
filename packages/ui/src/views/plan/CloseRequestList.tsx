import type { BoardItem, Task } from "@trackwall/protocol";
import { CloseRequestRow } from "@/components/CloseRequestRow";
import { type AskedItem, answerCloseRequest, closeRequestAsker, itemPlace } from "@/lib/close-requests";
import type { Connection } from "@/lib/connection";

/**
 * Plan's "Asks to close" (ADR-306): every item an agent asks to close, with "Close" and "Keep open" in its row, so the
 * questions are in sight with Home off the view bar. A title opens the item's panel beside the list, with the question.
 */
export function CloseRequestList({
  conn,
  items,
  asked,
  tasks,
  selected,
  onSelect,
  onAnswered,
}: {
  conn: Connection;
  items: readonly BoardItem[];
  /** `itemsAskedToClose` of the board. */
  asked: readonly AskedItem[];
  tasks: readonly Task[];
  selected: string | undefined;
  onSelect: (id: string) => void;
  onAnswered: () => void;
}) {
  return (
    <section aria-label="Asks to close" className="flex flex-col gap-2 p-4">
      <h2 className="text-lg font-medium">Asks to close</h2>
      {asked.length === 0 ? (
        <p className="text-muted-foreground text-sm">No agent asks to close an item.</p>
      ) : (
        <ul aria-label="Plan items an agent asks to close" className="flex flex-col gap-1">
          {asked.map((item) => (
            <CloseRequestRow
              key={item.id}
              item={item}
              place={itemPlace(items, item)}
              asker={closeRequestAsker(item.closeRequest, tasks)}
              selected={item.id === selected}
              onOpen={() => onSelect(item.id)}
              answer={(close) => answerCloseRequest(conn, item, close)}
              onAnswered={onAnswered}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
