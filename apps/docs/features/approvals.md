---
title: Approvals outside the terminal
description: Approve or stop an agent's command from the tray panel or the Home dashboard, and let safe commands through without asking at all.
status: stable
---

# Approvals outside the terminal

Approve or stop an agent's command from the tray panel or the Home dashboard, and let safe commands through without asking at all.

![The tray panel with an agent asking to run the tests: the command, the question and the buttons Yes, Yes and don't ask again, and Stop the agent](/screenshots/tray-panel.png)

## What you get

- Copilot CLI's approval requests in the tray panel and on the Home dashboard, with the command or file the agent asks about.
- One click to answer: the same options Copilot CLI offers in its terminal, or "Stop the agent".
- The agent's questions in the same places, so you know what it asks before you open its session.
- "Always allow" in a task's approval, so a command runs in every task of that repo without asking until you remove it in Settings, and rules for commands you never allow, written once for your repos.
- Agent tasks that run without approvals kept in Copilot CLI's sandbox, so a command cannot touch your other repos or your credentials (on Linux by default, also in a dev container set up for it, on macOS and Windows when you turn it on).

## How it works

When an agent asks for approval, for example to run `mvn test` or to write a file outside its folder, its session shows "Needs you: approval" as before. Trackwall also reads the request from the session's screen and shows it outside the terminal: at the top of the tray panel, and on the [Home dashboard](/features/home) when you select the session. You see what the agent wants to do, the question Copilot CLI asks, and its answers as buttons: "Yes", and "Yes, and don't ask again" for that command or for file changes in this repo.

A click answers in the session's terminal, exactly as if you pressed the key there, and the agent goes on. "Stop the agent" is Esc: the agent ends its turn and waits for you. The terminal keeps working at the same time, so you can still answer there. If you did, or the agent has asked something else meanwhile, or asked the same thing again, the button says the request is no longer there and types nothing.

When the agent asks a question of its own (Copilot CLI's form with "Copilot needs information."), the panel and Home show the question, and "Answer in the session" opens its terminal, since the answer is yours to type.

In an [agent task](/features/tasks), the request may also offer "Always allow `npm test` in this repo's tasks" (or an MCP tool, such as "verify_task from trackwall"). It answers "Yes", and from then on every task of that repo runs that command without asking: the tasks you start next, and the ones already running, which Trackwall answers for you. Trackwall remembers exactly the command Copilot CLI names in its "don't ask again", such as `npm test` or `mvn -q`, so `git status` is not `git push`. It offers this only for one command or one MCP tool at a time, and never for a command that writes, moves or deletes files by path (`cp`, `rm`, `sed`), runs code you give it (`bash`, `node`, `java`, `npx`), opens files with your system (`open`, `explorer`), reaches the network (`curl`, `ssh`) or pushes or configures git, and for git only for commands such as `git status`, `git add` or `git commit`: `git log`, `git diff` and `git grep` take options that write any file or run a program. That is because Copilot CLI checks no paths of a command it is allowed to run. You see and remove what you allowed in "Settings > Agents > Always allowed in tasks"; it is saved as `alwaysAllow` in `workspace.yaml`.

For commands you never want to be asked about, or never want to run, add rules under `toolPermissions` in `~/.trackwall/workspace.yaml` (you edit this file by hand). Every new session gets them as Copilot CLI's own approval rules: an allowed command runs without a question, a denied one is refused, and a denial always wins. Trackwall's own tools that only read, such as `list_repos` or `get_review_comments`, run without a question in every session; the ones that change something, such as `propose_task` or `start_service`, ask. A denial of yours, such as `deny: ["trackwall(search_code)"]`, still refuses one.

```yaml
toolPermissions:
  - allow: ["shell(git status)", "shell(git diff)"]   # every session
  - repos: ["orders-*", "payments"]                   # only these repos
    allow: ["shell(mvn:*)", "shell(./mvnw:*)"]
    deny: ["shell(git push)"]
```

On Linux, an [agent task](/features/tasks) started with "No approvals" runs its commands in Copilot CLI's sandbox, in a container once it is set up for it; on macOS and Windows you turn it on yourself. A [session in a repo's own working copy](/features/sessions) started with "No approvals" follows the same choice, writing only in that repo. Each shell command, and every build or script it starts, runs under your system's own isolation: it can write only in the task's worktree (and the repo's git folder and the system's temporary folder), and it cannot read your other repos or credential folders such as `~/.ssh`. The task can still commit, and `git push` still works, so keep a deny rule for that. The New session form tells you under the options that the task will run in the sandbox, and the task's header says "Sandbox". You choose which tasks run in it in "Settings > Agents > Sandbox": Trackwall's default for this computer, tasks without approvals, every task, or no task. Under the choice it says what the next task you start gets, and when the sandbox cannot run on this computer, why. The choice is saved as `sandbox` in `workspace.yaml`, which you can also edit by hand:

```yaml
sandbox:
  tasks: auto   # tasks without approvals (the default on Linux); all: every task; off: none (the default elsewhere)
```

## Use it

1. Start a [session](/features/sessions) or an [agent task](/features/tasks) and let the agent work.
2. When it asks for approval, click the Trackwall icon in the tray.
3. Read the command and click "Yes", "Yes, and don't ask again", "Always allow … in this repo's tasks" (in a task) or "Stop the agent".

## Good to know

- A pattern is `kind` or `kind(argument)`, the same as Copilot CLI's `--allow-tool`: `shell(git push)` for one command, `shell(mvn:*)` for a command with any arguments, `write` for every file change, `trackwall(get_repo)` for a tool of an MCP server. `copilot help permissions` lists them all.
- A rule with `repos` applies to sessions whose repo name matches one of the patterns (`*` is any text, the case does not matter); a rule without `repos` applies to every session, the [supervisor](/features/supervisor) included.
- The [supervisor](/features/supervisor) runs no shell commands and writes no files, whatever your rules allow, unless you set `supervisor.changesCode: true`.
- Rules apply to sessions started after you save the file. A mistake in `toolPermissions` stops new sessions from starting, with a message that names the problem, so a denial you wrote is never silently dropped.
- "Yes, and don't ask again" is remembered by Copilot CLI for the folder the session runs in. Each agent task has its own folder, so for something every task of a repo may do, use "Always allow" or add a rule instead.
- "Always allow" is not offered in a session in the repo itself, in the [supervisor](/features/supervisor), for a file change, or for a PowerShell command on Windows, where Copilot CLI has no "don't ask again" for it. A build or test command you always allow runs the repo's own scripts, which the task's agent can change in its worktree, so allow those only where you would let the agent run its own changes; a task in the sandbox keeps them inside it.
- After you remove an always-allowed command, running tasks ask about it again at once; a task that started while it was allowed keeps Copilot CLI's permission until you resume or restart it.
- The [conversation view](/features/sessions) shows Copilot CLI's own "Always allow", which Copilot CLI keeps for that conversation; Trackwall offers its own only in a task's terminal.
- When the agent runs several commands at once, Copilot CLI asks about them one after another. The session keeps "Needs you: approval" until you have answered all of them, and the panel shows the next request as soon as the terminal does, never the one you just answered.
- If you move the selection in the terminal to "No, and tell Copilot what to do differently", the buttons disappear until the agent asks again, so a click cannot type into the text you are writing there.
- Answering from outside the terminal is for approvals only. The option "No, and tell Copilot what to do differently" needs text, so it stays in the terminal.
- Trackwall reads requests in the layout of the Copilot CLI version it is tested with, and checks it against the newest Copilot CLI every night; the doctor warns when yours is older. A request it cannot read is still in the terminal and still makes the session "Needs you: approval", it only has no buttons.
- A request taller than the session's terminal, such as the arguments of an MCP tool on a small screen, loses its top in the terminal. Trackwall still shows its buttons, with Copilot CLI's short description ("Use MCP tool: …") as the heading and only the part of the request the terminal shows. A newer Copilot CLI (from 1.0.112) scrolls such a request inside its box instead and, in a very short terminal, shows only the option that is selected: Trackwall then offers that option, usually "Yes", and the beginning of the request; for the rest, open the terminal.
- Agents connected to the [MCP server](/features/mcp) never see these requests and cannot answer them.
- The sandbox needs your system's isolation: built into macOS and Windows, and the `bubblewrap` package on Linux (with `slirp4netns`, `iproute2` and `iptables`). Where it cannot run, or cannot make its namespaces, Trackwall refuses to start a task that should run in it and says why; the [doctor](/features/doctor) shows the same. Choose "No task" in "Settings > Agents > Sandbox" to start such tasks without it.
- In a container the sandbox is off until the container can run it: Docker does not let it start by default, and the container already keeps the agent away from your computer, though not from your other repos and sign-ins in it. The [dev container guide](/guide/dev-container#copilot-cli-s-sandbox) gives the container the sandbox; Trackwall then puts tasks without approvals in it by itself, and until then the [doctor](/features/doctor) warns.
- On macOS it is off unless you choose otherwise in "Settings > Agents > Sandbox". Git in the sandbox cannot read your `~/.gitconfig`, so add that file to `readonlyPaths` in the `sandbox` settings of Copilot CLI's `settings.json` first, or the task cannot commit. Before the task starts, Copilot CLI may ask whether to install its certificate authority, which it uses to give git and `gh` your sign-in without showing it to the command. The task then waits for you, with a notification, and its buttons offer only "Continue without installing" (Stop answers the same): installing adds a certificate to your login Keychain and asks for your password, so you choose it yourself in the task's terminal, or later with `/sandbox ca create` and `/sandbox ca trust` in a Copilot CLI session. Most tools work without it, and Copilot CLI remembers your answer.
- On Windows it is off unless you choose otherwise in "Settings > Agents > Sandbox", and it needs a Windows version with BaseContainer. On an older one Copilot CLI refuses every command of the task and says so.
- A task keeps the sandbox it started with for every resume; a change of the sandbox setting applies to tasks you start after it.
- On Linux a command in the sandbox cannot reach a service on your computer's `localhost`, such as one you started from Trackwall. On macOS it can.
- Files the agent changes with Copilot CLI's own edit tool, not through a command, are kept in the worktree by Copilot CLI's checks rather than by the system, which is why Copilot CLI still asks before a path it sees outside the worktree.
- What Trackwall itself runs for the task, such as Verify, a repo task or a service, runs outside the sandbox, on files the agent may have changed. Without approvals the agent can start those itself through Trackwall's tools, so the sandbox keeps a command's accidents in the worktree, not an agent set on getting out. So do the MCP and language servers Copilot CLI starts, unless your own Copilot CLI settings put them in the sandbox.
- The repo's `.git` folder stays writable from the sandbox, since the task's commits need it, and with it the repo's git hooks and git config. A misled agent could put a command there that runs outside the sandbox at the next git command in that repo. Trackwall checks those settings before each of its own git commands while such a task exists, and stops running git in the repo when they change, with an error that names what changed and the tasks that guard the repo, until you undo the change or, for a hook or `.git/info/attributes`, accept it in the yellow "Git paused" notice above the session of any task of that repo or at the top of the repo's page in Repos, which names the tasks that paused it and needs no ending of anything; it also runs no git hooks itself in that repo meanwhile, so a sync or a new task there skips your hooks until the task ends. Your own git commands it cannot check. To close it for them too, add the repo's `.git/hooks` and `.git/config` to `readonlyPaths` in the `sandbox` settings of Copilot CLI's `settings.json`; commits still work then. The same setting keeps a package install in a task from tripping the check: lefthook and simple-git-hooks write their hooks into `.git/hooks`, which every worktree of the repo shares, and with the setting their install skips that step while the install itself succeeds.
- Your own `sandbox` settings in Copilot CLI's `settings.json`, such as extra folders, apply to these tasks too.
