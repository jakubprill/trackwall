import {
  type AgentIdentities,
  type AgentSecrets,
  type AlwaysAllowedTools,
  type AutoReviewSettings,
  countLabel,
  type DayStartSettings,
  DEFAULT_TASK_BRANCH_PREFIX,
  type GraphConfig,
  type JavaNavigationSettings,
  type RepoHost,
  type RepoTagRules,
  type SandboxSettings,
  type StarredRepos,
  type SupervisorSettings,
  type ToolPermissionRules,
  trackwallDirLabel,
  type WorkspaceKey,
  withoutUserInfo,
} from "@trackwall/protocol";

/**
 * A key of `workspace.yaml` in one line for the view of the config files (ADR-108): a path as it is, a list by its names
 * or its count, never the whole value, which only the file shows in full.
 */

/** The value of each key as `WorkspaceFile` reads it. */
export interface WorkspaceKeyValues {
  projectsDir: string | null;
  worktreesDir: string | null;
  gitProgram: string | null;
  repoHosts: RepoHost[];
  starredRepos: StarredRepos;
  serverCheck: boolean;
  agentIdentity: AgentIdentities;
  agentSignature: string | null;
  toolPermissions: ToolPermissionRules;
  alwaysAllow: AlwaysAllowedTools;
  agentSecrets: AgentSecrets;
  sessionProfile: string | null;
  autoReview: AutoReviewSettings;
  supervisorModel: string | null;
  retryModel: string | null;
  taskTokenBudget: number | null;
  runningTasksWarning: number | null;
  taskBranchPrefix: string | null;
  supervisor: SupervisorSettings;
  sandbox: SandboxSettings | null;
  repoTags: RepoTagRules;
  dayStart: DayStartSettings | null;
  graph: GraphConfig;
  javaNavigation: JavaNavigationSettings | null;
  localConfigRemote: string | null;
  storePlanAndKnowledge: boolean;
  storeSettings: boolean;
}

/** How long a value from the file may be in the line; a longer one is cut. */
const MAX_VALUE_CHARS = 120;

export const workspaceKeyValue: { [K in WorkspaceKey]: (value: WorkspaceKeyValues[K]) => string } = {
  projectsDir: (dir) => dir ?? "not set",
  worktreesDir: (dir) => dir ?? `${trackwallDirLabel("worktrees")} in the projects folder`,
  gitProgram: (path) => path ?? "git from PATH",
  repoHosts: (hosts) => (hosts.length === 0 ? "none" : hosts.map((h) => h.host).join(", ")),
  starredRepos: (ids) => (ids.length === 0 ? "none" : ids.join(", ")),
  serverCheck: (on) => (on ? "every 15 minutes" : "off"),
  agentIdentity: (ids) => (ids.length === 0 ? "none" : ids.map((i) => `${i.host} as ${i.account}`).join(", ")),
  agentSignature: (signature) => signature ?? "none",
  toolPermissions: (rules) => (rules.length === 0 ? "none" : countLabel(rules.length, { one: "rule", other: "rules" })),
  alwaysAllow: (tools) => (tools.length === 0 ? "none" : countLabel(tools.length, { one: "tool", other: "tools" })),
  agentSecrets: (names) => (names.length === 0 ? "none" : names.join(", ")),
  sessionProfile: (profile) => profile ?? "none",
  autoReview: (settings) => `afterReport: ${settings.afterReport}, rulesAfterReport: ${settings.rulesAfterReport}`,
  supervisorModel: (model) => model ?? "Copilot CLI's default",
  retryModel: (model) => model ?? "not set",
  taskTokenBudget: (budget) => (budget === null ? "none" : `${budget} tokens`),
  runningTasksWarning: (above) => (above === null ? "the computer's default" : `above ${above} running tasks`),
  taskBranchPrefix: (prefix) => prefix ?? DEFAULT_TASK_BRANCH_PREFIX,
  supervisor: (settings) => `changesCode: ${settings.changesCode}`,
  sandbox: (settings) =>
    settings === null ? "tasks: auto on Linux, off on macOS, Windows and in a container" : `tasks: ${settings.tasks}`,
  repoTags: (rules) => {
    const tags = Object.keys(rules);
    return tags.length === 0 ? "none" : `${countLabel(tags.length, { one: "tag", other: "tags" })}: ${tags.join(", ")}`;
  },
  dayStart: (settings) => (settings === null ? "not set" : `prompt: ${oneLine(settings.prompt)}`),
  graph: (graph) => {
    const parts = [
      countLabel(Object.keys(graph.packages).length, { one: "package alias", other: "package aliases" }),
      countLabel(Object.keys(graph.apps).length, { one: "app alias", other: "app aliases" }),
      countLabel(graph.edges.length, { one: "edge", other: "edges" }),
    ];
    return parts.join(", ");
  },
  javaNavigation: (settings) => (settings === null ? "not set" : `jdtls: ${settings.jdtls}`),
  localConfigRemote: (url) => (url === null ? "none: the store is not pushed" : withoutUserInfo(url)),
  storePlanAndKnowledge: (on) => (on ? "on" : "off"),
  storeSettings: (on) => (on ? "on" : "off"),
};

function oneLine(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > MAX_VALUE_CHARS ? `${line.slice(0, MAX_VALUE_CHARS - 1)}…` : line;
}
