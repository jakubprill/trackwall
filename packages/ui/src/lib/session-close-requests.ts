import type { BoardItem } from "@trackwall/protocol";
import { createContext } from "react";

/**
 * What the strip under a session needs to show the Plan items its agent asks to close (ADR-306): the board `App`
 * already reads for the view bar's count, the way to open an item in Plan, and a fresh read after an answer. A context,
 * because the strip sits under the session's header in the Sessions view, a task's panel and the supervisor panel;
 * without it (a view state in the gallery) the strip shows nothing.
 */
export interface SessionCloseRequests {
  items: readonly BoardItem[];
  onOpenItem: (item: string) => void;
  onAnswered: () => void;
}

export const SessionCloseRequestsContext = createContext<SessionCloseRequests | undefined>(undefined);
