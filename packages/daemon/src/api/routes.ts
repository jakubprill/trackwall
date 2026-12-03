import { homedir } from "node:os";
import {
  API_BODY_MAX_BYTES,
  agentIdentityApi,
  agentsApi,
  autoReviewApi,
  batchApi,
  boardApi,
  cardsApi,
  configFilesApi,
  containerHealthApi,
  dayStartApi,
  doctorApi,
  type Endpoint,
  errorJournalApi,
  graphApi,
  javaNavigationApi,
  knowledgeApi,
  localConfigApi,
  logsApi,
  mcpAuditApi,
  mergeRequestsApi,
  miseApi,
  providerModelsApi,
  readinessApi,
  reproductionApi,
  routinesApi,
  servicesApi,
  taskEvidenceApi,
  taskJournalApi,
  taskOutcomesApi,
  taskRefreshApi,
  taskRoundsApi,
  taskTemplatesApi,
  taskTestsApi,
  terminalsApi,
  usageReportApi,
  verificationApi,
  viewerApi,
  viewerSessionList,
  workBackupApi,
  workspaceApi,
} from "@trackwall/protocol";
import { z } from "zod";
import type { Facade } from "../facade.ts";
import { DomainError } from "../infra/errors.ts";

/**
 * The `POST /api/<module>/<action>` routes (§5.2) of all modules in one map. The path and schemas come
 * from `@trackwall/protocol`, so `server.ts` does not know the modules, and an action's result must match the contract's type.
 */
interface PostHandler {
  run: (facade: Facade, body: unknown) => Promise<unknown>;
  /** The largest body the server reads for the action, which it checks before it holds the body in memory. */
  maxBodyBytes: number;
  /** Which token besides the daemon token opens the action: the viewer token for the viewer's session list (ADR-221), otherwise none. */
  opensWith: "daemon" | "viewer";
}

function route<Req extends z.ZodType, Data extends z.ZodType>(
  endpoint: Endpoint<Req, Data>,
  run: (facade: Facade, body: z.output<Req>) => z.input<Data> | Promise<z.input<Data>>,
  opensWith: PostHandler["opensWith"] = "daemon",
): [string, PostHandler] {
  return [
    endpoint.path,
    {
      maxBodyBytes: endpoint.maxBodyBytes ?? API_BODY_MAX_BYTES,
      opensWith,
      run: async (facade, body) => {
        const parsed = endpoint.request.safeParse(body);
        if (!parsed.success) throw new DomainError("bad_request", z.prettifyError(parsed.error));
        return run(facade, parsed.data);
      },
    },
  ];
}

export const postRoutes: ReadonlyMap<string, PostHandler> = new Map([
  route(workspaceApi.list, (f) => f.workspace.list("recent")),
  route(workspaceApi.entries, (f) => f.workspace.entryList()),
  route(workspaceApi.repos, (f, b) => f.workspace.repos(b.repos, b.read)),
  route(workspaceApi.settings, (f) => f.workspace.settings()),
  route(workspaceApi.suggestedProjectsDir, (f) => f.workspace.suggestedProjectsDir(homedir())),
  route(workspaceApi.setProjectsDir, (f, b) => f.workspace.setProjectsDir(b.path)),
  route(workspaceApi.setWorktreesDir, (f, b) => f.workspace.setWorktreesDir(b.path)),
  route(workspaceApi.setGitProgram, (f, b) => f.workspace.setGitProgram(b.path)),
  route(workspaceApi.setSessionProfile, (f, b) => f.workspace.setSessionProfile(b.profile)),
  route(workspaceApi.setSupervisorModel, (f, b) => f.workspace.setSupervisorModel(b.model)),
  route(workspaceApi.setRetryModel, (f, b) => f.workspace.setRetryModel(b.model)),
  route(workspaceApi.setTaskTokenBudget, (f, b) => f.workspace.setTaskTokenBudget(b.budget)),
  route(workspaceApi.setRunningTasksWarning, (f, b) => f.workspace.setRunningTasksWarning(b.above)),
  route(workspaceApi.setServerCheck, (f, b) => f.workspace.setServerCheck(b.on)),
  route(workspaceApi.removeAlwaysAllowed, (f, b) => f.workspace.removeAlwaysAllowed(b)),
  route(workspaceApi.setAutoReview, (f, b) => f.workspace.setAutoReview(b)),
  route(workspaceApi.setSupervisor, (f, b) => f.workspace.setSupervisor(b)),
  route(workspaceApi.setSandbox, (f, b) => f.workspace.setSandbox(b.sandbox)),
  route(workspaceApi.starredRepos, (f) => f.workspace.starredRepos()),
  route(workspaceApi.setRepoStarred, (f, b) => f.workspace.setRepoStarred(b.repo, b.starred)),
  route(workspaceApi.overview, (f, b) => f.workspace.overview(b.repo)),
  route(workspaceApi.tree, (f, b) => f.workspace.tree(b.repo, b.path)),
  route(workspaceApi.file, (f, b) => f.workspace.file(b.repo, b.path)),
  route(workspaceApi.changes, (f, b) => f.workspace.changes(b.repo)),
  route(workspaceApi.unpushedWork, (f) => f.workspace.unpushedWork()),
  route(workspaceApi.serverCheck, (f) => f.serverCheck.state()),
  route(workspaceApi.newTaskBase, (f, b) => f.workspace.newTaskBase(b.repo)),
  route(workspaceApi.openLink, (f, b) => {
    f.openLink(b.url);
    return null;
  }),
  route(workspaceApi.openEditor, async (f, b) => {
    await f.workspace.openEditor(b.repo);
    return null;
  }),
  route(workspaceApi.openFolder, async (f, b) => {
    await f.workspace.openFolder(b.repo);
    return null;
  }),
  route(workspaceApi.droppedFolder, (f, b) => f.workspace.droppedFolder(b.path)),
  route(workspaceApi.repoHosts, (f) => f.workspace.repoHosts()),
  route(workspaceApi.setRepoHosts, (f, b) => f.workspace.setRepoHosts(b.repoHosts)),
  route(workspaceApi.remoteRepos, (f, b) => f.workspace.remoteRepos(b)),
  route(workspaceApi.clone, (f, b) => f.workspace.clone(b.host, b.fullName)),
  route(workspaceApi.clones, (f) => f.workspace.cloneJobs()),
  route(workspaceApi.sync, (f) => f.workspace.sync()),
  route(workspaceApi.syncRun, (f) => f.workspace.syncRun()),
  route(workspaceApi.syncRepo, (f, b) => f.workspace.syncRepo(b.repo)),
  route(workspaceApi.pull, (f, b) => f.workspace.pullRepo(b.repo, { putAside: b.putAside })),
  route(workspaceApi.putAsideFiles, (f, b) => f.workspace.putAsideFiles(b.repo)),
  route(workspaceApi.putAsides, (f, b) => f.workspace.putAsides(b.repo)),
  route(workspaceApi.restorePutAside, (f, b) => f.workspace.restorePutAside(b.repo, b.id)),
  route(workspaceApi.deletePutAside, (f, b) => f.workspace.deletePutAside(b.repo, b.id)),
  route(cardsApi.card, (f, b) => f.cards.card(b.repo)),
  route(cardsApi.tags, (f) => f.cards.tags()),
  route(cardsApi.warmup, (f) => f.cards.warmupProgress()),
  route(graphApi.graph, (f) => f.graph.graph()),
  route(graphApi.changedEndpoints, (f, b) => f.taskChangedEndpoints(b.task)),
  route(readinessApi.all, (f, b) => f.readiness.all(b.fresh)),
  route(readinessApi.repo, (f, b) => f.readiness.repo(b.repo)),
  route(taskOutcomesApi.list, (f) => f.taskOutcomes()),
  route(taskEvidenceApi.get, (f, b) => f.taskEvidence(b.task)),
  route(doctorApi.run, (f) => f.doctor.run()),
  route(doctorApi.trustProjectsFolder, (f) => f.doctor.trustProjectsFolder()),
  route(doctorApi.projectsFolderTrust, (f) => f.doctor.projectsFolderTrust()),
  route(doctorApi.copilotCliVersion, (f) => f.doctor.copilotCliVersion()),
  route(providerModelsApi.list, (f) => f.providerModels.list()),
  route(javaNavigationApi.state, (f) => f.javaNavigation.state()),
  route(agentIdentityApi.check, (f, b) => f.agentIdentity.check(b.host, b.token)),
  route(agentIdentityApi.save, (f, b) => f.agentIdentity.save(b.host, b.token, b.variables)),
  route(agentIdentityApi.remove, (f, b) => f.agentIdentity.remove(b.host)),
  route(agentIdentityApi.setSignature, (f, b) => f.agentIdentity.setSignature(b.signature)),
  route(javaNavigationApi.startInstall, (f) => f.javaNavigation.startInstall()),
  route(configFilesApi.list, (f) => f.configFiles.list()),
  route(configFilesApi.openInEditor, async (f, b) => {
    await f.configFiles.openInEditor(b.id);
    return null;
  }),
  route(configFilesApi.showInFolder, async (f, b) => {
    await f.configFiles.showInFolder(b.id);
    return null;
  }),
  route(errorJournalApi.errors, (f) => f.errorJournal.list()),
  route(errorJournalApi.diagnostics, (f) => f.diagnostics()),
  route(errorJournalApi.recordUiError, (f, b) => {
    f.errorJournal.recordUiError(b);
    return null;
  }),
  route(errorJournalApi.clear, (f) => {
    f.errorJournal.clear();
    return null;
  }),
  route(mcpAuditApi.calls, (f, b) => f.mcpAudit.list(b.task)),
  route(usageReportApi.week, (f, b) => f.usageReport.week(b.weeksAgo)),
  route(usageReportApi.trend, (f) => f.usageReport.trend()),
  route(taskJournalApi.modelStats, (f, b) => f.taskJournal.modelStats(b.period)),
  route(containerHealthApi.state, (f) => f.containerHealth.state()),
  route(workBackupApi.state, (f) => f.workBackup.state()),
  route(workBackupApi.create, (f) => f.workBackup.create()),
  route(workBackupApi.restorePlan, (f) => f.workRestore.plan()),
  route(workBackupApi.restore, (f) => f.workRestore.restore()),
  route(workBackupApi.discardRestore, (f) => f.workRestore.discard()),
  route(localConfigApi.store, (f) => f.localConfig.store()),
  route(localConfigApi.repo, (f, b) => f.localConfig.repo(b.repo)),
  route(localConfigApi.repos, (f) => f.localConfig.repos()),
  route(localConfigApi.restore, (f, b) => f.localConfig.restore(b.repo)),
  route(localConfigApi.ignore, (f, b) => f.localConfig.ignore(b.repo)),
  route(localConfigApi.allowRemote, (f, b) => f.localConfig.allowRemote(b.remote)),
  route(localConfigApi.stopPushing, (f) => f.localConfig.stopPushing()),
  route(localConfigApi.keepPlanAndKnowledge, (f, b) => f.localConfig.keepPlanAndKnowledge(b.on)),
  route(localConfigApi.keepSettings, (f, b) => f.localConfig.keepSettings(b.on, b.replace)),
  route(localConfigApi.settingsRestore, (f) => f.localConfig.settingsRestore()),
  route(localConfigApi.restoreSettings, (f, b) => f.localConfig.restoreSettings(b.commit, b.items)),
  route(miseApi.tasks, (f, b) => f.mise.tasks(b.repo)),
  route(miseApi.running, (f) => f.mise.running()),
  route(miseApi.start, (f, b) => f.mise.start({ repo: b.repo, task: b.task }, b.miseTask, { args: b.arguments })),
  route(miseApi.conventionTasks, (f) => f.mise.conventionTasks()),
  route(miseApi.writeConventionTasks, (f) => f.mise.writeConventionTasks()),
  route(miseApi.stop, (f, b) => f.mise.stop({ repo: b.repo, task: b.task }, b.miseTask)),
  route(miseApi.trust, (f, b) => f.mise.trust(b.repo)),
  route(miseApi.format, async (f, b) => {
    await f.mise.format(b.repo);
    return {};
  }),
  route(logsApi.tail, (f, b) => f.logs.tail(b)),
  route(servicesApi.list, (f) => f.services.list()),
  route(servicesApi.start, (f, b) => f.services.start(b)),
  route(servicesApi.stop, (f, b) => f.services.stop(b)),
  route(batchApi.start, (f, b) => f.batch.start(b)),
  route(batchApi.run, (f) => f.batch.run()),
  route(batchApi.cancel, (f) => f.batch.cancel()),
  route(boardApi.board, (f) => f.board.board()),
  route(boardApi.create, (f, b) => f.board.create(b, { kind: "user" })),
  route(boardApi.update, (f, { item, expectedUpdatedAt, ...change }) => f.board.update(item, change, expectedUpdatedAt)),
  route(boardApi.move, (f, b) => f.board.move(b.item, b.parent, b.before)),
  route(boardApi.answerCloseRequest, (f, b) => f.board.answerCloseRequest(b.item, b.requestedAt, b.close)),
  route(boardApi.remove, async (f, b) => {
    await f.board.remove(b.item);
    return null;
  }),
  route(routinesApi.list, (f) => f.routines.list()),
  route(routinesApi.approve, (f, b) => f.routines.approve(b.name, b.digest)),
  route(routinesApi.run, (f, b) => f.runRoutine(b.name, b.digest, b.view)),
  route(routinesApi.remove, async (f, b) => {
    await f.routines.remove(b.name);
    return null;
  }),
  route(taskTemplatesApi.list, (f) => f.taskTemplates.list()),
  route(taskTemplatesApi.save, (f, b) => f.taskTemplates.save(b)),
  route(taskTemplatesApi.remove, async (f, b) => {
    await f.taskTemplates.remove(b.name);
    return null;
  }),
  route(knowledgeApi.list, (f) => f.knowledge.list()),
  route(knowledgeApi.write, (f, b) => f.knowledge.write(b)),
  route(knowledgeApi.approve, (f, b) => f.knowledge.approve(b.name, b.digest)),
  route(knowledgeApi.remove, async (f, b) => {
    await f.knowledge.remove(b.name);
    return null;
  }),
  route(dayStartApi.start, (f, b) => f.dayStart.start(b.view)),
  route(dayStartApi.run, (f) => f.dayStart.run()),
  route(verificationApi.start, (f, b) => f.verifications.start(b.task)),
  route(verificationApi.get, (f, b) => f.verifications.get(b.task)),
  route(verificationApi.cancel, (f, b) => f.verifications.cancel(b.task)),
  route(verificationApi.fixTests, (f, b) => f.verifications.fixTests(b.task, b.runId, b.failure)),
  route(taskTestsApi.get, (f, b) => f.testReports.taskTests(b.task)),
  route(taskTestsApi.fixTests, (f, b) => f.testReports.fixTests(b.task, b.test)),
  route(reproductionApi.start, (f, b) => f.reproductionChecks.start(b.task)),
  route(reproductionApi.get, (f, b) => f.reproductionChecks.get(b.task)),
  route(reproductionApi.cancel, (f, b) => f.reproductionChecks.cancel(b.task)),
  route(viewerApi.sessions, (f) => viewerSessionList(f.agents.sessions()), "viewer"),
  route(viewerApi.state, (f) => f.viewerAccess.state()),
  route(viewerApi.setEnabled, (f, b) => f.viewerAccess.setEnabled(b.enabled)),
  route(autoReviewApi.start, (f, b) => f.agents.startAutoReview(b.task, b.kind)),
  route(autoReviewApi.get, (f, b) => f.agents.autoReview(b.task, b.kind)),
  route(autoReviewApi.cancel, (f, b) => f.agents.cancelAutoReview(b.task, b.kind)),
  route(mergeRequestsApi.get, (f, b) => f.mergeRequests.get(b.task)),
  route(mergeRequestsApi.push, (f, b) => f.mergeRequests.push(b.task)),
  route(mergeRequestsApi.evidence, (f, b) => f.mergeRequests.evidence(b.task)),
  route(mergeRequestsApi.formUrl, async (f, b) => ({ url: await f.mergeRequests.formUrl(b) })),
  route(mergeRequestsApi.jobLog, (f, b) => f.mergeRequests.jobLog(b.task, b.job)),
  route(mergeRequestsApi.fixPipeline, (f, b) => f.mergeRequests.fixPipeline(b.task)),
  route(mergeRequestsApi.threads, (f, b) => f.mergeRequests.threads(b.task)),
  route(mergeRequestsApi.sendThreads, (f, b) => f.mergeRequests.sendThreads(b.task, b.threads)),
  route(mergeRequestsApi.openForm, async (f, b) => {
    await f.mergeRequests.openForm(b);
    return null;
  }),
  route(agentsApi.sessions, (f) => f.agents.sessions()),
  route(agentsApi.start, (f, { repo, prompt, ...options }) => f.agents.start(repo, prompt, options)),
  route(agentsApi.startSupervisor, (f, b) => f.agents.startSupervisor(b.conversation, b.view)),
  route(agentsApi.stop, (f, b) => f.agents.stop(b.session)),
  route(agentsApi.environmentChange, (f, b) => f.agents.environmentChange(b.session)),
  route(agentsApi.restart, (f, b) => f.agents.restart(b.session, b.model)),
  route(agentsApi.deliverReadRequest, (f, b) => f.agents.deliverReadRequest(b.session)),
  route(agentsApi.clearCopyRequest, (f, b) => f.agents.clearCopyRequest(b.session, b.request)),
  route(agentsApi.answerDialog, (f, b) => f.agents.answerDialog(b.session, b.dialog, b.answer)),
  route(agentsApi.alwaysAllowDialog, (f, b) => f.agents.alwaysAllowDialog(b.session, b.dialog)),
  route(agentsApi.say, (f, b) => f.agents.say(b.session, b.text, b.attachments)),
  route(agentsApi.interrupt, (f, b) => f.agents.interrupt(b.session)),
  route(agentsApi.setMode, (f, b) => f.agents.setMode(b.session, b.mode)),
  route(agentsApi.dismiss, (f, b) => f.agents.dismiss(b.session)),
  route(agentsApi.restoreCheckpoint, (f, b) => f.agents.restoreCheckpoint(b.session)),
  route(agentsApi.createTask, (f, b) => f.createTask(b)),
  route(agentsApi.createChange, (f, b) => f.agents.createChange(b)),
  route(agentsApi.startOptions, (f) => f.agents.startOptions()),
  route(agentsApi.resumeTask, (f, b) => f.agents.resumeTask(b.task, b.model)),
  route(agentsApi.pauseTask, (f, b) => f.agents.pauseTask(b.task)),
  route(agentsApi.retryTask, (f, b) => f.agents.retryTask(b.task, b.model)),
  route(agentsApi.taskChanges, (f, b) => f.agents.taskChanges(b.task)),
  route(agentsApi.sendReview, (f, b) => f.agents.sendReview(b.task, b.comments)),
  route(taskRoundsApi.rounds, (f, b) => f.agents.taskRounds(b.task)),
  route(taskRoundsApi.roundChanges, (f, b) => f.agents.taskRoundChanges(b.task, b.round)),
  route(taskRoundsApi.undoRound, (f, b) => f.agents.undoTaskRound(b.task, b.round)),
  route(taskRefreshApi.refreshTask, (f, b) => f.agents.refreshTask(b.task)),
  route(agentsApi.taskJavaNavigation, (f, b) => f.agents.taskJavaNavigation(b.task)),
  route(agentsApi.sessionJavaNavigation, (f, b) => f.agents.sessionJavaNavigation(b.session)),
  route(agentsApi.taskSharedFiles, async (f, b) => ({ shared: await f.agents.taskSharedFiles(b.task) })),
  route(agentsApi.copyIncludedFilesAgain, (f, b) => f.agents.copyIncludedFilesAgain(b.task)),
  route(agentsApi.handToSupervisor, (f, b) => f.agents.handToSupervisor(b.task)),
  route(agentsApi.approvePlan, (f, b) => f.agents.approvePlan(b.task)),
  route(agentsApi.closeTask, async (f, b) => {
    await f.agents.closeTask(b.task);
    return null;
  }),
  route(agentsApi.keepTaskOpen, (f, b) => f.agents.keepTaskOpen(b.task)),
  route(agentsApi.taskMiseConfig, (f, b) => f.agents.taskMiseConfig(b.task)),
  route(agentsApi.trustTaskMiseConfig, (f, b) => f.agents.trustTaskMiseConfig(b.task, b.digest)),
  route(agentsApi.taskRunSettings, (f, b) => f.agents.taskRunSettings(b.task)),
  route(agentsApi.acceptTaskRunSettings, (f, b) => f.agents.acceptTaskRunSettings(b.task, b.digest)),
  route(agentsApi.openTaskEditor, (f, b) => {
    f.agents.openTaskEditor(b.task);
    return null;
  }),
  route(agentsApi.taskFrameFile, (f, b) => f.taskFrameFile(b.task, b.frame, b.open)),
  route(agentsApi.openConversationFile, (f, b) => {
    f.agents.openConversationFile(b.session, b.path, b.line);
    return null;
  }),
  route(agentsApi.taskWorktrees, (f) => f.agents.taskWorktrees()),
  route(agentsApi.taskWorktreeSize, (f, b) => f.agents.taskWorktreeSize(b.task)),
  route(agentsApi.removeTask, async (f, b) => {
    await f.agents.removeTask(b.task, b.keepBranch, b.discardChanges, b.discardFingerprint, b.keptInstead ?? null);
    return null;
  }),
  route(terminalsApi.start, (f, b) => f.terminals.start(b)),
  route(terminalsApi.list, (f) => f.terminals.list()),
  route(terminalsApi.files, (f, b) => f.folderFiles.list(b)),
  route(terminalsApi.close, async (f, b) => {
    await f.terminals.close(b.terminal);
    return null;
  }),
  route(agentsApi.approveProposal, (f, b) => f.agents.approveProposal(b.proposal, b.prompt, b.model, b.approvals, b.view)),
  route(agentsApi.approveChangeProposal, (f, { proposal, ...request }) => f.agents.approveChangeProposal(proposal, request)),
  route(agentsApi.approveRepoRemoval, async (f, b) => {
    await f.agents.approveRepoRemoval(b.proposal);
    return null;
  }),
  route(agentsApi.removeRepo, async (f, b) => ({ movedTo: await f.agents.removeRepo(b.repo, b.confirmation) })),
  route(agentsApi.rejectProposal, (f, b) => {
    f.agents.rejectProposal(b.proposal, b.reason);
    return null;
  }),
]);
