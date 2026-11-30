import { type Board, type BoardRevision, boardApi } from "@trackwall/protocol";
import { useMemo } from "react";
import { post } from "./api.ts";
import type { Connection } from "./connection.ts";
import type { LiveFeed } from "./daemon-events.ts";
import type { RemoteHandle } from "./use-remote.ts";
import { useRevisionRemote } from "./use-revision-remote.ts";

/**
 * Polled rarely while the events are live, for items edited by hand in the board folder, which the daemon does not
 * watch; every change the daemon makes comes at once as a new revision (`board.changed`, ADR-133).
 */
const PACE = { livePollMs: 30_000, pollMs: 5000 };

/** The board as a view reads it; `App` reads it once for the view bar's count, Home and Plan (ADR-306). */
export type BoardRemote = RemoteHandle<Board>;

/** Without a connection nothing is read. */
export function useBoard(conn: Connection | undefined, live: LiveFeed<BoardRevision> | undefined): BoardRemote {
  const load = useMemo(() => conn && (() => post(conn, boardApi.board, {})), [conn]);
  return useRevisionRemote(load, live, PACE);
}
