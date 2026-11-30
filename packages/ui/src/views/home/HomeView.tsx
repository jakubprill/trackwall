import { type BoardRevision, graphApi, type HealthWarning, type RunningMiseTask, type SessionList } from "@trackwall/protocol";
import { type HomeKey, parseHomeKey } from "@trackwall/scene/model";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { Loading } from "@/components/Loading";
import { Button } from "@/components/ui/button";
import { post } from "@/lib/api";
import { answerCloseRequest } from "@/lib/close-requests";
import type { Connection } from "@/lib/connection";
import type { LiveFeed } from "@/lib/daemon-events";
import { daemonWork, homeDaemonRunning, homeHasObject, homeModel } from "@/lib/home-model";
import { listNeedsSettings } from "@/lib/repo-status";
import { GRAPH_PACE, REPO_LIST_PACE } from "@/lib/repo-watch";
import type { SessionSelection } from "@/lib/session-entries";
import type { SettingsCategory } from "@/lib/settings-categories";
import { DARK_ISLAND } from "@/lib/theme";
import { unpushedRows } from "@/lib/unpushed-work";
import { useBoard } from "@/lib/use-board";
import { useCloseAll } from "@/lib/use-close-all";
import { type RemoteHandle, useRemote } from "@/lib/use-remote";
import { useRepoList } from "@/lib/use-repo-list";
import type { RepoWatchHandle } from "@/lib/use-repo-watch";
import { useRunningMiseTasks } from "@/lib/use-running-mise-tasks";
import { useServices } from "@/lib/use-services";
import { useUnpushedWork } from "@/lib/use-unpushed-work";
import { HomeDetails } from "./HomeDetails.tsx";
import { HomeHoverCard } from "./HomeHoverCard.tsx";
import { type CloseRequests, NeedsYouPanel } from "./NeedsYouPanel.tsx";
import { ProjectsFolderNeeded } from "./ProjectsFolderNeeded.tsx";

/**
 * The "Home" view (ADR-33, §5.5): the dashboard, on the view bar once the user shows it there (ADR-294). On the left the
 * "Needs you" queue (sessions that are waiting or have an error, task proposals waiting for a decision, tasks ready to
 * close (ADR-282), and repos that are not clean), in the middle the 3D dashboard in the "Orbit" layout, on the right the
 * details of the selected object. A click selects; a double click or the button in the details goes to the session or
 * repo. The data is the same daemon responses as in other views (services polled as in the repo's Service panel);
 * sessions and running mise tasks come live from the events WebSocket (ADR-36), and `App` fetches the sessions and the
 * container's health, because their counts are also on the view bar (ADR-287, ADR-294). Outside the canvas the view
 * takes only `@trackwall/scene/model` from the scene (keys and snapshot types), so that three.js and Pawn stay in the
 * lazily loaded chunk.
 */

/** The scene's own messages are for people developing Trackwall, so a failure shows a general text, as in `HomeCanvas`. */
const CANVAS_FAILED = "the 3D view failed to load";

const HomeCanvas = lazy(() => import("./HomeCanvas.tsx").then((m) => ({ default: m.HomeCanvas })));

export function HomeView({
  conn,
  runningLive,
  boardLive,
  eventsLost,
  repoWatch,
  sessions,
  containerWarnings,
  onOpenInSessions,
  onOpenRepo,
  onOpenItem,
  onOpenDaemon,
  onOpenSettings,
}: {
  conn: Connection;
  /** The board's revision from the events, for the items an agent asks to close (ADR-306). */
  boardLive: LiveFeed<BoardRevision> | undefined;
  /** Running mise tasks from the events; `undefined` for a moment after a connection change, and polled until then. */
  runningLive: LiveFeed<RunningMiseTask[]> | undefined;
  /** The events connection to the daemon dropped and has not come back (`DaemonEvents.isLost`). */
  eventsLost: boolean;
  /** Commits and repos added to the folder (ADR-63): the list and the graph are fetched again at once. */
  repoWatch: RepoWatchHandle;
  sessions: RemoteHandle<SessionList>;
  /** The container health's warnings (ADR-280), from `App`, which counts them on the view bar (ADR-287); `undefined` until the daemon answers. */
  containerWarnings: readonly HealthWarning[] | undefined;
  /** Go to the Sessions view with a session or a task proposal. */
  onOpenInSessions: (selection: SessionSelection) => void;
  onOpenRepo: (id: string) => void;
  /** Go to Plan with a board item. */
  onOpenItem: (id: string) => void;
  onOpenDaemon: () => void;
  onOpenSettings: (category: SettingsCategory) => void;
}) {
  const repos = useRepoList(conn, repoWatch.options(REPO_LIST_PACE));
  const graph = useRemote(
    useCallback(() => post(conn, graphApi.graph, {}), [conn]),
    repoWatch.options(GRAPH_PACE),
  );
  const running = useRunningMiseTasks(conn, runningLive);
  const services = useServices(conn);
  const unpushed = useUnpushedWork(conn, repoWatch.options(REPO_LIST_PACE));
  const unpushedList = useMemo(() => unpushedRows(unpushed.data), [unpushed.data]);
  const [selected, setSelected] = useState<HomeKey | null>(null);
  const [hovered, setHovered] = useState<HomeKey | null>(null);
  const [unavailable, setUnavailable] = useState<string>();
  const closeAll = useCloseAll(conn, sessions);
  const board = useBoard(conn, boardLive);
  const closeRequests: CloseRequests = {
    items: board.data?.items ?? [],
    tasks: sessions.data?.tasks ?? [],
    onOpen: onOpenItem,
    answer: (item, close) => answerCloseRequest(conn, item, close),
    onAnswered: board.reload,
  };

  const daemonRunning = homeDaemonRunning(repos.error, repos.errorCode, eventsLost);
  const repoList = repos.data?.repos;
  const work = useMemo(
    () => daemonWork(eventsLost, sessions.data?.sessions, running.data, services.data),
    [eventsLost, sessions.data, running.data, services.data],
  );
  const sessionList = work.sessions;
  const model = useMemo(
    () =>
      homeModel({
        repos: repoList ?? [],
        sessions: sessionList ?? [],
        graph: graph.data,
        running: work.running,
        services: work.services,
        daemonRunning,
      }),
    [repoList, sessionList, graph.data, work.running, work.services, daemonRunning],
  );
  // A selection of an object that vanished from the dashboard snapshot is dropped: it does not come back by itself when a repo
  // or session with that key appears again.
  const current = selected && homeHasObject(model, selected) ? selected : null;
  // Only with loaded data: after a connection change the lists are empty for a moment, and the object has not vanished at all;
  // nor while the daemon's connection is lost, since its sessions come back with it.
  const loaded = repoList !== undefined && sessionList !== undefined;
  useEffect(() => {
    if (loaded && !eventsLost && selected && !current) setSelected(null);
  }, [loaded, eventsLost, selected, current]);
  // Until both lists arrive the panels say so, instead of counts of zero that look like an empty environment.
  const loading = !loaded && !repos.error && !sessions.error;
  const unavailableNow = useCallback((reason: string) => {
    setHovered(null);
    setUnavailable(reason);
  }, []);
  const lookup = useMemo(
    () => ({ repos: new Map((repoList ?? []).map((r) => [r.id, r])), sessions: new Map((sessionList ?? []).map((s) => [s.id, s])) }),
    [repoList, sessionList],
  );

  const open = useCallback(
    (key: HomeKey) => {
      const target = parseHomeKey(key);
      if (target?.kind === "session") onOpenInSessions({ kind: "session", id: target.id });
      if (target?.kind === "repo") onOpenRepo(target.id);
      if (target?.kind === "daemon") onOpenDaemon();
    },
    [onOpenInSessions, onOpenRepo, onOpenDaemon],
  );

  const needsSettings = listNeedsSettings(repos.errorCode);
  if (needsSettings || repos.data?.projectsDir === null) {
    return <HomeNeedsFolder error={needsSettings ? repos.error : undefined} onOpenSettings={onOpenSettings} />;
  }

  return (
    // On a small window (1280 wide with the supervisor panel pinned) the side panels give way before the scene does.
    <div className="grid h-full min-h-0 grid-cols-[minmax(12rem,var(--spacing-sidebar))_minmax(20rem,1fr)_minmax(12rem,var(--spacing-sidebar))]">
      <NeedsYouPanel
        loading={loading}
        model={model}
        sessions={lookup.sessions}
        proposals={sessions.data?.proposals ?? []}
        closeAll={closeAll}
        closeRequests={closeRequests}
        unpushed={unpushedList}
        containerWarnings={containerWarnings ?? []}
        selected={current}
        onSelect={setSelected}
        onOpen={open}
        onOpenProposal={(id) => onOpenInSessions({ kind: "proposal", id })}
        onOpenTask={(id) => onOpenInSessions({ kind: "task", id })}
        onOpenContainerHealth={() => onOpenSettings("diagnostics")}
      />
      {/* A dark island in the light theme (ADR-235): the scene's glow adds light, which vanishes on a light background. */}
      <div {...DARK_ISLAND} className="relative min-h-0 min-w-0">
        {unavailable ? (
          <div className="flex flex-col items-start gap-3 p-6">
            <p className="text-muted-foreground text-sm">{`The 3D view is unavailable here (${unavailable}). The lists on both sides still work.`}</p>
            <Button variant="outline" size="sm" onClick={() => setUnavailable(undefined)}>
              Try again
            </Button>
          </div>
        ) : (
          // A scene that throws (its chunk does not load, the WebView refuses its code) shows the same message as one
          // without WebGL, instead of taking the whole window down.
          <ErrorBoundary fallback={() => null} onError={() => unavailableNow(CANVAS_FAILED)}>
            <Suspense
              fallback={
                <div className="p-6">
                  <Loading text="Loading the 3D view…" />
                </div>
              }
            >
              <HomeCanvas
                model={model}
                focus={current}
                onSelect={setSelected}
                onOpen={open}
                onHover={setHovered}
                onUnavailable={unavailableNow}
              />
            </Suspense>
          </ErrorBoundary>
        )}
        {!unavailable && hovered && hovered !== current && <HomeHoverCard target={hovered} model={model} />}
        {repos.error && <p className="text-destructive absolute bottom-3 left-3 text-sm">{repos.error}</p>}
      </div>
      <HomeDetails
        conn={conn}
        loading={loading}
        selected={current}
        model={model}
        repos={lookup.repos}
        sessions={lookup.sessions}
        running={work.running}
        onSelect={setSelected}
        onOpen={open}
      />
    </div>
  );
}

/**
 * Home without a projects folder. A new user goes to "Get started" for the whole list of what is left (ADR-262); a
 * settings file that cannot be read (`error`) is fixed where the folders are.
 */
function HomeNeedsFolder({ error, onOpenSettings }: { error: string | undefined; onOpenSettings: (category: SettingsCategory) => void }) {
  if (error === undefined)
    return <ProjectsFolderNeeded needs="show your repos and sessions here" onOpenGetStarted={() => onOpenSettings("get-started")} />;
  return (
    <div className="flex flex-col items-start gap-3 p-6">
      <p className="text-sm">{error}</p>
      <Button variant="outline" size="sm" onClick={() => onOpenSettings("workspace")}>
        Open Settings
      </Button>
    </div>
  );
}
