import { type ParkedSession, parkedApi } from "@trackwall/protocol";
import { useMemo } from "react";
import { post } from "./api.ts";
import type { Connection } from "./connection.ts";
import type { DaemonEvents } from "./daemon-events.ts";
import { type RemoteHandle, useRemote } from "./use-remote.ts";

/** Parked sessions come live from the events WebSocket; polled only while it is not connected. */
const PARKED_POLL_MS = 10_000;

/** The parked sessions and the sessions closed recently (ADR-310), newest first. */
export function useParkedSessions(conn: Connection | undefined, events: DaemonEvents | undefined): RemoteHandle<ParkedSession[]> {
  const load = useMemo(() => conn && (() => post(conn, parkedApi.list, {})), [conn]);
  const live = useMemo(() => events?.feed("parked.changed"), [events]);
  return useRemote(load, { pollMs: PARKED_POLL_MS, live });
}
