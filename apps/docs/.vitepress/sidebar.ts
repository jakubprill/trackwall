// The sidebar, and with it the groups and order of "All features" (features/features.data.ts): one list of pages.
import type { DefaultTheme } from "vitepress";

/**
 * "All features", drawn by Vue from the groups below, so its Markdown source holds no list: it gets no Markdown
 * copy and no "Copy page" button, and llms.txt lists the features with their descriptions anyway.
 */
export const FEATURE_LIST_PAGE = "features/index.md";

/** A group of feature pages; its title is the heading in the sidebar and in "All features". */
export interface FeatureGroup {
  text: string;
  items: { text: string; link: string }[];
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    text: "Repos",
    items: [
      { text: "Repos", link: "/features/repos" },
      { text: "Repo card and tags", link: "/features/repo-card" },
      { text: "Connection graph", link: "/features/graph" },
    ],
  },
  {
    text: "Run",
    items: [
      { text: "mise tasks", link: "/features/mise-tasks" },
      { text: "Shell", link: "/features/shell" },
      { text: "Local config backup", link: "/features/local-config" },
      { text: "Container work backup", link: "/features/work-backup" },
      { text: "Container health", link: "/features/container-health" },
      { text: "Environment from mise", link: "/features/mise-environment" },
      { text: "Services", link: "/features/services" },
      { text: "Batch command", link: "/features/batch-command" },
    ],
  },
  {
    text: "Agents",
    items: [
      { text: "Supervisor", link: "/features/supervisor" },
      { text: "Start my day", link: "/features/start-my-day" },
      { text: "Plan", link: "/features/plan" },
      { text: "Flow", link: "/features/flow" },
      { text: "Copilot CLI sessions", link: "/features/sessions" },
      { text: "Conversation view", link: "/features/conversation-view" },
      { text: "While you were away", link: "/features/while-you-were-away" },
      { text: "Approvals outside the terminal", link: "/features/approvals" },
      { text: "Agent tasks", link: "/features/tasks" },
      { text: "Task templates", link: "/features/task-templates" },
      { text: "Automatic review", link: "/features/auto-review" },
      { text: "Changes across several repos", link: "/features/changes" },
      { text: "Routines", link: "/features/routines" },
      { text: "Workspace knowledge", link: "/features/knowledge" },
      { text: "Impact of a task", link: "/features/impact" },
      { text: "Java navigation", link: "/features/java-navigation" },
      { text: "Main session and task proposals", link: "/features/main-session" },
      { text: "Session instructions", link: "/features/session-instructions" },
      { text: "Agent account and signature", link: "/features/agent-identity" },
      { text: "MCP server", link: "/features/mcp" },
      { text: "MCP calls", link: "/features/mcp-calls" },
      { text: "Copilot usage", link: "/features/copilot-usage" },
      { text: "Model statistics", link: "/features/model-stats" },
    ],
  },
  {
    text: "Desktop",
    items: [
      { text: "Get started", link: "/features/get-started" },
      { text: "Tips and What's new", link: "/features/tips" },
      { text: "Home dashboard", link: "/features/home" },
      { text: "Navigation and windows", link: "/features/navigation-and-windows" },
      { text: "trackwall:// links", link: "/features/links" },
      { text: "Start at sign-in", link: "/features/start-at-sign-in" },
      { text: "Keep the screen on", link: "/features/keep-screen-on" },
      { text: "Notifications in the browser", link: "/features/browser-notifications" },
      { text: "VS Code extension", link: "/features/vscode-extension" },
      { text: "App updates", link: "/features/updates" },
      { text: "Config files", link: "/features/config-files" },
      { text: "Doctor", link: "/features/doctor" },
      { text: "Trackwall errors", link: "/features/trackwall-errors" },
    ],
  },
];

export const SIDEBAR: DefaultTheme.SidebarItem[] = [
  {
    text: "Start",
    items: [
      { text: "What is Trackwall", link: "/guide/what-is-trackwall" },
      { text: "Why Trackwall", link: "/guide/why-trackwall" },
      { text: "Install", link: "/guide/install" },
      { text: "Connect Copilot CLI", link: "/guide/connect-copilot-cli" },
      { text: "Run in a dev container", link: "/guide/dev-container" },
      { text: "Troubleshooting", link: "/guide/troubleshooting" },
    ],
  },
  {
    text: "How it works",
    items: [
      { text: "How Trackwall works", link: "/guide/how-it-works" },
      { text: "Key flows", link: "/guide/key-flows" },
      { text: "Where agents work", link: "/guide/where-agents-work" },
      { text: "Security model", link: "/guide/security-model" },
      { text: "Environment variables", link: "/guide/environment-variables" },
      { text: "Limits today", link: "/guide/limits" },
    ],
  },
  { text: "All features", link: "/features/" },
  ...FEATURE_GROUPS,
];
