import {
  agentsApi,
  type ChangeRequest,
  cardsApi,
  countLabel,
  type ProviderModel,
  pluralNoun,
  type RunningTasksWarningState,
  type SandboxState,
  type Session,
  type SessionView,
  TASK_PROMPT_MAX,
  type Task,
  type TaskApprovals,
  workspaceApi,
} from "@trackwall/protocol";
import { GitBranch, Play } from "lucide-react";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { ErrorWithRetry } from "@/components/ErrorWithRetry";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { post } from "@/lib/api";
import { changeStartedPartly } from "@/lib/change-start";
import type { Connection } from "@/lib/connection";
import { type JavaNavigationOffer, javaNavigationInChange, javaNavigationInView, javaNavigationOffer } from "@/lib/java-navigation";
import {
  approvalsPlace,
  approvalsToSend,
  type ChangePartDraft,
  changeRequest,
  type FromItem,
  firstListedRepo,
  formChangeStart,
  formTaskRepos,
  type NewSessionStart,
  newSessionForm,
  offersStackTrace,
  opensEmptyTask,
  sessionsInSameFolder,
  stackTraceToSend,
  startsChange,
  startWithOptions,
  tasksStarting,
} from "@/lib/new-session";
import { tagsByRepo } from "@/lib/repo-tags";
import { sandboxNote } from "@/lib/sandbox";
import type { SessionSelection } from "@/lib/session-entries";
import { readStartChoice, type StartChoice, saveStartChoice } from "@/lib/start-choices";
import { secondAttemptModel, startTwoAttempts } from "@/lib/task-comparison";
import { typedModel } from "@/lib/task-model";
import { type PlanFirstOffer, planFirstOffer, planFirstToSend } from "@/lib/task-plan";
import { useAction } from "@/lib/use-action";
import { useProviderModels } from "@/lib/use-provider-models";
import { useRemote } from "@/lib/use-remote";
import { useServerCheck } from "@/lib/use-server-check";
import { ChangeParts } from "./ChangeParts.tsx";
import { FoldedStartOptions } from "./FoldedStartOptions.tsx";
import { NewTaskBaseNote } from "./NewTaskBaseNote.tsx";
import { RunningTasksNote } from "./RunningTasksNote.tsx";
import { StackTraceField } from "./StackTraceField.tsx";
import { TaskTemplatePicker, TemplatePlaceholders, useTemplatePrompt } from "./TaskTemplatePicker.tsx";

/** The place choice's value for the projects folder; a repo id is never empty. */
const PROJECTS_FOLDER = "";

/**
 * A new task or session (ADR-100): a repo from the projects folder, or the projects folder itself, and a prompt for the
 * agent. In a repo with its own worktree it becomes a task (ADR-31); without one a repo session in the repo's working
 * copy (ADR-26), and in the projects folder a free session, both with the prompt as their first message when there is one.
 * Every one can run on a chosen model (ADR-98), in the conversation view (ADR-137), and, in a repo tagged java and a
 * terminal, with a Java language server (ADR-99, ADR-175); only a task, whose changes wait for review in its own worktree,
 * can run without asking for approvals (ADR-105), and a task in the conversation view can plan first (ADR-229). The options are pills under the prompt (`StartOptions`), all but the worktree folded under "More options" (ADR-266, `FoldedStartOptions`); the worktree, the model, Java navigation and the view come back as the user last started from that
 * place, the approvals mode always starts at asking. Started from a board item (ADR-133), the form comes with the item's
 * repo and prompt, and the task works on the item. A task with more repos added is a change (ADR-171): a task per repo
 * on one branch name. A task can come with a stack trace (ADR-222), whose error its agent reproduces in a test first.
 */
export function NewSession({
  conn,
  sessions,
  fromItem,
  onStarted,
  onCancel,
  note,
}: {
  conn: Connection;
  /** The listed sessions, for the warning about another agent in the same working copy. */
  sessions: readonly Session[];
  /** The board item the task is for; then the form starts only a task, in a repo. */
  fromItem?: FromItem;
  onStarted: (selection: SessionSelection) => void;
  onCancel?: () => void;
  /** Under the start button: how to stop Copilot CLI's trust prompt, where the caller offers it (`TrustedFolderNote`, ADR-290). */
  note?: ReactNode;
}) {
  const form = newSessionForm(fromItem);
  const load = useCallback(() => post(conn, workspaceApi.list, {}), [conn]);
  const repos = useRemote(load);
  const [place, setPlace] = useState<string>();
  const [edited, setEdited] = useState<ReadonlyMap<string, StartChoice>>(new Map());
  const [prompt, setPrompt] = useState(form.prompt);
  const template = useTemplatePrompt(prompt, setPrompt);
  const [approvals, setApprovals] = useState<TaskApprovals>("ask");
  const [planFirst, setPlanFirst] = useState(false);
  const [stackTrace, setStackTrace] = useState("");
  const [stackTraceOpen, setStackTraceOpen] = useState(false);
  const chosen = place ?? firstListedRepo(form.repos, repos.data?.repos) ?? repos.data?.repos[0]?.id ?? PROJECTS_FOLDER;
  const repo = chosen === PROJECTS_FOLDER ? null : chosen;
  const remembered = useMemo(() => readStartChoice(() => window.localStorage, chosen), [chosen]);
  const choice = edited.get(chosen) ?? remembered;
  const choose = (next: Partial<StartChoice>) => setEdited(new Map(edited).set(chosen, { ...choice, ...next }));
  const model = typedModel(choice.model);
  const change = useChangeForm(conn, onStarted, () => setPrompt(""));
  const { start: typed, firstPart } = formChangeStart(form, repo, choice.worktree, prompt, change.parts, change.title);
  const offers = useStartOffers(conn, repo);
  const serverCheck = useServerCheck(conn, {});
  const taskRepos = formTaskRepos(firstPart, change.parts);
  const providerModels = useProviderModels(conn).models;
  const java = javaNavigationInChange(javaNavigationInView(offers.java, choice.view), startsChange(typed));
  const javaNavigation = java.kind === "ready" && choice.javaNavigation;
  const { item } = form;
  const planOffer = planFirstOffer(typed, choice.view);
  const trace = stackTraceToSend(stackTrace, stackTraceOpen);
  const sendsPlanFirst = planFirstToSend(planOffer, planFirst);
  const start = startWithOptions(typed, { planFirst: sendsPlanFirst, stackTrace: trace !== null });
  const approvalsAt = approvalsPlace(start);
  const sentApprovals = approvalsToSend(start, approvals);
  const second = useSecondAttempt(conn, model, onStarted, () => setPrompt(""));
  const createTask = useAction(
    (repo: string, prompt: string | null) =>
      second.start(() =>
        post(conn, agentsApi.createTask, {
          repo,
          prompt,
          approvals,
          model: model ?? null,
          javaNavigation,
          item,
          view: choice.view,
          stackTrace: trace,
          planFirst: sendsPlanFirst,
        }),
      ),
    second.started,
  );
  const startSession = useAction(
    (repo: string | null, prompt: string | undefined) =>
      post(conn, agentsApi.start, { repo, prompt, approvals: sentApprovals, model: model ?? null, javaNavigation, view: choice.view }),
    (session) => onStarted({ kind: "session", id: session.id }),
  );
  const pending = createTask.pending || startSession.pending || change.create.pending;
  const error = [createTask.error, startSession.error, change.create.error, second.problem].find((e) => e !== undefined);
  const run = () => {
    // A model that is not an id is not remembered; the start waits for it to be fixed.
    if (model !== undefined) saveStartChoice(() => window.localStorage, chosen, choice);
    if (start.kind === "task") createTask.run(start.repo, start.prompt);
    if (start.kind === "session") startSession.run(start.repo, start.prompt);
    if (start.kind === "change") change.create.run(changeRequest(start, { approvals, model: model ?? null, item, view: choice.view }));
  };

  return (
    <div className="flex max-w-3xl flex-col gap-4 p-6">
      <h3 className="hud-label">{form.heading}</h3>
      {repos.error && <ErrorWithRetry message={repos.error} onRetry={repos.reload} />}
      {repos.data && (
        <>
          <PlaceSelect repos={repos.data.repos} value={chosen} projectsFolder={form.sessions} onChange={setPlace} />
          <TaskTemplatePicker
            conn={conn}
            prompt={prompt}
            picked={template.picked}
            disabled={pending}
            onPick={template.pick}
            onPickedChange={template.setPicked}
          />
          <Textarea
            ref={template.promptBox}
            aria-label="Prompt for the agent"
            placeholder={promptPlaceholder(typed)}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            maxLength={TASK_PROMPT_MAX}
            rows={5}
          />
          <TemplatePlaceholders prompt={prompt} picked={template.picked} />
          <FoldedStartOptions
            conn={conn}
            worktree={
              repo === null || !form.sessions ? undefined : { value: choice.worktree, onChange: (worktree) => choose({ worktree }) }
            }
            approvals={approvalsAt === null ? undefined : { value: approvals, onChange: setApprovals, place: approvalsAt }}
            model={{ value: choice.model, onChange: (text: string) => choose({ model: text }), suggestions: providerModels }}
            javaNavigation={javaNavigationPill(java, choice.javaNavigation, (on) => choose({ javaNavigation: on }))}
            view={{ value: choice.view, onChange: (view: SessionView) => choose({ view }) }}
            planFirst={planFirstPill(planOffer, planFirst, setPlanFirst)}
            secondAttempt={secondAttemptPill(typed, second, providerModels)}
            sandbox={sandboxNote(offers.sandbox, sentApprovals)}
            disabled={pending}
          />
          {/* Under the options, so that turning Own worktree on or off never moves the pill under the mouse. */}
          <StackTraceField
            shown={offersStackTrace(typed)}
            value={stackTrace}
            open={stackTraceOpen}
            disabled={pending}
            onChange={setStackTrace}
            onOpen={setStackTraceOpen}
          />
          {firstPart !== null && (
            <ChangeParts
              conn={conn}
              repos={repos.data.repos}
              repo={firstPart}
              parts={change.parts}
              title={change.title}
              disabled={pending}
              onParts={change.setParts}
              onTitle={change.setTitle}
              partly={change.partly}
            />
          )}
          {taskRepos.map((taskRepo) => (
            <NewTaskBaseNote
              key={taskRepo}
              conn={conn}
              repo={taskRepo}
              serverCheck={serverCheck.data}
              label={taskRepos.length > 1 ? taskRepo : null}
            />
          ))}
          <RunningTasksNote sessions={sessions} warning={offers.runningTasksWarning} starting={tasksStarting(start)} />
          <StartNote start={start} repo={repo} sessions={sessions} />
          <div className="flex flex-wrap items-center gap-2">
            <StartButton start={start} disabled={pending} invalidModel={model === undefined || second.holds(start)} onClick={run} />
            {onCancel && (
              <Button variant="ghost" onClick={onCancel}>
                Cancel
              </Button>
            )}
          </div>
          {note}
        </>
      )}
      {error && <p className="text-destructive text-sm whitespace-pre-wrap">{error}</p>}
    </div>
  );
}

/**
 * The second attempt a new task may start with (ADR-252): the pill's value, whether its model is no id yet, and the
 * start of the task followed by its retry from the same commit. When the second attempt does not start, the form stays
 * with why, and forgets the task, which runs.
 */
function useSecondAttempt(
  conn: Connection,
  taskModel: string | null | undefined,
  onStarted: (selection: SessionSelection) => void,
  clearPrompt: () => void,
) {
  const [value, setValue] = useState<string | null>(null);
  const [problem, setProblem] = useState<string>();
  const model = value === null ? null : secondAttemptModel(value, taskModel ?? null);
  const start = (create: () => Promise<Task>) => {
    setProblem(undefined);
    if (value === null || model === undefined) return create().then((task) => ({ task, secondProblem: null }));
    return startTwoAttempts(create, (task) => post(conn, agentsApi.retryTask, { task: task.id, model }));
  };
  const started = ({ task, secondProblem }: { task: Task; secondProblem: string | null }) => {
    if (secondProblem === null) return onStarted({ kind: "task", id: task.id });
    clearPrompt();
    setValue(null);
    setProblem(secondProblem);
  };
  /** A second attempt's model that is no id holds the start of a task, as the task's own model does. */
  const holds = (form: NewSessionStart) => form.kind === "task" && model === undefined;
  return { value, setValue, holds, problem, start, started };
}

/** The second attempt's pill, only for a task on its own: a change's parts start together on one branch name (ADR-171). */
function secondAttemptPill(start: NewSessionStart, second: ReturnType<typeof useSecondAttempt>, suggestions: readonly ProviderModel[]) {
  // An empty task (ADR-307) has no prompt yet that a second attempt could start from.
  return start.kind === "task" && start.prompt !== null ? { value: second.value, onChange: second.setValue, suggestions } : undefined;
}

/** The Plan first pill where the form offers it (ADR-229). */
function planFirstPill(offer: PlanFirstOffer | null, value: boolean, onChange: (value: boolean) => void) {
  return offer === null ? undefined : { value, onChange, unavailable: offer.unavailable };
}

/** Where the agent works: a repo, or the projects folder for a session. */
function PlaceSelect({
  repos,
  value,
  projectsFolder,
  onChange,
}: {
  repos: readonly { id: string }[];
  value: string;
  projectsFolder: boolean;
  onChange: (place: string) => void;
}) {
  return (
    <select
      aria-label="Where the agent works"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="border-input bg-card h-9 w-fit min-w-48 rounded-md border px-3 text-sm"
    >
      {repos.map((r) => (
        <option key={r.id} value={r.id}>
          {r.id}
        </option>
      ))}
      {projectsFolder && <option value={PROJECTS_FOLDER}>No repo: the projects folder</option>}
    </select>
  );
}

/**
 * Java navigation for a task or session in `repo` (ADR-99, ADR-175), from the repo's tags and the daemon's settings,
 * Copilot CLI's sandbox as a new task would get it (ADR-181), and above how many running tasks a start warns (ADR-248).
 */
function useStartOffers(
  conn: Connection,
  repo: string | null,
): { java: JavaNavigationOffer; sandbox: SandboxState | undefined; runningTasksWarning: RunningTasksWarningState | undefined } {
  const loadTags = useCallback(() => post(conn, cardsApi.tags, {}), [conn]);
  const tags = useRemote(loadTags);
  // Asked again for each repo chosen, so that a fix in workspace.yaml shows without reopening the form.
  const loadOptions = useCallback(() => post(conn, agentsApi.startOptions, {}), [conn, repo]);
  const options = useRemote(loadOptions);
  const java = javaNavigationOffer(repo === null ? undefined : tagsByRepo(tags.data).get(repo), options.data?.javaNavigation);
  return { java, sandbox: options.data?.sandbox, runningTasksWarning: options.data?.runningTasksWarning };
}

/** The Java navigation pill, or none where the offer is hidden (also in the projects folder, which has no tags). */
function javaNavigationPill(offer: JavaNavigationOffer, value: boolean, onChange: (value: boolean) => void) {
  if (offer.kind === "hidden") return undefined;
  return { value, onChange, unavailable: offer.kind === "unavailable" ? offer.reason : null };
}

/** A line under the options: what a session gives up, what an empty task is, or why a task cannot start yet. */
function StartNote({ start, repo, sessions }: { start: NewSessionStart; repo: string | null; sessions: readonly Session[] }) {
  if (start.kind === "session") return <WithoutWorktree repo={repo} sessions={sessions} />;
  if (opensEmptyTask(start))
    return (
      <p className="text-muted-foreground text-xs">
        The task opens with its worktree and waits for you: your first message in its session becomes its prompt.
      </p>
    );
  if (start.kind === "needs-prompt")
    return <p className="text-muted-foreground text-xs">A change, Plan first and a stack trace need a prompt.</p>;
  if (start.kind === "needs-title")
    return <p className="text-muted-foreground text-xs">A change needs a title: it names the branch in every repo.</p>;
  if (start.kind === "needs-repo")
    return <p className="text-muted-foreground text-xs">A task for this item works in a repo: add one to the projects folder first.</p>;
  return null;
}

/** What a session without its own worktree gives up, and the agents it would share the working copy with. */
function WithoutWorktree({ repo, sessions }: { repo: string | null; sessions: readonly Session[] }) {
  const sharing = sessionsInSameFolder(sessions, repo).length;
  return (
    <div className="text-muted-foreground flex max-w-prose flex-col gap-1 text-xs">
      <p>
        {repo === null
          ? "A free session works in the projects folder and can change any repo in it."
          : "The agent works in the repo's own working copy, where your editor and services are."}{" "}
        Its changes go straight into your working copies: no Changes tab, review, Verify or merge request, which only a task in its own
        worktree has.
      </p>
      {sharing > 0 && (
        <p className="text-destructive">
          {countLabel(sharing, { one: "session", other: "sessions" })} already {pluralNoun(sharing, { one: "works", other: "work" })} here:
          two agents in one working copy change each other's files and branch.
        </p>
      )}
    </div>
  );
}

/**
 * The repos the user added to make the task a change (ADR-171), its title, and starting it. Parts that did not start are
 * said in the form, where the user can still read them, instead of opening the change.
 */
function useChangeForm(conn: Connection, onStarted: (selection: SessionSelection) => void, clearPrompt: () => void) {
  const [parts, setParts] = useState<ChangePartDraft[]>([]);
  const [title, setTitle] = useState("");
  const [partly, setPartly] = useState<string>();
  const create = useAction(
    (request: ChangeRequest) => {
      setPartly(undefined);
      return post(conn, agentsApi.createChange, request);
    },
    ({ tasks, failed }) => {
      const first = tasks[0];
      if (failed.length === 0 && first) return onStarted({ kind: "task", id: first.id });
      // The started parts are tasks now, so the form forgets the change: a second press would start them again.
      setParts([]);
      setTitle("");
      clearPrompt();
      setPartly(
        changeStartedPartly(
          tasks.map((t) => t.repo),
          failed,
        ),
      );
    },
  );
  return { parts, setParts, title, setTitle, partly, create };
}

/**
 * "Start session" for a session, "Create task" for a task, "Open empty task" for one without a prompt (ADR-307); both
 * need a model id when a model is typed.
 */
function StartButton({
  start,
  disabled,
  invalidModel,
  onClick,
}: {
  start: NewSessionStart;
  disabled: boolean;
  invalidModel: boolean;
  onClick: () => void;
}) {
  return start.kind === "session" ? (
    <Button onClick={onClick} disabled={disabled || invalidModel}>
      <Play /> Start session
    </Button>
  ) : (
    <Button
      onClick={onClick}
      disabled={disabled || invalidModel || start.kind === "needs-prompt" || start.kind === "needs-repo" || start.kind === "needs-title"}
    >
      <GitBranch /> {startLabel(start)}
    </Button>
  );
}

function startLabel(start: NewSessionStart): string {
  if (start.kind === "change") return `Create change in ${start.parts.length} repos`;
  return opensEmptyTask(start) ? "Open empty task" : "Create task";
}

/** A session and a task may start without a prompt (ADR-307); a change needs one. */
function promptPlaceholder(start: NewSessionStart): string {
  if (start.kind === "session") return "Optional: the first message for the agent, or leave it empty and type in its terminal";
  if (start.kind === "task") return "What the agent should do, or leave it empty and write it in the task's session";
  return "What the agent should do, e.g. “Add email validation to the sign-up form, with a test”";
}
