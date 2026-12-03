import { ancestorsOf, type BoardItem, boardApi, type CloseRequest, childrenOf, type Task, taskName } from "@trackwall/protocol";
import { post } from "./api.ts";
import { isClosed } from "./board-tree.ts";
import type { Connection } from "./connection.ts";

/**
 * An agent's question whether to close a Plan item (ADR-306), as Home's "Needs you" and the item's panel word it: which
 * items wait for the answer, where each lies, who asks and what stays open under it. The answer is the user's.
 */

/** An item with an agent's open question whether to close it. */
export type AskedItem = BoardItem & { closeRequest: CloseRequest };

/** The items an agent asks to close, the question asked first coming first. */
export function itemsAskedToClose(items: readonly BoardItem[]): AskedItem[] {
  return items.flatMap((item) => askedItem(item) ?? []).sort((a, b) => a.closeRequest.at.localeCompare(b.closeRequest.at));
}

/**
 * The items one session's agent asks to close, which the strip under that session shows: the user sees which items the
 * agent means even when its answer names none (ADR-306).
 */
export function itemsAskedBySession(items: readonly BoardItem[], session: string): AskedItem[] {
  return itemsAskedToClose(items).filter((item) => item.closeRequest.session === session);
}

/** Where an item lies, from its project down to its parent ("Checkout redesign › Pricing"), or "Inbox" for an idea. */
export function itemPlace(items: readonly BoardItem[], item: BoardItem): string {
  const above = ancestorsOf(items, item);
  return above.length === 0 ? "Inbox" : above.map((it) => it.title).join(" › ");
}

/** Who asks: the agent of the task named in the request while that task is still listed, else just an agent. */
export function closeRequestAsker(request: CloseRequest, tasks: readonly Task[]): string {
  const task = request.task === null ? undefined : tasks.find((t) => t.id === request.task);
  return task === undefined ? "An agent" : `The agent of “${taskName(task)}”`;
}

/** The items right under it that stay open when it closes: closing an item never closes what is split under it. */
export function openUnder(items: readonly BoardItem[], item: BoardItem): BoardItem[] {
  return childrenOf(items, item.id).filter((child) => !isClosed(child));
}

/**
 * "Close item" (`close`) or "Keep open". The answer names the question the user read, so the daemon refuses it once the
 * agent asked again with another reason.
 */
export function answerCloseRequest(conn: Connection, item: AskedItem, close: boolean) {
  return post(conn, boardApi.answerCloseRequest, { item: item.id, requestedAt: item.closeRequest.at, close });
}

/** The item with its question, or `undefined` for one nobody asked about: what the answer buttons take. */
export function askedItem(item: BoardItem): AskedItem | undefined {
  const { closeRequest } = item;
  return closeRequest === null ? undefined : { ...item, closeRequest };
}
