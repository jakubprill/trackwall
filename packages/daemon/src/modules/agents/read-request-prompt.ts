import { MCP_SERVER_NAME, mcpTools } from "@trackwall/protocol";

/**
 * The prompt the daemon types into a session when something waits for it (ADR-62, ADR-68, ADR-197, ADR-256, ADR-302): fixed sentences on one line,
 * without anything the Copilot CLI input box treats specially, each naming the tool that returns what waits. The text
 * itself (the user's review, another agent's message, an update) comes from the tool, never as keys; a trust notice
 * (ADR-92), an undone round (ADR-168) and a refresh from the base branch (ADR-245) have no text beyond their fixed sentence.
 */

const SERVER = `(the ${MCP_SERVER_NAME} MCP server)`;
const REVIEW = `The user sent a review of your changes in Trackwall: call ${mcpTools.getReviewComments.name} ${SERVER} and address every comment.`;
const PIPELINE_FIX = `The user asks you to fix the failed pipeline of your merge request: call ${mcpTools.getReviewComments.name} ${SERVER} for the end of the failed jobs' logs.`;
const TEST_FIX = `The user asks you to fix tests that failed in your task's worktree: call ${mcpTools.getReviewComments.name} ${SERVER} for the failed tests.`;
const MERGE_REQUEST_THREADS = `The user hands you unresolved comments from the reviewers of your merge request: call ${mcpTools.getReviewComments.name} ${SERVER} and address every thread.`;
const MESSAGES = `The session that proposed your task, or the supervisor the user handed it to, sent you a message in Trackwall: call ${mcpTools.getMessages.name} ${SERVER} and follow it as an update of your task.`;
const HANDOFF = `The task that handed you your work has new commits in Trackwall: call ${mcpTools.getHandoff.name} ${SERVER} and check whether they change what you build on.`;
const UPDATES = `There is news about the work you delegated in Trackwall: call ${mcpTools.getUpdates.name} ${SERVER} and act on it.`;
/** Nothing to read either: the worktree itself shows what is left (ADR-168). */
const ROUND_UNDONE =
  "The user undid your last round of changes in Trackwall: the worktree and the task branch are back where they were before that round, so check them with git status and git log before you go on, and do not redo the undone changes unless the user asks.";
/** Nothing to read either: the merge commit on the task branch says what came in (ADR-245). */
const REFRESHED =
  "The user merged the newest commits of your task's base branch into your task branch in Trackwall: files in the worktree may have changed, so check git log and read again the files you work on before you go on.";
/** The user's Park asks for it (ADR-311); the handoff goes back through the tool, never as keys. */
const PARK_HANDOFF = `The user wants to park this session in Trackwall and come back to it later: call ${mcpTools.writeParkHandoff.name} ${SERVER} with what you found, the next step and anything left uncommitted, in a few lines, then end your turn.`;
/** Nothing to read either: git itself shows the branch (ADR-311); no branch name goes into the keys. */
const PARKED_BRANCH_MOVED =
  "This session was parked in Trackwall and has just been resumed, and its repo has another branch checked out than when it was parked: check git status and git log, and read again the files you work on before you go on.";
/** The one part with nothing to read: that the user trusted a mise config is the whole news (ADR-92). */
const TRUST_NOTICE = `The user trusted the mise config that refused your last ${mcpTools.runMiseTask.name}, ${mcpTools.verifyTask.name} or ${mcpTools.startService.name} in Trackwall: run it again if you still need it.`;

/** What waits unread for one session. */
export interface Unread {
  reviewComments: number;
  /** The user asked the task's agent to fix its merge request's failed pipeline (ADR-197). */
  pipelineFix: boolean;
  /** The user asked the task's agent to fix failed tests of its last verification (ADR-302). */
  testFix: boolean;
  /** The user handed the task's agent unresolved threads of its merge request (ADR-256). */
  mergeRequestThreads: boolean;
  messages: number;
  /** The branch of the task that handed this session's task its work moved since it read it (ADR-144). */
  handoffMoved: boolean;
  /** The user undid a round of the session's task, and the agent has not been told (ADR-168). */
  roundUndone: boolean;
  /** The user refreshed the session's task from its base branch, and the agent has not been told (ADR-245). */
  refreshed: boolean;
  updates: number;
  /** The user trusted the mise config a run of the session was refused for (ADR-92). */
  trustNotice: boolean;
  /** The user asked the agent to write the handoff for Park, and it has not yet (ADR-311). */
  parkHandoff: boolean;
  /** The session was resumed from the Parked list onto another branch, and the agent has not been told (ADR-311). */
  parkedBranchMoved: boolean;
}

/** The prompt for what waits, or `undefined` when nothing does. */
export function readRequestPrompt({
  reviewComments,
  pipelineFix,
  testFix,
  mergeRequestThreads,
  messages,
  handoffMoved,
  roundUndone,
  refreshed,
  updates,
  trustNotice,
  parkHandoff,
  parkedBranchMoved,
}: Unread): string | undefined {
  const parts = [
    // First: what the agent reads next may refer to the changes that are gone.
    roundUndone && ROUND_UNDONE,
    refreshed && REFRESHED,
    parkedBranchMoved && PARKED_BRANCH_MOVED,
    reviewComments > 0 && REVIEW,
    pipelineFix && PIPELINE_FIX,
    testFix && TEST_FIX,
    mergeRequestThreads && MERGE_REQUEST_THREADS,
    messages > 0 && MESSAGES,
    handoffMoved && HANDOFF,
    updates > 0 && UPDATES,
    trustNotice && TRUST_NOTICE,
    parkHandoff && PARK_HANDOFF,
  ].filter((part) => part !== false);
  return parts.length > 0 ? parts.join(" ") : undefined;
}
