---
title: Home dashboard
description: See your whole environment in one 3D view, with everything that needs you in one queue.
status: stable
---

# Home dashboard

See your whole environment in one 3D view, with everything that needs you in one queue.

![Home: the 3D dashboard of twenty repos and their connections, with the sessions waiting for you on the left](/screenshots/home.png)

## What you get

- Trackwall, your sessions and your repos in one living picture.
- A label beside every repo, with what is going on in it (changes, commits to pull, a problem, a running task or a running service), and on every session waiting for you or with an error.
- Two looks to choose from: holograms, or lighter glowing orbs for a slow graphics card.
- A "Needs you" queue with every waiting session, repo and task proposal, the tasks whose agent says its work is over with "Close all", and in a container the work that is only there.
- One click from anything in the picture to its view.

## How it works

Home has no icon on the view bar until you show it there: in Settings > App > Home, set "View bar" to "Shown", and its icon comes after "Flow". Ctrl+6 (⌘6 on macOS) and the command palette open it either way, and Trackwall itself opens on "Sessions". Trackwall sits in the middle, sessions circle it on the inner track next to their repo, and repos sit on the outer ring, grouped into arcs by layer (entries, gateways, backends, libraries, as in the [connection graph](/features/graph)), with the graph's connections between them. Colour and shape show the state: a ring around each repo fills as its changes or commits to pull pile up, a second ring of four arcs on the floor shows its running [service](/features/services) (steady while it is ready, breathing while it starts or stops, blinking red when it stops answering or crashes), and the floor around Trackwall shows how many sessions are working and how many wait for you. Each repo has a label beside it, joined by a thin line: the name, and when something is going on, what it is, in the state's colour. Labels that would cover each other move apart. Hover over anything to see its name and state in the corner. Repos appear at once, faint and without a label of their own until git has read them.

The "Needs you" queue on the left lists what waits for you: sessions, repos and [task proposals](/features/main-session). A session shows its window title next to the repo, so two sessions of one repo can be told apart. A session whose finished turn you have already seen turns calm grey and leaves the queue. "Ready to close" lists the [tasks](/features/tasks) whose agent says it has nothing more to do; click one to open it, or press "Close all" to close them all, keeping their branches, as at the top of the [Sessions](/features/sessions) list. A task Trackwall could not close, such as one with files nobody committed, stays on the list, and the line under the heading says why. "Asks to close" lists the [Plan](/features/plan) items an agent asks you to close, each with where it sits, who asks and why: "Close" moves the item to "Done", "Keep open" takes the question back, and a click on the title opens the item in Plan.

When Trackwall runs in a [dev container](/guide/dev-container) and its [health](/features/container-health) warns of something, such as a process killed for lack of memory or a disk almost full, the queue has "Container" with one row per warning; point at a row for the whole warning, and click it to open Settings › Diagnostics. The "Settings" icon on the view bar shows their number, so you see that the container warns from any view. The queue also has "Only in this container": every repo with commits that are on no remote, stashes or changed files, task worktrees included, with what is there ("3 commits, 1 stash"). Point at a row to see the branches. Those repos live in the container's Docker volume, and removing the volume or resetting Docker deletes this work, so push it to keep it. The section is not there outside a container or when everything is pushed.

Click an object to select it and turn the camera to it; the panel on the right shows its details: state, branch, running mise task, service, the repo's sessions. A session asking for approval shows the request there too, and you can [answer it](/features/approvals) without leaving Home. Double-click, or use "Open repo", "Open session" or "Open Diagnostics", to go to its view; "Open Diagnostics" opens "Settings > Diagnostics". With nothing selected, the panel summarises the whole environment.

## Use it

1. Press Ctrl+6 (⌘6 on macOS), or click "Home" on the view bar once you have shown it there in Settings > App > Home.
2. Work through the "Needs you" queue from the top.
3. Click anything in the picture for its details; double-click to open it.

## Good to know

- Without WebGL (an old graphics driver, a blocked graphics card), or when the graphics card drops the picture, a message with "Try again" takes the place of the picture; the queue and the details keep working. The same message shows when the 3D view fails for any other reason, and a view that fails shows its error with "Try again" while the bar on the left and the other views keep working.
- Until you set a projects folder, Home offers [Get started](/features/get-started). When the projects folder has gone or `workspace.yaml` has an error, the view says so and offers "Open Settings".
- When Trackwall's daemon stops, Trackwall in the middle goes dark at once with "daemon not responding", and sessions and running tasks leave the picture, because they stop with it; the repos stay. Everything comes back within a few seconds of Trackwall reconnecting to it.
- With reduced motion turned on in your system, the picture stands still.
- When you are not touching the picture, it moves more slowly, so that it does not slow down your sessions and the rest of the computer; it is smooth again as soon as you point at it.
- The "Needs you" column scrolls as a whole when it holds more than the window's height, so no section in it is squeezed out on a small screen.
- "Settings > App > Home" sets, on this computer, whether the view bar shows Home and how the picture looks: "Holograms" (each kind of repo in its own shape) or "Orbs" (glowing spheres, lighter for a slow graphics card), and labels on "Every repo" or "Only what needs you" (the repos and sessions of the "Needs you" queue). The view bar follows at once, in every window; the picture takes its new look the next time you open Home.
