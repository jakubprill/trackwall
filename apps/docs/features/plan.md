---
title: Plan
description: Write ideas down before they slip away, split business projects into tasks and start an agent task on any of them in two clicks.
status: stable
---

# Plan

Write ideas down before they slip away, split business projects into tasks and start an agent task on any of them in two clicks.

## What you get

- An idea written down in a second from any view: Alt+N, type, Enter, and you are back where you were, even in a session terminal.
- Your business projects split the way your team splits them, from business tasks down to technical ones, as an outline you rearrange with the keyboard.
- "Start task" on any item: the task form opens with the item's repo and a prompt made of its title, notes and where it sits in the project, and the task stays linked to the item.
- Agents that keep notes for you: an agent can write an idea or a smaller piece of work it found into your plan while it works, and read the plan of the item its task is for.
- Agents that ask before an item is closed: when an agent finishes an item's work, it asks you to close it, and you answer with one click on Home or on the item.

## How it works

"Plan" has three columns. On the left are the "Inbox" with the number of ideas still to sort, your [workspace knowledge](/features/knowledge), your active projects, and a line to add a project. In the middle is the selected place: the inbox's ideas, or a project's items as an outline. On the right is the selected item: its title, its plan and notes, a link to its ticket, its column ("Idea", "Ready", "In progress", "In review", "Done", "Dropped"), the repos it is about, and the tasks started on it.

Press Alt+N anywhere in Trackwall to write an idea. Enter saves it into the inbox, and the keyboard goes back where it was. You can also type an idea into the line at the top of the inbox.

The inbox is where you sort ideas. It shows the newest first, grouped into "Today", "This week" and "Older", and each idea says who wrote it (you, or an agent and the task it was working on), when, the repos it is about and the first line of its notes. "All", "From agents" and "Mine" narrow the list. The newest idea is selected when you open the inbox, so the right column shows it at once. On the selected idea:

- "File in…" lists your active projects; pick one and the idea becomes an item at the end of that project. Projects that already have items in the idea's repos come first and say so ("also works in shop-bff"). The same list is in the right column under "File in a project".
- "Start task" opens the task form for the idea, as on any item.
- "Drop" puts the idea under "Dropped" at the bottom of the inbox, folded. Open it to read a dropped idea again or "Restore" it.

After you file or drop an idea, the next one is selected, so you can sort the whole inbox from the keyboard: J and K (or ↓ and ↑) move, F opens "File in…" and a digit picks the project, S starts a task and D drops.

A project shows how far it is at the top: "2 of 9 done", a bar coloured by what is done, in review and in progress, the number of items in each column, and how many of its tasks wait for you. "Hide done" hides what is done or dropped, with what it was split into, and the count takes those as done or dropped too. Each row shows the item's repos, what its task is doing now (a task waiting for you comes before a newer one) ("Working", "Needs you: answer", "Ready for review", "Verified", a merge request such as "!42"), and on an item split into others how many of them are done ("1/4"). In the left column every project shows the same count and a dot while one of its tasks waits for you.

"Board" at the top of a project shows the same project as columns: "Idea", "Ready", "In progress", "In review" and "Done". Each card is an item not split further, with the item it was split from above its title, its repos and what its task is doing. A card follows its tasks into "In progress" and "In review" by itself; drag it to another column (Esc while dragging puts it back), or click it and press Alt+← and Alt+→, to move it yourself. Dropped items are counted under the board, an item below a done one sits under "Done" with it, and "Hide done" hides the "Done" column. The board stays on when you switch projects. "Outline" brings the tree back, where you split and rearrange the work.

The list in the middle and the selected item on the right share the width half and half. Drag the bar between them to give either side more room, or focus it and press ← and →; a double click on it puts it back at half and half, and Trackwall remembers where you left it. When the list gets narrow, its rows drop their repos and task state first, so every title stays readable. "Read full width" at the top of the item hides the list and shows the item in one comfortable column across the view, for reading a long plan through; "Show the list" or Esc brings the list back.

On the right you read the selected item first: where it sits in its project, its title, its notes formatted as Markdown and a "Ticket" button when it has a link. "Edit" turns them into fields, and "Save" or "Cancel" turns them back. An agent may write to the item while you edit it. What you did not touch shows the agent's new text, and Save keeps it, writing only what you changed. If you and the agent changed the same field, the form says which one and Save waits until you choose: "Use theirs" takes the agent's text for that field, "Keep mine" saves yours over it. Nothing you or the agent wrote is replaced without you seeing it. Below are the items it is split into with their columns, and its tasks as cards with their state, verdict and merge request, each with "Open"; an item split into others also lists the tasks started on those under "Tasks below".

To split an item, type into the line under its notes ("Split: a new item under this one") and press Enter. In the outline, Tab puts the selected item under the one above it, Shift+Tab takes it out a level, and Alt+↑ and Alt+↓ move it among its neighbours. Click the arrow in front of an item to fold what is under it.

"Start task" on an item opens the task form with the item's first repo and a prompt that starts with where the item sits ("Part of: Checkout redesign › Pay later") followed by its title and notes. Change anything you like and start it. The task shows in "Sessions" as usual, and under "Tasks" of the item, and the item moves to "In progress". An agent working on that task can read its item and the items around it, and when it writes down something for later, the new item lands under its task's item, marked as written by an agent.

The item then follows its tasks. When the agent says it is done (it reports its summary), the item moves to "In review", or, with several tasks on the item, once every one of them has reported. When you send the agent a review or press "Fix" on a failed pipeline, or the session that proposed the task sends it a message, the item goes back to "In progress". Ending the one task still at work while the others wait for review moves the item to "In review" too. Removing the last task on an item still "In progress" puts it back in "Ready", so you can start it again. Marking it "Done" or "Dropped" stays with you, and an item you closed stays where you put it. When you close the last task on an item whose agent said its work is over ("Close task" or "Close all", see [Agent tasks](/features/tasks)), the item in "In review" moves to "Done", since that click is yours. You can still set any column yourself.

When an agent finishes the work of an item, it does not tell you in words to "close the issues": it asks you to close each item, with its reason ("Merged in task Cache prices; tests pass"). The item stays where it is until you answer. Its panel opens with "The agent asks to close this item", who asks, the reason and the items under it that stay open, with "Close item", which moves it to "Done", and "Keep open", which only takes the question back. A double tick marks each such item in the outline and the inbox. Plan's icon on the view bar counts the items agents ask to close, from any view, and "Asks to close" stands first on the left of Plan while there is any: it lists each item with where it lies, who asks and why, and "Close" and "Keep open" in the row; click a title to open the item beside the list. [Home](/features/home), when you show it, lists them too. In its answer the agent names each item as a link that opens it here, in its project or in the inbox. Should it forget the link, the session it works in still shows each item it asks about in a strip under its header: click the title to open the item here, or answer with "Close item" and "Keep open" right there. If the agent asks again with another reason while you read, your answer is refused and the new reason shows, so you never close an item on a reason you did not read. Closing an item never closes the items under it.

## Use it

1. Press Alt+N, type an idea and press Enter.
2. Open "Plan" (Ctrl+4) and add a project in the line under "Projects".
3. Open "Inbox", press F on the idea and the number of the project.
4. Split it in the line under its notes, and pick a repo under "Repos".
5. Press "Start task" on the item you want an agent to do, check the prompt and start it.

## Shortcuts

| Keys | On macOS | What happens |
|---|---|---|
| Alt+N | ⌥N | Write an idea into the inbox, from any view. |
| Ctrl+4 | ⌘4 | Open "Plan". |
| J, K or ↓, ↑ | J, K or ↓, ↑ | In the inbox: select the next or the previous idea. |
| F, then 1–9 | F, then 1–9 | In the inbox: file the selected idea in the project with that number. |
| S | S | In the inbox: start a task on the selected idea. |
| D | D | In the inbox: drop the selected idea. |
| Tab, Shift+Tab | Tab, ⇧Tab | On a selected item in the outline: put it under the one above, or take it out a level. |
| Alt+↑, Alt+↓ | ⌥↑, ⌥↓ | Move the selected item up or down among its neighbours. |
| Alt+←, Alt+→ | ⌥←, ⌥→ | On a card of the board: move it to the column on the left or right. |
| ←, → | ←, → | On the focused bar between the list and the item: give the item more or less room. |
| Esc | Esc | While reading an item full width: show the list again. |

## Good to know

- The [workspace store](/features/local-config) can keep every board item in git, with its history, and push them to your remote: turn on "Keep Plan and knowledge in the store" in "Settings > Workspace". Changes within a minute go into one commit.
- Each item is a Markdown file in `.trackwall/board/` of your projects folder, next to your repos, so it survives a rebuilt container and you can read it in an editor. Removing an item deletes its file, and nothing keeps a copy.
- Nothing in "Plan" starts work by itself. Agents can write ideas and items and move them between "Idea" and "Ready", and their task's item goes to "In review" when they report, but only you create projects, move items in the outline, start tasks or mark something done, by hand, by closing its last task or by "Close item" when an agent asks.
- An item with items under it cannot be removed; move or remove those first. "Archive project" moves a finished project under "Archived".
- The agent tools are listed on the [MCP server](/features/mcp) page.
- On a Mac keyboard layout where ⌥N types a character, the key types it as usual and the shortcut stays off.
