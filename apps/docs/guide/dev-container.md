---
title: Run in a dev container
description: Run Trackwall next to your repos in a Linux dev container and use it from the browser or the desktop app on your computer.
---

# Run in a dev container

Run Trackwall next to your repos in a Linux dev container and use it from the browser or the desktop app on your computer.

Where security software checks every program that starts and every file it opens, git and builds can be slow on Windows. Inside a Linux container whose files live in a Docker volume, the same work is much faster. Trackwall can run there too: everything that touches your repos (git, mise tasks, services, Copilot CLI sessions and the MCP server) runs in the container, and you use Trackwall from the browser or the desktop app on your computer through a forwarded port.

This page uses VS Code's Dev Containers extension. Another container works too, but Trackwall listens only on 127.0.0.1 inside it, so Docker's published ports (`docker run -p`, Docker Compose's `ports:`) reach it only through the Feature's relay: see [Publish the ports instead of forwarding them](#publish-the-ports-instead-of-forwarding-them). Either way the port on your computer must be the same as in the container.

## What you need

- Docker (Docker Desktop on Windows or macOS) and VS Code with the Dev Containers extension.
- Repos cloned into a Docker volume, not a folder of your computer mounted into the container: a mounted folder is as slow as before, and the [doctor](/features/doctor) warns about it.
- A Linux image with git and curl, on x86_64 or arm64. Debian or Ubuntu is the simplest; Alpine is not supported.

## Set up the container

A `.devcontainer/devcontainer.json` that keeps the repos, Trackwall's state, the Copilot CLI sign-in and your mise config (with the age key) in volumes, so they survive a rebuild of the container:

```json
{
  "name": "workspace",
  "image": "mcr.microsoft.com/devcontainers/base:debian",
  "workspaceMount": "source=workspace-repos,target=/workspaces,type=volume",
  "workspaceFolder": "/workspaces",
  "mounts": [
    "source=workspace-trackwall,target=/home/vscode/.trackwall,type=volume",
    "source=workspace-copilot,target=/home/vscode/.copilot,type=volume",
    "source=workspace-mise,target=/home/vscode/.config/mise,type=volume"
  ],
  "features": {
    "https://github.com/jakubprill/trackwall/releases/download/v<version>/devcontainer-feature-trackwall.tgz": {}
  },
  "forwardPorts": [7700, 7701],
  "portsAttributes": {
    "7700": { "label": "Trackwall", "requireLocalPort": true, "onAutoForward": "silent" },
    "7701": { "label": "Trackwall services", "requireLocalPort": true, "onAutoForward": "silent" }
  },
  "containerEnv": {
    "NO_PROXY": "127.0.0.1,localhost,host.docker.internal",
    "TRACKWALL_HOME": "/home/vscode/.trackwall",
    "TRACKWALL_DEVCONTAINER_HOST_FOLDER": "${localWorkspaceFolder}"
  },
  "postCreateCommand": "sudo chown -R vscode:vscode /workspaces /home/vscode/.trackwall /home/vscode/.copilot /home/vscode/.config/mise",
  "shutdownAction": "none"
}
```

- `features` adds Trackwall to your own image: replace `<version>` with the version of the desktop app you use, for example `0.6.0`. It installs Trackwall of that version, checked against the checksum the release wrote into it, and starts it every time the container starts. The address with its version is what you trust: it is Trackwall's own release on GitHub.
- A new volume belongs to `root`, so `postCreateCommand` hands the folders to the container's user.
- The Feature also runs the container with an init process, which cleans up the processes a stopped session leaves behind; without it Trackwall can report that a stopped session's processes are still running. Dev Containers applies it when it creates the container, so a container you start another way, for example with `docker run` or Docker Compose, needs `--init` (`init: true` in Compose) for the same reason.
- `TRACKWALL_HOME` tells the desktop app where Trackwall keeps its state in the container.
- `requireLocalPort` keeps the forwarded port at 7700 on your computer. Keep VS Code's `remote.localPortHost` at its default, `localhost`: with `allInterfaces` other computers on your network reach the forwarded port. Trackwall accepts a page only from `127.0.0.1:<port>` or `localhost:<port>` with the port it listens on, so a forward to another number does not load.
- Port 7701 is Trackwall's service proxy: "Open" on a ready [service](/features/services) shows it in your browser at `http://<repo>.localhost:7701/`, so you need not forward each service's port. Trackwall opens the proxy on the port after its own, so with the Feature's `port` option set to 7800, forward 7801 instead. Without the forward, "Open" leads nowhere.
- `TRACKWALL_DEVCONTAINER_HOST_FOLDER` tells Trackwall which folder on your computer the container was opened from, so "Open in VS Code" opens the same kind of window as opening that folder in a container yourself, with the extensions and settings of this `devcontainer.json`. Without it, VS Code attaches to the running container without them. Use it when you open the container from a folder on Windows or macOS; from a folder inside WSL it may not open.
- `shutdownAction` keeps the container running when you close its last VS Code window. Trackwall and its sessions live in the container, and by default VS Code stops the container with its last window, which stops every running session; "Open in VS Code" in Trackwall can replace or close that window too. The container then runs until you stop it in Docker or Rancher Desktop (`docker stop <container name>`), and its sessions keep working while no window is open. VS Code forwards port 7700 only while one of its windows is open on the container, so Trackwall's page and the desktop app reach it again when you open one; a session waiting for your approval waits until then. With [published ports](#publish-the-ports-instead-of-forwarding-them) they reach it without a window.
- Behind a proxy, set `HTTPS_PROXY` and `HTTP_PROXY` in `containerEnv` too, and keep `NO_PROXY` as above. A proxy that replaces certificates also needs its certificate in the image, and `NODE_EXTRA_CA_CERTS` pointing at it in `containerEnv`, because Copilot CLI does not read the system's certificates; the [doctor](/features/doctor) names the file when the image already has it.
- The container's clock runs in UTC, so the times in logs, in builds and of new commits are in UTC rather than your time zone. Add your time zone to `containerEnv`, for example `"TZ": "Europe/Berlin"`, and rebuild the container. The time zone names come from the `tzdata` package, which the Dev Containers base images have; in an image of your own, install it if `date` in the container still says UTC.

## Start Trackwall

Rebuild the container ("Dev Containers: Rebuild Container" in VS Code). From then on Trackwall starts with the container, on port 7700, and starts again by itself if it crashes. From 0.5.17 it starts also when the container starts without VS Code, for example after `docker restart` or from Docker or Rancher Desktop; with 0.5.16 and older, run `trackwall-container start` in the container then. Trackwall then starts before VS Code connects, so keep its settings, such as `TRACKWALL_HOME` and a proxy, in `containerEnv`, not `remoteEnv`. A Docker Compose dev container started with `docker compose up` instead of VS Code does not start Trackwall by itself. Then, in a terminal of the container:

1. Install [mise](https://mise.jdx.dev/getting-started.html) as its guide describes, then Copilot CLI with it, at the version Trackwall is tested with: `mise use -g node@22 npm:@github/copilot@1.0.115`. Trackwall finds tools installed with mise without further setup.
2. Point Trackwall at the repos: in Settings › Workspace choose `/workspaces`, or run `echo "projectsDir: /workspaces" > ~/.trackwall/workspace.yaml` before the first start.
3. Print the address: `trackwall-container address`, and open it in the browser on your computer within a minute. The address carries a one-time code instead of Trackwall's token, so the copy your browser's history keeps opens nothing later; print a new one for another browser or after the minute.
4. Sign in to Copilot CLI once: run `copilot login --device-code`, open the address it prints in the browser on your computer and enter the code it shows. Without `--device-code` the browser tries to send you back to an address inside the container, which it cannot reach. The sign-in stays in the `workspace-copilot` volume.

Copilot CLI's version is pinned because the container gets whatever version its mise config or image names, and a version other than the tested one makes the doctor warn. When you update Trackwall (the Feature's `<version>`), the doctor's "Copilot CLI" line names the version the new Trackwall is tested with: run `mise use -g npm:@github/copilot@<that version>` in the container. The version stays in your mise config in the `workspace-mise` volume, so after a rebuild `mise install` in the container brings back the same one. An image of your own that installs Copilot CLI itself, for example with `npm i -g @github/copilot@<version>` in its Dockerfile, pins the version there: change it with every Trackwall update (an `ARG` in the Dockerfile keeps it in one line) and rebuild the container. `mise use` there would only add a second copy beside the image's, and an update made inside the container is lost at the next rebuild. The doctor's "Copilot CLI" line names the program that runs, and its fix says which of the two ways applies.

The browser keeps the token for that address, so a bookmark of `http://127.0.0.1:7700` and a new tab open Trackwall without it. The token changes every time Trackwall starts: after a restart, open or reload the page, and it asks for the address; print a new one as in step 3 and paste it there. Trackwall's output goes to `~/.trackwall/logs/daemon.log` in the container; look there when it does not answer. It stops when the container stops, or when you stop it from the app; with `shutdownAction` set as above, closing VS Code does not stop the container.

`trackwall-container start` is safe to run at any time: it starts Trackwall only when it does not run, and prints one line of JSON, for example `{"ok":true,"version":"0.6.0","status":"running","port":7700,"daemon":{"version":"0.6.0","pid":812}}`. `starting` means Trackwall is still coming up; an error says what failed. After crashing ten times in a row within a minute of each start, Trackwall is not started again until you run the command. A Trackwall you started some other way in the container keeps running, but nothing starts it again after a crash; the log says so.

The Feature's `port` option changes the port, for example `{ "port": "7701" }` in place of `{}`; forward the same number. Releases up to 0.5.13 have no Feature; use a newer one.

## Bring your skills and plugins

Copilot CLI in the container sees only what is in the container: the skills and plugins on your computer are not there. Sessions start fine without them, so it is easy to miss.

- Plugins and skills in `~/.copilot` stay in the `workspace-copilot` volume. Install the plugins once in a terminal of the container, with `copilot plugin marketplace add` and `copilot plugin install` as on your computer.
- Skills you keep in `~/.agents/skills` or `~/.claude/skills` need volumes of their own, or a rebuild of the container loses them. Add them to `mounts`, and their folders to the `chown` of `postCreateCommand`:

  ```json
  "source=workspace-agents,target=/home/vscode/.agents,type=volume",
  "source=workspace-claude,target=/home/vscode/.claude,type=volume"
  ```

- Then install the skills inside the container (for example `npx skills add <source> -g`), or copy their folders in. A skill folder copied from Windows may have Windows line endings in its scripts; installing it again in the container avoids that.
- To check, run `/skills` in a session: it lists the skills Copilot CLI found. Skills a repo keeps in its own folders come with the repo and need nothing.

## Use the desktop app

The desktop app can use Trackwall in the container instead of running its own, so you keep the tray, system notifications when a session needs you, several windows, `trackwall://` links and [Start at sign-in](/features/start-at-sign-in).

1. Install the desktop app on your computer, the same version as Trackwall in the container (see [Install](/guide/install)).
2. Print the address of Trackwall in the container, as in step 3 above.
3. Within a minute, in the app, open Settings › App › Daemon in a container, paste the address and click "Connect". When the app's own Trackwall did not start, the same field is on the screen it shows instead.

Or let the app start the container and connect by itself, see [Start the container from the app](#start-the-container-from-the-app).

The app restarts, stops its own Trackwall with its sessions, and from then on connects to the one in the container. It neither starts nor stops that one: quitting the app leaves it running. Trackwall in the container gets a new token every time it starts. When you have saved the dev container as in [Start the container from the app](#start-the-container-from-the-app), the app reads the new token from the container by itself and reconnects within a few seconds. Otherwise it says the token was not accepted and shows the field again; print a new address and paste it. The tray menu's "Quit" leaves it running too. "Use this app's own daemon" in the same place goes back.

In the app, links and "Open in VS Code" open on your computer as they do from the browser. "Show in Explorer" comes back once the app knows where your computer sees the repos: in Settings › App › Daemon in a container, set "Projects folder on this computer" to the volume's folder, for example `\\wsl.localhost\rancher-desktop\var\lib\docker\volumes\workspace-repos\_data` with Rancher Desktop. To find it, run `wsl -l -v` for the name of the distribution and `docker volume inspect workspace-repos` for the folder of the volume (`Mountpoint`), and check that Explorer opens it. Files you save there from Windows can end up owned by `root` inside the container, so git in the container may not be able to change them; browse there, and edit inside the container. This works on Windows and macOS. The folder picker and dropping a folder on the window are not there, since paths on your computer mean nothing inside the container; a file dropped on a terminal is copied into the container instead, and the terminal gets the copy's path. The app and Trackwall in the container must be the same version: after the app updates itself, update the container too (see the last points below).

### Start the container from the app

The app can do what you would otherwise do by hand: open the dev container, wait for Trackwall in it and connect with its current token. It also does that after Trackwall in the container restarted with a new token.

1. Set up the container with the Trackwall Feature and `TRACKWALL_HOME`, as in [Set up the container](#set-up-the-container): the Feature starts Trackwall with the container, and `TRACKWALL_HOME` tells the app where its state is.
2. Rebuild the container once ("Dev Containers: Rebuild Container" in VS Code).
3. In the app, open Settings › App › Daemon in a container. Under the dev container, enter the folder on your computer that holds `.devcontainer` (the folder you open in a container yourself) and the folder VS Code opens inside it, `/workspaces` in the example, and click "Save". While the app is connected to Trackwall in a container that sets `TRACKWALL_DEVCONTAINER_HOST_FOLDER`, the first field is already filled in.
4. Click "Start the dev container and connect".

Docker Desktop or Rancher Desktop has to be running. If the container already runs with Trackwall in it, the app connects right away, and starts Trackwall there first when it is not running; if Trackwall there is another version than the app, it says so at once and offers "Update Trackwall in the container", which installs the app's version there with `trackwall-container update` (see the last points below) and connects once it answers, after a few minutes. If the new version does not start, Trackwall in the container goes back to the one it had and the app says so. "Cancel" stops the app's wait, not the update in the container. Otherwise it opens VS Code on the dev container, as your own shortcut or "Reopen in Container" does; VS Code may ask once whether to open it. The first start builds the container and can take several minutes. Once Trackwall in the container answers on the forwarded port, the app restarts and connects. Keep the VS Code window open: it forwards the port, unless Docker [publishes the ports](#publish-the-ports-instead-of-forwarding-them). When Trackwall in the container restarts later with a new token, for example after Docker Desktop or the computer restarted or the container was rebuilt, the app reads the new token from the container by itself and reconnects: the views reload, and nothing has to be pasted. When the container is not running, it shows the button again on the screen it shows when it cannot connect.

While it waits, **Cancel** stops the start, for example when VS Code shows an error in its own window; the app shows "Starting…" and Cancel also after the window reloads or in another window. If a container for the folder runs under the same path written with other upper- and lower-case letters (`c:\Users\...` instead of `C:\Users\...`, as the `devcontainer` command line may write it), VS Code does not reuse it and, when the configuration names the container in `runArgs`, cannot create its own: after a minute the app says so and names the `docker rm -f` command that removes it.

The app finds the container by the folder you entered and reads Trackwall's address and token from it with `docker`; nothing is sent anywhere else. A dev container opened from a folder inside WSL instead of Windows is not supported yet.

## Publish the ports instead of forwarding them

VS Code's port forwarding starts a program for every new connection. Where security software checks every program that starts, that can take seconds each time, and the app loses Trackwall in the container or keeps reconnecting. The forward also works only while a VS Code window is open on the container. Docker can publish the ports instead. Every connection is then as fast as a local one, and the app reaches Trackwall with or without VS Code, also after `docker restart`.

Trackwall listens only on 127.0.0.1 inside the container, which Docker cannot publish, so the Feature's `publish` option starts a small relay with the container. The relay passes connections from the container's own address on to Trackwall. In `devcontainer.json`, turn the option on, publish the two ports on your computer's 127.0.0.1, and remove `forwardPorts` and `portsAttributes`:

```json
{
  "features": {
    "https://github.com/jakubprill/trackwall/releases/download/v<version>/devcontainer-feature-trackwall.tgz": { "publish": true }
  },
  "runArgs": ["-p", "127.0.0.1:7700:7700", "-p", "127.0.0.1:7701:7701"]
}
```

Keep the rest of the example as it is, and rebuild the container. In Docker Compose, the same ports go under the service's `ports:` as `"127.0.0.1:7700:7700"` and `"127.0.0.1:7701:7701"`.

Other containers on the same Docker network can reach the relay too. Trackwall still asks every request for its token and checks where it comes from, as it does for programs on your computer, but [services](/features/services) opened through port 7701 need no token. To keep other containers out, give the container a network of its own, for example `"--network", "trackwall-net"` in `runArgs` after `docker network create trackwall-net`.

- The port on your computer must be the same as the port in the container: the app and the browser find Trackwall by the port it listens on. With the Feature's `port` option set to 7800, publish `127.0.0.1:7800:7800` and `127.0.0.1:7801:7801`.
- Write `127.0.0.1:` before each port. Without it Docker publishes the port to every network of your computer, and other computers can reach it.
- Choose `publish` or `forwardPorts`, not both: both want port 7700 on your computer.

When the published port does not answer, check in a terminal on your computer that Docker published it: `docker port <container name>` should list `7700/tcp -> 127.0.0.1:7700`. If it does not, the container was created before `runArgs` changed: rebuild it. In the container, `grep relay ~/.trackwall/logs/daemon.log` shows where the relay listens or why it could not start. If it says nothing, check that the Feature has `"publish": true` and rebuild. The relay listens on the networks the container had when it started: after `docker network connect`, restart the container.

## MCP servers on your computer

Copilot CLI in the container reaches an MCP server that runs on your computer at `host.docker.internal` instead of `localhost`, for example `http://host.docker.internal:3000/mcp` in `~/.copilot/mcp-config.json` in the container. Keep `host.docker.internal` in `NO_PROXY`, or a proxy gets the request first. Docker Desktop provides that name; with Docker Engine on Linux, add `"runArgs": ["--add-host=host.docker.internal:host-gateway"]` to `devcontainer.json`.

Tokens for such servers come in through [Environment from mise](/features/mise-environment) like on your computer. Follow that page's steps in the container to create the age key: it lands in `~/.config/mise`, which the `workspace-mise` volume keeps across rebuilds.

## Git and SSH

Trackwall in the container runs git itself: the sync, a task's "Push", cloning and the [doctor](/features/doctor). It does not get the SSH keys or git sign-in of your computer, also not while VS Code is open: what VS Code forwards reaches only its own terminals. So give the container a sign-in of its own, which you can revoke on its own, instead of copying your computer's key into it. The doctor's "Git access to repo hosts" line says whether git reaches each host and, if not, why.

Agents in the container run as the same user, so they can use whatever sign-in git has there, unless a task runs in [Copilot CLI's sandbox](#copilot-cli-s-sandbox), which hides it from the task's commands. Give it only the rights git needs and an end date.

**HTTPS with a token** (recommended). Keep the sign-in of your repo host's CLI in a volume, so it survives a rebuild: add `source=workspace-glab,target=/home/vscode/.config/glab-cli,type=volume` to `mounts` and `/home/vscode/.config/glab-cli` to the `chown` of `postCreateCommand` (for GitHub, `workspace-gh` at `/home/vscode/.config/gh`). The image needs `glab` or `gh`. The CLI keeps the token as plain text in that volume, readable by anything in the container.

1. On your repo host, create a personal access token with an end date and the fewest scopes the CLI accepts: on GitLab `glab auth login` asks for `api` and `write_repository`; on GitHub, a fine-grained token for only the repos you work on, with "Contents: Read and write" and "Pull requests: Read". `write_repository` can push to every repo your account can push to, so keep your important branches protected on the repo host.
2. In Trackwall, open "Shell" next to the projects folder in "Repos" and run `glab auth login --hostname gitlab.example.com` with your host, paste the token, choose HTTPS for git, and let it set up git to use the sign-in. On GitHub, run `gh auth login --hostname github.com`, then `gh auth setup-git`.
3. Repos cloned over SSH use the token too after `git config --global url."https://gitlab.example.com/".insteadOf "git@gitlab.example.com:"` and the same with `"ssh://git@gitlab.example.com/"`.

After a rebuild the token is still in the volume, but git's own settings are not: run `glab auth login` (or `gh auth setup-git`) and step 3 again.

**An SSH key of the container.** Keep `~/.ssh` in a volume (`source=workspace-ssh,target=/home/vscode/.ssh,type=volume`, and `/home/vscode/.ssh` in the `chown`, followed by `chmod 700 /home/vscode/.ssh`). In the projects folder's Shell, run `ssh-keygen -t ed25519 -C "trackwall container" -f ~/.ssh/id_ed25519`, and add `~/.ssh/id_ed25519.pub` to your account on the repo host; GitLab lets you give it an end date, GitHub does not, so on GitHub prefer the token. Trackwall cannot type a passphrase, so leave it empty: the key is then as safe as the container, which is why it should be a key only the container has. Then connect once with `ssh -T git@gitlab.example.com` and accept the host key after comparing its fingerprint with the one your repo host publishes; git in Trackwall never accepts an unknown host key by itself.

Do not copy your computer's private key into the container, and do not keep the token or key in a repo or in the [backups](#back-up-the-repos) of the repos: if one leaks, revoke it on the repo host and make a new one.

## Copilot CLI's sandbox

A task without approvals runs every command without asking, and its prompt may come from an agent that read something untrusted. On its own, such a task in the container can read all your repos in the volume, the git sign-in, Copilot CLI's sign-in and Trackwall's own token. In Copilot CLI's sandbox, its commands see only the task's worktree: no other repos and none of those files.

Docker does not let the sandbox start by default, so Trackwall leaves it off in a container, and the [doctor](/features/doctor) says so. To turn it on:

1. Download [sandbox-seccomp.json](/dev-container/sandbox-seccomp.json) into the `.devcontainer` folder, next to `devcontainer.json`. It is Docker's own default seccomp profile, with one rule added that lets the sandbox make its namespaces. Download it again when you update Trackwall, so it keeps up with Docker's profile.
2. In `devcontainer.json`, add the Feature's `sandbox` option and the `runArgs` below, and remove `postCreateCommand`:

   ```jsonc
   "features": {
     "https://github.com/jakubprill/trackwall/releases/download/v<version>/devcontainer-feature-trackwall.tgz": { "sandbox": true }
   },
   "runArgs": [
     "--security-opt", "seccomp=${localWorkspaceFolder}/.devcontainer/sandbox-seccomp.json",
     "--security-opt", "systempaths=unconfined",
     "--security-opt", "no-new-privileges",
     "--device", "/dev/net/tun"
   ]
   ```

3. On a Mac with Colima, or any Docker whose virtual machine uses AppArmor, Docker's own AppArmor profile also stops the sandbox. Download [trackwall-sandbox.apparmor.txt](/dev-container/trackwall-sandbox.apparmor.txt), which is that profile plus the namespaces and mounts the sandbox needs, and install it in the virtual machine once. It stays there until you delete the virtual machine (`colima delete`):

   ```sh
   colima ssh -- sudo tee /etc/apparmor.d/trackwall-sandbox < trackwall-sandbox.apparmor.txt > /dev/null
   colima ssh -- sudo apparmor_parser -r /etc/apparmor.d/trackwall-sandbox
   ```

   Then add `"--security-opt", "apparmor=trackwall-sandbox"` to `runArgs`. Rancher Desktop on Windows needs none of this, since its virtual machine has no AppArmor.
4. Rebuild the container.

From then on Trackwall sees that the sandbox can run and puts tasks without approvals in it, as on a Linux computer: the New session form says so under the options. `sandbox.tasks` in `workspace.yaml` still chooses otherwise, as described in [Approvals](/features/approvals).

The sandbox hides most of the file system from a task's commands, also folders where tools you installed live:

- On an image built from the official `node` images, or any image that installs tools with `npm i -g`, npm keeps its global packages in `/usr/local/lib/node_modules`, with only links to them in `/usr/local/bin`. The sandbox shows `/usr/local/bin` but hides `/usr/local/lib`, so in a sandboxed task `npm`, `npx`, `corepack` and `pnpm` say "command not found", while `node` itself works.
- Tools installed with mise live in `~/.local/share/mise` (with its shims) and its cache in `~/.cache/mise`, both in your home folder, which the sandbox hides. A sandboxed `mise x` then downloads and installs the tool again on every command, into a throwaway home, and `mise` warns that it cannot fetch its release list.

Let the sandbox read those folders, but not write them, in Copilot CLI's `settings.json` in the container (`~/.copilot/settings.json`, in the `workspace-copilot` volume, so it survives a rebuild). Keep the rest of the file, use your home folder in the container (`/home/vscode` in the example above), and leave out what your image does not have:

```json
{
  "sandbox": {
    "userPolicy": {
      "filesystem": {
        "readonlyPaths": ["/usr/local/lib", "/home/vscode/.local/share/mise", "/home/vscode/.cache/mise"]
      }
    }
  }
}
```

The folders stay read-only in the sandbox, so a new tool is installed outside it, and the other repos and the sign-ins stay hidden. `~/.config/mise`, which may hold the key to mise's encrypted secrets, stays hidden too; do not add it.

What each part does, and what it costs:

- The `sandbox` option installs bubblewrap, slirp4netns, iproute2 and iptables with the image's package manager (`apt-get`, `apk` or `dnf`). With another one, install them in your image yourself. It also makes `~/.trackwall`, `~/.copilot`, `~/.config/mise` and `/workspaces` yours in the image, so new volumes there are yours too and need no `sudo chown`. A volume of your own elsewhere, such as one for your skills, needs its folder made yours in your image (`RUN mkdir -p ... && chown vscode:vscode ...`).
- `systempaths=unconfined` lets the sandbox mount its own `/proc`, which Docker otherwise partly hides. It also leaves `/proc/sys` writable, and a process that is root in the container could use that to run a program as root on Docker's virtual machine, outside the container. That machine sees your Windows drives under Rancher Desktop, or your Mac's home folder under Colima.
- `--device /dev/net/tun` gives the sandbox its own network: slirp4netns needs that device, and Docker leaves it out of a container. Without it every command of a sandboxed task fails, and the doctor says the device is not there.
- `no-new-privileges` closes that: nothing in the container can become root, so `sudo` no longer works there. Install the tools you need in the image instead. Trackwall checks this. If Trackwall runs as root or `no-new-privileges` is missing, it keeps the sandbox off and the doctor says why.
- Together, the profile and `systempaths=unconfined` let programs in the container make namespaces of their own. These reach only what the program's user can, but they expose more of the kernel to a bug. Leave all three out if you prefer to rely on the container alone.
- Keep `TRACKWALL_HOME` in your home folder, as above. The sandbox lets commands read the system's temporary folder, so Trackwall's state there would be readable.
- Git in the container has no name and email of its own until you set them, and a task's commit then fails. Set them once in a terminal of the container, `git config --global user.name "Your Name"` and `git config --global user.email you@example.com`; after a rebuild, set them again.
- The sandbox covers the agent's own commands. A build, the tests or a service that Trackwall runs for the task, such as Verify, still runs outside it, on files the agent may have changed.
- The AppArmor profile keeps Docker's own limits, including no writes to `/proc/sys`, so on Colima root in the container cannot use it even without `no-new-privileges`. Do not use `apparmor=unconfined` instead: it drops those limits, and on Ubuntu's virtual machine the sandbox still cannot set up its network.
- Check that the doctor shows the sandbox as on after the rebuild. If it says that bubblewrap cannot make its namespaces, it names what refused them.

## Back up the repos

Commits you have not pushed, stashes and task worktrees live only in the `workspace-repos` volume. Removing the volume, resetting Docker or a broken virtual disk deletes them.

### Back up your work from Trackwall

Trackwall puts everything only this container has into one small file while your sessions keep running: in Settings › Workspace › Container work backup, click "Back up now", then "Download backup" to keep the file on your computer. [Container work backup](/features/work-backup) says what goes in and how to get your work back from it.

### Copy the whole volume

To keep everything, files git ignores and builds included, for example before you move to another computer, copy the volume into one file on your computer:

1. Stop the container, so that neither Trackwall nor git changes the repos while they are copied: `docker stop <container name>`, or stop it in Docker or Rancher Desktop.
2. On your computer, not in the container, in the folder where the file should go, run:

   ```sh
   docker run --rm -v workspace-repos:/repos:ro -v "${PWD}:/backup" debian:stable-slim tar czf /backup/workspace-repos.tar.gz -C /repos .
   ```

3. Start the container again.

The command works the same in PowerShell, in a terminal of macOS and in WSL, but not in Git Bash, which rewrites the paths `/repos` and `/backup`. The volume is mounted read-only, so the backup cannot change your repos. The file holds everything in your repos, including files git ignores, such as a local `.env`, so keep it where you would keep the repos themselves.

To put the backup into a volume, with the container stopped, run:

```sh
docker run --rm -v workspace-repos:/repos -v "${PWD}:/backup" debian:stable-slim tar xzf /backup/workspace-repos.tar.gz -C /repos
```

It creates the volume when it does not exist. Into a volume that already has repos, it writes over every file with the same name, so restore into a new, empty volume unless that is what you want.

Trackwall's state (`workspace-trackwall`) and the Copilot CLI sign-in (`workspace-copilot`) are backed up the same way: replace both `workspace-repos` in the command, the volume's name and the file's name, so that each backup gets its own file.

## Good to know

- In the browser alone there is no tray and no [Start at sign-in](/features/start-at-sign-in); for those, [use the desktop app](#use-the-desktop-app). The tab shows how many agents wait for you in its title and can show [notifications in the browser](/features/browser-notifications).
- Links open in a new tab of your browser; when the browser blocks the new tab, allow pop-ups for the page.
- "Open in VS Code" opens the repo, task worktree or file in VS Code on your computer, inside the running container through the Dev Containers extension: with the extensions and settings of your `devcontainer.json` when it sets `TRACKWALL_DEVCONTAINER_HOST_FOLDER` (see [Set up the container](#set-up-the-container)), attached to the container otherwise. It reuses the running container of that folder; if none is running, VS Code starts or builds it as when you open the folder yourself. The browser asks once whether to open VS Code. "Show in the file manager" is not there, since a folder of the container means nothing to your computer. With Podman instead of Docker, set `dev.containers.dockerPath` to `podman` in VS Code first.
- The command from [Connect Copilot CLI](/guide/connect-copilot-cli) is a path inside the container, so it works for a Copilot CLI in the container, not on your computer.
- To update without rebuilding, run `trackwall-container update <version>` in the container, for example `trackwall-container update 0.6.0`. It answers at once and does the rest in the background: it downloads that version from GitHub, checks that it was signed by Trackwall's release key, restarts Trackwall on it, and goes back to the version you had when the new one does not start within a minute. Running sessions stop and resume as after any restart. `logs/daemon.log` in Trackwall's state folder says how it went, and `trackwall-container address` gives the new address with its token. The update stays in the state volume; rebuilding the container returns to the version in the Feature's address unless you change `<version>` there too, which is the other way to update.
- VS Code's port forward starts a program for every new connection, which can take a few seconds when the computer is busy or its security software checks every program that starts. The desktop app waits up to 10 seconds for Trackwall in a container before it says it lost the connection. If it still loses it while Trackwall in the container runs (inside the container `curl http://127.0.0.1:7700/api/health` answers at once), the forward is slower than that: let Docker [publish the ports](#publish-the-ports-instead-of-forwarding-them) instead, which starts no program per connection.
- When the app cannot connect, its message says which way it failed. "No Trackwall daemon answers at 127.0.0.1:7700" means nothing takes connections on the port: start the container and check that VS Code forwards 7700. "Something accepted the connection at 127.0.0.1:7700, but no answer came back" means the port is forwarded but no answer came through it: forward the port again in VS Code's Ports view and check that Trackwall runs in the container. "Something answers at 127.0.0.1:7700, but not as a Trackwall daemon" means the port leads to another program.
- Repos with changes you have not pushed live only in the `workspace-repos` volume. Removing the volume, or "Reset to factory defaults" in Docker Desktop, deletes them. "Only in this container" on [Home](/features/home) and the [doctor](/features/doctor) list what is at stake. [Back up your work](#back-up-your-work-from-trackwall) before you remove the volume.
