import type { BoardItem } from "@trackwall/protocol";
import { CheckCheck } from "lucide-react";

/** Beside an item's title in Plan's lists: an agent asks to close it (ADR-306), answered in the item's panel. */
export function CloseAskedMark({ item }: { item: BoardItem }) {
  if (item.closeRequest === null) return null;
  return <CheckCheck role="img" aria-label="An agent asks to close it" className="text-success size-3.5 shrink-0" />;
}
