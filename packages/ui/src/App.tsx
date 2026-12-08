import type { TrackwallLinkTarget } from "@trackwall/protocol";
import { Columns3, FolderGit2, ListTree, Network, Orbit, Settings, SquareTerminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityBar, type ActivityView } from "@/components/ActivityBar";
import { AwaySummary } from "@/components/AwaySummary";
import { CommandPalette } from "@/components/CommandPalette";
import { CopilotVersionNotice } from "@/components/CopilotVersionNotice";
import { ErrorBanner } from "@/components/ErrorBanner";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { ErrorWithRetry } from "@/components/ErrorWithRetry";
import { FolderDrop } from "@/components/FolderDrop";
import { IdeaCapture } from "@/components/IdeaCapture";
import { Loading } from "@/components/Loading";
import { NotificationOffer } from "@/components/NotificationOffer";
import { PageTokenForm } from "@/components/PageTokenForm";
import { RemoteDaemonSurface } from "@/components/RemoteDaemonSurface";
import { SupervisorPanel } from "@/components/SupervisorPanel";
import { UpdateBanner } from "@/components/UpdateBanner";
import { WhatsNew } from "@/components/WhatsNew";
import { inDesktopShell, reportShown, START_PARAMS, startFromLocation } from "@/lib/app-window";
import { itemsAskedToClose } from "@/lib/close-requests";
import type { PaletteAction } from "@/lib/command-palette";
import { containerAttentionCount } from "@/lib/container-health";
import { DaemonPlaceContext, useDaemonPlace } from "@/lib/desktop";
import { DROP_HINT } from "@/lib/dropped-folder";
import type { DroppedPaths } from "@/lib/file-drop";
import { FolderTerminalsLive } from "@/lib/folder-terminals";
import { readOpenSteps } from "@/lib/get-started-memory";
import type { HomeOnBar } from "@/lib/home-on-bar";
import { KeyboardElsewhere } from "@/lib/keyboard-elsewhere";
import { IS_MAC } from "@/lib/platform";
import { type SessionCloseRequests, SessionCloseRequestsContext } from "@/lib/session-close-requests";
import { entrySelection, findEntry, nextWaitingShortcut, type SessionSelection } from "@/lib/session-entries";
import { SESSION_LAYOUTS, type SessionLayout } from "@/lib/session-grid";
import { CurrentSessionProfile, currentSessionProfile } from "@/lib/session-profile";
import { sessionShortcut } from "@/lib/session-shortcut";
import { agentsInTurn, attentionCount } from "@/lib/session-state";
import { firstSettingsCategory, type SettingsCategory } from "@/lib/settings-categories";
import { selectsSupervisor, showingTakesKeyboard, supervisorSummary } from "@/lib/supervisor";
import { readSupervisorLayout, type SupervisorLayout, saveSupervisorLayout, unfolded } from "@/lib/supervisor-layout";
import { ShowTrackwallTarget } from "@/lib/trackwall-link";
import { useAppMenu } from "@/lib/use-app-menu";
import { useAppUpdate } from "@/lib/use-app-update";
import { useBoard } from "@/lib/use-board";
import { useConnection } from "@/lib/use-connection";
import { CONTAINER_HEALTH_PACE, useContainerHealth } from "@/lib/use-container-health";
import { useDaemonEvents, useDaemonLost } from "@/lib/use-daemon-events";
import { useFileDrop } from "@/lib/use-file-drop";
import { useHomeOnBar } from "@/lib/use-home-on-bar";
import { useJumpRequest } from "@/lib/use-jump-request";
import { useNewWindow } from "@/lib/use-new-window";
import { useParkedSessions } from "@/lib/use-parked-sessions";
import { useRepoWatch } from "@/lib/use-repo-watch";
import { useSessionLink } from "@/lib/use-session-link";
import { useSessionTree } from "@/lib/use-session-tree";
import { useSessions } from "@/lib/use-sessions";
import { useTabAttention } from "@/lib/use-tab-attention";
import { useTaskOutcomes } from "@/lib/use-task-outcomes";
import { useWindowShortcuts } from "@/lib/use-window-shortcuts";
import { useWorkspaceSettings } from "@/lib/use-workspace-settings";
import { zoomStepOf, zoomWindow } from "@/lib/zoom-shortcut";
import { FlowView } from "@/views/flow/FlowView";
import { GraphView } from "@/views/graph/GraphView";
import { HomeView } from "@/views/home/HomeView";
import { PlanView } from "@/views/plan/PlanView";
import { ReposView } from "@/views/repos/ReposView";
import { SessionsView } from "@/views/sessions/SessionsView";
import { SettingsView } from "@/views/settings/SettingsView";

/**
 * Order and shortcuts of the view bar: "Sessions", where the work happens and the view the main window opens on, is
 * first, and "Home", the dashboard, is the last of the work views (ADR-288); each work view takes the next digit. Home
 * has an icon only once the user shows it in Settings (`viewsOnBar`, ADR-294).
 */
// The macOS menu bar has the same ids, labels and shortcuts (`app_menu.rs`); `apps/desktop/test/shell-events.test.ts`
// compares them and reads each entry's keys in this order.
const VIEWS = [
  { id: "sessions", label: "Sessions", icon: SquareTerminal, shortcut: "1", placement: "top" },
  { id: "repos", label: "Repos", icon: FolderGit2, shortcut: "2", placement: "top" },
  { id: "graph", label: "Overview", icon: Network, shortcut: "3", placement: "top" },
  { id: "plan", label: "Plan", icon: ListTree, shortcut: "4", placement: "top" },
  { id: "flow", label: "Flow", icon: Columns3, shortcut: "5", placement: "top" },
  { id: "home", label: "Home", icon: Orbit, shortcut: "6", placement: "top" },
  { id: "settings", label: "Settings", icon: Settings, shortcut: ",", placement: "bottom" },
] as const satisfies readonly ActivityView<string>[];
type View = (typeof VIEWS)[number]["id"];
const VIEW_IDS = VIEWS.map((v) => v.id);
/** The view the main window opens on at every start, and a new window opened without one (ADR-288). */
const START_VIEW: View = "sessions";
/** The views that show sessions or tasks, which keep the session list fresh while open. */
const VIEWS_WITH_SESSIONS: readonly View[] = ["home", "sessions", "plan", "graph", "flow"];

/** The views with an icon on the bar: Home only once the user shows it (ADR-294); its shortcut opens it either way. */
function viewsOnBar(home: HomeOnBar): readonly ActivityView<View>[] {
  return home === "shown" ? VIEWS : VIEWS.map((v) => (v.id === "home" ? { ...v, placement: "none" } : v));
}

export function App() {
  // A repo opened from the dashboard belongs to the navigation, not to the view: any other navigation to "Repos" starts without it;
  // the same holds for the category Settings opens on.
  // An extra window starts with the view it was opened with or showed at the last run (ADR-49), the main window with
  // `START_VIEW`. `visit` grows with every opening of a repo, of a Settings category, of a task's impact or of a Plan item, so that the view is mounted again with it even when it is already open.
  const [{ view, repo, settingsCategory, impactTask, planItem, visit }, setNav] = useState<{
    view: View;
    repo?: string;
    settingsCategory?: SettingsCategory;
    /** The task whose impact the Overview opens with (ADR-147). */
    impactTask?: string;
    /** The board item Plan opens with, from a `trackwall://item` link (ADR-306). */
    planItem?: string;
    visit: number;
  }>(() => ({
    view: startFromLocation(window.location.search, START_PARAMS.view, VIEW_IDS) ?? START_VIEW,
    visit: 0,
  }));
  const setView = useCallback((next: View) => setNav((nav) => ({ view: next, visit: nav.visit })), []);
  const openRepos = useCallback((openRepo?: string) => setNav((nav) => ({ view: "repos", repo: openRepo, visit: nav.visit + 1 })), []);
  const openPlanItem = useCallback((item: string) => setNav((nav) => ({ view: "plan", planItem: item, visit: nav.visit + 1 })), []);
  const showImpact = useCallback((task: string) => setNav((nav) => ({ view: "graph", impactTask: task, visit: nav.visit + 1 })), []);
  const openSettings = useCallback(
    (category: SettingsCategory) => setNav((nav) => ({ view: "settings", settingsCategory: category, visit: nav.visit + 1 })),
    [],
  );
  const openGetStarted = useCallback(() => openSettings("get-started"), [openSettings]);
  const [session, setSession] = useState<SessionSelection>();
  const [sessionLayout, setSessionLayout] = useState<SessionLayout>(
    () => startFromLocation(window.location.search, START_PARAMS.sessionLayout, SESSION_LAYOUTS) ?? "1",
  );
  const { conn, epoch, error, retry, tokenRefused, connectWithAddress } = useConnection();
  const daemonPlace = useDaemonPlace(conn);
  // A folder dropped outside a session (ADR-51); `seq` mounts a new bar for every drop, also of the same folder. A drop
  // without a daemon connection is ignored, rather than answered whenever the connection comes back.
  const [dropped, setDropped] = useState<{ paths: DroppedPaths; seq: number }>();
  const dragging = useFileDrop(daemonPlace.desktop, (paths) => {
    if (conn) setDropped((last) => ({ paths, seq: (last?.seq ?? 0) + 1 }));
  });
  const openReposFromDrop = useCallback(
    (openRepo?: string) => {
      setDropped(undefined);
      openRepos(openRepo);
    },
    [openRepos],
  );
  const { newWindow, windowError, dismissWindowError } = useNewWindow<View>();
  useEffect(() => {
    reportShown(view, sessionLayout).catch(() => {
      // Without the report a session from the tray opens in the last focused window, the next start opens this
      // window with what it showed before, and the title stays; nothing to show.
    });
  }, [view, sessionLayout]);
  // The menu bar of macOS (ADR-49) shows a view or opens the current one in a new window, like the activity bar.
  useAppMenu((command) => {
    if (command.kind === "new-window") newWindow?.open(view);
    else {
      const id = VIEW_IDS.find((v) => v === command.view);
      if (id) setView(id);
    }
  });
  const events = useDaemonEvents(conn);
  const eventsLost = useDaemonLost(events);
  // The supervisor panel (ADR-58) is on the right of every view; unfolded (pinned or wide), it shows the supervisor's state all the time.
  const [supervisorLayout, setSupervisorLayout] = useState(() => readSupervisorLayout(() => window.localStorage));
  const chooseSupervisorLayout = useCallback((layout: SupervisorLayout) => {
    setSupervisorLayout(layout);
    saveSupervisorLayout(() => window.localStorage, layout);
  }, []);
  const sessions = useSessions(conn, events, VIEWS_WITH_SESSIONS.includes(view) || supervisorLayout !== "folded");
  const runningLive = useMemo(() => events?.feed("mise.running.changed"), [events]);
  const repoWatch = useRepoWatch(useMemo(() => events?.feed("repos.changed"), [events]));
  const warmupLive = useMemo(() => events?.feed("cards.warmup.changed"), [events]);
  const boardLive = useMemo(() => events?.feed("board.changed"), [events]);
  // Plan's icon counts the items agents ask to close, so the questions show from every view with Home off the bar;
  // Home and Plan take the same read (ADR-306).
  const board = useBoard(conn, boardLive);
  const askedToClose = useMemo(() => itemsAskedToClose(board.data?.items ?? []).length, [board.data]);
  // The strip under a session shows the items its agent asks to close, from the same read (ADR-306).
  const sessionCloseRequests = useMemo<SessionCloseRequests>(
    () => ({ items: board.data?.items ?? [], onOpenItem: openPlanItem, onAnswered: board.reload }),
    [board.data, board.reload, openPlanItem],
  );
  const mcpCallsLive = useMemo(() => events?.feed("mcp.calls.changed"), [events]);
  const terminalsLive = useMemo(() => events?.feed("terminals.changed"), [events]);
  const outcomes = useTaskOutcomes(conn, events);
  const parked = useParkedSessions(conn, events);
  // The supervisor's start card and the Sessions view wait for the projects folder, and Sessions sets it (ADR-289).
  const workspace = useWorkspaceSettings(conn);
  const projectsDir = workspace.data?.projectsDir;
  // Home lists the container health's warnings (ADR-280), and the view bar counts them on Settings' icon, which then
  // opens on Diagnostics, where they are (ADR-294): one read for all.
  const containerHealth = useContainerHealth(conn, { pollMs: CONTAINER_HEALTH_PACE });
  const containerWarnings = containerAttentionCount(containerHealth.data);
  const homeOnBar = useHomeOnBar();
  const barViews = useMemo(() => viewsOnBar(homeOnBar.value), [homeOnBar.value]);
  const appUpdate = useAppUpdate(sessions.data && agentsInTurn(sessions.data.sessions));
  const tree = useSessionTree(sessions);
  const { rows } = tree;
  const supervisor = useMemo(() => supervisorSummary(sessions.data, rows), [sessions.data, rows]);
  const entries = useMemo(() => rows.map((r) => r.entry), [rows]);
  // Whether the keyboard is in the supervisor panel: then its terminal is the one in front of the user, not the one
  // selected in a view (ADR-47). The panel reports focus coming and going; Alt+0 gives the keyboard to its terminal.
  const [supervisorFocused, setSupervisorFocused] = useState(false);
  const showSupervisor = () => {
    chooseSupervisorLayout(unfolded(supervisorLayout));
    if (showingTakesKeyboard(supervisor)) setSupervisorFocused(true);
  };
  // The supervisor has no entry in Sessions: a jump or selection that points at it opens its panel instead. Any other
  // takes the keyboard out of the panel, so that the terminal it opens is the one in front.
  const openInSessions = (selection: SessionSelection) => {
    if (selectsSupervisor(sessions.data, selection)) return showSupervisor();
    setSupervisorFocused(false);
    setView("sessions");
    setSession(selection);
  };
  // Alt+J (ADR-48) and the global shortcut (ADR-50): what comes after the selected entry, like the "Next waiting" button.
  const openNextWaiting = () => {
    const inSessions = view === "sessions";
    const selected = inSessions ? findEntry(entries, session) : undefined;
    const { open, taken } = nextWaitingShortcut(entries, selected, inSessions, supervisor.sessionWaits);
    if (open?.kind === "supervisor") showSupervisor();
    else if (open) openInSessions(entrySelection(open));
    return taken;
  };
  // A `trackwall://` link (ADR-52): from the shell's jump, or clicked in this page in a browser tab. A session or task
  // the list does not hold gives a notice rather than another session (`useSessionLink`).
  const sessionLink = useSessionLink(sessions, entries, openInSessions);
  const showLinkTarget = (target: TrackwallLinkTarget) => {
    if (target.kind === "repo") openRepos(target.id);
    else if (target.kind === "item") openPlanItem(target.id);
    else sessionLink.show(target);
  };
  // Jump from the tray, a notification or the tray panel (ADR-26, ADR-39, ADR-50), from the global shortcut (ADR-50)
  // or from a `trackwall://` link (ADR-52): the shell shows the window first.
  useJumpRequest((jump) => {
    if (jump.kind === "next-waiting") return void openNextWaiting();
    if (jump.kind === "proposal") return openInSessions(jump);
    showLinkTarget(jump);
  });
  // In a browser tab the page does what the shell does above: the count in the title and a notification (ADR-146).
  useTabAttention(sessions.data, outcomes.list, openInSessions);
  // Alt+J and Alt+0 from every view.
  useWindowShortcuts(
    (event) => {
      const shortcut = sessionShortcut(event, IS_MAC);
      return shortcut?.kind === "next-waiting" || shortcut?.kind === "supervisor" ? shortcut : undefined;
    },
    (shortcut) => {
      if (shortcut.kind === "next-waiting") return openNextWaiting();
      showSupervisor();
      return true;
    },
  );
  // A command from the palette (ADR-246); the palette changes the theme itself.
  const runCommand = (action: Exclude<PaletteAction<View>, { kind: "theme" }>) => {
    switch (action.kind) {
      case "view":
        return setView(action.view);
      case "settings":
        return openSettings(action.category);
      case "entry":
        return openInSessions(action.selection);
      case "repo":
        return openRepos(action.repo);
      case "new-session":
        return openInSessions({ kind: "new" });
      case "supervisor":
        return showSupervisor();
      case "next-waiting":
        return void openNextWaiting();
      case "new-window":
        return newWindow?.open(view);
      default:
        return action satisfies never;
    }
  };
  // Ctrl+= / Ctrl+- / Ctrl+0 zoom the window in the desktop app (ADR-65); a browser zooms on its own.
  useWindowShortcuts(
    (event) => (inDesktopShell() ? zoomStepOf(event, IS_MAC) : undefined),
    (step) => {
      zoomWindow(step).catch((err: unknown) => console.error("[zoom] could not zoom the window", err));
      return true;
    },
  );
  return (
    <DaemonPlaceContext.Provider value={daemonPlace}>
      <ShowTrackwallTarget.Provider value={showLinkTarget}>
        <CurrentSessionProfile.Provider value={currentSessionProfile(sessions.data)}>
          <FolderTerminalsLive.Provider value={terminalsLive}>
            <SessionCloseRequestsContext.Provider value={sessionCloseRequests}>
              <div className="flex h-screen">
                <ActivityBar
                  views={barViews}
                  active={view}
                  onSelect={setView}
                  newWindow={newWindow}
                  badges={{ sessions: attentionCount(sessions.data), plan: askedToClose, settings: containerWarnings }}
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  {appUpdate && <UpdateBanner handle={appUpdate} />}
                  {conn && <CopilotVersionNotice conn={conn} onDiagnostics={() => openSettings("diagnostics")} />}
                  <NotificationOffer />
                  <AwaySummary list={sessions.data} onOpen={openInSessions} />
                  <ErrorBanner message={error} action={{ label: "Try again", onClick: retry }} />
                  <ErrorBanner message={windowError} action={{ label: "Dismiss", onClick: dismissWindowError }} />
                  <ErrorBanner message={sessionLink.notice} action={{ label: "Dismiss", onClick: sessionLink.dismiss }} />
                  <WhatsNew conn={conn} projectsDir={workspace.data?.projectsDir} onShow={runCommand} />
                  {conn && dropped && (
                    <FolderDrop
                      key={dropped.seq}
                      conn={conn}
                      paths={dropped.paths}
                      onOpenRepos={openReposFromDrop}
                      onDismiss={() => setDropped(undefined)}
                    />
                  )}
                  {/* Alt+N writes an idea down from every view (ADR-133). */}
                  <IdeaCapture conn={conn} />
                  {/* Ctrl+K (⌘K) goes anywhere by name (ADR-246). */}
                  <CommandPalette conn={conn} views={VIEWS} entries={entries} newWindow={newWindow !== undefined} onRun={runCommand} />
                  {dragging && conn && (
                    // Over the page, not in its flow: a bar that pushes the page down would move the terminals under the pointer.
                    <p className="bg-card text-muted-foreground pointer-events-none fixed bottom-4 left-1/2 z-50 -translate-x-1/2 rounded-md border px-4 py-2 text-sm shadow-lg">
                      {DROP_HINT}
                    </p>
                  )}
                  <KeyboardElsewhere.Provider value={supervisorFocused}>
                    <main className="hud-grid min-h-0 flex-1 overflow-y-auto">
                      <ConnectionState
                        connected={conn !== undefined}
                        error={error}
                        tokenRefused={tokenRefused}
                        connect={connectWithAddress}
                      />
                      {/* One view that throws keeps the view bar and the other views. The key mounts the view afresh, with a fresh boundary, on
                a view change, a reconnect (`epoch`) and every opening of a repo or a Settings category (`visit`). */}
                      <ErrorBoundary
                        key={`${view}:${epoch}:${visit}`}
                        fallback={(message, retry) => <ViewFailed message={message} onRetry={retry} />}
                      >
                        {conn && view === "home" && (
                          <HomeView
                            conn={conn}
                            runningLive={runningLive}
                            board={board}
                            eventsLost={eventsLost}
                            repoWatch={repoWatch}
                            sessions={sessions}
                            containerWarnings={containerHealth.data?.warnings}
                            onOpenInSessions={openInSessions}
                            onOpenRepo={openRepos}
                            onOpenItem={openPlanItem}
                            onOpenDaemon={() => openSettings("diagnostics")}
                            onOpenSettings={openSettings}
                          />
                        )}
                        {conn && view === "repos" && (
                          <ReposView
                            conn={conn}
                            initialRepo={repo}
                            repoWatch={repoWatch}
                            sessions={sessions.data}
                            runningLive={runningLive}
                            onOpenInSessions={openInSessions}
                            onRetry={retry}
                            onOpenSettings={openSettings}
                          />
                        )}
                        {conn && view === "sessions" && (
                          <SessionsView
                            conn={conn}
                            sessions={sessions}
                            parked={parked}
                            runningLive={runningLive}
                            selected={session}
                            onSelect={openInSessions}
                            onShowSupervisor={showSupervisor}
                            onShowImpact={showImpact}
                            tree={tree}
                            supervisor={supervisor}
                            outcomes={outcomes.byTask}
                            layout={sessionLayout}
                            onLayout={setSessionLayout}
                            workspace={workspace}
                            onRetry={retry}
                            onOpenGetStarted={openGetStarted}
                          />
                        )}
                        {conn && view === "graph" && (
                          <GraphView
                            conn={conn}
                            warmupLive={warmupLive}
                            repoWatch={repoWatch}
                            sessions={sessions.data}
                            initialImpactTask={impactTask}
                            onOpenInSessions={openInSessions}
                            onOpenRepo={openRepos}
                          />
                        )}
                        {conn && view === "plan" && (
                          <PlanView
                            conn={conn}
                            board={board}
                            sessions={sessions.data}
                            outcomes={outcomes.byTask}
                            openItem={planItem}
                            onOpenInSessions={openInSessions}
                          />
                        )}
                        {conn && view === "flow" && (
                          <FlowView
                            conn={conn}
                            boardLive={boardLive}
                            sessions={sessions.data}
                            sessionsError={sessions.error}
                            onRetry={sessions.reload}
                            outcomes={outcomes.byTask}
                          />
                        )}
                        {conn && view === "settings" && (
                          <div className="p-6">
                            <SettingsView
                              conn={conn}
                              initialCategory={
                                settingsCategory ??
                                firstSettingsCategory({
                                  sessions: sessions.data?.sessions.length,
                                  openSteps: readOpenSteps(() => window.localStorage),
                                  containerWarnings,
                                })
                              }
                              update={appUpdate}
                              warmupLive={warmupLive}
                              mcpCallsLive={mcpCallsLive}
                              sessions={sessions.data}
                              homeOnBar={homeOnBar}
                              onRetry={retry}
                              onSaved={() => setView("repos")}
                              onStart={() => setView("sessions")}
                            />
                          </div>
                        )}
                      </ErrorBoundary>
                    </main>
                  </KeyboardElsewhere.Provider>
                </div>
                {conn && (
                  <KeyboardElsewhere.Provider value={false}>
                    <SupervisorPanel
                      key={epoch}
                      conn={conn}
                      supervisor={supervisor}
                      layout={supervisorLayout}
                      onLayout={chooseSupervisorLayout}
                      focused={supervisorFocused}
                      onFocusedChange={setSupervisorFocused}
                      onOpenInSessions={openInSessions}
                      projectsDir={projectsDir}
                      onOpenGetStarted={openGetStarted}
                      onChanged={sessions.reload}
                    />
                  </KeyboardElsewhere.Provider>
                )}
              </div>
            </SessionCloseRequestsContext.Provider>
          </FolderTerminalsLive.Provider>
        </CurrentSessionProfile.Provider>
      </ShowTrackwallTarget.Provider>
    </DaemonPlaceContext.Provider>
  );
}

/**
 * Waiting for the first connection; in a browser whose token the daemon refused, the field for its address (ADR-161);
 * or, after an error (the banner above says which), the way to switch where the desktop app's daemon runs (ADR-130): a
 * remote daemon that restarted wants its new token.
 */
function ConnectionState({
  connected,
  error,
  tokenRefused,
  connect,
}: {
  connected: boolean;
  error: string | undefined;
  tokenRefused: boolean;
  connect: (address: string) => Promise<void>;
}) {
  if (tokenRefused) {
    return (
      <div className="max-w-3xl p-6">
        <PageTokenForm connect={connect} />
      </div>
    );
  }
  if (error === undefined) {
    if (connected) return null;
    return (
      <div className="p-6">
        <Loading text="Connecting to the daemon…" />
      </div>
    );
  }
  if (!inDesktopShell()) return null;
  return (
    <div className="max-w-3xl p-6">
      <RemoteDaemonSurface />
    </div>
  );
}

function ViewFailed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="p-6">
      <ErrorWithRetry message={`This view stopped with an error: ${message}`} onRetry={onRetry} />
    </div>
  );
}
