import type { BoardItem, HealthWarning, Repo, Session, Task, TaskProposal, UnpushedWork } from "@trackwall/protocol";
import { homeModel } from "@/lib/home-model";
import { unpushedRows } from "@/lib/unpushed-work";
import { NeedsYouPanel } from "@/views/home/NeedsYouPanel";
import type { GalleryState } from "./gallery-state.ts";
import { exited, LONG_REPO, LONG_TITLE, proposal, sampleId, session, stateOf, task, waiting } from "./sample-data.ts";

function repo(id: string, status: Repo["status"]): Repo {
  return { id, path: `/projects/${id}`, remote: `gitlab.example.com/shop/${id}`, status };
}

/** A repo git read: `changes` changed files, `behind` commits to pull. */
function repoWith(id: string, changes: number, behind = 0): Repo {
  return repo(id, {
    kind: "ok",
    branch: "main",
    head: null,
    changes,
    untracked: 0,
    upstream: { name: "origin/main", ahead: 0, behind },
    fetchedAt: null,
  });
}

/** Home's "Needs you" column for these repos, sessions, proposals and work only in a container, with `selected` picked. */
function NeedsYouOf({
  repos,
  sessions = [],
  proposals = [],
  unpushed,
  containerWarnings = [],
  readyToClose = [],
  closeOutcome,
  board = [],
  tasks = [],
  loading = false,
}: {
  repos: readonly Repo[];
  sessions?: readonly Session[];
  proposals?: readonly TaskProposal[];
  unpushed?: UnpushedWork;
  containerWarnings?: readonly HealthWarning[];
  readyToClose?: readonly Task[];
  closeOutcome?: string;
  /** The board, for the items an agent asks to close (ADR-306). */
  board?: readonly BoardItem[];
  tasks?: readonly Task[];
  loading?: boolean;
}) {
  const model = homeModel({ repos, sessions, graph: undefined, running: [], services: [], daemonRunning: true });
  const first = model.sessions[0];
  return (
    // A grid that fills the frame, as Home's grid fills the window's height, so the column gets the frame's height.
    <div className="grid min-h-0 flex-1 grid-cols-1">
      <NeedsYouPanel
        loading={loading}
        model={model}
        sessions={new Map(sessions.map((s) => [s.id, s]))}
        proposals={proposals}
        closeAll={{ ready: readyToClose, pending: false, outcome: closeOutcome, run: () => {} }}
        closeRequests={{ items: board, tasks, onOpen: () => {}, answer: async () => {}, onAnswered: () => {} }}
        unpushed={unpushedRows(unpushed)}
        containerWarnings={containerWarnings}
        selected={first ? `session:${first.id}` : null}
        onSelect={() => {}}
        onOpen={() => {}}
        onOpenProposal={() => {}}
        onOpenTask={() => {}}
        onOpenContainerHealth={() => {}}
      />
    </div>
  );
}

const busy: GalleryState = {
  name: "Everything that needs you",
  render: () => (
    <NeedsYouOf
      repos={[
        repoWith("shop", 3),
        repoWith(LONG_REPO, 128, 4),
        repoWith("orders-api", 0, 17),
        repo("billing", { kind: "unavailable", message: "not a git repository" }),
      ]}
      sessions={[
        waiting(1, 135, { state: stateOf("Approval"), windowTitle: "Running the tests" }),
        waiting(2, 2, { repo: LONG_REPO, state: stateOf("Plan", "medium"), windowTitle: LONG_TITLE }),
        session(3, { repo: "orders-api", run: exited(1), state: stateOf("Error") }),
        session(4, { repo: "billing" }),
      ]}
      proposals={[proposal(10, 1, { title: LONG_TITLE }), proposal(11, 1)]}
      readyToClose={[readyTask(20, { repo: LONG_REPO, title: LONG_TITLE }), readyTask(21)]}
      unpushed={{
        inContainer: true,
        repos: [
          { repo: LONG_REPO, commits: 12, branches: ["trackwall/task-1"], noRemote: false, stashes: 3, changes: 128, changedWorktrees: 4 },
          { repo: "scratch", commits: 1, branches: [], noRemote: true, stashes: 0, changes: 0, changedWorktrees: 0 },
        ],
        unreadable: [{ repo: "billing", message: "not a git repository" }],
      }}
      containerWarnings={[
        { id: "oom-kill", text: "The kernel killed 2 processes in the last hour because the container ran out of memory." },
        { id: "processes-full", text: "3700 of the container's 4096 processes are in use; new ones will fail to start." },
        { id: "backup-old", text: "2 repos have work on no remote, and the last backup is not made yet." },
      ]}
    />
  ),
};

/** A task whose agent said its work is over (ADR-282). */
function readyTask(n: number, of: Partial<Task> = {}): Task {
  return task(n, { inReview: true, readyToClose: true, title: "Fix the footer links", ...of });
}

const readyToClose: GalleryState = {
  name: "Tasks ready to close, one left open by Close all",
  render: () => (
    <NeedsYouOf
      repos={[repoWith("shop", 0)]}
      readyToClose={[readyTask(31, { repo: LONG_REPO, title: LONG_TITLE }), readyTask(32, { repo: "orders-api" })]}
      closeOutcome={`Closed 2 tasks. Still open, 1 task: ${LONG_REPO} · ${LONG_TITLE}: ending the task would delete: uncommitted changes in the worktree (3).`}
    />
  ),
};

/** A board item; `asked` gives it an agent's question whether to close it (ADR-306). */
function boardItem(n: number, of: Partial<BoardItem>, asked?: { reason: string; task: string | null; minute: number }): BoardItem {
  return {
    id: sampleId(n),
    kind: "item",
    title: "Cache product prices",
    body: "",
    parent: null,
    column: "review",
    order: n,
    repos: [],
    link: null,
    createdBy: { kind: "user" },
    closeRequest: asked
      ? { reason: asked.reason, task: asked.task, session: null, at: `2026-11-30T10:${String(asked.minute).padStart(2, "0")}:00.000Z` }
      : null,
    createdAt: "2026-11-30T09:00:00.000Z",
    updatedAt: "2026-11-30T09:00:00.000Z",
    ...of,
  };
}

const askedToClose: GalleryState = {
  name: "Plan items an agent asks to close",
  render: () => {
    const cacheTask = task(40, { title: "Cache product prices", repo: "shop-bff" });
    const project = boardItem(41, { kind: "project", title: "Checkout redesign", column: "in_progress" });
    const pricing = boardItem(42, { title: LONG_TITLE, parent: project.id, column: "in_progress" });
    return (
      <NeedsYouOf
        repos={[repoWith("shop", 0)]}
        readyToClose={[readyTask(43, { repo: "shop-bff", title: "Cache product prices" })]}
        tasks={[cacheTask]}
        board={[
          project,
          pricing,
          boardItem(
            44,
            { title: "Cache product prices in shop-bff for 30 s", parent: pricing.id },
            { reason: "The cache and its test are merged into the task branch, and the review passed.", task: cacheTask.id, minute: 5 },
          ),
          boardItem(
            45,
            { title: LONG_TITLE, parent: pricing.id, column: "ready" },
            { reason: LONG_TITLE.repeat(3), task: null, minute: 7 },
          ),
          boardItem(
            46,
            { title: "Show the delivery estimate on the cart page" },
            { reason: "Done by the task Delivery estimate, merged.", task: null, minute: 1 },
          ),
        ]}
      />
    );
  },
};

const quiet: GalleryState = { name: "Nothing needs you", render: () => <NeedsYouOf repos={[repoWith("shop", 0)]} /> };

const loading: GalleryState = { name: "Loading", render: () => <NeedsYouOf repos={[]} loading /> };

export const HOME_STATES: readonly GalleryState[] = [busy, readyToClose, askedToClose, quiet, loading];
