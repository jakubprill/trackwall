# Trackwall glossary

Terms that are easy to confuse. Code, UI, MCP tools and documentation use these words and only these: in prose, the UI, daemon messages and MCP tool descriptions the word in bold (or the product word the entry names, ADR-32), in code the identifier given with the entry. Details are in `docs/architecture.md`; here is only what you need to know to name a thing correctly. A new term is added in the same PR in which it appears.

## Application

**Daemon** (`daemon`):
The `trackwall-daemon` process, which holds all the state and all the logic. The only source of truth; the UI, the shell and agents (through the MCP server in the daemon) are clients of its facade.
_Avoid_: backend, server (without qualification)

**Shell** (`apps/desktop`):
The Tauri app: windows, tray, starting and supervising the daemon as a sidecar or connecting to a remote daemon, the WebView2 check. It contains no domain logic.
_Avoid_: app (when only Tauri is meant)

**Remote daemon** (`RemoteDaemon`, `remote_daemon.rs`, `remote-daemon.json`; in the UI *daemon in a container*):
A daemon the desktop app connects to through a port forwarded to 127.0.0.1, typically in a dev container, instead of starting its own as a sidecar (ADR-130). The app neither starts nor stops it. Its opposite is the app's **own daemon**.
_Avoid_: external daemon, server

**Projects folder on this computer** (`host_folder.rs`, `hostProjectsFolder`, `host-projects-folder.json`; in the UI *projects folder on this computer*):
Where this computer reaches the projects folder of a remote daemon, for example a Docker volume through `\\wsl.localhost\…`; the desktop app shows a repo of the container in Explorer through it (ADR-131).
_Avoid_: host path, volume path

**Dev container to start** (`DevContainer`, `dev_container.rs`, `dev-container.json`; in the UI *dev container*):
The folder on this computer with a dev container's configuration and the folder VS Code opens in it, saved by the desktop app; "Start" opens VS Code on it and connects to the remote daemon inside with the token read through `docker exec` (ADR-139).
_Avoid_: devcontainer config, workspace (that is `workspace.yaml`)

**Dev Container Feature** (`apps/desktop/devcontainer-feature/`, `devcontainer-feature-trackwall.tgz`; in the docs *the Trackwall Feature*):
The add-on a `devcontainer.json` names by its release address: it installs the Linux archive of that release into the image and the `trackwall-container` command, whose `start` runs from the Feature's `postStartCommand` and from the desktop app (ADR-164).
_Avoid_: image, devcontainer plugin

**Container supervisor** (`container-supervisor.ts`, `container-supervisor.pid`):
The background process `trackwall-container start` leaves in a dev container: it starts the daemon and starts it again after a crash, and ends with it after a stop (ADR-164).
_Avoid_: watchdog, daemon manager

**Container update** (`container-update.ts`, `bin/current`; the command `trackwall-container update <version>`):
Replacing Trackwall in a dev container with another release without rebuilding the container: the signed Linux archive goes into `bin/<version>/` of the state directory, `bin/current` names it, and the previous version comes back when the new one does not answer (ADR-165).
_Avoid_: upgrade, self-update (the app's own update is *App update*)

**Theme** (`ThemeChoice`, `lib/theme.ts`, `theme.rs`, `theme.json`; in the UI *theme*):
How Trackwall looks on this computer: dark, light, or the same as the system (ADR-235). The UI keeps the choice; the shell follows it with its windows. A **dark island** (`DARK_ISLAND`) is a part that stays dark in the light theme: the session terminal and Home's 3D scene.
_Avoid_: skin, mode (a session has modes), appearance

**App update** (`updates.rs`, `UpdateCheck`; in the UI *update*):
A newer version of Trackwall from GitHub Releases, installed by the shell after the user's click and followed by a restart (ADR-53). Its **update package** is the archive the updater downloads and checks against the signature: the release zip on Windows (`portable_update.rs`), `.app.tar.gz` on macOS; the **update manifest** is `latest.json` in the release.
_Avoid_: upgrade, sync (that is the repo synchronization)

**View** (`View`):
A screen of the app in the UI (Sessions, Repos, Overview, Plan, Flow, Home, Settings, in the view bar's order; a window opens on Sessions, ADR-288), switched with the view bar (`ActivityBar`) at the left edge of the window or with a shortcut. Home has an icon only once the user shows it in Settings › App › Home ("View bar": "Shown" or "Hidden", `HomeOnBar`, ADR-294); its shortcut and the command palette open it either way. A number at a view's icon counts what needs the user there: at Sessions the waiting sessions and task proposals (`attentionCount`), at Settings the container's health warnings (`containerAttentionCount`, ADR-287, ADR-294).
_Avoid_: tab (for a whole screen)

**Settings category** (`SettingsCategory`, `SETTINGS_CATEGORIES`; its sections `SettingsSection`):
A group of Settings listed on the left of the Settings view: Get started, then Workspace, Repo hosts, Agents and App under "Settings", and Usage, Files and Diagnostics under "Reports" (ADR-102, ADR-212, ADR-262). Each holds a few sections, such as the projects folder or the daemon's state.
_Avoid_: tab (that is `TabBar`), page

**Setting row** (`SettingRow`, `SETTING_ROWS`, `SettingValue`):
A setting in Settings › Workspace, Agents or App, shown folded: its name, one sentence on what it does and its value now, with a dot before a value the user changed; a click opens its form (ADR-263). Rows stand in named groups such as *Tasks* or *Supervisor*. A row whose value is a problem, such as a projects folder that is not set, stands open.
_Avoid_: accordion, advanced settings, panel

**Command palette** (`CommandPalette`, `lib/command-palette.ts`; a **command** is `PaletteCommand`):
The field Ctrl+K (⌘K) opens over any view, Ctrl+Shift+K from a terminal: a few letters find a session, task, repo, view or Settings category, or an action such as "New session", and Enter goes there (ADR-246).
_Avoid_: quick open, search (that is the Repos view's repo search), launcher

**Tip** (`TipId`, `TIPS`, `Tip`, `TipCard`, `TipsController`, `lib/tips.ts`; in the UI *Tip*):
A short explanation under a control, shown the first time the control is on screen and one at a time in a window, until the user presses "Got it" (ADR-296). Tips and **What's new** are on or off together on this computer, in Settings › App › "Tips and What's new".
_Avoid_: tooltip (that is the text on hover), hint, coach mark, bubble, onboarding (that is **Get started**)

**What's new** (`WHATS_NEW`, `WhatsNewEntry`, `lib/whats-new.ts`, `components/WhatsNew.tsx`; in the UI *What's new*, an entry a *change*):
The strip above the views after an update that lists the changes worth a look this computer has not seen, newest first, each with "Show", which opens the place the change lives in and shows its tip (ADR-296).
_Avoid_: changelog, release notes (those are `docs/release-notes/` and the release on GitHub), announcement

**Tab** (`TabBar`):
A switch for part of the content inside a view, for example README, Files, Commits and mise tasks in the Repos view.

**Window** (`windows.rs` in the shell; label `main` or `window-<n>`):
A desktop shell window with the whole UI and its own view (ADR-49). The main window comes from `tauri.conf.json` and hides to the tray; an extra window is opened with "Open in new window" and closes for real.
_Avoid_: screen (that is a monitor), tab (that is `TabBar`), terminal window (that is a session terminal)

**Start at sign-in** (`autostart.rs`, `autostart_enabled`, `set_autostart`, the `--autostart` argument; in the UI *Start at sign-in*):
Trackwall started by the system's own start entry when the user signs in, with every window hidden until the user opens it (ADR-65). `autostart` is the identifier in code; UI and documentation say "start at sign-in".
_Avoid_: launch at login, startup (that is the daemon's start)

**Keep the screen on** (`keep_screen_on.rs`, `KeepScreenOn`, `ScreenOn`, `keep_screen_on`, `set_keep_screen_on`; in the UI *Keep the screen on*):
The desktop shell's setting that asks the system to keep the display on: `off` (the default), `while-agents-work` (while a running session is in the middle of a turn and not stuck) or `always` (while the app runs) (ADR-218). The system's request is a display power request on Windows and a power assertion on macOS; nothing simulates input.
_Avoid_: keep awake, caffeinate, prevent sleep (the computer's sleep is a side effect), screen saver

**Waiting badge** (`badge.rs`, `Badge`, `TrayIcons`):
The number of sessions and task proposals waiting for the user on the app's icons: the Dock badge, the taskbar overlay on Windows and a dot on the tray icon (ADR-65).
_Avoid_: notification (that is the system notification, ADR-50)

**Window zoom** (`zoom.rs`, `ZoomStep`, `zoom_window`, `zoom.json`):
The zoom of a window's page, stepped with Ctrl+= / Ctrl+- / Ctrl+0 and kept per window label (ADR-65).
_Avoid_: scale (that is the monitor's scale factor)

**Trackwall link** (`trackwall://`, `trackwallLink`, `TRACKWALL_LINK_SCHEME`, `TRACKWALL_LINK_KINDS`; in the shell `link.rs`):
`trackwall://repo/<repo id>`, `trackwall://session/<session id>` or `trackwall://task/<task id>`: shows that thing in the window (ADR-52). Only navigates, never runs anything.
_Avoid_: deep link; plain "link" (that is a link in a README, ADR-35)

**Jump** (`Jump`, `jump::request`, `take_jump`, `useJumpRequest`):
The shell's request to the UI to show a repo, session, task or task proposal, from the tray or from a Trackwall link.
_Avoid_: focus (that is keyboard focus and the "seen" frame)

**Facade** (`Facade`):
The set of daemon module interfaces passed to the transports (HTTP, MCP, events). Modules talk to each other only through it.

**Module**:
A separate part of the daemon from §4 of the architecture (`procs`, `logs`, `workspace`…), with an explicit interface and a list of dependencies. §4 calls its interface a "service class"; in code do not give it the `Service` suffix, because that word belongs to a service from the workspace.
_Avoid_: service (that is a workspace entity, see below), pnpm package

**pnpm package**:
A pnpm package from `pnpm-workspace.yaml` (`@trackwall/daemon`, `@trackwall/protocol`, `@trackwall/ui`, `@trackwall/desktop`).
_Avoid_: workspace (that is a separate term, see below)

**Daemon token**:
The secret from `~/.trackwall/daemon.json` with which the UI, the shell and the stdio bridge authenticate to the API and the MCP server; Trackwall sessions do not get it (ADR-138).

**Page address** (`daemonPageAddress`, `trackwall-daemon address`):
The address of the daemon's page with a page code in its fragment, `http://127.0.0.1:<port>/#code=…`, which opens Trackwall in a browser; the page trades the code for the daemon token and keeps the token in its storage (ADR-161). The desktop app takes the same address for a remote daemon (ADR-130). An older daemon printed the token itself (`#token=…`), which both still take.

**MCP server** (`/mcp`, `createMcpEndpoint`):
The part of the daemon through which agents read its state with MCP tools; the same port as the API, with the daemon token or a Trackwall session's own token (§5.3, ADR-24, ADR-138).

**MCP tool** (`McpTool`, the `mcpTools` list in protocol, for example `list_repos`, `get_repo`, `tail`, `who_calls`, `find_endpoint`, `search_code`, `list_sessions`, `start_service`, `call_endpoint`):
One call of the MCP server with an English name, input and result described by a schema from `packages/protocol/src/mcp.ts`; a mapping to the facade, without domain logic of its own.
_Avoid_: command, action (those are API and CLI terms)

**Stdio bridge** (`trackwall-daemon mcp-stdio`, `mcpStdioCommand`):
The process an agent CLI starts as a local MCP server; it passes messages from stdin to the MCP server of the running daemon, with the port and token from `daemon.json`.
_Avoid_: proxy, thin client (without qualification)

**Session token** (the `x-trackwall-session-token` header in the session's `mcp-config.json` and `hooks.json`, `callerSession`):
A random token of every Trackwall session, which its Copilot CLI sends to the MCP server and with its hooks (ADR-88, ADR-89) instead of the daemon token; it opens only those two (ADR-138), and by it the daemon knows which session is calling and, for example, stores a summary only in that session's task (ADR-39, §8). An agent outside Trackwall does not have it.
_Avoid_: task token (an earlier plan; every session has a token, also in a repo root)

**Page code** (`PageCodes`, `PAGE_CODE_PATH`, `PAGE_CODE_EXCHANGE_PATH`, `#code=`; `PageCredential` for a code or an older address's token):
A one-time code in the page address that `trackwall-daemon address` prints and `--ui` opens, which the page or the desktop app trades once, within a minute, for the daemon token (ADR-161). It stands in the address instead of the token, so the address a browser's history keeps opens nothing later.
_Avoid_: page token, login code

**Viewer access**, **viewer token** (`ViewerAccess`, `viewerApi`, `viewer.json`, `ViewerFile`):
Read-only access for a client on this computer that only shows what the sessions are doing, today the VS Code extension (ADR-221). While the user has "VS Code extension" on in Settings › App, the daemon writes its port and a viewer token into `viewer.json`; the token opens the viewer's session list (`ViewerSessionList`) and nothing else. A **viewer** is such a client.
_Avoid_: read-only token (without saying it is the viewer's), API key, VS Code token

## Workspace and knowledge

**Workspace** (`workspace`):
The user's set of repos (the repos from the projects folder) and its configuration in `workspace.yaml`, outside the Trackwall repository. Everything company-specific lives here.
_Avoid_: project

**Projects folder** (`projectsDir`):
One directory on the user's disk, set in `workspace.yaml` or in the settings. Each of its direct subdirectories with `.git` is a repo of the workspace (ADR-18); a repo is added by cloning it into this folder.
_Avoid_: workspace directory, root, folder (without qualification)

**Trackwall folder** (`TRACKWALL_DIR` = `.trackwall`, `TrackwallFolder`, `trackwallDir`):
The one hidden folder in the projects folder where Trackwall keeps everything beside the repos, one folder per purpose: `local` (the workspace store), `worktrees` (the default task worktrees folder), `lsp`, `scratch` and `removed` (ADR-125), and `drops`, the dropped files (ADR-226). It is not the state folder `~/.trackwall`, which holds Trackwall's own memory and lies outside the projects folder.
_Avoid_: data folder, `.trackwall-*` folders (their names before ADR-125)

**Dropped folder** (`DroppedFolder`, action `dropped-folder`, UI `FolderDrop`; in Polish *upuszczony folder*):
A folder or file dropped on the Trackwall window outside a session terminal, described by the daemon: a listed repo (or a folder inside one), the projects folder, a repo elsewhere, a hidden repo, a folder with repos, a folder without repos or a file (ADR-51). It never adds a repo by itself; it can only lead to a new projects folder.
_Avoid_: imported repo, added repo

**Dropped file** (`DroppedFile`, `POST /api/terminals/drop`, `droppedFiles` in the facade, `.trackwall/drops`):
A file dropped on a session terminal or a shell whose daemon runs on another computer (in a container, or reached from a browser): the window sends its bytes, the daemon keeps a copy in a folder of its own under `.trackwall/drops`, and the terminal gets the copy's path pasted (ADR-226). Removed at the next drop a day later. With the daemon on this desktop a dropped file is not copied; its own path is pasted.
_Avoid_: upload, attachment

**Repo host** (`RepoHost`, `repoHosts` in `workspace.yaml`):
GitLab or GitHub with a host name (`gitlab.example.com`), from which Trackwall searches for repos and clones them into the projects folder through a logged-in `glab` or `gh` (ADR-19).
_Avoid_: remote (that is the name of a remote in git, for example `origin`), server, source (that is a log term)

**Remote repo** (`RemoteRepo`, full name `fullName`):
A repo on a host available to the user, for example `group/subgroup/project`. The last segment of the full name is the clone directory.

**Clone** (`CloneJob`):
A clone of one remote repo into the projects folder, in the background: `running`, `done` or `failed` with a message. Kept only in daemon memory.

**Repo** (`Repo`, `RepoId`):
One repository of the workspace, identified by a slug from the name of its directory.

**Starred repo** (`starredRepos` in `workspace.yaml`, `StarredRepos`):
A repo the user marked with a star in "Repos", which the list then shows at the top, ahead of the alphabetical rest (ADR-192). Kept by repo id; only the user stars or unstars.
_Avoid_: favourite, pinned repo

**Starred on the host** (`starredOnHost` in `RemoteRepoSearch`; in the UI *Starred on the host*):
A repo the user starred on GitLab or GitHub itself; the "Add repo" search can show only those (ADR-201). Not a starred repo, which is Trackwall's own mark.
_Avoid_: starred (alone, in the search), favourite

**Search scope** (`RemoteRepoScope`: `member`, `visible`; in the UI *My projects*, *All I can see*):
Which GitLab projects the "Add repo" search covers: those the user is a member of, also through a group, or every project the user can see (ADR-201). GitHub's list does not change with it.

**Remote address** (`Repo.remote`):
The address of the main remote (`origin` or the only remote in git, `mainRemote`) as `host/path`, for example `gitlab.example.com/shop/api`, without the protocol and user. It identifies the repo independently of the directory name (ADR-21).
_Avoid_: repo URL (a URL has a protocol and may carry a token), remote without qualification (that is a name in git, for example `origin`)

**Sync** (`SyncRun`, repo result `SyncRepo`):
A fetch of every repo from the projects folder and a fast-forward of its default branch, in the background, with a result per repo: moved, up to date, skipped with a reason (`SyncSkipReason`) or an error; without an error also with the state of the working directory after the sync (`SyncWorkingTree`, ADR-34). It never merges or overwrites local changes (ADR-21). Kept only in daemon memory.
_Avoid_: pull, update (without qualification)

**Pull** (`PullResult`, `workspaceApi.pull`, `usePull`, "Pull <n>" in the repo header's Upstream tile and in a row of All repos):
The user's fetch of one repo from its header or its row in All repos (ADR-293): the sync of its default branch, then a fast-forward of the checked-out branch to the branch it tracks, under the same rules (ADR-269). It never merges, rebases, pushes or overwrites local changes; a skip has a reason (`PullSkipReason`). Only from the UI.
_Avoid_: sync (that moves the default branch of every repo), update, `git pull` (which can merge or rebase)

**Put aside** (`PutAside`, `PUT_ASIDE_MESSAGE`, `pull` with `putAside`, "Put aside and pull…", "Put aside by Trackwall" in the Changes tab):
Changes in tracked files that Trackwall moved into a git stash so that a pull could go on, on the user's confirmation with the list of files (ADR-271). Brought back with Restore, or deleted for good with Delete; brought back at once when the pull did not move anything.
_Avoid_: force, discard, reset (nothing is deleted), stash (for the user's own stashes, which Trackwall does not touch)

**Batch command** (`BatchRun`, step `BatchStep`, repo result `BatchRepo`):
Selected steps on selected repos with one button: sync (`sync`), tools from the repo's mise configuration (`tools`, `mise install`), dependencies (`setup`, the mise task `setup`) and build (`build`, the mise task `build`), in a repo always in this order, several repos at once, with the result of every step in every repo (ADR-27). A step error ends the repo, the others go on. Kept only in daemon memory.
_Avoid_: bulk operation, workflow

**Repo status** (`RepoStatus`):
The branch, the last commit, the number of changes in the working directory (of which, separately, new untracked files, `untracked`), ahead/behind against the tracking branch, and when the repo last fetched (`fetchedAt`, the time of `FETCH_HEAD`, ADR-293), as of which "behind" counts the commits to pull, read from git on every request (`ok`), or `unavailable` with a message when git does not read it (a repo whose directory disappeared drops off the list). It is never stored.
_Avoid_: state (that is a task state or a service state), sync (that is a separate action)

**All repos** (`AllReposView`, row `AllReposRow`, `allReposRows`; in the UI *All repos*):
The first entry of the repo list and the panel the "Repos" view opens on: the state of every repo against the server in one table, with a row for each repo that needs a look (uncommitted files, commits to pull or new on the server, a diverged branch, work only in this container, or a repo git cannot read) and its next step, the clean ones folded into one line, and "Sync all" above it (ADR-293).
_Avoid_: dashboard (that is Home), overview (that is the "Overview" view), status page

**Repo watch** (`RepoWatch`, snapshot `RepoWatchState`, topic `repos.changed`):
The daemon's comparison, every second, of the set of repos in the projects folder and of the HEAD and refs of each, read from the files of its git directory (ADR-63). A commit, checkout, pull, fetch or a new or removed repo bumps the revision; uncommitted changes do not. The UI fetches the list, tags and the graph again after every new revision.
_Avoid_: file watcher (the daemon does not use file system notifications), working directory watch (the working directory is not watched)

**Server check** (`ServerCheck`, snapshot `ServerCheckState`, `workspaceApi.serverCheck`, key `serverCheck`; in the UI "new on the server", and *Check for new commits* in Settings > Repo hosts):
The daemon's question, every 15 minutes, to the server of each repo: has the branch the checked-out branch tracks, or the default branch, moved since the repo's last fetch? It asks with one `git ls-remote` from outside the repo, with only the user's own sign-in, as the doctor does (ADR-195, ADR-295, ADR-297), fetches nothing, and names the remote-tracking branches the server moved past (`remoteBranches`). A repo whose checked-out branch's server has such commits reads "new on the server" in All repos and the repo list, and one whose default branch has gets a line in the New task form (the new task base), until a fetch counts them. On without the key; `serverCheck: false` turns it off.
_Avoid_: background fetch, auto-fetch (nothing is fetched), remote watch (the repo watch reads only the repo's own files)

**Changes** (working directory changes, `WorkingTreeChanges`, the `changes` action; the "Changes" tab in the UI):
The files and diff of the working directory (with new files, without ignored ones) against a commit: a repo against HEAD in the repo details (ADR-34), a task's worktree against the base commit in the task changes (`TaskChanges`, ADR-31). Read-only. An agent gets a task's changes without the diff in `get_session` (`TaskChangesSummary`) and with it, narrowed to paths, in `get_task_changes` (`AgentTaskChanges`).
In working directory counts "changed" (`changed`) are tracked files, and "new" (`untracked`) untracked entries; `RepoStatus.changes` is their sum (`trackedChanges` counts the changed ones).
_Avoid_: diff (that is only a part), status

**Repo overview** (`RepoOverview`):
The README and the latest commits of a repo in one response; the repo status comes from the repo list. Files are browsed separately, always from the HEAD commit (ADR-14).

**Test results** (`TestResults`, module `test-results`, MCP tool `get_test_results`; a **test report** is one JUnit XML file, `TestReport`; a failed test is a `TestFailure`):
The outcome of the latest test runs in a repo root or a task's worktree, read from the JUnit XML reports the build tools left on disk (ADR-60): counts of tests, failures (an assertion did not hold), errors (the test threw) and skipped, and each failed test with its message and stack trace. Trackwall runs no tests for it.
_Avoid_: test run (that is the mise task that wrote the reports), coverage

**Verification** (`Verification`, module `verification`, `verificationApi`, MCP tool `verify_task`; UI "Verify" and the "Verification" section of the task panel):
One verdict on a task's changes (ADR-64): the mise task `test` (`VERIFY_MISE_TASK`) run in the task's worktree, then `passed` (exit code 0 and no failed test in the test reports the run wrote), `failed` (with the first failed tests and log errors) or `cancelled`; `running` until the run ends. The last one of each task is kept, also across a daemon restart (`verifications.json`, ADR-115); one whose run the restart ended comes back `cancelled`.
_Avoid_: check, CI, validation (that is a schema at the point of entry)

**Outdated verdict** (`Verification.outdated`, `TaskOutcome.verificationOutdated`, `checkOutdated`; UI "Outdated", "Verify again", "passed · outdated"):
A verification's verdict given before the task's worktree changed (ADR-209): the **worktree fingerprint** (`worktreeFingerprint`, one hash of the files that differ from the task's base commit and their content) its run started on is no longer the worktree's. It stays outdated until the next verification replaces it.
_Avoid_: stale (that is `Stale`, a session state), expired, invalid

**Worktree cleanup** (`taskWorktrees`, `TaskWorktree`, `taskWorktreeSize`; UI "Old task worktrees" on the New task page, `WorktreeCleanup.tsx`):
Ending tasks idle for days to free the disk their worktrees take (ADR-210), each as "End task" with the branch kept; a task that would lose work is removed only after the user confirms it, and only while its worktree's files and HEAD are still what they confirmed.
_Avoid_: prune (that is `git worktree prune`), garbage collection, purge

**Code search** (`searchCode`, MCP tool `search_code`, result `SearchCodeResult`):
A fixed string or a regular expression in the files of the latest commit of many repos of the projects folder at once, through `git grep` (ADR-40); a match (`CodeMatch`) is a repo, path, line, column and context lines, and with `output: "files"` the result is the files with matches (`CodeFile`) and their match counts instead (ADR-187). It does not see uncommitted changes, just like browsing a repo.
_Avoid_: grep (the tool underneath), index (there is none)

**Commit search** (`searchCommits`, MCP tool `search_commits`, result `SearchCommitsResult`):
The commits of the history of the latest commit of many repos at once that add or remove a text, or match a message, author, paths or date, through `git log` (ADR-149); a found commit (`FoundCommit`) is a repo, hash, author, date, subject and changed files. Newest first across all repos.
_Avoid_: history search, blame (another git command), log (the process logs of `logs`)

**Task journal** (`TaskJournal`, `task-journal.jsonl`, MCP tool `search_task_history`, record `EndedTask`):
A record of every task the user has ended: its prompt, the session's last summary, the commits and files on its branch and its last verdict, taken when the task ends (ADR-150), and the model it asked for, the models Copilot CLI ran its conversation on (`EndedTask.models`, `ModelCalls`) and what the conversation used (ADR-228). Agents search it by words to learn how a similar change was done before.
_Avoid_: task history (only in the tool name), archive, log (the process logs of `logs`)

**Model statistics** (`ModelStats`, `ModelStatsRow`, `taskJournalApi.modelStats`; in the UI *Models* in Settings › Usage):
The task journal's records of a period grouped by the model that made most of each task's calls: how many tasks, how many passed or failed their last verification, and what one task and one verified task cost (ADR-231). A task is credited to the model Copilot CLI ran it on, not the one it asked for.
_Avoid_: benchmark, leaderboard, model score

**Task worktrees folder** (`worktreesDir` in `workspace.yaml` and `tasks.json`):
The folder new task worktrees go into (ADR-84): the user's setting, or by default `.trackwall/worktrees` in the projects folder, which the repo list skips. Never the projects folder itself, a folder inside one of its repos, or a folder of `.trackwall` other than `.trackwall/worktrees`. Each task keeps the folder it was created in, so changing the setting moves no existing worktree.

**Git program** (`gitProgram` in `workspace.yaml`):
The git the daemon starts for its local git calls (ADR-112): the user's setting, a full path such as MinGit's `git.exe`, or by default git from `PATH`. Network commands (fetch, push, clone) always use git from `PATH`.

**Worktree** (task worktree, `Task.worktree`):
A separate git working directory for a task, on the task's branch, in `<task worktrees folder>/<repo>/<branch without prefix>` (ADR-31, ADR-84). Computed from the task's worktrees folder, the repo and the branch (`taskWorktree`), not stored in `tasks.json`; a task saved before ADR-84 has it in `worktrees/` of the state directory. Removed only at the user's request and only without a running task session; uncommitted changes are lost only after confirmation.

**Base commit** (`Task.base`):
The commit of the default branch from which the task's branch started. The task changes (`TaskChanges`) are the worktree's working directory against it: the task's commits and uncommitted files together.

**New task base** (`NewTaskBase`, `workspaceApi.newTaskBase`, `new-task-base`; in the UI the line above "Create task" and its "Sync main", `NewTaskBaseNote`):
Where a new task of a repo starts against the server: the repo's local default branch, which a task branches from, against the remote-tracking branch a sync moves it to, as of the repo's last fetch (ADR-297). The New task form says when it is behind, also when the server check found newer commits since, and "Sync main" syncs that one repo (`sync-repo`).
_Avoid_: base branch (the branch a task already started from), outdated main

**Task port** (`Task.port`, `TASK_PORT_FIRST`…`TASK_PORT_LAST`, `TASK_PORT_ENV`):
A port of 41000–41999 that a task holds while it exists, the lowest one no other task holds (ADR-61). Every mise task in the task's worktree gets it in `SERVER_PORT` and `PORT`, so the task's service runs next to the one from the repo root. Reserved only among tasks, not checked against other programs.

**Included files** (`Task.included`, `WORKTREE_INCLUDE_FILE` = `.worktreeinclude`; action `copy-included-files-again`, UI "Copy included files"):
The files git ignores that the repo root's `.worktreeinclude` names (`.gitignore` syntax), copied into a task's worktree when it is created, and again when the user asks for it in a running task (ADR-61): local config such as `.env`. `included.files` lists what the worktree has from the root, `included.problems` what was left out and why.
_Avoid_: copied files, local files

**Trusted mise config** (`StoredTask.trustedMiseConfig`, `TaskMiseConfig`, actions `task-mise-config` and `trust-task-mise-config`; UI "Trust this config"):
The mise files of a task's worktree (config files, `.tool-versions`, file tasks, also those of its mise packages, ADR-305) as the user consented to them, kept as hashes in `tasks.json`: as the worktree was created, or as the user trusted them later in the task panel (ADR-59). A mise task runs in the worktree only while its files match; a changed file shows up as a `MiseConfigChange`.

**Trust notice** (`MiseTrustNotices`, `Unread.trustNotice`):
The sentence in the daemon's prompt that tells a session the user trusted the mise config that refused its last `run_mise_task`, `verify_task` or `start_service`, so it runs it again (ADR-92). The trust is "Trust this config" for a task worktree or mise trust for a repo root, and only a session refused there since its last try gets the notice.

**Local config** (`LOCAL_CONFIG_FILES`, `RepoLocalConfig`, module `local-config`; UI "Local config"):
The files a repo keeps outside git on purpose, only for this clone: `mise.local.toml` (`MISE_LOCAL_CONFIG_FILE`, mise tasks, tools and variables mise reads on top of `mise.toml`), `mise.toml` (`MISE_CONFIG_FILE`) when the repo's commits do not have it (ADR-110), and `.worktreeinclude` (ADR-86). A file the repo's commits have is not local config. Each file's state against the store is `absent`, `tracked`, `backed_up`, `pending` or `missing` (`LocalConfigFileState`); "Restore from the store" copies a missing file back, and "Ignore locally" adds the files to the clone's `.git/info/exclude`.
_Avoid_: overlay, local files (that is `.worktreeinclude`'s included files)

**Workspace store** (`TrackwallFolder` `local`: `.trackwall/local`, `WorkspaceStore`, `workspaceStoreDir`; UI "Workspace store"):
The git repo in the projects folder where Trackwall keeps what the user set up for the workspace, with its history: the local config of every repo as `repos/<repo folder>/<file>` (ADR-298), committed by Trackwall a few seconds after a file changes, and, while "Keep Plan and knowledge in the store" is on (`storePlanAndKnowledge`), the approved knowledge and routines, the board and the user's task templates in folders of their own (`WORKSPACE_STORE_FOLDERS`), and, while "Keep Trackwall and Copilot CLI settings in the store" is on (`storeSettings`), `workspace.yaml` and the Copilot CLI user files with their secrets masked (`SETTINGS_STORE_FOLDERS`, ADR-299), committed once a minute; pushed only to the address the user allowed (ADR-86, ADR-127). Only Trackwall commits to it, and it is a copy: nothing is read back from it. The repo list skips it. Its folder and the `workspace.yaml` key of its remote (`localConfigRemote`) keep the names they had before ADR-298.
_Avoid_: local config store (its name before ADR-298), backup repo, overlay folder

**Work backup** (`WorkBackup`, module `work-backup`, `WorkBackupInfo`; UI "Container work backup"):
One file, `trackwall-backup-<date>-<time>.tar.gz`, with everything that lives only in the container's volume: for each repo with unpushed work a `git bundle` of its branches, stashes and the uncommitted changes of each of its worktrees, and Trackwall's own files a new container lacks (ADR-275). Only where the daemon runs in a container; only the last one stays there, and the user downloads it to their computer. Files git ignores and sign-ins never go in. Restoring one (`WorkRestore`, `WorkBackupRestore`; UI "Restore from a backup…") brings it back into clones the user made and only adds: new branches, forward moves, stashes, `restored/` branches and missing `.trackwall` files.
_Avoid_: snapshot (that is a copy of the whole volume), workspace store (that is the git repo of what the user set up)

**Container health** (`ContainerHealth`, module `container-health`, `HealthWarning`; UI "Container health"):
How the container Trackwall runs in is doing, read from its own control group: memory, processors and processes against the container's limits, the disk of Docker's virtual machine, the processes the kernel killed for memory (`OomKill`) and the daemon's restarts (`DaemonRestart`) in the last day, and the warnings they add up to (ADR-279). Only in a container.
_Avoid_: container stats (that is Docker's command, read from outside), monitoring

**Card** (repo card, `RepoCard`):
Facts about a repo extracted deterministically from build files, configuration and code in the HEAD commit: build files, what the repo provides (`provides`), what it uses (`consumes`), required tools, mechanisms and problems, every fact with evidence. It depends only on the commit, so it is computed once per commit (ADR-25). An LLM will add only a description and connection proposals marked `origin: 'llm'` (ADR-6). In the UI, the "Card" tab in the repo details.
_Avoid_: profile, metadata; "repo card" for the whole repo details panel

**Card problem** (`CardProblem`, code `CardProblemCode`; UI "Incomplete"):
Something the card is missing or shows only in part, with a code (ADR-80): `files-not-read`, `file-invalid`, `parse-incomplete`, `truncated`, `no-endpoints` (a Spring web app with no endpoint found, ADR-116), and the file or module directory it concerns (empty for the repo root or the whole repo).
_Avoid_: error, warning (the card is still built)

**Card warm-up** (`CardWarmup`, progress `CardWarmupProgress`, `cards/warmup`, topic `cards.warmup.changed`; UI "Repo cards"):
Computing the cards of new and changed repos in the background, two at once, after the daemon's start and for new repos and repos whose HEAD moved, as the repo watch sees them (ADR-63), so that the graph and MCP take them from the cache. A request never waits for it.
_Avoid_: indexing, scan, prefetch

**Build file** (`BuildFile`):
A `pom.xml`, `build.gradle(.kts)` or `package.json` that belongs to the repo's build: a root (without a file of the same kind above it) or a module or workspace package that another build file lists (`memberOf`).

**Package** (`ProvidedPackage`, `ConsumedPackage`):
A Maven artifact (`group:artifact`), a Gradle plugin or an npm package that the repo provides or uses. Packages from the same repo are not used ones.

**App** (`ProvidedApp`, `kind: "app"` on the card):
A Spring Boot application from the repo card: the module's `spring.application.name` and the port from `server.port`. By its name a Feign client, `lb://name` or the host of an address points to the repo (ADR-30). It is not a service: a service is a process that Trackwall starts.
_Avoid_: service, microservice (for a fact from the card)

**HTTP endpoint** (`ProvidedEndpoint`, `kind: "endpoint"` on the card):
A method and full path (context path, controller prefix, method path) from a Spring controller, with the handler `Class.method`, or an operation of an OpenAPI spec in the repo that no mapping in the code matches (`source: "openapi"`, ADR-87), whose handler is the controller method named like its `operationId` or `null`. A `null` method is any method (`@RequestMapping` without `method`). It has a request type (`request`, the parameter with `@RequestBody`) and a response type (`response`, the return type without `ResponseEntity`, `Mono` and similar wrappers), `null` when there is none or it was not read (ADR-38).

**OpenAPI spec** (`readOpenApiSpec`, `withOpenApi`; `ProvidedEndpoint.operation`, `OpenApiOperation`):
An OpenAPI 3 or Swagger 2 file in the repo, found by its `openapi` or `swagger` key whatever its name, that describes the repo's own API; a spec the build generates a client from, and any spec in a repo without a Java build, describes another app, so it is not read for endpoints (ADR-87) but is an HTTP client of the kind `openapi` (`specClient`, ADR-129). Its operation (`operationId`, summary, file and line) is on the endpoint it describes. In product texts "OpenAPI spec" and, for an endpoint only in a spec, "OpenAPI".
_Avoid_: swagger (for both versions), contract (that is the request and response types)

**Endpoint contract** (`ProvidedEndpoint.request` and `response`, computed by `extractContracts`):
The request type and response type of an HTTP endpoint (`ProvidedEndpoint.request`, `response`) together, from the method that contains the endpoint's mapping (ADR-38). In product texts "request and response types".

**Endpoint reach** (`ProvidedEndpoint.reaches`, `EndpointReach`, computed by `withReaches`; `RepoCard.reachTraced`):
The client calls on the same card that an endpoint's handler reaches through the repo's Java code, through any chain of method calls and every implementation of an interface in the repo (ADR-82). "Reaches" means may call: a branch counts. `null` when the card did not trace the repo (Kotlin code, files not read or parsed). In product texts "calls made by this endpoint"; `find_endpoint` shows it as `from` (the endpoints of a caller repo that make a call) and `calls` (the endpoints of other repos an endpoint calls).
_Avoid_: trace, call path (for the fact on the card)

**DTO** (`Dto`, `RepoCard.dtos`):
A data type from the repo that an endpoint takes or returns, and the types of its fields: a record, a `data class`, a class with fields (a type without fields is not a DTO) or an enum (the `kind`), with fields and their types or enum constants. It is identified by the type's simple name, without the package (ADR-38).
_Avoid_: model, entity (for a type from the card)

**HTTP client** (`ConsumedHttp`, `kind: "http"` on the card, kind `HttpClientVia`):
A place from which the repo calls HTTP: a Feign or `@HttpExchange` interface, a class with `WebClient`, `RestClient` or `RestTemplate`, an address from Spring configuration, `.env` or the frontend proxy, or an OpenAPI spec of another app the repo generates a client from, also one a `package.json` script downloads for `openapi-typescript` (ADR-129). It has the target app's name or an address, the profiles in which that address applies, and calls. An address on the card has no user, password, query or path segments that look like a token.

**Call** (`HttpCall`):
A method and path that an HTTP client calls, with the line in the code, and for a call from an OpenAPI spec the operation's `operationId` (ADR-129). A part of the path known only at run time is `{}`.

**Profile** (Spring profile, `ConsumedHttp.profiles`):
A name from `application-<profile>.yml` or `spring.config.activate.on-profile`; `default` is the configuration without a profile. A client with an address from configuration has a separate entry for every profile in which the address is different.

**App configuration** (`AppConfig`, MCP tool `get_app_config`):
One profile's view of a repo's Spring configuration files as they are on disk now, in the repo root or a task's worktree, with uncommitted and git-ignored files (ADR-153): every key with its expanded value, file and line, and the environment variables its placeholders read. A secret (a key such as `password`, `client-secret` or `api-key`) has no value in it, only whether it is set (`set`), and a variable only whether a run there has it. Unlike the card, it is not read from a commit.
_Avoid_: app config dump, properties, env (the environment is only judged, never shown)

**Required tool** (`ToolRequirement`):
A tool and version from mise configuration or `.tool-versions` (source `mise`) or from a file that gives the version in its own way (`.nvmrc`, the Maven wrapper, `engines.node`; source `hint`).

**Mechanism** (`Mechanism`, `MechanismId`):
A technology recognised in the repo by a package or file (Spring Boot, Feign, Kafka, Helm…), with an inventory of evidence. An inventory, not a conclusion: a mechanism does not say whom the repo connects to.

**Extractor**:
A pure function on a commit snapshot (`RepoSnapshot`) in `modules/cards/` (`maven.ts`, `gradle.ts`, `npm.ts`, `tools.ts`, `mechanisms.ts`, `spring.ts`, `frontend-http.ts`) that returns facts with a position in the file. It executes nothing.

**Tag** (repo tag, `RepoTag`):
A short name of a group of repos (`java`, `frontend`, `bff`, `monorepo`, `no-mise`…) with a reason, computed from the card, the identifier and the remote address or from a tag rule. Tags are orthogonal: a filter with several tags shows the repos that have all of them.
_Avoid_: label, category

**Tag rule** (`repoTags` in `workspace.yaml`, `RepoTagRules`):
A tag and the identifier or remote address patterns that give it (`core-api: ["*-core"]`). For groups that are not visible in the files, for example teams.

**Connection graph** (`RepoGraph`, the `graph` module):
The repos from the projects folder as nodes (`GraphNode`) and the connections between them, computed from cards and from the `graph` entries in `workspace.yaml` anew when the commit of some repo or the configuration changes. Today a node is a repo; services (several per repo) will come with the `services` module.
_Avoid_: map, dependency diagram

**Connection** (`GraphEdge`; *edge* in the architecture document and in code):
A link from the repo that uses to the repo that is used, with a kind (`EdgeKind`: `depends-on`, needed to build, or `calls`, called at runtime; ADR-116; topics will add a kind), a source (`EdgeSource`: `package` and `http` from cards, `manual` from `workspace.yaml`), a key (a package name, an app name, a host or `localhost:<port>`, a description), a confidence and evidence. One pair of repos can have several connections; the "Overview" view draws them as one line. In the UI "calls · HTTP", "depends on · package". A repo *exposes* its endpoints on its card (`provides` of the kind `endpoint`); that is not a connection.

**Graph problem** (`GraphProblem`, code `GraphProblemCode`; UI "Calls without a target"):
A gap in a repo's facts that only the whole graph shows, with a code like a card problem (ADR-116): `unresolved-call-target`, an HTTP client the code uses that points to no repo in the list.
_Avoid_: error (the graph is still built), dangling call

**Version drift** (`VersionDrift`, `RepoGraph.drift`, kind `DriftKind`; UI "Version drift", "Align to <version>"):
A tool, Spring Boot, a Maven parent pom or BOM, or a build plugin that the repos of the projects folder use in different versions, found from their cards with the file and line of each (ADR-196). Its target is the newest of those versions, and aligning starts a task or a change in the repos off it.
_Avoid_: config drift (only versions are compared), outdated (the target is the newest in the folder, not the newest released)

**Agent readiness** (`readiness` module, `RepoReadiness`, gap `ReadinessGap` with code `ReadinessGapCode` and level `ReadinessLevel`; UI "Agent readiness", "N of M ready"):
How ready a repo is for agents to build, test and run it, as its gaps: each *blocks* agents (no mise task `build` or `test` that works, an untrusted or failing mise config), *weakens* them (problems mise finds in its config, a Spring Boot app without `dev`, a tool version outside mise, calls without a target) or is only *good to know* (a config `mise fmt` would rewrite, an incomplete card). A repo is *ready* with nothing that blocks or weakens, *with gaps*, or *blocked* (ADR-208).
_Avoid_: health, score, percentage (the count is of repos, not of checks), readiness of a service (that is a service's state, ready on its port)

**Package alias** (`graph.packages` in `workspace.yaml`):
A package name and the repo that provides it, when that repo's card does not show it (a package built outside the build files, a different name in the artifact repository). It works only for a package no repo on the list builds.

**App alias** (`graph.apps` in `workspace.yaml`):
An app name or the host of an address (case-insensitive) and the repo that serves it, when no card has that name (a gateway address, a DNS name different from `spring.application.name`).

**Manual connection** (`ManualEdge`, `graph.edges` in `workspace.yaml`):
A connection entered by the user (`from`, `to`, `note`, and `kind`, `calls` unless it says `depends-on`), for example an HTTP call the cards do not see yet. A repo is given by its identifier or remote address (`RepoRef`).

**Evidence** (`Evidence`, `EdgeEvidence` in the graph):
The file and line from which a fact on the card or a connection in the graph follows; a connection's evidence also has the repo (or `null` for `workspace.yaml`) and a sentence about what is in that place.

**Confidence** (`confidence`, `EdgeConfidence` in the graph):
`exact`, `high`, `medium` or `low`. A connection from a package built by one repo and a manual connection are `exact`, from a package alias `high`, from a package built by several repos `medium`. An HTTP connection: `exact` when the app name points to one repo and every call has an endpoint in it, `high` for the app name or an app alias alone, `medium` for a host equal to the repo name, a port on `localhost` or paths matching one repo, `low` for paths matching several repos (ADR-30); a port that apps of several repos share counts only for the repos whose endpoints match the calls; for an OpenAPI spec, `high` when one repo serves most of its operations, `low` when several do (ADR-129). In the UI: certain, almost certain, likely, possible. With `low` the daemon does nothing automatically.

**Overview** (the "Overview" view, `GraphView`, view identifier `graph`):
The view with the connection graph at full width and a details panel of the selected repo (what it uses, who uses it, evidence).
_Avoid_: dashboard (that is the 3D scene), repo overview (that is the README and commits of one repo, `RepoOverview`)

## Processes and services

**Service** (`Service`, known by its `repo` and `task`):
A repo with its mise task `dev` (`SERVICE_MISE_TASK`), its port and its readiness. One per repo root (`task: null`) and per task worktree (ADR-45, ADR-61).
_Avoid_: app, microservice (when the entity in Trackwall is meant)

**Service state** (`ServiceState`):
`stopped`, `starting`, `healthy`, `unhealthy`, `stopping` or `crashed`; always observed, never assumed. `stopping` lasts until the process group has ended and the port no longer answers, so it also covers an app a build tool runs outside the group (Gradle's daemon) that still holds the port. In the UI `healthy` reads "ready on port N" and `unhealthy` "not answering".

**Slice** (`ServiceSlice`, member `SliceMember`):
A service with every service it calls at runtime (graph edges of the kind `calls`), started together by `start_service`, dependencies first in waves (ADR-45). A member is `pending`, `started`, `running` (it was already running) or `skipped` with the reason.
_Avoid_: stack, environment (for the set of services)

**Process group** (`ProcessGroup`):
A leader process and all its descendants, stopped together: a Job Object on Windows, a new POSIX session (`setsid`) killed by `-pgid` on macOS.
_Avoid_: process tree (when the managed unit is meant)

**Group owner** (`owner`):
The key under which `procs` keeps a process group and its last state; it is given by the module that started it (today a mise task in a repo). One owner has at most one group that is not confirmed empty.

**Probe** (health):
A TCP connection to the service's port on loopback (`probePort`), with the port from its log or `server.port` on its card; it decides `healthy` / `unhealthy` (ADR-45). The planned mise task `health` is not used.

**Lease** (`Lease`, `lease` in `start_service` and `services/start`, `Service.lease`):
A task's service running on the port of the repo root's service, so whatever calls the repo reaches the task's changes (ADR-132). Taking it stops the root's service; it ends when the task's service stops or crashes, and the root's service starts again if it was running. In the UI "Run on the repo's port" and "Give the port back".
_Avoid_: lock, reservation

**Service proxy** (`openServiceProxy`, `serviceProxyAddress`, `DaemonInfo.serviceProxyPort`):
The daemon's listener on a port of its own (7701 in a dev container) that opens a ready service in the browser at `http://<repo>.localhost:<port>/`, or `http://<task>.<repo>.localhost:<port>/` for a task's service (ADR-189). In the UI the "Open" button of a service.
_Avoid_: port forward (that is VS Code's), gateway

**Orphan**:
A process group from `runtime.json` that the daemon no longer supervises (for example after a crash). Cleaned up at daemon start only when the leader is the same process (the same start time) or is already dead while the group is alive.

## Agents

**Task** (`Task`, `TaskId`):
The work of one agent on one repo: a prompt, a worktree, a `trackwall/<slug>` branch (or one under the task branch prefix) from the default branch, sessions and a summary. Today (ADR-31) the Sessions view creates it from the form or from an approved task proposal (ADR-39), it is stored in `tasks.json`, and the task session can be stopped and resumed. A task does not point to a session; the session has `Session.task`. In code and the API `task` always means a task.
_Avoid_: job; a bare *task* always means a task, a mise task is always a *mise task*

**Checkpoint** (`SessionCheckpoint`, `Session.checkpoint`, `takeCheckpoint` in `vcs/checkpoint.ts`, `restore-checkpoint`; "Restore checkpoint" in the UI):
Every file of a repo's working copy, tracked and untracked but not ignored, kept as a commit under `refs/trackwall/checkpoints/<session>/` before a repo session without approvals starts (ADR-308), so the user can bring the files back once the session has ended. Restoring keeps the working copy as it was in another checkpoint first.
_Avoid_: snapshot (that is a container's, ADR-226), backup (that is the work backup), stash

**Empty task** (`isEmptyTask`, `EMPTY_TASK_PROMPT`, `EMPTY_TASK_NAME`, `prompt: null` of `create-task`; "Open empty task" in the UI):
A task the user opened without a prompt, to write what they want in its session (ADR-307). It has its worktree and branch (`trackwall/task-<id>`) from the start; the first message the user sends its session becomes its prompt, and until then it is named "New task: waiting for your first message".
_Avoid_: blank task, draft task, untitled task

**Solo task** (`AgentTasks.solo`, `SessionRole` kind `soloTask`):
A task the user started themselves in one repo: no session proposed it or took it over (`Task.proposedBy` is `null`) and it is no part of a change (ADR-257). Its sessions get a short role in their session instructions, without the text about other repos, services and coordination, because each line costs tokens in every model call and nobody reads its updates (no task session gets the MCP instruction). A task the user later hands to the supervisor stops being solo from its next session on.
_Avoid_: lean mode, lightweight task, single task (a solo task may still propose work in another repo)

**Running tasks warning** (`runningTasksWarning` in `workspace.yaml`, `RunningTasksWarning`, `RunningTasksWarningState`, "Warn above running tasks" in the UI):
The number of tasks that may run at once before starting another one shows a warning under the start options (ADR-248). The user's number, or the computer's default from its processors and memory. A **running task** is one whose session runs or is still stopping. Only a warning: no start is refused.
_Avoid_: task limit, concurrency limit (nothing is limited)

**Paused task** (`Task.paused`, `TaskPause`, `pause-task`, `PausedTask`; "Pause" and "paused" in the UI):
A task the user put aside for later (ADR-253): its session, its service, its other mise tasks, its checks, its automatic review and the user's shell in its worktree were stopped to free the computer, while its worktree, branch and conversation stay. Only the user's Resume goes on with it, also after a daemon restart, and starts its service again; no agent's `resume_task` does. A paused task is not a running task. It waits under "Paused tasks" in the Parked tab of Sessions, not on the Open tab (ADR-312).
_Avoid_: frozen (that is a hint of a stuck session), suspended, parked (a parked session left the Sessions list), stopped (a stopped task's session ended, but an agent may resume it)

**Parked session** (`ParkedSession` with `kind: "parked"`, `parkedApi.park`, `SessionParking`, `parked-sessions.json`; "Park" and the "Parked" tab of Sessions in the UI):
A repo or free session the user put aside with a name and an optional handoff (ADR-310): its session stopped and left the Sessions list, while Copilot CLI keeps its conversation. Only the user's Resume starts it again, under the same id with the same conversation; a daemon restart or an update never does. The supervisor and task sessions are not parked (a task is paused, and a paused task waits in the same tab, ADR-312).
_Avoid_: archived, saved session, hidden session

**Park handoff** (`ParkedSession.handoff`, `HandoffDraft`, `write_park_handoff`, `parkedApi.askHandoff`; "Handoff" and "Ask the agent" in the Park form):
A few lines on what a session found, the next step and what is left uncommitted, kept with a parked session (ADR-310). The user writes it, or asks the session's agent to write it with `write_park_handoff`, which fills the Park form while the user has written none of their own (ADR-311). Not a task's **Handoff** (`get_handoff`), which is the work one task hands another.
_Avoid_: summary (that is a task's report), note

**Closed recently** (`ParkedSession` with `kind: "closed"`, `CLOSED_RECENTLY_DAYS`, `CLOSED_RECENTLY_MAX`; "Closed recently" under the "Parked" tab):
A repo or free session the user closed with X or Close, kept for 7 days (at most 20) so Resume can bring its conversation back (ADR-310). A session with no conversation yet leaves nothing behind.
_Avoid_: trash, history, recently deleted

**Task branch prefix** (`taskBranchPrefix` in `workspace.yaml`, `TaskBranchPrefix`, `DEFAULT_TASK_BRANCH_PREFIX`):
What the branch of a new task starts with: `trackwall/` by default, or the user's own one to three folders, such as `feature/`, when the repo host accepts only such branches (ADR-239). The rest of the branch and the worktree's name stay Trackwall's.
_Avoid_: branch pattern, branch template

**Round** (`TaskRound`, `TaskRounds`, `taskRoundsApi`; "Rounds" tab and "Undo round" in the UI):
One turn of a task's agent that changed the worktree, also a turn the user drove (ADR-168). When it ends, what the agent left uncommitted becomes the **round commit** (`TaskRound.roundCommit`, subject `WIP round <n>`) on the task branch; the round runs from the commit it started on (`from`) to HEAD after it (`to`). "Undo round" takes the newest round that stands back to its `from`, only when nothing else would be lost, and the push squashes the round commits into the agent's own commits first. Kept in `task-rounds.json`.
_Avoid_: step, iteration, snapshot; a "status round" of the repo lists (`repo-status-rounds.ts`) is not a task round

**Refresh** (`TaskRefresh`, `taskRefreshApi.refreshTask`, `refresh-task`; "Refresh from <base branch>" in the UI):
The user's merge of the newest commits of a task's base branch, after a fetch (`origin/main`, or `main` without a remote that has it), into the task branch, which then takes that commit as its base, so the task's changes stay its own work (ADR-245). Always a merge commit, never a rebase; a merge that would conflict changes nothing and names the files. Refused while the agent is in a turn or the worktree has changes outside a commit.
_Avoid_: sync (that is the repo list's fast-forward of the default branch), update, rebase, pull

**Task notice** (`TaskNotice`, `taskNotices`, "Task notices" in the UI):
One short line for a section above a task's terminal: a warning (shared files, a changed mise config, files not copied) or what is there (messages, summary, verification, merge request, a running mise task). In the one-entry layout the notices are a strip of chips that "Details" unfolds; on a grid tile the mise config and the verification have chips of their own in the header (`tileNotices`, `TaskNotice.chip`), a badge opens the rest as an overlay, and a new warning lies over the terminal as a banner until opened or dismissed (ADR-91).
_Avoid_: alert, notification (that is the tray's), badge (that is only the tile's count)

**Task menu** (`useTaskTileMenu`, "Task menu" in the UI):
The ⋯ button in a task's grid tile header and what it opens over the terminal: the task's branch, port, model and start, and VS Code, Verify, Stop or Resume, "Changes" (the task alone on its changes) and "Details" (the task's notices). Only one overlay of a tile is open at a time (`useTileOverlay`).
_Avoid_: context menu, actions

**End task** (`removeTask`, "End task" in the UI):
Removing a task's worktree, and optionally its branch. Only without a running session; what would be lost (uncommitted files, commits from a detached HEAD, a directory git no longer knows, and with the branch also the task's commits) the daemon lists in the `unsaved_changes` refusal, and it is lost only after confirmation. Files ignored by git are always lost.
_Avoid_: delete task (the task disappears from the list, but the branch may stay)

**Prompt** (`Task.prompt`):
The content of a task for the agent, typed in the Sessions view or brought by a task proposal (and edited by the user before the start); Copilot CLI gets it as the first message of the task session (`--interactive`).
_Avoid_: instruction, command

**Task title** (`Task.title`, `TaskTitle`):
A short one-line description of a task (up to 80 characters), given by the session that proposes the task, like a thread title; the branch slug comes from it. A task from the form has no title (`null`), and the UI then shows the prompt.
_Avoid_: window title (that is a session's `windowTitle`)

**Task model** (`Task.model`, `TaskProposal.model`, `TaskModel`; "Model" in the UI):
The Copilot CLI model a task's session runs on, as Copilot CLI names it (`claude-opus-5.5`), passed as `--model` on every start and resume of the task's session; `null` for Copilot CLI's default. Optional: a proposer names it when the user asked for a model, and the user may change it before the start (ADR-98).
_Avoid_: LLM, engine, agent (for the model)

**Retry** (`Task.retryOf`, `EndedTask.retryOf`, action `retry-task`, `retryModel` in `workspace.yaml`; in the UI *Retry on <model>*, *Retry on a stronger model*, "Retry model" in Settings › Agents):
A new attempt at a task, usually on a stronger model after its verification failed, or on the same model as a second run to compare (ADR-252): a new task with the same prompt from the same base commit, which names the task it retries; the first attempt stays until the user ends it (ADR-233). Unlike a resume on another model (ADR-206), it does not go on with the first attempt's conversation or changes.
_Avoid_: rerun (that is Verify again), restart (that is a session's), fallback (that is Copilot CLI's own choice of model, ADR-225)

**Attempts** (`firstAttempt`, `otherAttempts` in `task-attempts.ts`; "Other attempt" in the UI):
A task and its retries, which all go back through `retryOf` to one first attempt (also one that has ended) and so share its prompt and base commit (ADR-252).
_Avoid_: run, variant, candidate, round (a round is one turn of one task's agent)

**Comparison** (`TaskComparison`, `lib/task-comparison.ts`, `keptInstead` of `remove-task` and of `EndedTask`; the "Compare" tab, "Keep this one", and "Second attempt" on the New session form):
Two attempts at one task side by side in the task's "Compare" tab: model, state, usage, verdict, automatic review, changes, report and each file's two diffs. "Keep this one" ends the other attempt, and its journal record names the kept one (`keptInstead`), which model statistics count (`keptInComparison`, `droppedInComparison`). "Second attempt" starts a task and its retry together (ADR-252).
_Avoid_: A/B test, duel, race, winner (in product texts)

**Token budget** (`taskTokenBudget` in `workspace.yaml`, `Session.tokenBudget`, `TokenBudget`; in the UI "Token budget per task" in Settings › Agents, *Stopped at its token budget*):
How many tokens (input and output) a task's session may use from its start or resume; at it Trackwall stops the session as Stop does, and the user's Resume gives the task the budget again (ADR-237).
_Avoid_: limit, cap (Copilot CLI's own `--max-ai-credits` is in AI credits), quota

**Model in use** (`Session.modelInUse`, `modelSwitch`; the strip "Runs on …, not …" in the UI):
The model Copilot CLI actually runs a session's conversation on, from the conversation's event log (ADR-225): the model of its latest own call, or of its latest model change; unknown after a change to `auto` until the next own call. It differs from the task model or the session's `--model` when Copilot CLI fell back to another one (an account without the model) or `/model` switched it.
_Avoid_: actual model, real model, effective model

**Model error** (`Session.modelError`; the strip "The model call failed" in the UI):
Why Copilot CLI's latest model call of a session's conversation failed, as Copilot CLI wrote it to the conversation's event log (ADR-242), such as a model the account does not offer (Copilot CLI 1.0.109 and later) or a provider's refusal; it ends once a later call goes through or the model changes.
_Avoid_: session error (Copilot CLI's event covers more than the model), failure (that is a task's verdict)

**Plan first** (`Task.plan`, `TaskPlan`: `planning` | `approved`, `planFirst` of `create-task`, `approve-plan`; "Plan first" on the start pill and the task's strip, "Approve plan" on the strip):
A task whose agent starts in Copilot CLI's Plan mode, where it writes a plan and changes no files, until the user approves the plan in Trackwall; then it works in Agent mode (ADR-229). Only for a task on its own in the conversation view. Not to be confused with the "Plan" view of the **Board**.

**Task approvals** (`Task.approvals`, `TaskProposal.approvals`, `TaskApprovals`: `ask` | `auto`; "No approvals" on the start pill and on the task):
Whether a task's agent asks the user before tools: `ask` (the default) as every session does, `auto` runs every tool without asking (`--allow-all-tools`) on every start and resume, deny rules still refusing. For a task in its own worktree, where the user turns on the "No approvals" pill when starting the task and a proposer may suggest it on a proposal (ADR-105), and for a repo session, behind a checkpoint (ADR-308).
_Avoid_: YOLO, autopilot (Copilot CLI's own modes, not what Trackwall passes), auto-approve

**Sandbox** (`sandbox` in `workspace.yaml`, `SandboxSettings`, `Task.sandbox`, `SandboxState`, `copilot-sandbox.ts`; "Sandbox" on the task):
Copilot CLI's sandbox (`--sandbox`): a task's shell commands run under the system's isolation, writing only in the worktree, the repo's git directory and the temporary folder. `sandbox.tasks` says which tasks: `auto` (the default on Linux, in a container only where bubblewrap can make its namespaces, ADR-219; `off` on macOS, Windows and other containers) those without approvals, `all` every task, `off` none, chosen in Settings › Agents › Sandbox or by hand (ADR-240); a task keeps the answer from its start (ADR-181).
_Avoid_: container, jail, isolation mode (the container is the dev container; Trackwall has no isolation of its own)

**Run settings** (`run-settings.ts`, `readRunSettings`, `runSettings` and `runSettingsSnapshot` in `tasks.json`, `TaskRunSettings`):
What in a repo's git directory makes git run a program or send its requests elsewhere: the repo configuration (filters, `core.fsmonitor`, an absolute hooks path, `protocol.*`, `http.*`, git-lfs's transfer program and the rest, without the keys git and tools write in ordinary work), `config.worktree`, `info/attributes` and the hooks. A task in the sandbox can write them, so the daemon refuses git in its repo once they change, naming the changed places, until the user undoes the change or accepts it (`acceptTaskRunSettings`) in the **Git paused** notice of a task or of the repo's details (`git-settings` section, `GitPaused`, `RepoGitPaused`), and runs no hooks there at all (ADR-181 addenda).

**Java navigation** (`Task.javaNavigation`, `javaNavigation` in `workspace.yaml`, `JavaNavigationSettings`; "Java navigation" on the start pill):
A Java language server (jdtls) a task's sessions get for Copilot CLI's `lsp` tool, started by Copilot CLI from the session plugin in the task's worktree with the task's own index. The user installs jdtls and its Java with "Install" in Settings › Agents, which writes their paths into `workspace.yaml` (ADR-123), or names their own there by hand (the install's progress and last error: `JavaNavigationInstall`; how a task's jdtls is doing, from its log: `JavaNavigationStatus`, ADR-124), then turns the pill on for a task in a repo tagged java (ADR-99). The install also gets the Java versions the repos build with, the **runtimes** (`JavaNavigationSettings.runtimes`, `JavaRuntime`), which jdtls may run Gradle on and Gradle takes toolchains from, and a Lombok jar (ADR-167).
_Avoid_: LSP (the protocol, not the option), code intelligence, indexing

**Task proposal** (`TaskProposal`, MCP tool `propose_task`, the `approve-proposal` and `reject-proposal` actions):
A task that a session or an agent outside Trackwall submitted through MCP and that waits in the Sessions view for the user's decision: "Start task" turns it into a task with the same identifier, "Reject…" rejects it with an optional rejection reason. Until then nothing starts. It waits also across a daemon restart, in the agent queues (ADR-39, ADR-115). The proposals of one main session are one entry in the Sessions view, reviewed together (ADR-55).
_Avoid_: order, request, application

**Folder action** (`propose_folder_action`, `ProposalKind`):
A change to the projects folder itself that no task can make, because a task works inside one repo's worktree. A session proposes it from a closed list, it waits for the user like a task proposal, and the daemon carries it out on approval (ADR-83). Today the only one is a repo removal.
_Avoid_: command, operation

**Repo removal** (`TaskProposal.kind: "remove_repo"`, the `approve-repo-removal` and `remove-repo` actions, `TrackwallFolder` `removed`):
The folder action that takes a repo out of the projects folder: "Remove repo" moves its folder into `.trackwall/removed` in the projects folder, where the user can move it back or delete it, once no session, task or process runs in it (ADR-83). A session proposes it, or the user starts it with "Remove…" in the repo's header and confirms it by typing the repo's name (ADR-303).
_Avoid_: delete repo, archive

**Rejection reason** (`reason` of `reject-proposal`, `rejectionReason` of `wait_for_session`):
What the user writes when rejecting a task proposal, for the session that proposed it, so it can propose the work differently. Optional; up to 1000 characters (ADR-55).
_Avoid_: comment, feedback

**Shared files** (`TaskSharedFiles`, action `task-shared-files`):
Files that both this task and another task of the same repo change, each compared with its own base commit. The one merged second may get a conflict, so the task panel warns about them and leads to the other task. It is only a warning: nothing is stopped (ADR-44).
_Avoid_: overlap, collision, conflict (a conflict is only the result of a merge, real or trial)

**Trial merge** (`trialMergeConflicts`, `TaskSharedFiles.conflicts`):
A merge of two task branches that git computes in memory (`git merge-tree`) in a scratch git directory, without a worktree and without writing to the repo. The shared files it leaves in conflict are named as conflicts in the shared-files warning; `null` when git could not try it (ADR-230).
_Avoid_: dry run, test merge, simulated merge

**Review** (`send-review`, `SendReviewResult`; "Send N comments to the agent" in the UI):
The review comments the user sends to a task's agent together, from the task's "Changes" tab (ADR-62). The daemon asks the task's session to read them as soon as it waits for input (`PromptDelivery`: `typed`, `queued`, `on_resume`).
_Avoid_: code review (that is the pre-PR review in `AGENTS.md`), feedback

**Review comment** (`ReviewComment`, `ReviewSide`, MCP tool `get_review_comments`):
What the user writes on one line of a task's changes for its agent: the file, the side (`new` for an added or unchanged line, `old` for a removed one), the line number, the line's code and the text. Queued, also across a daemon restart (ADR-115), until the task's session reads it with `get_review_comments`, which marks it read (ADR-62).
_Avoid_: note, remark, comment on a merge request (that lives on the repo host)

**Automatic review** (`AutoReview`, `AutoReviewFinding`, `autoReviewApi`, `autoReview` in `workspace.yaml`; "Review" and the "Automatic review" section of the task's "Changes" tab):
Copilot CLI's built-in `/review` on a task's changes, run by the daemon with only the tools that read, on the user's click or after the task's agent reports its result when the user turned that on (ADR-182). Its **findings** (title, severity, file and line, problem and suggested fix) become review comments only when the user adds them and sends the review.
_Avoid_: code review (that is the pre-PR review in `AGENTS.md`), auto-review in product texts, verification (that runs the tests)

**Rules check** (`AutoReviewKind` `rules`, `repo-rules.ts`, `RepoRules`, `autoReview.rulesAfterReport` in `workspace.yaml`; "Check rules" and the "Repo rules" section of the task's "Changes" tab):
The second kind of automatic review (the first is `code`): Copilot CLI, with only the tools that read, compares a task's changes with the repo's **rule files** (`AutoReview.ruleFiles`: `AGENTS.md` and `CLAUDE.md` at the root and above the changed files, Copilot's instruction files, the decision records in the usual ADR folders) as the task's base commit holds them, and reports each written rule the changes break, quoting it, as a **violation** (an `AutoReviewFinding` with the rule in its text) (ADR-234).
_Avoid_: lint (that is a tool's rule), policy, compliance, guardrails

**Explanation** (`AutoReviewKind` `explain`; "Explain this diff" and the "Explanation" section of the task's "Changes" tab):
The third kind of automatic review: Copilot CLI, with only the tools that read, explains a task's changes to the user who reviews them, from the task's prompt and its diff, in three sections (what and why, the parts of the change, what is worth a closer look), without findings or a verdict (ADR-250).
_Avoid_: summary (that is the agent's report, `report_result`), description (that is the merge request's), walkthrough

**Merge request** (`MergeRequest`, module `merge-requests`, `mergeRequestsApi`; the "Merge request" section of the task panel):
The request on the repo host to merge a task branch into the task's base branch, on GitHub called a pull request. Trackwall pushes the task branch at the user's request and opens the repo host's form for it with a title and description from the task; the user creates it there, and the task panel follows it, found by the task branch as its source branch (ADR-77).
_Avoid_: pull request (except for GitHub's own pages), PR, MR in product texts

**Merge request template** (`MergeRequestTemplate`, `merge-request-template.ts`):
The repo's own default description for a new merge request, GitLab's `.gitlab/merge_request_templates/Default.md` or GitHub's `pull_request_template.md`, read at the task's base commit; the draft fills it in with the summary and the evidence (ADR-238).
_Avoid_: PR template, description template

**Pipeline** (`Pipeline`, `PipelineState`):
What ran on a merge request's last commit, as one state: GitLab's pipeline, or GitHub's check runs and commit statuses summed up worst first (ADR-77). A failed one names its **failed jobs** (`FailedJob`): GitLab's jobs that failed it, GitHub's failed checks and statuses, each with its page and, for a GitLab job or a GitHub Actions job, its id, by which the daemon reads the end of its log on request (`JobLog`, ADR-197).
_Avoid_: CI, build (a build is a mise task), checks

**Pipeline fix** (`PipelineFix`, `merge-requests/fix-pipeline`, "Fix" under a failed pipeline in the task panel):
The user's request to a task's agent to fix the failed pipeline of the task's merge request, with the end of the failed jobs' logs. Queued like a review and read with `get_review_comments` (ADR-197); the fix goes on the same task branch, so the merge request gets it with the next push.
_Avoid_: retry, rerun (that is the repo host's button), fix task (no new task is made)

**Test fix** (`TestFix`, `verification/fix-tests` and `task-tests/fix-tests`, "Fix failed tests" and "Fix this" in a task's Verification section and its "Tests" tab):
The user's request to a task's agent to fix failed tests of the task's last verification or of the test reports in its worktree, one test or the first ones, with each test's message and stack trace from the test report. Queued like a review and read with `get_review_comments` (ADR-302, ADR-304).
_Avoid_: retry (that is a new task on another model, ADR-233), rerun, verify again

**Task tests** (`TaskTests`, `task-tests/get`, the "Tests" tab of a task):
Every test case of the JUnit reports in a task's worktree, whichever run wrote them (Verify or the agent's own), with its outcome; the tab lists the failed ones by default, the skipped or all of them on request, by class, without pages (ADR-304).
_Avoid_: test results (that is `get_test_results` for an agent, ADR-60), test run, test report (one file)

**Merge request thread** (`MergeRequestThread`, `merge-requests/threads`, "Read threads" under an open merge request in the task panel):
An unresolved thread of a task's merge request on the repo host: a reviewer's comment on a line, a file or the merge request as a whole, with the replies under it (a GitLab discussion that can be resolved, a GitHub review thread). The threads the user picks go to the task's agent with "Send to agent" as **merge request comments** (`MergeRequestComments`), queued like a review and read with `get_review_comments` (ADR-256).
_Avoid_: review comment (that is the user's own comment in Trackwall), discussion, note (a note is one comment of a thread)

**Followed merge request** (`FollowedMergeRequest`, `MergeRequests.followed`, `checkWatched`):
A task's merge request as the daemon last read it while following every task in the background (ADR-154), with its project and `pipelineFailedAt`, the moment the daemon saw its pipeline fail after seeing it otherwise. A new `pipelineFailedAt` is a failed pipeline to announce.
_Avoid_: tracked, watched merge request (the watch is the reading, not the merge request)

**Task outcome** (`TaskOutcome`, `taskOutcomesApi`, `/ws` topic `task-outcomes.changed`; the marks on a task's row in Sessions):
What a task's work came to: the state of its last verification and its followed merge request (ADR-154). The Sessions list shows it on the task's row ("Verified", "Verify failed", "Verify again", `!12` in the pipeline's colour).
_Avoid_: task status (that is the session's state), result (that is the summary from `report_result`)

**Proposer** (`Task.proposedBy`, `proposerOf` in `proposer.ts`):
The session that proposed a task: a main session, or for the supervisor's work whichever supervisor runs now. Only the proposer sends the task's session task messages (a session in Trackwall; an agent outside Trackwall sends none), and only it gets the task's task updates (ADR-68).
_Avoid_: parent, owner, manager

**Handoff** (`TaskHandoff` in `task-handoff.ts`, `StoredTask.handoff`):
What a task whose session proposed another task hands that task: the handing task, its repo and branch, and the commit its branch was at when the user approved the proposal, taken from Trackwall's task list and git. Every session of the proposed task is told where to read the work it builds on (ADR-143). When the handing task's branch moves (to a commit with other files, looking past its round commits, ADR-168), the proposed task is asked to call the MCP tool `get_handoff` (`TaskHandoffState`), which lists the commits and files since it last read (ADR-144), and `get_changed_endpoints` with the handing task lists the endpoints its commits changed (ADR-145). The user can also hand a task's work to a repo its change reaches, with "Hand off" in its Impact tab (`handoffFrom`, ADR-147).
_Avoid_: dependency, upstream, parent task

**Change** (`Task.change`, `TaskChange`, `ChangeId`; "change" in the UI):
One piece of work across several repos that the user starts at once, or approves on one card when an agent proposes it (`propose_change`, a `TaskProposal` of `kind: change`): one task per repo, its **parts**, all on one branch name from the change's title, each with its place in the **merge order** (`TaskChange.position`), the order their merge requests are to be merged. A change is no record of its own: it is the tasks that carry its id, and it ends with its last part. One session makes the whole change (ADR-265): it belongs to the **lead part** and works on every part in the **change folder**. With a session per part (`sessions: "perPart"`, ADR-171) each part's session knows its siblings and builds on the part right before it as a handoff. The merge order is information; nothing waits for it or merges by it (ADR-9). Not a subtask: no part proposed another, so none reports to another; the parts of a proposed change all report to its proposer.
_Avoid_: multi-repo task, epic; and do not confuse it with a task's changes (its diff, `TaskChanges`), which every part has.

**Lead part** (`TaskChange.session`, `AgentTasks.sessionTask`):
The part of a change whose session makes the whole change: the first part made. Every part names it; the other parts have no session of their own, and a review, a message or Resume on any of them reaches the lead part's session. It ends last (ADR-265).
_Avoid_: main part, parent task, root task

**Change folder** (`changeFolder`, `AgentTasks.sessionFolder`; `<worktrees>/_changes/<branch>/`):
The folder the session of a change runs in: no repo itself, it holds the worktree of each part under its repo's name, and is removed with the last part (ADR-265).
_Avoid_: workspace, monorepo, change worktree

**Impact** (`ImpactedRepo`, `impact` in `ChangedEndpoints`, `graph/impact.ts`; in the UI the task's *Impact* tab and *Impact of* in Overview):
The repos a task's committed API change reaches, in rings: ring 1 calls a changed endpoint, ring 2 calls an endpoint of ring 1 that makes such a call, up to three rings; a repo reached only through code Trackwall could not follow, or through a client without paths, is *maybe* (`sure: false`) (ADR-147).
_Avoid_: blast radius, ripple, consumers (for the whole set)

**Changed library type** (`ChangedType`, `types` in `ChangedEndpoints`, `cards/api-changes.ts`; "Changed library types" in the Impact tab):
A public Java type of a module that builds a Maven or Gradle package, which a task's commits remove or change so that code using it may break (a visible member removed or with another signature, a new abstract method, another declaration), with the repos that depend on the package and import it (ADR-205).
_Avoid_: API change (also endpoints), breaking change, public API diff

**Impact proposal** (`TaskProposal.fromImpact`, `impact-proposals.ts`; "Proposed by Trackwall" under the proposal's title):
A task proposal the daemon makes when a task's turn ends, for each repo of ring 1 of its impact that surely calls an endpoint the task's commits removed or changed, and each repo that imports a changed library type: the task's own proposal, so an approved one is its subtask, with the Impact tab's hand-off prompt. A repo is offered each endpoint and type once (ADR-198, ADR-205).
_Avoid_: auto-handoff, consumer task

**Task tree** (`treeOf`, `treeWork` in `task-tree.ts`):
A task with every subtask proposed from it, at any depth; the topmost task names it. One piece of work, so one repo gets one task of the tree: a subtask cannot propose a repo where a task of another branch of its tree works or that branch's proposal waits, and no impact proposal goes there (ADR-259).
_Avoid_: family, task group (a session group is the Sessions list's, ADR-48)

**Task message** (`TaskMessage`, MCP tools `send_message` and `get_messages`; "Messages" in the task panel):
Text a task's proposer sends to the task's session: a correction, an answer, a change elsewhere to follow. The daemon asks the task's session to read it the way it asks for a review, and the task's agent reads it with `get_messages`. At most 5 to a task until the user takes part again (ADR-68).
_Avoid_: note, comment (that is a review comment), chat

**Task update** (`TaskUpdate`, MCP tool `get_updates`):
What the daemon saw happen to delegated work, for the proposer: a turn that ended, an error, the end of the session, a reported result, a verification verdict, a failed pipeline (ADR-154), a rejected proposal. The daemon asks the proposer to read it, so the supervisor or a main session does not poll (ADR-68).
_Avoid_: event (that is a `/ws` event), notification (that is a system notification), status

**Task question** (`TaskUpdate` of kind `question`, MCP tool `ask_proposer`):
A question a task's agent asks the task's proposer when it needs a decision to go on. It reaches the proposer as a task update, and the proposer answers with a task message. At most 5 until the user takes part again; a task the user started asks the user instead (ADR-160).
_Avoid_: request (that is a read request), clarification

**Read request** (`ReadRequest`, `Session.readRequest`, `readRequestPrompt`; "Unread by the agent" and "Deliver now" in the session panel, `deliver-read-request`):
The daemon's one-line prompt that asks a session's agent to read what waits unread for it (a review, task messages, task updates, a handoff, a trust notice), with since when it has waited and what holds it back (`ReadRequestHold` in `waitsFor`): `sent` and not taken, `pending` until the session can take it, `user_text` in the input box, the agent's question (`dialog`), or `idle`, nothing until the user's Deliver now (ADR-159). The agent reads the content itself through the tools the prompt names.
_Avoid_: inbox, notification, nudge

**Copy request** (`CopyRequest`, `Session.copyRequest`, `CopyRequestSlot`; MCP tool `copy_to_clipboard`, "The agent asks to copy" with Copy and Dismiss in the session panel, `clear-copy-request`):
Text a session's agent asked to put on the user's clipboard. It waits in the session's panel, the newest one per session, until the user copies or dismisses it; only the user's click writes the clipboard (ADR-180).
_Avoid_: clipboard write, paste request

**Agent queues** (`agent-queues.json`, `AgentQueues`, `AgentQueuesFile`):
Everything that waits in the `agents` module for the user or an agent: task proposals, unread review comments, task messages, task updates and mise trust notices. Kept in the state directory, so a daemon restart or an update does not lose them; the sessions that come back are asked to read what is unread (ADR-115).
_Avoid_: inbox, mailbox, outbox

**Main session** (`proposedBy` of a task and a proposal):
A session or supervising agent that talks to the user and commissions work to other agents with task proposals, then hears about their sessions through task updates (`get_updates`; an agent outside Trackwall waits with `wait_for_session`) and reads the summaries, like a coordinator with threads in Claude (ADR-39). It is a role, not a separate kind of session: any Trackwall session or an agent outside Trackwall (`proposedBy.session: null`); the supervisor is the main session above all repos (ADR-58). In the Sessions view its tasks and proposals sit indented under it, and it carries a "main" badge with their count.
_Avoid_: orchestrator, planner (ADR-9: a human splits goals); and a session in a repo's root is a *repo session*, not a main session, whether it commissions work or not

**Session group** (`listGroups`, `EntryGroup`, `groupTiles`; "⊞ group" and the "Group:" chip in the Sessions view):
A top-level entry of the Sessions list with every task and proposal under it, at any depth. A group of two or more has its own colour on its rows and tiles, and the grid can show it alone (ADR-48).
_Avoid_: workspace, cluster, family

**Flow** (`views/flow/`, `flowGroups`, `FlowGroup`, `FlowCard`, `FlowColumn`; the "Flow" view, Ctrl+5):
The view for a second monitor that shows every task, session and task proposal in a row per group of work (a project of Plan, a change, the supervisor, a session with the tasks it proposed, "No group") and a column per state: "Working", "Waits for you", "In review", "Stuck", "Idle" (ADR-224). It changes nothing; a card opens its task or session. Its rows are made from groups that already exist, not a kind of group of its own.
_Avoid_: dashboard (that is Home), board (that is a project of Plan as columns), batch, epic

**Repo session** (`start {repo}` without its own worktree, `kind: "repo"` of the session instructions, `SessionStartOptions`; in the UI a session of a repo without "Own worktree"):
A Trackwall session in the root of one repo, the user's own working copy, without a task (ADR-100, ADR-175): it has the model, the conversation view and Java navigation a task has, asks before a tool unless the user started it with "No approvals" (then behind a checkpoint, ADR-308), and has no review, Changes tab or Verify. Its instructions keep the checkout as it is unless the user asks, because the graph, the impact of every task's change and the repo's service read the branch checked out in the root. Like any session it can be a main session, when it proposes tasks.
_Avoid_: main session (that word names the role of commissioning work), root session

**mise task**:
A named command from a repo's `mise.toml`: `setup`, `dev`, `test`, `build`, `lint`, `health`. In code always qualified (`miseTask`, `mise.run(...)`), never a bare `task`. Tasks stored in the commit (`DeclaredMiseTask` in `RepoCard.mise`, type `MiseSetup`: mise configuration files and the tasks from `[tasks]` and task directories) are computed by the repo card; a repo without them, and without mise tasks in its local config (ADR-86), has the `no-mise` tag (ADR-34), and a repo with mise tasks in its local config has the `local-mise` tag (`LOCAL_MISE_TAG`, ADR-110). Each mise task of a repo's list has an **origin** (`MiseTaskOrigin`; UI "repo", "local", "outside repo"): `repo` when a file git tracks defines it, `local` when a file in the repo git does not track does, `outside` when a mise config outside the repo does (the user's global one, a parent folder's), `convention` (UI "convention") when the convention tasks file does (ADR-157); `source` names the file (ADR-110). The MCP tools for mise tasks have `mise` in the name and the `miseTask` argument (`run_mise_task`, `stop_mise_task`, `wait_for_mise_task`, `list_running_mise_tasks`, ADR-41).

**mise package** (`MisePackage`, `MisePackagePath`, `findMisePackages`, `packageTaskName`; UI a box named by the folder in "mise tasks"):
A folder below a repo root, up to four levels deep and outside hidden, dependency and build output folders, that holds a mise config of its own, such as `packages/client` of a monorepo (ADR-305). mise run from the root never reads it, so Trackwall lists its own mise tasks as `//<package>:<task>` (mise's own notation) and runs each in the package folder. A package's config is trusted on its own, like the root's.
_Avoid_: module (a Maven or Gradle module), workspace (that is the projects folder's), subproject

**Convention tasks** (`CONVENTION_TASKS`, `mise/convention-tasks.ts`, actions `convention-tasks` and `write-convention-tasks`; UI "Add convention tasks"):
The mise tasks `setup`, `build` and `test` for Maven, Gradle and npm projects in one file Trackwall writes into the projects folder on the user's click (`.config/mise/conf.d/trackwall-convention-tasks.toml`), which mise reads for every repo below; a repo's own mise task of the same name wins (ADR-157). Its state (`ConventionTasksState`) is `absent`, `current` or `changed`.
_Avoid_: default tasks, template tasks

**mise task arguments** (`arguments` of `run_mise_task` and `mise/start`, one `MiseRunArgument`; the mise task's `usage`):
Values passed after the mise task's name in a run (`mise run test OrderServiceTest`), such as a test filter, only to a mise task whose usage spec declares them; each one word without characters a shell treats specially (ADR-158).
_Avoid_: args (outside code), parameters, flags

**Run** (`run`, `runId`, state: `RunState`):
A one-off execution of a mise task from the UI or through `run_mise_task`, with its own process group and logs. State `running`, `stopping` or `exited` (exit code, signal, whether the user stopped it, the last output lines), always observed. It is neither a task nor a service.

**mise trust** (`mise trust`, the `trust` action):
The user's consent for mise to read a repo configuration that can run programs (`[env]`, templates, hooks). Without it mise does not give the task list (`untrusted`). It can be given only in the UI.
_Avoid_: authorisation, acceptance

**Adapter**:
Everything Trackwall knows about one agent CLI: the command template, the MCP configuration, resuming, state detectors. The only adapter is Copilot CLI (ADR-8).

**Supervisor** (`isSupervisor`, `startSupervisor`, `ProposedBy.supervisor`, "Supervisor" in the UI):
The one Trackwall session above all others: Copilot CLI in the projects folder, not in a repo (`Session.repo` is `null` and `Session.supervisor` is `true`), at most one running at a time (ADR-58). The user talks to it in the supervisor panel on the right of every view; it plans work across repos, proposes tasks and follows them. What it proposes carries `ProposedBy.supervisor`, so that its work stays under the "Supervisor" heading of the Sessions list after the session that proposed it is gone. It is the main session above all repos; it has no more rights than any other session, and fewer: it starts without Copilot CLI's shell and file-writing tools unless the user ticks "Supervisor changes code" in Settings › Agents, `supervisor.changesCode` in `workspace.yaml` (ADR-78, ADR-240). Unlike a supervising agent, Trackwall starts and owns it, with a session token.
_Avoid_: orchestrator, root session, supervising agent (that is an agent outside Trackwall)

**Free session** (`isFreeSession`, `start {repo: null}`, "Free session" in the UI):
A Trackwall session in the projects folder that is not the supervisor (`Session.repo` is `null`, `Session.supervisor` is `false`): plain Copilot CLI the user talks to without a repo, any number at once (ADR-100). It may change files in any repo of the folder, without a review; to MCP it is a main session in no repo, so it proposes tasks but runs no mise task or service.
_Avoid_: repo-less session, scratch session

**Hand to supervisor** (`handToSupervisor`, `hand-to-supervisor`, `HANDED_TO_SUPERVISOR`, `handedToSupervisor`, the task update `handed_over`; "Hand to supervisor" in the task panel; ADR-155):
The user makes a task they started the supervisor's work: the supervisor then hears what the task does and may send it messages, as for a task it proposed. The task shows "handed to the supervisor" under the supervisor's heading.
_Avoid_: assign, delegate (that is what the supervisor does with a proposal)

**Situation** (`supervisorSituation`, `situationOutput`; ADR-148):
The short list of the work under way that the daemon gives the supervisor with every prompt: each task with who started it, what its newest session does and what its work came to (its last verification and its merge request with the pipeline, ADR-156), the proposals waiting for the user, and the user's other running sessions, as they are when the prompt comes. Facts from the daemon's session list, not the agent's own words; the details stay in `list_sessions` and `get_session`.
_Avoid_: briefing (that is what the supervisor writes for the day start), status report, context (too general)

**Supervisor model** (`supervisorModel` in `workspace.yaml`, `WorkspaceSettings.supervisorModel`, action `set-supervisor-model`; UI "Supervisor model" in Settings › Agents):
The Copilot CLI model the supervisor runs on, an id of the same shape as a task model, passed as `--model` on each of its starts, a resume and a restart included; `null` for Copilot CLI's default (ADR-193). Set in Settings or by hand, never by an MCP tool.
_Avoid_: default model (that is Copilot CLI's own), coordinator model

**Supervisor panel** (`SupervisorPanel`):
The column on the right of the main window, in every view, with the supervisor's terminal, its state and the work it delegated, or, while none runs, its start card (`SupervisorStart`): "Start my day", "Continue" (the last supervisor's conversation, while Copilot CLI keeps one, `SessionList.lastSupervisor`) and "New conversation", one of them first as the main choice, and "Show as" for a terminal or the conversation view (ADR-58, ADR-70, ADR-96, ADR-126). Folded to a strip that keeps a bell while the supervisor or a task proposal under it waits for you, as a window starts until the user chooses (ADR-286), pinned open, or wide ("Widen": most of the window, for reading the supervisor) (`SupervisorLayout` in `supervisor-layout.ts`); Alt+0 unfolds it, a wide panel staying wide, and puts the keyboard in its terminal.
_Avoid_: sidebar (that is the list on the left of a view), drawer

**Day start** (`DayStart`, `dayStartApi`, `DayStartRun`, `startSupervisorWith`; "Start my day" in the UI; `dayStart` in `workspace.yaml`):
The action that begins a working day (ADR-70): a sync of every repo, the day report, and a new supervisor whose first message asks it to brief the user from that report, followed by the user's own `dayStart.prompt`. Refused while a supervisor runs. "Start my day" is the button; in prose and code it is the day start.
_Avoid_: morning brief, daily standup, briefing (that is what the supervisor writes from the report)

**Day report** (`DayReport`, `get_day_report`, `day-start.json`):
What the daemon computed at the last day start (ADR-70): commits new on each repo's remote default branch since the previous day start, repos the sync did not update, and the open tasks with how far behind they are. It stays the same until the next day start.
_Avoid_: digest, changelog, summary (that is a task's `report_result`)

**Supervising agent**:
An agent CLI (today Copilot CLI) started by the user outside a task, for example in the projects folder, with access to the MCP server. Unlike a task session it has no worktree, budget or session token. A term from the documentation and tool descriptions; in code it has no identifier of its own, because the daemon keeps nothing about it. Not the supervisor, which is a session Trackwall runs (ADR-58).
_Avoid_: orchestrator, main agent, supervisor

**Session** (task session, `Session`, `SessionId`):
An agent CLI running in a PTY owned by the daemon, in a repo root, in a task's worktree (`Session.task`) or, for the supervisor, in the projects folder (ADR-58), as a process group, with its own `sessions/<session>/` directory (session plugin, `hooks.jsonl`). The Sessions view starts it in a repo with one click (ADR-26) or together with a task (ADR-31). A session lives only until the daemon exits, a task longer. Only `copilot-record.ts` records it.
_Avoid_: POSIX session (that is a process group term), window (that is the terminal window in the UI)

**Waiting for you** (`Session.needsAttention`, `SessionAttention`; since when: `Session.waitingSince`, the **waiting time** beside the state, `SessionStateLabel`):
A running session in `Approval` or `Plan`, or in `Input` or `Error` the user has not seen yet (ADR-47, ADR-243): the agent will not move on without a human, and the human does not know yet. The wait begins with the change into that state, and the UI shows how long it has lasted after the first minute (ADR-247). The daemon computes it; the UI (the counter on the view bar, which also counts task proposals waiting for a decision, ADR-39; "Next waiting") and the tray (the "Waiting: <repo>" menu, the flashing window, the system notification and the tray panel, ADR-50) only read the field. In a browser tab the page itself shows the count in the tab's title and a browser notification (ADR-146).

**Browser notification** (`showBrowserNotification`, `BrowserNotice`; with the count in the tab's title `TabAttention`, `useTabAttention`):
A notification the Trackwall page in a browser tab shows through the browser when a session starts waiting for you or task proposals arrive while the tab is not in front (ADR-146): the same moments and words as the system notification of the desktop app, which shows its own instead. The browser asks for permission after a click on "Turn on notifications".
_Avoid_: system notification (that is the desktop app's, ADR-50), web push (nothing goes through a push service)

**Seen** (`SessionAttention.focus`, `typed`; the `focus` frame of `PtyClientMessage`):
The user has seen the session's current `Input` or `Error`: a session terminal was focused and visible, or the user typed into the session, after the state began.
_Avoid_: read, acknowledged

**Idle** (`isIdle`, `IDLE_LABEL`, dashboard state `idle`):
A running session in `Input` the user has already seen (ADR-47): the agent waits for the next prompt, but no longer waits for you. Shown as "idle" in Sessions and in calm grey on the dashboard.

**May be stuck** (`Session.stuck`, `SessionStuck`, `sessionStuck`, `STUCK_AFTER_MS`, `STUCK_LABEL`; "may be stuck" in the UI):
A running session in the middle of a turn (`Working` or `Stale`) whose agent has taken no step for 15 minutes: no hook, ACP update or key from the user, a key counting only once a hook has come (ADR-151). A hint shown in place of the state, not a state of its own.
_Avoid_: hung, frozen, stale (that is `Stale`, no output at all)

**Copilot usage** (`CopilotUsage`, `Session.usage`, `CopilotUsageLog`; "AI credits", "premium requests" and tokens in the UI):
What a session's Copilot CLI conversation used, summed from the receipts Copilot CLI writes after each model call (ADR-190): AI credits when Copilot CLI reported them, otherwise premium requests of the legacy billing, otherwise only tokens. It covers the whole conversation, also before a resume.
_Avoid_: cost, spend, budget (Trackwall sets no limit)

**Usage report** (`UsageReport`, the `usage-report` module, `usageReportApi`; in the UI *Copilot usage* in Settings › Usage):
What Copilot CLI used on this computer in a week, from the event logs it keeps for every conversation (ADR-199): the total, one **usage work** row (`UsageWork`: a task, the supervisor, sessions in a repo, or outside the projects folder) per piece of work with its Copilot usage and its **tool definition tokens** (the input tokens that were the tools' definitions, sent with every model call), and one **usage tool** row (`UsageTool`) per tool with its calls, failures and **result tokens**. Do not confuse with the MCP audit, which lists Trackwall's own tool calls one by one without tokens. Its **usage trend** (`UsageTrend`, `UsageWeekTotal`, `usageReportApi.trend`; "Tokens in by week" in the UI) is the total of every week the report reaches side by side (ADR-236).
_Avoid_: bill, invoice, cost report

**While you were away** (`AwaySummary`, `awaySummary`, `AwayItem`; an **absence** is `AwayPeriod`, opened by `absenceAt` after `AWAY_AFTER_MS`):
The strip above the views after the user comes back to Trackwall from 15 minutes without a key, click, scroll, pointer move or a window brought to the front in any of its windows, listing what changed in the session list since then (ADR-151). The user dismisses it.
_Avoid_: digest, notifications (those are the system's and the browser's), journal

**Conversation view** (`SessionView` `"conversation"`, `ConversationView`, `AcpSession`, `ConversationEntry`; "conversation view" in the UI, and "Chat (preview)" on the control that turns it on):
How a session shows when the daemon runs Copilot CLI over the Agent Client Protocol (`copilot --acp`) instead of in a terminal (ADR-107): a list of what the user and the agent said, the agent's **thoughts** (`ThoughtEntry`, the model's reasoning, folded) and the tools the agent called with the files they work on and the change they make (`patch`), a **subagent** a tool started (`ToolEntry.subagent`, its type and what it was asked), its approval and a message box that suggests the agent's **slash commands** (`SlashCommand`, such as `/compact`), with the agent's **mode** (`ConversationMode`, "Agent" or "Plan") as a switch and its **context use** (`ContextUse`, how much of the model's context window the conversation fills) as a meter (together the **conversation info**, `ConversationInfo`); a message can carry **attachments** (`MessageAttachment`: an image, or a text file the agent gets as text), which the conversation shows by name, in the page as text (the agent's answers as sanitized Markdown without HTML or diagrams). The other `SessionView` is `"terminal"`, the session terminal. The supervisor starts in it when the user turns it on in the supervisor panel, and a task when the user picks it for the task (`Task.view`, ADR-137); a conversation goes on in either view. A **waiting message** (`WaitingMessage`) is one the user wrote during a turn, shown at once with "Waiting" until the turn ends and it goes; not to be confused with "Waiting for you", which is the agent waiting for the user. The **diff panel** (`ConversationDiffPanel`; "Changes of the turn" in the UI) is the optional panel beside a wide conversation view with the files one agent turn changed and their diffs; "Show diff" beside a tool row opens it and ✕ closes it. A line of its diff has **line actions**: "Comment" (a review comment of the task), "Open in VS Code" at the line and "Ask about this" (the line as a quote in the message). Not to be confused with the task's "Changes" tab, the whole diff of its worktree.
_Avoid_: chat outside the "Chat (preview)" control and the "Chat" tab it gives a task's panel (named after that control, so the user finds what they turned on), transcript (that is Copilot CLI's own record)

**Session terminal** (`SessionTerminal`):
xterm.js in the Sessions view and the supervisor panel, connected over the WebSocket `/ws/pty/<session>` to the session's PTY. Several session terminals, also in different windows, can show the same session; the PTY takes the size of the last one that reported it, and a window that comes to the front reports the size of its terminals again (ADR-49).
_Avoid_: terminal window (a window is the app window)

**Folder terminal** (`FolderTerminal`, `FolderTerminals`, `terminals` module; the "Shell" tab in the UI):
The user's own shell in the projects folder, a repo root or a task's worktree (its **place**, `TerminalPlace`; the projects folder is `PROJECTS_FOLDER_PLACE`, `repo: null`), which the daemon runs in a PTY and the UI shows like a session terminal (ADR-185). One per place; it keeps running when its tab closes, and ends when the user closes it, ends the task, or the daemon stops. In the UI it is the "Shell" tab, or "Shell" next to the projects folder in "Repos", because a task's "Terminal" tab is its session's.
_Avoid_: console, terminal on its own in the UI (a task's "Terminal" tab is the session terminal)

**Folder files** (`FolderFiles`, `folderFiles` in the facade, `terminals/files`, `terminals/download`; the "Files on disk" panel of the Shell tab in the UI):
The files of a folder terminal's place, as they are on disk, listed read only and downloaded one at a time to the user's computer (ADR-188). Paths are names under the place's folder (`PlaceFile`); links are listed and never followed.
_Avoid_: file browser, file manager (it only lists and downloads); the repo's "Files" tab, which shows the last commit

**Session layout** (`SessionLayout`):
How the right side of the Sessions view shows entries (ADR-48): `1` is the selected entry alone with its full panel (tabs, Stop, Resume), `2` and `4` a grid page of that many entries, `auto` a grid of the whole list, up to nine per page.
In the Sessions view the switch is labelled just "Layout".
_Avoid_: view (that is a screen of the app), mode

**Session grid** (`SessionGrid`, tile):
Several session terminals side by side in the Sessions view, one tile per list entry, on pages of the list. The tile of the selected entry has the accent ring and takes the keyboard; a tile that is waiting for you has the warning frame. A tile, like a list row, has an X that closes its session: "Close session" in the UI is `stop` and then `dismiss` in the API. On a task without a session the X is "End task".
_Avoid_: split, dashboard (that is Home)

**Session shortcut** (`SessionShortcut`; Alt+1…9, Alt+0, Alt+J):
Alt (⌥ on macOS) + digit selects the entry at that position in the Sessions list; Alt+0 opens the supervisor panel (ADR-58); Alt+J opens the next session or task proposals waiting for you, also from other views (ADR-55), and the supervisor panel once nothing on the list waits but the supervisor does (ADR-58). A shortcut never reaches the session terminal. Win+Alt+J (⌃⌥J on macOS) is the global shortcut that does what Alt+J does from any app (ADR-50).

**Tray panel** (`TrayPanel`, window `tray-panel`):
The small window next to the tray icon, opened by a left click on it, with the task proposals and the sessions waiting for you (ADR-50), those asking for approval first, with their approval requests answered in the panel (ADR-66). A click on another entry opens it in the main window.
_Avoid_: popup, tray menu (that is the menu on a right click)

**Screen image** (`TerminalScreen`):
The state of a session's or a folder terminal's screen, which the daemon keeps in a windowless terminal emulator and sends to a terminal in the UI on connection, before further output.
_Avoid_: screenshot (that is a picture), output history

**Last screen** (`LastScreens`, `useLastScreens`):
The screen a session terminal showed when it closed, kept by the window and shown in that session's terminal when it opens again, until the screen image comes (ADR-117).
_Avoid_: cached screen, screenshot

**Task state** (`TaskState`, change: `TaskStateChange`; *state* in product texts):
`Working`, `Input`, `Approval`, `Plan`, `Done`, `Error` or `Stale`, always with a source (`hook`, `osc`, `screen`, `keyboard`, `timeout`, `exit`, `log` for Copilot CLI's event log of the conversation, `acp`) and a confidence (§4.4).

**State detector**:
A rule that infers the task state from hooks, terminal sequences, the look of the screen or a human's keys in the session terminal.

**Session key** (`SessionKey`, `sessionKey`):
Enter, a digit 1–9, Esc or Ctrl+C sent to the session terminal as a whole chunk of input (`enter`, `choice`, `escape`, `interrupt`). It answers an approval request or interrupts a turn, which Copilot CLI does not report with a hook, so it is the source of the `keyboard` state; a recording stores only the kind of key.
_Avoid_: input (that is the whole content from the keyboard), shortcut

**Agent dialog** (`AgentDialog`, `Session.dialog`, `readAgentDialog`; API `answer-dialog`):
What Copilot CLI asks on a session's screen, read by the daemon from the screen image (ADR-66): an **approval** (run a command, change a file) with Copilot CLI's own options, which the tray panel and Home answer by typing the option's digit, or Esc for "Stop the agent", into the session; or a **question** from the agent (its form), only shown. An answer names the dialog by its id (its text and the wait it belongs to), and the daemon types nothing once the screen shows another one, or the same one asked again. Never sent to agents over MCP.
_Avoid_: popup, prompt (that is the text sent to an agent), permission request (Copilot CLI's internal name)

**Tool permission rule** (`toolPermissions` in `workspace.yaml`, `ToolPermissionRules`, `sessionToolPermissions`):
Patterns of Copilot CLI tools (`shell(git push)`, `write`) a session may use without asking (`allow`) or never (`deny`), for every session or for repos matching `repos`, given to each new session as `--allow-tool` and `--deny-tool` (ADR-66). By hand only.
_Avoid_: permission (without qualification), allowlist

**Always-allowed tool** (`alwaysAllow` in `workspace.yaml`, `AlwaysAllowedTool`, `alwaysAllowable`; in the UI *Always allow*):
One shell command or one MCP tool (`shell(npm test)`, `trackwall(verify_task)`) that every task of one repo runs without asking, remembered by "Always allow" in a task's approval from the pattern Copilot CLI names in its "don't ask again" option, and removed in Settings › Agents (ADR-249). Never a whole kind, a wildcard or a command that writes by path, reaches the network or pushes.
_Avoid_: always-allow rule, trusted command

**Session environment** (`SessionEnvironment`, `Session.environment`, `Mise.sessionEnv`; in the UI *Environment from mise*):
The variables mise sets where a session works (repo root, a task's worktree, or the projects folder), given to Copilot CLI over the user's environment; the session keeps only their names, and `problem` when mise refused its place (ADR-93).
_Avoid_: env file, profile (a session profile is the mise environment below)

**Session profile** (`sessionProfile` in `workspace.yaml`, `SessionProfile`, `SessionEnvironment.profile`, action `set-session-profile`; UI "Session profile" in Settings › Agents):
The name of a mise environment (`MISE_ENV`) that only sessions are read with, e.g. `byok`, so mise adds `mise.byok.toml` to every config of the session's place, for another model provider of Copilot CLI (ADR-136). Runs and services never get it; a running session shows the change. Set in Settings or by hand, never by an MCP tool.
_Avoid_: provider setting, MISE_ENV (that is mise's variable)

**Provider models** (`ProviderModelList`, `ProviderModel`, module `provider-models`, action `provider-models/list`):
The models the model provider of the session profile offers, from its `GET /models`, which the Model fields suggest as the user types; any other id can still be typed (ADR-194). The daemon asks the provider with the profile's key, which never leaves it. Without a session profile there are none.
_Avoid_: model catalog (Copilot CLI's own list of GitHub's models), available models

**Wire API** (`WireApi`, `ProviderModel.wireApi`, Copilot CLI's `COPILOT_PROVIDER_WIRE_API`):
The format Copilot CLI speaks to a custom model provider in, `completions` (Chat Completions) or `responses` (the Responses API). A model of a gateway may answer in only one of them; a session's start sets the one its model answers in, learned by a probe on the model's first use (ADR-200).
_Avoid_: protocol, API type, format (in names; "format" is fine in prose)

**Secret from mise** (`secretNames`, `SessionEnvironment.secrets`):
A variable of the session environment that mise redacts (`redact = true`, an age-encrypted value) or whose name looks like a secret; its value is masked, and the agent's tools do not get it unless it is in the agent secrets (ADR-93).

**Agent secrets** (`agentSecrets` in `workspace.yaml`, `SessionEnvironment.agentSecrets`):
The secrets from mise the agent's shell and local MCP servers get; every other one goes to Copilot CLI's `--secret-env-vars` (ADR-93). By hand only.

**Environment change** (`EnvironmentChange`, `Agents.environmentChange`; in the UI *The environment from mise changed*):
How the session environment mise would give a running session now differs from the one it started with: new, changed and removed names, and the secrets its tools would now get or no longer get; never values (ADR-119).

**Session restart** (`Agents.restart`, `agentsApi.restart`; in the UI *Restart to apply*):
Stopping a running session and starting it again with the same conversation, place and view, so it gets the environment and settings of now; a task's session restarts as Resume does (ADR-119). Unlike Resume, which starts an ended task's session again.

**Session plugin** (`writeCopilotPlugin`):
A directory with `plugin.json` and `hooks.json` that the daemon gives Copilot CLI through `--plugin-dir`, so that hooks report the state of this one session only (ADR-17).
_Avoid_: plugin (without qualification), hook configuration

**Session instructions** (`writeSessionInstructions`, file `trackwall.instructions.md`):
The instruction file in the session directory that the daemon gives Copilot CLI through `COPILOT_CUSTOM_INSTRUCTIONS_DIRS`: the Trackwall version that started the session and where the user sees it, the session's role (the supervisor or a free session in the projects folder, a repo session in the repo root, or a task session in its worktree with the task rules and `report_result` at the end) the workspace knowledge the user approved about its place (ADR-170) and the **MCP instruction** (`MCP_INSTRUCTIONS`, also the MCP server's `instructions`): when to reach for which Trackwall tool and where the documentation is (ADR-46). It changes neither the repo nor `~/.copilot`.
_Avoid_: system prompt (Copilot CLI builds it itself), repository instructions (those are files in the user's repo)

**Hook record** (`CopilotHookRecord`):
One call of a hook from the session plugin: the event, the time it was received and only the payload fields needed for the state and the hook output, and for the rest only their names (without the prompt, tool arguments and results). A line of `hooks.jsonl` and a marker in the recording.
_Avoid_: record (without qualification; that is a log line)

**Hook output** (`CopilotHookOutput`, `hookOutputFor`):
What the daemon answers a session plugin hook with and Copilot CLI acts on (ADR-85): empty, a block of `agentStop` whose reason becomes the next turn's message, or `additionalContext` of `postToolUse` added to the tool's result. It carries the daemon's prompt about what waits for the session.
_Avoid_: hook response, hook result

**Subagent**, **background agent** (`CopilotSubagents`):
An agent Copilot CLI's `task` tool starts for the session's **main agent**, in its own context and conversation; its hooks come to the session plugin under its own `sessionId` and are not the session's turns (ADR-254). A background agent is a subagent started in background mode: the main agent ends its turn and waits for it ("Waiting for background agents"), and Copilot CLI starts the main agent's next turn once it finishes, so the session is still working meanwhile.
_Avoid_: child session, worker

**Window title** (`windowTitle`):
The title an agent CLI sets with the OSC 0 / 2 sequence; in Copilot CLI it is a description of the current work. Shown next to the state, it is never the state.
_Avoid_: intention, intent

**Recording** (session recording, `session.cast`):
A session's output in the asciicast v2 format with markers for hook records, session keys and the exit code, from which the state can be computed again (`replayCopilotRecording`). Without the content of keyboard input.

**Copilot CLI reference** (`CopilotReference`, `test/fixtures/copilot/reference/<platform>.json`):
What the real Copilot CLI of the pinned version showed and sent in the contract tests, per system and anonymised: the hooks with their payloads, the window titles, the input box and the approval dialog. The fake Copilot CLI of the tests replays it, and the contract tests compare a live session with it, or take it anew with `TRACKWALL_RECORD=1` (`startRecorder`, ADR-67). A test fixture, not part of the product.
_Avoid_: recording (that is `session.cast`), snapshot

**Routine** (module `routines`, `Routine`, `RoutineEntry`, `routinesApi`, MCP tool `propose_routine`; "Routines" under the New task form):
A task the user repeats, saved once by an agent at the user's request and run by hand with "Run", each run an ordinary task with the routine's title, repo, model and approvals mode. A file in `.trackwall/routines` of the projects folder; it runs only in the version the user approved ("Approve this version"), so any change waits for approval again (ADR-173).
_Avoid_: recipe, template (that is a task template, which only fills the prompt), playbook, job, automation (a routine does not start by itself)

**Task template** (module `task-templates`, `TaskTemplate`, `TaskTemplateEntry`, `BUILT_IN_TASK_TEMPLATES`, `taskTemplatesApi`; "Start from a template:" and "Save as template" in the New task form):
A prompt the user starts a task from: one click fills the New task form's prompt, and the user fills in its placeholders and starts the task as any other. Built-in ones ship with Trackwall; the user's own lie as files in `.trackwall/task-templates` of the projects folder, and one with a built-in's name takes its place. It only fills text the user reads, so it needs no approval (ADR-251).
_Avoid_: preset, snippet, recipe; and a routine is a whole task that runs as saved

**Placeholder** (`TEMPLATE_PLACEHOLDER`, `placeholdersLeft`):
A part of a task template's prompt for the user to replace before starting: lowercase words in angle brackets, such as `<test name>` (ADR-251).
_Avoid_: variable, parameter, field

**Routine digest** (`RoutineDigest`, an alias of `ContentDigest`):
The SHA-256 of a routine file's bytes: what the user approved, and what an approval or a run names, so a file changed meanwhile is refused. Workspace knowledge entries are approved the same way (`ContentDigest`).
_Avoid_: hash, version number

**Budget**:
A limit on a task's time and number of commits; when it is exceeded the daemon ends the session.

**Summary** (`Task.summary`, MCP tool `report_result`):
The result a task session reports with the `report_result` tool: what it did, what is left, what to check. It goes to the task's `summary` field (with the report time, in `tasks.json`), to the Sessions view and to the main session; a later one replaces the earlier (ADR-39). It also fills the merge request draft (ADR-77). Trackwall merges nothing by itself (ADR-9).

**Check steps** (`TaskSummary.checkSteps`, `report_result` argument `checkSteps`; UI "How to check"):
Optional steps of a summary for checking the change by hand, each with what to do and what the user should see (ADR-169). Only a hint: the user may follow them or not, and nothing waits for them.
_Avoid_: test plan, acceptance (those decide something; check steps decide nothing)

**Stack trace** (`StackTrace`, `create-task` field `stackTrace`, `parseJavaStackTrace`; "Stack trace" on the New task form):
The text of an error with its frames that the user pastes into a new task (ADR-222). The daemon reads its Java frames, finds their files among the repo's tracked files (**frames in this repo**, `repoFrames`) and puts both into the task's prompt with the rule to reproduce the error in a test first.
_Avoid_: log, error (an **error** is a block from a log, ADR-42), stack (a set of services)

**Reproduction test** (`TaskSummary.reproTest`, `ReproTest`, `report_result` argument `reproTest`):
The test a task's agent says it wrote first and that failed the way the task's stack trace shows: its file, name and failure before the fix (ADR-222). The agent's word, shown as such; the reproduction check is Trackwall's own answer about it.
_Avoid_: regression test, proof, repro (in prose)

**Reproduction check** (`ReproductionCheck`, module `reproduction`, `reproductionApi`; "Check it" under the reproduction test in a task's summary):
Trackwall's own run of a task's reproduction test (ADR-227) in a **copy** of the repo beside the task's worktree (`<worktree>.repro`): first on the task's base with only its test files, where it must fail, then with all of the task's changes, where it must pass. `reproduced`, `not_reproduced`, `inconclusive` (it could not tell, such as a test that did not run) or `cancelled`.
_Avoid_: verification (the whole `test` task in the worktree, ADR-64), red-green check (in the UI), proof

**Evidence of a change** (ADR-222; `TaskEvidence`, `taskEvidenceApi`, ADR-276; `MergeRequestEvidence`, `evidenceLines`, "Evidence from Trackwall:" in a merge request's draft, ADR-238):
What a task's result brings to show the change is right beyond the agent's summary, such as its reproduction test, Trackwall's reproduction check, the verification, the rules check and the plan the user approved. The daemon gives it as one **task evidence** (`TaskEvidence`), which the evidence card and the merge request's draft word; each fact says whose word it is (the user's approval, the agent's claim, Trackwall's check, what Trackwall saw), and a check says when the changes moved on after it.
_Avoid_: evidence (alone: that is the file and line of a fact on a repo card), proof

**Evidence card** (`TaskEvidenceCard`, `evidenceRows`, `EvidenceRow`, `EvidenceSource`; UI "Evidence" at the top of a task's "Changes" tab):
The task evidence above the task's diff (ADR-276): one row per fact (plan, reproduction test, verification, rules check, models), its tone (green backs the change, red speaks against it, yellow is open or outdated, none is a gap) and whose word it is.
_Avoid_: evidence panel, proof card, summary (that is the agent's report)

**In review** (`Task.inReview`, the state "Ready for review" of a task, `READY_FOR_REVIEW`, column `review` of a board item):
A task whose agent has handed its work over with `report_result` and got nothing new since: the user's review, "Fix" of a failed pipeline or its proposer's message takes it out of review until the agent reports again, or until its next turn ends without changing the worktree (ADR-258). The task's board item goes to "In review" once every open task on it is in review (ADR-213). One step before the user accepts the work; only the user ends a task or marks its item "Done" (also by closing a task ready to close).
_Avoid_: ready, finished, done (those are the user's), awaiting approval (that is a tool approval)

**Ready to close** (`Task.readyToClose`, `report_result` argument `readyToClose`, `readyToClose`, `READY_TO_CLOSE`; actions `close-task` and `keep-task-open`; "Ready to close", "Close task", "Close all" and "Keep open" in the UI):
A task in review whose agent said with `report_result` that its work is over: complete and committed, no question left, nothing more to do without new instructions (ADR-282). Only the user answers it: **Close** stops the task's session and ends it with its branch kept, as "End task" would, and makes its board item done once no task is left on it; "Keep open" leaves it in review. "Close all" closes every task ready to close, from the top of the Sessions list or Home's "Needs you" (`useCloseAll`, ADR-294). Work the agent gets again takes it back, as it takes the task out of review.
_Avoid_: done, finished, completed (those say the task ended; a task ready to close has not), auto-close (nothing closes by itself)

## Plan

**Workspace knowledge** (module `knowledge`, `knowledgeApi`, MCP tools `list_knowledge` and `propose_knowledge`; "Workspace knowledge" in Plan):
Short facts about the user's repos that agents read at the start of every session there, instead of finding them out again: files in `.trackwall/knowledge` of the projects folder, each counting only in the version the user approved (ADR-170). Agents propose entries; only the user approves them.
_Avoid_: notes, memory, notebook, wiki (the board holds plans and ideas; knowledge holds facts about repos)

**Knowledge entry** (`KnowledgeEntry`, `KnowledgeListEntry`; "entry" in the UI and the tools):
One fact of workspace knowledge: its name, kind, repos (none for the whole workspace), the fact, its evidence and who wrote it. A new or changed entry from an agent is a **knowledge proposal** until the user presses "Approve this version"; the user's own entry is approved as written.
_Avoid_: rule (rules live in each repo's own agent instructions; an exception to one is the kind `exception`)

**Knowledge kind** (`KnowledgeKind`: `how-to`, `relation`, `exception`, `pitfall`; "How to", "Relation", "Exception", "Pitfall" in the UI):
What an entry says: how to build, run or test something; a link between repos the connection graph does not see; where a repo departs from a rule; a trap learned the hard way.

**Board** (module `board`, `Board`, `boardApi`, topic `board.changed`; the "Plan" view in the UI):
Everything the user keeps to do before it becomes a task: business projects, the items they are split into, and ideas. Files in `.trackwall/board` of the projects folder, one per board item (ADR-133). The board records the user's split; nothing starts from it by itself.
_Avoid_: backlog, tracker, kanban (a possible view of the board, not the board)

**Board item** (`BoardItem`, `BoardItemId`, MCP tools `list_items`, `get_item`, `create_item`, `update_item`, `ask_to_close_item`; "item" in the UI and the tools, `trackwall://item/<id>` as a link):
One entry of the board: a project or an item, with a title, a body (the plan and notes, Markdown), a parent, a board column, repos and a link to a ticket. Who wrote it is `createdBy`: the user or an agent with its task.
_Avoid_: card (that is a repo card), ticket, issue (those are in the user's tracker, the item links to them), note

**Close request** (`CloseRequest`, `BoardItem.closeRequest`, MCP tool `ask_to_close_item`, `boardApi.answerCloseRequest`; "Asks to close" on Home, "The agent asks to close this item" in Plan, "Asks to close in Plan" under the asking session's header):
An agent's question whether to close a board item whose work it finished, with its reason (ADR-306). The item stays where it is until the user answers: "Close item" moves it to "Done", "Keep open" takes the question back. The user's own "Done" or "Dropped" answers it too.
_Avoid_: ready to close (that is a task's, ADR-282), close (only the user closes)

**Project** (`BoardItemKind` `project`; "Project" in the UI):
A root of the board for one business project; its items hang under it as a tree. Only the user creates one, and "Archive project" (column `done` or `dropped`) moves it under "Archived".
_Avoid_: repo, workspace

**Idea** (an item with `parent: null`; the "Inbox" in the UI):
An item not filed under a project yet, written down so it is not lost: with Alt+N from any view (`IdeaCapture`), in the inbox, or by an agent outside a task. The inbox is the list of ideas. Sorting an idea (`InboxTriage`, ADR-214) files it in a project, starts a task on it, or drops it: a **dropped idea** (`column: dropped`, "Dropped" in the UI) stays on the board, folded below the open ones, until it is restored or removed.
_Avoid_: draft, note

**Board column** (`BoardColumn`: `ideas`, `ready`, `in_progress`, `review`, `done`, `dropped`; "Column" in the UI, `COLUMN_LABELS`):
How far an item is: "Idea", "Ready", "In progress", "In review", "Done", "Dropped". An agent moves an item only between `ideas` and `ready`; the item's tasks move it to "In progress" and "In review", and back to "Ready" when the last task on an item still in progress is removed (`TaskWorkColumn`, ADR-213), and only the user sets "Done" and "Dropped", by hand, by closing the last task on an item ready to close (ADR-282) or by "Close item" on an agent's close request (ADR-306).
_Avoid_: status (a repo's is `RepoStatus`), state (a session's)

**Task item** (`Task.item`, `TaskProposal.item`):
The board item a task was started for, with "Start task" on the item or by a task proposal that names it; `null` for a task without one. A task session's `create_item` without a parent goes under it.
_Avoid_: parent (that is an item's place in the tree)

## Logs and events

**Record** (`LogRecord`):
One line of process output after parsing: `seq`, time, run (`runId`), stream, level, content (without ANSI, with secrets masked).
_Avoid_: entry, event

**Source** (`LogSource`):
Where a record comes from. A mise task in a repo root (`{ kind: "mise-task", repo, miseTask }`), one in a task's worktree (`task-mise-task`, with the task) or `mise install` in a repo (`mise-install`). A source has the records of all its runs.

**Log** (mise task log, `logs/tail` and the MCP tool `tail`, the "Log" button in the UI):
The records of one source in `seq` order: the latest (up to 2000) in daemon memory, those newer than the last rotation in the JSONL file `logs/<kind>/<repo>/<mise task>.jsonl` in the state directory (the current file and one previous, 10 MB each, ADR-28). Do not confuse with the daemon log (the stderr of the `trackwall-daemon` process).
_Avoid_: console, terminal (that is a task session's PTY)

**Error** (error from logs, `LogError`, MCP tool `get_errors`):
A record at `error` (or `warn`) level or an exception header together with the lines that belong to it (stack trace, `Caused by:`, a Spring or Gradle report), from one source, run and stream. The same error repeated in a source is one error with a count (`count`); `exception` is its cause (ADR-42).
_Avoid_: exception (only one kind of error), problem (that is the repo card and the graph), incident

**Error journal** (`ErrorJournal`, the `error-journal` module, `errorJournalApi`; in the UI *Trackwall errors* in Settings):
Trackwall's own errors on this computer: the daemon's unexpected errors, the UI's and the desktop shell's, in `logs/errors.json` (ADR-94). Each is a **Trackwall error** (`TrackwallError`): source (`daemon`, `shell`, `ui`), area, kind, anonymized message, frames in Trackwall's code, count. Do not confuse with an error from logs (`LogError`), which comes from the output of the user's processes.
_Avoid_: crash log, telemetry, bug report (nothing is sent)

**MCP audit** (`McpAudit`, the `mcp-audit` module, `mcpAuditApi`; in the UI *MCP calls* in Settings › Usage and in a task's panel):
Every MCP tool call the daemon answered, in `logs/mcp-calls.jsonl` (ADR-152). Each is an **MCP call** (`McpCall`): the tool, its effect (`read`, `write`, `destructive`), the **caller** (`McpCaller`: the session with its repo and task as they were at the call; `null` for an agent outside Trackwall), the identifier arguments the tool's contract names (`auditArgs`), the outcome and the duration. Free text an agent sends is never in it. Do not confuse with the daemon log, which also has a line per call.
_Avoid_: access log, history (of a task, that is its handoff and summary), tool log

**Doctor** (`Doctor`, the `doctor` module, `doctorApi`; in the UI *Doctor* in Settings):
The checks of what Trackwall needs on this computer: the projects folder, every key of `workspace.yaml`, git, Copilot CLI and its trusted folders, the network for sessions (proxy and certificates, ADR-166), mise, `gh` and `glab` signed in to the repo hosts (ADR-101). Each is a **doctor check** (`DoctorCheck`) with a state (`ok`, `warn`, `fail`), what was found and what to do. It only reads.
_Avoid_: health check (that is `GET /api/health`), diagnostics, setup wizard

**Get started** (`getStartedPlan`, `GetStartedStep`, the `get-started` Settings category; in the UI *Get started*):
The doctor checks that stand between a new user and a first session, shown as **steps** in the order to do them (ADR-262): the projects folder, Git, Copilot CLI and the network are *needed*, Copilot CLI's trusted folder, git access to the repo hosts and mise *recommended*. With no needed step open it says *Ready*. It adds no checks of its own. Settings lists every step; while setup is under way the Sessions view shows the steps left above its form (`GetStartedCard`, ADR-289).
_Avoid_: onboarding, setup wizard, profile

**Config files** (`ConfigFiles`, the `config-files` module, `configFilesApi`; in the UI *Files* in Settings):
Every file and folder Trackwall reads or writes on this computer, grouped by **place** (`ConfigPlace`: Trackwall's state folder, the projects folder, Copilot CLI's folder). Each is a **config entry** (`ConfigEntry`, what it is for in `CONFIG_ENTRIES`) with a state (`present`, `missing`, `invalid`), and each key of `workspace.yaml` a **workspace key** (`WorkspaceKeyState`) with its value and whether it comes from the file or the default (ADR-108). It only reads.
_Avoid_: settings (the Settings view changes values; this one shows where they live), config dump

**Anonymization** (`anonymize`):
Replacing what names the computer, its user or their repos in a Trackwall error's message (paths, user and computer names, repo names, hosts, addresses, token shapes) with a label such as `<projects>` or `<host>`, before it is saved (ADR-94). Do not confuse with masking, which hides secret values in process output.

**`seq`**:
A global, increasing record number for all sources; every daemon run starts from the moment of its start, so numbers do not repeat. The cursor (`sinceSeq` in the API and in MCP tools) works for one source and for the whole workspace; `dropped` says that some records after the cursor were lost.

**Event** (`DaemonEvent`, `sessions.changed`, `mise.running.changed`, `repos.changed`, `cards.warmup.changed`):
A daemon message on the `/ws` WebSocket (ADR-36) with the whole snapshot of one topic, without a number. The daemon sends them after connection (a snapshot of every topic) and on every change of a snapshot.
_Avoid_: record (that is the log), notification (that is OSC or a hook)

**Topic snapshot** (the event `payload`, `LiveFeed` in the UI; *snapshot*):
The whole state of one event topic, the same value as the response of an HTTP action (`SessionList` from `agents/sessions`, `RunningMiseTask[]` from `mise/running`). Do not confuse with the dashboard snapshot (`HomeModel`), which the UI assembles from several topics and responses.

**Masking**:
Replacing secret values with `***` before a record is written to the buffer, the file and the last state lines. Today secrets are the values of process environment variables with secret names (`GH_TOKEN`, `DB_PASSWORD`…, §4.2).

## 3D scene

**Scene** (`@trackwall/scene`, `HomeScene`):
The dashboard's 3D scene on Pawn. It does not know the daemon API: it gets successive `HomeModel` snapshots and keeps one entity per object.

**Dashboard**:
The "Home" view (`HomeView`), on the view bar once the user shows it there (ADR-294): the daemon state, sessions (especially those waiting for you), repos and the connections between them, in the "Orbit" layout (`orbitLayout`).

**"Needs you" queue** (`NeedsYouPanel`):
The left panel of the dashboard: sessions that are waiting for you or have an error, then task proposals waiting for a decision (ADR-39), tasks ready to close with "Close all" (ADR-282), in a container the repos with unpushed work (ADR-162), then repos that are not clean. Those sessions and repos always have a label on the scene, and with the scene labels `all` every other repo has one too; proposals are not on the scene, and a click opens them in the Sessions view.

**Unpushed work** (`UnpushedWork`, `unpushedWork`, `Vcs.unpushed`; in the UI *only in this container*):
What of a repo is on no remote: commits no remote-tracking branch reaches (on local branches and on the detached HEAD of a worktree), stashes, and changed files in the repo's worktrees, task worktrees included. Read only when the daemon runs in a container, where removing the Docker volume deletes it (ADR-162).
_Avoid_: unsaved work, local work (both also mean changes not yet committed).

**Dashboard snapshot** (`HomeModel`):
What the dashboard shows, computed by the UI from the daemon's responses and given to the scene whole on every change.
_Avoid_: snapshot alone (that is a topic snapshot of events).

**Layer** (`HomeRepo.layer`, `HomeModel.layerCount`):
A repo's level on the dashboard, the same column as in the "Overview" view: the longest path from a repo nobody uses (entries on one side, libraries on the other). A repo without connections has no layer (`null`).

**Repo kind** (`RepoKind`: `entry`, `gateway`, `backend`, `library`):
A repo's role in the graph computed from its layer: entry, gateway, backend, library.
_Avoid_: service (that is a process from the repo configuration). On the dashboard every kind has a different solid.

**Scene style** (`SceneStyle`: `holo`, `orbs`; "Holograms", "Orbs" in Settings):
How the dashboard draws repos and sessions on this computer (ADR-104): holograms with a different solid for every repo kind, or glowing orbs, lighter for a slow graphics card.
_Avoid_: theme (that is the colours of the UI).

**Scene labels** (`SceneLabelMode`: `all`, `needs-you`; "Every repo", "Only what needs you" in Settings):
Which objects on the dashboard have a label: every repo, or only what the "Needs you" queue lists (repos that are not clean, sessions waiting for you or with an error).

**Callout** (`layoutCallouts`, `scene-callout`):
A label on the scene: a plate beside its object, away from the middle of the ring, joined to it by a leader line; callouts that would cover each other are lifted apart.
