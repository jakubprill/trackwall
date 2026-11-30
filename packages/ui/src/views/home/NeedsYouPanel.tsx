import { type BoardItem, type HealthWarning, READY_TO_CLOSE, type Session, type Task, type TaskProposal } from "@trackwall/protocol";
import { type HomeKey, type HomeModel, repoKey, repoNeedsYou, sessionKey } from "@trackwall/scene/model";
import { Activity, CheckCheck, HardDrive, Lightbulb, ListChecks } from "lucide-react";
import type { ReactNode } from "react";
import { CloseAllButton } from "@/components/CloseAllButton";
import { Loading } from "@/components/Loading";
import { QueueItem } from "@/components/QueueItem";
import { SessionStateLabel } from "@/components/SessionStateLabel";
import { StatusLabel } from "@/components/StatusLabel";
import { type AskedItem, closeRequestAsker, itemPlace, itemsAskedToClose } from "@/lib/close-requests";
import { HEALTH_WARNING_ROWS } from "@/lib/container-health";
import { twoDigits } from "@/lib/format";
import { HOME_SESSION_STATUS, homeRepoStatus } from "@/lib/home-model";
import { proposalName, taskName } from "@/lib/session-entries";
import { PROPOSAL_STATUS, sessionTitle } from "@/lib/session-state";
import { UNPUSHED_NOTE, type UnpushedRow } from "@/lib/unpushed-work";
import type { CloseAll } from "@/lib/use-close-all";
import { CloseRequestRow } from "./CloseRequestRow.tsx";

/**
 * The queue on the left of the dashboard: first sessions that are waiting for you or ended with an error, then task
 * proposals (ADR-39), tasks whose agent said its work is over, which "Close all" closes at once (ADR-282), Plan items an
 * agent asks to close, answered in the row (ADR-306), in a container what its health warns of (ADR-280) and the repos whose work is only there (ADR-162),
 * then repos that are not clean.
 * Sessions and repos are the same objects as the labels on the scene, so the dashboard also works without WebGL.
 * Proposals are not on the scene, and the decision (with an edited prompt) is made in the Sessions view, so a click on a
 * proposal opens it there right away. Until the lists arrive it says it is loading, rather than counts of zero. The
 * column scrolls as a whole, so that on a small screen no section is squeezed to nothing by those above it.
 */
export function NeedsYouPanel({
  loading,
  model,
  sessions,
  proposals,
  closeAll,
  closeRequests,
  unpushed,
  containerWarnings,
  selected,
  onSelect,
  onOpen,
  onOpenProposal,
  onOpenTask,
  onOpenContainerHealth,
}: {
  /** The repo or session list has not arrived yet. */
  loading: boolean;
  model: HomeModel;
  sessions: ReadonlyMap<string, Session>;
  proposals: readonly TaskProposal[];
  /** The tasks whose agent said its work is over, and "Close all" for them (`useCloseAll`). */
  closeAll: CloseAll;
  /** The board and the tasks, for the items an agent asks to close, with what opens and answers one. */
  closeRequests: CloseRequests;
  /** Empty outside a container and when everything is pushed. */
  unpushed: readonly UnpushedRow[];
  /** The container health's warnings; empty outside a container and when nothing needs the user. */
  containerWarnings: readonly HealthWarning[];
  selected: HomeKey | null;
  onSelect: (key: HomeKey) => void;
  onOpen: (key: HomeKey) => void;
  onOpenProposal: (id: string) => void;
  onOpenTask: (id: string) => void;
  /** Settings › Diagnostics, where the container's health is. */
  onOpenContainerHealth: () => void;
}) {
  const urgent = model.sessions.filter((s) => s.state === "attention" || s.state === "error");
  const repos = model.repos.filter((r) => repoNeedsYou(r.state));
  const working = model.sessions.filter((s) => s.state === "working").length;
  if (loading) {
    return (
      <aside className="bg-card flex min-h-0 flex-col border-r">
        <h2 className="hud-label px-4 pt-3 pb-2">Needs you</h2>
        <div className="px-4">
          <Loading />
        </div>
      </aside>
    );
  }

  const readyToClose = closeAll.ready;
  const asked = itemsAskedToClose(closeRequests.items);
  return (
    // Every section keeps its height, and the column scrolls: a list that took only the height left over was squeezed to
    // nothing on a small screen once the sections above it filled the column. The two lists with a height of their own
    // scroll inside it, so that a long one does not push the rest far down.
    <aside className="bg-card flex min-h-0 flex-col overflow-y-auto border-r">
      <h2 className="hud-label px-4 pt-3 pb-2">
        Needs you <span className="text-primary">{`// ${twoDigits(urgent.length)}`}</span>
      </h2>
      <ul aria-label="Sessions that need you" className="px-2">
        {urgent.length === 0 && <li className="text-muted-foreground px-2 py-1 text-sm">No session is waiting for you.</li>}
        {urgent.map((s) => {
          // The full state from the "Sessions" view (for example "asking for approval"), and the window title tells two
          // sessions of one repo apart.
          const session = sessions.get(s.id);
          const title = session ? sessionTitle(session) : s.repo;
          return (
            <Row key={s.id} id={sessionKey(s.id)} selected={selected} onSelect={onSelect} onOpen={onOpen} title={title}>
              {session ? <SessionStateLabel session={session} /> : <StatusLabel {...HOME_SESSION_STATUS[s.state]} />}
            </Row>
          );
        })}
      </ul>
      {proposals.length > 0 && (
        <>
          <h2 className="hud-label flex items-center gap-1.5 px-4 pt-4 pb-2">
            <Lightbulb className="text-warning size-3" aria-hidden />
            Proposals <span className="text-primary">{`// ${twoDigits(proposals.length)}`}</span>
          </h2>
          <ul aria-label="Task proposals waiting for your decision" className="px-2">
            {proposals.map((p) => (
              <QueueItem key={p.id} title={proposalName(p)} active={false} onClick={() => onOpenProposal(p.id)}>
                <StatusLabel {...PROPOSAL_STATUS} />
              </QueueItem>
            ))}
          </ul>
        </>
      )}
      {(readyToClose.length > 0 || closeAll.outcome !== undefined) && (
        <>
          <h2 className="hud-label flex items-center gap-1.5 px-4 pt-4 pb-2">
            <CheckCheck className="text-primary size-3" aria-hidden />
            Ready to close <span className="text-primary">{`// ${twoDigits(readyToClose.length)}`}</span>
          </h2>
          {readyToClose.length > 0 && (
            <div className="px-4 pb-1">
              <CloseAllButton closeAll={closeAll} />
            </div>
          )}
          {closeAll.outcome !== undefined && (
            <p role="status" className="text-muted-foreground px-4 pb-1 text-xs break-words">
              {closeAll.outcome}
            </p>
          )}
          <ul aria-label="Tasks whose agent says its work is over" className="max-h-48 shrink-0 overflow-y-auto px-2">
            {readyToClose.map((task) => (
              <QueueItem key={task.id} title={`${task.repo} · ${taskName(task)}`} active={false} onClick={() => onOpenTask(task.id)}>
                <StatusLabel {...READY_TO_CLOSE} />
              </QueueItem>
            ))}
          </ul>
        </>
      )}
      {asked.length > 0 && (
        <>
          <h2 className="hud-label flex items-center gap-1.5 px-4 pt-4 pb-2">
            <ListChecks className="text-success size-3" aria-hidden />
            Asks to close <span className="text-primary">{`// ${twoDigits(asked.length)}`}</span>
          </h2>
          <ul aria-label="Plan items an agent asks to close" className="max-h-72 shrink-0 overflow-y-auto px-2">
            {asked.map((item) => (
              <CloseRequestRow
                key={item.id}
                item={item}
                place={itemPlace(closeRequests.items, item)}
                asker={closeRequestAsker(item.closeRequest, closeRequests.tasks)}
                onOpen={() => closeRequests.onOpen(item.id)}
                answer={(close) => closeRequests.answer(item, close)}
                onAnswered={closeRequests.onAnswered}
              />
            ))}
          </ul>
        </>
      )}
      {containerWarnings.length > 0 && (
        <>
          <h2 className="hud-label flex items-center gap-1.5 px-4 pt-4 pb-2">
            <Activity className="text-warning size-3" aria-hidden />
            Container <span className="text-primary">{`// ${twoDigits(containerWarnings.length)}`}</span>
          </h2>
          <ul aria-label="What the container's health warns of" className="px-2">
            {containerWarnings.map((w) => (
              <QueueItem key={w.id} title={HEALTH_WARNING_ROWS[w.id].title} active={false} onClick={onOpenContainerHealth}>
                <span title={w.text}>
                  <StatusLabel tone="warning" label={HEALTH_WARNING_ROWS[w.id].status} />
                </span>
              </QueueItem>
            ))}
          </ul>
        </>
      )}
      {unpushed.length > 0 && (
        <>
          <h2 className="hud-label flex items-center gap-1.5 px-4 pt-4 pb-2">
            <HardDrive className="text-warning size-3" aria-hidden />
            Only in this container <span className="text-primary">{`// ${twoDigits(unpushed.length)}`}</span>
          </h2>
          <p className="text-muted-foreground px-4 pb-1 text-xs">{UNPUSHED_NOTE}</p>
          <ul aria-label="Repos with work only in this container" className="max-h-40 shrink-0 overflow-y-auto px-2">
            {unpushed.map((u) => (
              <Row key={u.repo} id={repoKey(u.repo)} selected={selected} onSelect={onSelect} onOpen={onOpen} title={u.repo}>
                <span title={u.detail}>
                  <StatusLabel tone="warning" label={u.label} />
                </span>
              </Row>
            ))}
          </ul>
        </>
      )}
      <h2 className="hud-label px-4 pt-4 pb-2">
        Repos <span className="text-primary">{`// ${twoDigits(repos.length)} of ${twoDigits(model.repos.length)}`}</span>
      </h2>
      <ul aria-label="Repos that are not clean" className="px-2">
        {repos.map((r) => (
          <Row key={r.id} id={repoKey(r.id)} selected={selected} onSelect={onSelect} onOpen={onOpen} title={r.id}>
            <StatusLabel {...homeRepoStatus(r)} />
          </Row>
        ))}
      </ul>
      <p className="text-muted-foreground mt-auto border-t px-4 py-2 font-mono text-xs">{`${twoDigits(working)} working`}</p>
    </aside>
  );
}

/** What Home's "Asks to close" reads and does (ADR-306); the gallery gives it sample items and answers nothing. */
export interface CloseRequests {
  items: readonly BoardItem[];
  tasks: readonly Task[];
  onOpen: (item: string) => void;
  answer: (item: AskedItem, close: boolean) => Promise<unknown>;
  onAnswered: () => void;
}

function Row({
  id,
  title,
  selected,
  onSelect,
  onOpen,
  children,
}: {
  id: HomeKey;
  title: string;
  selected: HomeKey | null;
  onSelect: (key: HomeKey) => void;
  onOpen: (key: HomeKey) => void;
  children: ReactNode;
}) {
  return (
    <QueueItem title={title} active={id === selected} onClick={() => onSelect(id)} onDoubleClick={() => onOpen(id)}>
      {children}
    </QueueItem>
  );
}
