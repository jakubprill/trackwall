import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ContainerStartResult,
  ContainerUpdateResult,
  DAEMON_INFO_PATH,
  PAGE_CODE_EXCHANGE_PATH,
  TaskState,
  TRACKWALL_LINK_KINDS,
  TRACKWALL_LINK_SCHEME,
  taskOutcomesApi,
} from "@trackwall/protocol";
import { z } from "zod";
import { parseFile, REPO } from "../scripts/lib.ts";

// The shell (Rust) and the UI (TypeScript) share no code, so this test guards the names and the shape between them.
const read = (path: string) => readFileSync(join(REPO, path), "utf8");
const shellSource = read("apps/desktop/src-tauri/src/jump.rs");
const linkSource = read("apps/desktop/src-tauri/src/link.rs");
const uiSource = read("packages/ui/src/lib/use-jump-request.ts");
const trackwallLinkSource = read("packages/ui/src/lib/trackwall-link.ts");

test("the shell signals a jump under the same event name the UI listens to", () => {
  const shell = /const JUMP_EVENT: &str = "([^"]+)";/.exec(shellSource)?.[1];
  const ui = /const JUMP_EVENT = "([^"]+)";/.exec(uiSource)?.[1];
  expect(shell).toBe("jump-requested");
  expect(ui).toBe(shell);
});

test("the shell says the connection was lost under the same event name the UI listens to", () => {
  const shell = /const CONNECTION_LOST_EVENT: &str = "([^"]+)";/.exec(read("apps/desktop/src-tauri/src/attention.rs"))?.[1];
  const ui = /const CONNECTION_LOST_EVENT = "([^"]+)";/.exec(read("packages/ui/src/lib/use-connection.ts"))?.[1];
  expect(shell).toBe("daemon-connection-lost");
  expect(ui).toBe(shell);
});

test("the UI takes the jump with the command the shell defines", () => {
  const shell = /#\[tauri::command\]\s*pub fn (\w+)/.exec(shellSource)?.[1];
  const ui = /const TAKE_JUMP_COMMAND = "([^"]+)";/.exec(uiSource)?.[1];
  expect(shell).toBe("take_jump");
  expect(ui).toBe(shell);
});

test("a trackwall link clicked in the page goes to the command the shell defines", () => {
  const shell = /#\[tauri::command\]\s*pub fn (\w+)/.exec(linkSource)?.[1];
  const ui = /const OPEN_LINK_COMMAND = "([^"]+)";/.exec(trackwallLinkSource)?.[1];
  expect(shell).toBe("open_link");
  expect(ui).toBe(shell);
});

test("the UI copies through the clipboard command the shell defines, which takes text and hands nothing back", () => {
  const clipboardSource = read("apps/desktop/src-tauri/src/clipboard.rs");
  const shell = /#\[tauri::command\]\s*pub fn (\w+)\((\w+): String\) -> Result<\(\), String>/.exec(clipboardSource);
  const ui = read("packages/ui/src/lib/clipboard.ts");
  expect(shell?.[1]).toBe("copy_text");
  expect(/const COPY_TEXT_COMMAND = "([^"]+)";/.exec(ui)?.[1]).toBe(shell?.[1]);
  expect(ui).toContain(`invoke(COPY_TEXT_COMMAND, { ${shell?.[2]} })`);
});

test("the UI reads and saves keeping the screen on with the commands and the values the shell defines", () => {
  const shell = read("apps/desktop/src-tauri/src/keep_screen_on.rs");
  const ui = read("packages/ui/src/lib/keep-screen-on.ts");
  const commands = [...shell.matchAll(/#\[tauri::command\]\s*pub fn (\w+)/g)].map((m) => m[1]);
  expect(commands).toEqual(["keep_screen_on", "set_keep_screen_on"]);
  expect(/const GET_COMMAND = "([^"]+)";/.exec(ui)?.[1]).toBe(commands[0]);
  expect(/const SET_COMMAND = "([^"]+)";/.exec(ui)?.[1]).toBe(commands[1]);
  expect(shell).toContain("pub fn set_keep_screen_on(app: AppHandle, setting: KeepScreenOn)");
  expect(ui).toContain("invoke<unknown>(SET_COMMAND, { setting })");
  // serde's kebab-case names of the enum's variants are the values of the UI's enum.
  const variants = /pub enum KeepScreenOn \{([^}]*)\}/.exec(shell)?.[1] ?? "";
  const kebab = [...variants.matchAll(/^\s*(\w+),/gm)].map((m) => (m[1] ?? "").replace(/(?<!^)([A-Z])/g, "-$1").toLowerCase());
  const values = /z\.enum\(\[([^\]]*)\]\)/
    .exec(ui)?.[1]
    ?.match(/"[^"]+"/g)
    ?.map((v) => v.slice(1, -1));
  expect(kebab).toEqual(["off", "while-agents-work", "always"]);
  expect(values).toEqual(kebab);
});

test("the shell never reads the clipboard", () => {
  const shell = read("apps/desktop/src-tauri/src/clipboard.rs");
  expect(shell.match(/#\[tauri::command\]/g)).toHaveLength(1);
  expect(shell).not.toMatch(/get_text|\.get\(/);
  expect(read("apps/desktop/src-tauri/src/main.rs").match(/arboard/g)).toBeNull();
});

test("the shell knows the same link kinds as protocol", () => {
  const parse = /pub fn parse\(([\s\S]*?)\n\}/.exec(linkSource)?.[1] ?? "";
  const kinds = [...parse.matchAll(/"(\w+)" => /g)].map((m) => m[1]);
  expect(kinds).toEqual([...TRACKWALL_LINK_KINDS]);
});

test("the kinds of jump targets (`kind`) are the same in the shell and in the UI", () => {
  // `Jump` in Rust has `rename_all = "lowercase"`, so the `Proposal` variant is `"proposal"`; `NextWaiting` is renamed.
  const variants = /pub enum Jump \{([^}]*)\}/.exec(shellSource)?.[1] ?? "";
  const shell = [...variants.matchAll(/(?:rename = "([\w-]+)"\)\]\s*(\w+)|^\s*(\w+)\()/gm)].map((m) => m[1] ?? m[3]?.toLowerCase());
  // The UI's `Jump` starts with the targets of a `trackwall://` link (`TrackwallLinkTarget` in protocol).
  const kinds = (source: string) => [...source.matchAll(/kind: z\.literal\("([\w-]+)"\)/g)].map((m) => m[1]);
  expect(uiSource).toContain("...TrackwallLinkTarget.options,");
  const ui = [...kinds(read("packages/protocol/src/links.ts")), ...kinds(uiSource)];
  expect(shell).toEqual(["repo", "session", "task", "item", "proposal", "next-waiting"]);
  expect(ui).toEqual(shell);
});

const updatesShell = read("apps/desktop/src-tauri/src/updates.rs");
const updatesUi = read("packages/ui/src/lib/updates.ts");

test("the shell sends the stages of the update install under the same event name, stage names and fields the UI reads", () => {
  const shell = /const PROGRESS_EVENT: &str = "([^"]+)";/.exec(updatesShell)?.[1];
  const ui = /const PROGRESS_EVENT = "([^"]+)";/.exec(updatesUi)?.[1];
  expect(shell).toBe("update-progress");
  expect(ui).toBe(shell);
  // `Progress` in Rust has `tag = "stage", rename_all = "kebab-case"`; every variant name is one word.
  const variants = /enum Progress \{([\s\S]*?)\n\}/.exec(updatesShell)?.[1] ?? "";
  const shellStages = [...variants.matchAll(/^ {4}(\w+)/gm)].map((m) => m[1]?.toLowerCase());
  const uiStages = [...updatesUi.matchAll(/stage: z\.literal\("([\w-]+)"\)/g)].map((m) => m[1]);
  expect(shellStages).toEqual(["connecting", "downloading", "verifying", "installing", "restarting"]);
  expect(uiStages).toEqual(shellStages);
  const shellFields = [...(/Downloading \{([^}]*)\}/.exec(updatesShell)?.[1] ?? "").matchAll(/(\w+):/g)].map((m) => m[1]);
  const uiFields = [...(/stage: z\.literal\("downloading"\),([^}]*)\}/.exec(updatesUi)?.[1] ?? "").matchAll(/(\w+):/g)].map((m) => m[1]);
  expect(shellFields).toEqual(["downloaded", "total"]);
  expect(uiFields).toEqual(shellFields);
});

test("the UI calls the update commands the shell has, with the argument and result fields it uses", () => {
  expect(updatesShell).toContain("pub async fn check_update(");
  expect(updatesShell).toContain("pub async fn install_update(app: AppHandle, updates: State<'_, Updates>, version: String)");
  expect(updatesUi).toContain('invoke<unknown>("check_update")');
  expect(updatesShell).toContain("pub fn cancel_update(updates: State<'_, Updates>)");
  expect(updatesUi).toContain('invoke("install_update", { version })');
  expect(updatesUi).toContain('invoke("cancel_update")');
  // `UpdateCheck` in Rust has `rename_all = "camelCase"`.
  const shellFields = [...(/pub struct UpdateCheck \{([^}]*)\}/.exec(updatesShell)?.[1] ?? "").matchAll(/^\s+(\w+):/gm)].map((m) =>
    m[1]?.replace(/_(\w)/g, (_, c: string) => c.toUpperCase()),
  );
  const uiFields = [...(/export const UpdateCheck = z\.object\(\{([^}]*)\}/.exec(updatesUi)?.[1] ?? "").matchAll(/(\w+):/g)].map(
    (m) => m[1],
  );
  expect(shellFields).toEqual(["currentVersion", "available"]);
  expect(uiFields).toEqual(shellFields);
});

test("the link scheme is the same in the shell, its configuration and protocol", () => {
  const DeepLinkConfig = z.object({
    plugins: z.object({ "deep-link": z.object({ desktop: z.object({ schemes: z.array(z.string()) }) }) }),
  });
  const config = parseFile(join(REPO, "apps/desktop/src-tauri/tauri.conf.json"), DeepLinkConfig, JSON.parse).plugins["deep-link"].desktop
    .schemes;
  expect(/const SCHEME: &str = "([^"]+)";/.exec(linkSource)?.[1]).toBe(TRACKWALL_LINK_SCHEME);
  expect(config).toEqual([TRACKWALL_LINK_SCHEME]);
});

test("the UI knows the main window, which checks for updates, by the shell's label for it", () => {
  const shell = /pub const MAIN: &str = "([^"]+)";/.exec(read("apps/desktop/src-tauri/src/windows.rs"))?.[1];
  const ui = /const MAIN_WINDOW = "([^"]+)";/.exec(read("packages/ui/src/lib/app-window.ts"))?.[1];
  expect(shell).toBe("main");
  expect(ui).toBe(shell);
});

const appMenuSource = read("apps/desktop/src-tauri/src/app_menu.rs");
const appMenuUiSource = read("packages/ui/src/lib/use-app-menu.ts");
const appSource = read("packages/ui/src/App.tsx");

test("the shell sends menu bar clicks under the same event name the UI listens to", () => {
  const shell = /const APP_MENU_EVENT: &str = "([^"]+)";/.exec(appMenuSource)?.[1];
  const ui = /const APP_MENU_EVENT = "([^"]+)";/.exec(appMenuUiSource)?.[1];
  expect(shell).toBe("app-menu");
  expect(ui).toBe(shell);
});

test("the kinds of menu commands are the same in the shell and in the UI", () => {
  // From the JSON the shell's own test expects for each `MenuCommand`, so serde's naming is not copied here.
  const shell = [...appMenuSource.matchAll(/r#"\{"kind":"([\w-]+)"/g)].map((m) => m[1]);
  const ui = [...appMenuUiSource.matchAll(/kind: z\.literal\("([\w-]+)"\)/g)].map((m) => m[1]);
  expect(shell).toEqual(["view", "new-window"]);
  expect(ui).toEqual(shell);
});

test("the View menu has the activity bar's views with their names and shortcuts, and Settings in the app menu", () => {
  const entry = /\{ id: "(\w+)", label: "([^"]+)", (?:icon: \w+, )?shortcut: "([^"]+)"/g;
  const ui = [...appSource.matchAll(entry)].map((m) => [m[1], m[2], m[3]]);
  const shell = [...appMenuSource.matchAll(/MenuView \{ id: "(\w+)", label: "([^"]+)", shortcut: "([^"]+)" \}/g)].map((m) => [
    m[1],
    m[2],
    m[3],
  ]);
  expect(ui.map((v) => v[0])).toEqual(["sessions", "repos", "graph", "plan", "flow", "home", "settings"]);
  expect(shell).toEqual(ui);
});

test("the shell knows every session state of protocol by the same name", () => {
  const attention = read("apps/desktop/src-tauri/src/attention.rs");
  const variants = /pub enum TaskState \{([^}]*)\}/.exec(attention)?.[1] ?? "";
  const shell = [...variants.matchAll(/^\s*(\w+),/gm)].map((m) => m[1]);
  expect(shell).toEqual([...TaskState.options, "Unknown"]);
});

test("a notification says what a session waits for in the same sentence in the shell and a browser tab", () => {
  const notification = read("apps/desktop/src-tauri/src/notification.rs");
  const tab = read("packages/ui/src/lib/tab-attention.ts");
  for (const waits of ["asking for approval", "waiting for plan approval", "waiting for you"]) {
    expect(notification).toContain(`"Copilot CLI is ${waits}"`);
    expect(tab).toContain(`"${waits}"`);
  }
});

test("a failed pipeline comes from the task outcomes action and is announced in the same words in the shell and a browser tab", () => {
  const daemon = read("apps/desktop/src-tauri/src/daemon.rs");
  const notification = read("apps/desktop/src-tauri/src/notification.rs");
  const ui = read("packages/ui/src/lib/task-outcomes.ts");
  expect(daemon).toContain(`"${taskOutcomesApi.list.path}"`);
  expect(notification).toContain('format!("Pipeline failed in {}", failed.repo)');
  expect(ui).toContain("title: `Pipeline failed in $");
  expect(notification).toContain('format!("\\nFailed: {}", failed.jobs.join(", "))');
  expect(ui).toContain("`\\nFailed: $");
});

test("the tray panel window opens the page the UI renders the panel for and calls the shell's command", () => {
  const panelShell = read("apps/desktop/src-tauri/src/tray_panel.rs");
  const panelUi = read("packages/ui/src/lib/tray-panel.ts");
  const label = /pub const LABEL: &str = "([^"]+)";/.exec(panelShell)?.[1];
  const hash = /const TRAY_PANEL_HASH = "([^"]+)";/.exec(panelUi)?.[1];
  expect(label).toBe("tray-panel");
  expect(hash).toBe("#tray-panel");
  const config: unknown = JSON.parse(read("apps/desktop/src-tauri/tauri.conf.json"));
  expect(config).toMatchObject({
    app: { windows: expect.arrayContaining([expect.objectContaining({ label, url: `index.html${hash}` })]) },
  });
  const capability: unknown = JSON.parse(read("apps/desktop/src-tauri/capabilities/default.json"));
  expect(capability).toMatchObject({ windows: expect.arrayContaining(["main", label]) });
  expect(/invoke\("(\w+)"/.exec(panelUi)?.[1]).toBe("open_from_tray_panel");
  expect(read("apps/desktop/src-tauri/src/main.rs")).toContain("fn open_from_tray_panel(");
});

const zoomShell = read("apps/desktop/src-tauri/src/zoom.rs");
const zoomUi = read("packages/ui/src/lib/zoom-shortcut.ts");

test("the UI zooms through the command the shell registers, with the steps the shell knows (ADR-65)", () => {
  const command = /#\[tauri::command\]\s*pub async fn (\w+)\(window: WebviewWindow, (\w+): ZoomStep\)/.exec(zoomShell);
  expect(command?.[1]).toBe("zoom_window");
  expect(read("apps/desktop/src-tauri/src/main.rs")).toContain(`zoom::${command?.[1]}`);
  expect(/const ZOOM_COMMAND = "(\w+)";/.exec(zoomUi)?.[1]).toBe(command?.[1]);
  expect(zoomUi).toContain(`invoke(ZOOM_COMMAND, { ${command?.[2]} })`);
  // `ZoomStep` in Rust has `rename_all = "kebab-case"`.
  const shellSteps = [...(/pub enum ZoomStep \{([^}]*)\}/.exec(zoomShell)?.[1] ?? "").matchAll(/(\w+),/g)].map((m) => m[1]?.toLowerCase());
  const uiSteps = [...(/export type ZoomStep = ([^;]*);/.exec(zoomUi)?.[1] ?? "").matchAll(/"(\w+)"/g)].map((m) => m[1]);
  expect(shellSteps).toEqual(["in", "out", "reset"]);
  expect(uiSteps).toEqual(shellSteps);
});

test("the shell tells the page its zoom in the attribute the UI reads (ADR-65)", () => {
  const shell = /const ZOOM_ATTRIBUTE: &str = "([^"]+)";/.exec(zoomShell)?.[1];
  const ui = /const ZOOM_ATTRIBUTE = "([^"]+)";/.exec(read("packages/ui/src/lib/file-drop.ts"))?.[1];
  expect(shell).toBe("data-zoom");
  expect(ui).toBe(shell);
});

test("the UI reads and switches the start at sign-in through the commands the shell registers (ADR-65)", () => {
  const shell = read("apps/desktop/src-tauri/src/autostart.rs");
  const ui = read("packages/ui/src/lib/autostart.ts");
  const main = read("apps/desktop/src-tauri/src/main.rs");
  expect(shell).toContain("pub async fn autostart_enabled(app: AppHandle) -> Result<bool, String>");
  expect(shell).toContain("pub async fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String>");
  expect(main).toContain("autostart::autostart_enabled");
  expect(main).toContain("autostart::set_autostart");
  expect(/const ENABLED_COMMAND = "(\w+)";/.exec(ui)?.[1]).toBe("autostart_enabled");
  expect(/const SET_COMMAND = "(\w+)";/.exec(ui)?.[1]).toBe("set_autostart");
  expect(ui).toContain("invoke<unknown>(SET_COMMAND, { enabled })");
});

test("the UI switches where the daemon runs with the commands the shell defines", () => {
  const shell = read("apps/desktop/src-tauri/src/remote_daemon.rs");
  const ui = read("packages/ui/src/lib/remote-daemon.ts");
  const commands = [...shell.matchAll(/#\[tauri::command\]\s*pub (?:async )?fn (\w+)/g)].map((m) => m[1]);
  expect(commands).toEqual(["remote_daemon_port", "use_remote_daemon", "use_own_daemon"]);
  const uiCommands = [...ui.matchAll(/_COMMAND = "([^"]+)";/g)].map((m) => m[1]);
  expect(uiCommands).toEqual(commands);
  expect(shell).toContain("address: String");
  expect(ui).toContain("invoke(USE_REMOTE_COMMAND, { address })");
});

test("the UI opens links and VS Code outside the window with the command the shell defines", () => {
  const shell = /#\[tauri::command\]\s*pub fn (\w+)\((\w+): String\)/.exec(read("apps/desktop/src-tauri/src/system_open.rs"));
  const ui = read("packages/ui/src/lib/desktop.ts");
  expect(shell?.[1]).toBe("open_outside");
  expect(/const OPEN_OUTSIDE_COMMAND = "([^"]+)";/.exec(ui)?.[1]).toBe(shell?.[1]);
  expect(ui).toContain(`invoke(OPEN_OUTSIDE_COMMAND, { ${shell?.[2]} })`);
});

test("the shell checks a remote daemon's token on the daemon info path of protocol", () => {
  const shell = /const DAEMON_INFO_PATH: &str = "([^"]+)";/.exec(read("apps/desktop/src-tauri/src/daemon.rs"))?.[1];
  expect(shell).toBe(DAEMON_INFO_PATH);
});

test("the shell trades a pasted address's one-time code on the exchange path of protocol", () => {
  const shell = /const PAGE_CODE_EXCHANGE_PATH: &str = "([^"]+)";/.exec(read("apps/desktop/src-tauri/src/daemon.rs"))?.[1];
  expect(shell).toBe(PAGE_CODE_EXCHANGE_PATH);
});

test("the UI keeps the projects folder on this computer and shows a repo there with the commands the shell defines", () => {
  const shell = read("apps/desktop/src-tauri/src/host_folder.rs");
  const ui = read("packages/ui/src/lib/host-folder.ts");
  const commands = [...shell.matchAll(/#\[tauri::command\]\s*pub fn (\w+)/g)].map((m) => m[1]);
  expect(commands).toEqual(["host_projects_folder", "set_host_projects_folder", "show_in_host_folder"]);
  expect([...ui.matchAll(/_COMMAND = "([^"]+)";/g)].map((m) => m[1])).toEqual(commands);
  expect(shell).toContain("path: Option<String>");
  expect(shell).toContain("segments: Vec<String>");
  expect(ui).toContain("invoke(SET_COMMAND, { path })");
  expect(ui).toContain("invoke(SHOW_COMMAND, { segments })");
});

test("the UI keeps and starts the dev container with the commands and fields the shell defines", () => {
  const shell = read("apps/desktop/src-tauri/src/dev_container.rs");
  const ui = read("packages/ui/src/lib/dev-container.ts");
  const commands = [...shell.matchAll(/#\[tauri::command\]\s*pub (?:async )?fn (\w+)/g)].map((m) => m[1]);
  expect(commands).toEqual([
    "dev_container",
    "set_dev_container",
    "dev_container_starting",
    "cancel_dev_container_start",
    "start_dev_container",
    "update_dev_container",
  ]);
  expect([...ui.matchAll(/_COMMAND = "([^"]+)";/g)].map((m) => m[1])).toEqual(commands);
  expect(shell).toContain("dev: Option<DevContainer>");
  expect(ui).toContain("invoke(SET_COMMAND, { dev })");
  const fields = [...(/pub struct DevContainer \{([^}]*)\}/.exec(shell)?.[1] ?? "").matchAll(/pub (\w+): String/g)].map((m) => m[1]);
  expect(fields).toEqual(["folder", "open"]);
  expect(ui).toContain("z.object({ folder: z.string(), open: z.string() })");
  const otherVersion = [...(/pub struct OtherVersion \{([^}]*)\}/.exec(shell)?.[1] ?? "").matchAll(/(\w+): /g)].map((m) => m[1]);
  expect(otherVersion).toEqual(["container", "app"]);
  expect(ui).toContain("z.object({ container: z.string(), app: z.string() })");
});

test("the shell runs trackwall-container start and its tests answer as the command's schema says", () => {
  const shell = read("apps/desktop/src-tauri/src/dev_container.rs");
  const cli = read("apps/desktop/src-tauri/src/container_cli.rs");
  expect(cli).toContain('pub const START: [&str; 2] = ["trackwall-container", "start"];');
  expect(cli).toContain('pub const START_ERRORS: [&str; 2] = ["bad-arguments", "start-failed"];');
  expect(ContainerStartResult.safeParse({ ok: false, version: "1", error: { code: "start-failed", message: "" } }).success).toBe(true);
  const answers = [...shell.matchAll(/with_feature\(\s*&fake,\s*r#"(.*?)"#/gs)].map((m) => JSON.parse(m[1] ?? ""));
  expect(answers.length).toBe(3);
  for (const answer of answers) expect(ContainerStartResult.safeParse(answer).success).toBe(true);
});

test("the shell runs trackwall-container update with the app's version, and its tests answer as the command's schema says", () => {
  const shell = read("apps/desktop/src-tauri/src/dev_container.rs");
  const cli = read("apps/desktop/src-tauri/src/container_cli.rs");
  expect(cli).toContain('pub const UPDATE: [&str; 2] = ["trackwall-container", "update"];');
  expect(cli).toContain('pub const UPDATE_ERRORS: [&str; 3] = ["bad-arguments", "update-running", "update-failed"];');
  expect(shell).toContain("args.push(daemon::VERSION);");
  const answers = [...shell.matchAll(/with_update\(\s*&?fake,\s*r#"(.*?)"#/gs)].map((m) => JSON.parse(m[1] ?? ""));
  const formatted = [...shell.matchAll(/with_update\(\s*&?fake,\s*&format!\(\s*r#"(.*?)"#/gs)].map((m) =>
    JSON.parse((m[1] ?? "").replaceAll("{{", "{").replaceAll("}}", "}").replace("{}", "0.2.0")),
  );
  expect(answers.length + formatted.length).toBe(3);
  for (const answer of [...answers, ...formatted]) expect(ContainerUpdateResult.safeParse(answer).success).toBe(true);
});
