import type { BoardItem, KnowledgeListEntry, SessionList, Task, TaskOutcome } from "@trackwall/protocol";
import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ErrorWithRetry } from "@/components/ErrorWithRetry";
import { Loading } from "@/components/Loading";
import { TrustedFolderNote } from "@/components/TrustedFolderNote";
import { Button } from "@/components/ui/button";
import { type PlanPlace, placeOfSelected, startPrompt } from "@/lib/board-tree";
import { type AskedItem, itemsAskedToClose } from "@/lib/close-requests";
import type { Connection } from "@/lib/connection";
import { ideaShortcutLabel } from "@/lib/idea-shortcut";
import { type InboxFilter, ideaAfter, shownIdeas } from "@/lib/inbox-triage";
import { type ItemTaskIndex, itemTaskIndex } from "@/lib/plan-progress";
import { IS_MAC } from "@/lib/platform";
import type { SessionSelection } from "@/lib/session-entries";
import type { BoardRemote } from "@/lib/use-board";
import { useKnowledge } from "@/lib/use-knowledge";
import { NewSession } from "@/views/sessions/NewSession";
import { CloseRequestList } from "./CloseRequestList.tsx";
import { InboxTriage } from "./InboxTriage.tsx";
import { ItemPanel } from "./ItemPanel.tsx";
import { KnowledgeList } from "./KnowledgeList.tsx";
import { KnowledgePanel } from "./KnowledgePanel.tsx";
import { PlanOutline } from "./PlanOutline.tsx";
import { PlanPlaces } from "./PlanPlaces.tsx";
import { PlanSplit } from "./PlanSplit.tsx";

/**
 * The Plan view (ADR-133): the inbox of ideas and the business projects on the left, the inbox's ideas to sort (ADR-214)
 * or the selected project's items as an outline in the middle, where the user splits the work, and the selected item on the right, with the tasks started on
 * it and "Start task". Nothing here starts work by itself. The workspace knowledge (ADR-170) or the items agents ask to
 * close (ADR-306) take the middle when chosen on the left.
 */
export function PlanView({
  conn,
  board,
  sessions,
  outcomes,
  openItem,
  onOpenInSessions,
}: {
  conn: Connection;
  /** The board, read once in `App` for the view bar's count of items agents ask to close. */
  board: BoardRemote;
  /** The item a `trackwall://item` link opens (ADR-306): selected, in its project or the inbox, once the board is read. */
  openItem?: string;
  sessions: SessionList | undefined;
  /** Every task's outcome by task (ADR-154), for the state of an item's tasks. */
  outcomes: ReadonlyMap<string, TaskOutcome>;
  onOpenInSessions: (selection: SessionSelection) => void;
}) {
  const [place, setPlace] = useState<PlanPlace>({ kind: "inbox" });
  const [selected, setSelected] = useState<string | undefined>(openItem);
  const [starting, setStarting] = useState<string>();
  const [inboxFilter, setInboxFilter] = useState<InboxFilter>("all");
  const { knowledge, entries, entry, select: selectEntry, filter, setFilter } = useKnowledge(conn, place.kind === "knowledge");
  const tasks = sessions?.tasks ?? [];
  const items = board.data?.items ?? [];
  useOpenItem(board.data?.items, openItem, setPlace, setSelected);
  const taskIndex = useMemo(
    () => itemTaskIndex({ tasks: sessions?.tasks ?? [], sessions: sessions?.sessions ?? [], outcomes }),
    [sessions, outcomes],
  );
  const asked = useMemo(() => itemsAskedToClose(items), [items]);
  // The inbox opens on its newest idea, so sorting starts without a click and the right column is never empty there;
  // "Asks to close" on the oldest question, for the same reason.
  const first = place.kind === "inbox" ? shownIdeas(items, inboxFilter)[0] : place.kind === "close-requests" ? asked[0] : undefined;
  const shown = selected ?? first?.id;
  const item = place.kind === "knowledge" ? undefined : items.find((it) => it.id === shown);
  const startingItem = items.find((it) => it.id === starting);
  const choosePlace = (next: PlanPlace) => {
    setPlace(next);
    setSelected(undefined);
    setStarting(undefined);
  };
  const select = (id: string | undefined) => {
    setSelected(id);
    const next = placeOfSelected(items, place, id);
    if (next) setPlace(next);
  };

  return (
    <div className="grid h-full min-h-0 grid-cols-[14rem_1fr]">
      <aside className="flex min-h-0 flex-col border-r">
        <header className="flex items-center justify-between px-4 pt-3 pb-2">
          <h2 className="hud-label">Plan</h2>
          <Button variant="ghost" size="icon" onClick={board.reload} aria-label="Refresh the plan">
            <RefreshCw />
          </Button>
        </header>
        {board.data && (
          <PlanPlaces
            conn={conn}
            items={items}
            knowledge={entries}
            taskIndex={taskIndex}
            place={place}
            onPlace={choosePlace}
            onChanged={board.reload}
          />
        )}
      </aside>
      <PlanSplit
        readable={entry?.name ?? (startingItem ? undefined : item?.id)}
        list={
          <>
            <BoardState board={board} />
            {place.kind === "knowledge" ? (
              <KnowledgeList
                conn={conn}
                knowledge={knowledge}
                tasks={tasks}
                selected={entry?.name}
                onSelect={selectEntry}
                filter={filter}
                onFilter={setFilter}
              />
            ) : startingItem ? (
              <NewSession
                key={startingItem.id}
                conn={conn}
                sessions={sessions?.sessions ?? []}
                fromItem={{
                  item: startingItem.id,
                  repos: startingItem.repos,
                  prompt: startPrompt(items, startingItem),
                }}
                onStarted={(selection) => {
                  setStarting(undefined);
                  onOpenInSessions(selection);
                }}
                onCancel={() => setStarting(undefined)}
                note={<TrustedFolderNote conn={conn} />}
              />
            ) : (
              board.data && (
                <PlaceItems
                  conn={conn}
                  items={items}
                  asked={asked}
                  tasks={tasks}
                  taskIndex={taskIndex}
                  place={place}
                  inboxFilter={inboxFilter}
                  onInboxFilter={(filter) => {
                    setInboxFilter(filter);
                    setSelected(undefined);
                  }}
                  selected={shown}
                  onSelect={setSelected}
                  onSelectInTree={select}
                  onStartTask={setStarting}
                  onChanged={board.reload}
                />
              )
            )}
            <p className="text-muted-foreground mt-auto px-4 py-3 text-xs">
              {ideaShortcutLabel(IS_MAC)} writes an idea into the inbox from any view.
            </p>
          </>
        }
        panel={
          <SelectedPanel
            conn={conn}
            items={items}
            item={item}
            entry={entry}
            tasks={tasks}
            taskIndex={taskIndex}
            place={place}
            onStartTask={setStarting}
            onOpenTask={(task) => onOpenInSessions({ kind: "task", id: task })}
            onDeselect={() => setSelected(undefined)}
            onFiled={(id) => setSelected(ideaAfter(shownIdeas(items, inboxFilter), id))}
            onBoardChanged={board.reload}
            onEntryRemoved={() => {
              selectEntry(undefined);
              knowledge.reload();
            }}
            onKnowledgeChanged={knowledge.reload}
          />
        }
      />
    </div>
  );
}

/**
 * Once the board is read, shows the place of the item a link opened: its project, or the inbox for an idea. An item no
 * longer on the board leaves the inbox on its newest idea.
 */
function useOpenItem(
  items: readonly BoardItem[] | undefined,
  openItem: string | undefined,
  setPlace: (place: PlanPlace) => void,
  setSelected: (id: string | undefined) => void,
): void {
  const [pending, setPending] = useState(openItem !== undefined);
  useEffect(() => {
    if (!pending || items === undefined) return;
    setPending(false);
    if (!items.some((it) => it.id === openItem)) return setSelected(undefined);
    const place = placeOfSelected(items, { kind: "inbox" }, openItem);
    if (place) setPlace(place);
  }, [pending, items, openItem, setPlace, setSelected]);
}

/** The right side: the selected entry of the workspace knowledge, else the selected item, else what to do. */
function SelectedPanel({
  conn,
  items,
  item,
  entry,
  tasks,
  taskIndex,
  place,
  onStartTask,
  onOpenTask,
  onDeselect,
  onFiled,
  onBoardChanged,
  onEntryRemoved,
  onKnowledgeChanged,
}: {
  conn: Connection;
  items: readonly BoardItem[];
  item: BoardItem | undefined;
  entry: KnowledgeListEntry | undefined;
  tasks: readonly Task[];
  taskIndex: ItemTaskIndex;
  place: PlanPlace;
  onStartTask: (item: string) => void;
  onOpenTask: (task: string) => void;
  onDeselect: () => void;
  /** The idea was filed in a project, so the next one of the inbox is selected. */
  onFiled: (item: string) => void;
  onBoardChanged: () => void;
  onEntryRemoved: () => void;
  onKnowledgeChanged: () => void;
}) {
  if (entry) {
    return (
      <KnowledgePanel key={entry.name} conn={conn} entry={entry} tasks={tasks} onChanged={onKnowledgeChanged} onRemoved={onEntryRemoved} />
    );
  }
  if (!item) return <NothingSelected place={place} />;
  return (
    <ItemPanel
      key={item.id}
      conn={conn}
      items={items}
      item={item}
      tasks={tasks}
      taskIndex={taskIndex}
      onStartTask={() => onStartTask(item.id)}
      onOpenTask={onOpenTask}
      onRemoved={onDeselect}
      onFiled={() => onFiled(item.id)}
      onChanged={onBoardChanged}
    />
  );
}

function NothingSelected({ place }: { place: PlanPlace }) {
  return (
    <p className="text-muted-foreground p-4 text-sm">
      {place.kind === "knowledge"
        ? "Nothing to review: no workspace knowledge yet."
        : "Select an item to see its plan and start a task on it."}
    </p>
  );
}

/** Reading the board, why it failed, and the files of it the daemon could not read. */
function BoardState({ board }: { board: BoardRemote }) {
  if (board.error) return <ErrorWithRetry message={board.error} onRetry={board.reload} />;
  if (!board.data) {
    return (
      <div className="p-6">
        <Loading text="Reading the board…" />
      </div>
    );
  }
  if (board.data.problems.length === 0) return null;
  return (
    <ul className="text-warning flex flex-col gap-1 px-4 pt-3 text-xs">
      {board.data.problems.map((p) => (
        <li key={p.file} className="break-words">
          <span className="font-mono">{p.file}</span>: {p.message}
        </li>
      ))}
    </ul>
  );
}

/** The items of the place chosen on the left: the inbox's ideas to sort, the items agents ask to close, or a project's outline. */
function PlaceItems({
  conn,
  items,
  asked,
  tasks,
  taskIndex,
  place,
  inboxFilter,
  onInboxFilter,
  selected,
  onSelect,
  onSelectInTree,
  onStartTask,
  onChanged,
}: {
  conn: Connection;
  items: readonly BoardItem[];
  asked: readonly AskedItem[];
  tasks: readonly Task[];
  taskIndex: ItemTaskIndex;
  place: PlanPlace;
  inboxFilter: InboxFilter;
  onInboxFilter: (filter: InboxFilter) => void;
  selected: string | undefined;
  onSelect: (id: string | undefined) => void;
  /** Selects an item and shows the project it lies in. */
  onSelectInTree: (id: string | undefined) => void;
  onStartTask: (id: string) => void;
  onChanged: () => void;
}) {
  if (place.kind === "inbox") {
    return (
      <InboxTriage
        conn={conn}
        items={items}
        tasks={tasks}
        filter={inboxFilter}
        onFilter={onInboxFilter}
        selected={selected}
        onSelect={onSelect}
        onStartTask={onStartTask}
        onChanged={onChanged}
      />
    );
  }
  if (place.kind === "close-requests") {
    return (
      <CloseRequestList
        conn={conn}
        items={items}
        asked={asked}
        tasks={tasks}
        selected={selected}
        onSelect={onSelect}
        onAnswered={onChanged}
      />
    );
  }
  const project = place.kind === "project" ? items.find((it) => it.id === place.id) : undefined;
  if (!project) return <p className="text-muted-foreground p-4 text-sm">This project is gone.</p>;
  return (
    <PlanOutline
      conn={conn}
      items={items}
      taskIndex={taskIndex}
      project={project}
      selected={selected}
      onSelect={onSelectInTree}
      onChanged={onChanged}
    />
  );
}
