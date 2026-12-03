---
title: Agent account and signature
description: Let agents comment and reply on GitLab as a bot account of their own instead of you, and sign everything they write on a repo host.
status: preview
---

# Agent account and signature

Let agents comment and reply on GitLab as a bot account of their own instead of you, and sign everything they write on a repo host.

::: warning Preview
The agent account works with GitLab only, and with GitLab tools that read their token from an environment variable. How it is set up may still change as it is tried with more GitLab MCP servers.
:::

## What you get

- Review comments and replies an agent posts to a merge request show a bot account, such as `jprill.ai`, instead of your name.
- A check of the token before it is saved: Trackwall refuses your own token and one that can act as an administrator.
- The token kept encrypted with your age key in mise, never in `workspace.yaml` or a log.
- A signature line at the end of everything agents write on GitLab and GitHub, such as "🤖 AI review · requested by @you".
- The session panel says on which host the agent writes under the bot's name.

## How it works

Whatever an agent writes on GitLab shows the owner of the token its tools use. Without an agent account that is your token, so every comment an agent posts reads as yours. In "Settings > Repo hosts", under "What agents write", "Agent account" takes a project or group access token instead. GitLab makes a bot account for such a token, named as you named the token, and that is the name GitLab shows.

When you paste the token and press "Check", Trackwall asks GitLab who the token belongs to, what it may do and when it ends. It refuses your own token, a token with `sudo` or `admin_mode`, and a token without the `api` scope, and warns about a token that never ends, ends within two weeks, or belongs to an ordinary account rather than a bot. "Save" checks again, then keeps the token with `mise set --age-encrypt` in the mise config of your projects folder, so it sits in the file encrypted, like the other secrets of [Environment from mise](/features/mise-environment).

From their next start, sessions get the bot's token under the variables you named, `GITLAB_TOKEN` and `GITLAB_PERSONAL_ACCESS_TOKEN` by default, in place of your own. glab reads the first, and most GitLab MCP servers the second. The agent's tools get these variables even if they are not in `agentSecrets`, because talking to GitLab is what they are for, and Trackwall masks the token wherever it would show. The line under the session's header says "writes on gitlab.example.com as jprill.ai". If mise does not give the token where a session works, the session keeps your token and the line says why.

The bot's role in the group or project decides what agents may do there. Reporter lets them comment and reply but not push, open or merge merge requests, so the merge requests stay yours and a colleague still approves them. A bot that opens a merge request is its author, and GitLab then lets you approve that change yourself.

"Signature" is one line that [session instructions](/features/session-instructions) ask the agent to end every comment, reply, review and merge request description with, on GitLab and GitHub. It works without an agent account too, where agents still write as you.

## Use it

1. In GitLab, open your group or project, then "Settings > Access tokens", and add a token named as the account should show, such as `jprill.ai`, with the role Reporter, the scope `api` and an end date.
2. Set up mise's age key once, as in [Environment from mise](/features/mise-environment).
3. In Trackwall, open "Settings > Repo hosts", then "Agent account", choose your GitLab host, paste the token and press "Check".
4. Read what the check says, then press "Save".
5. Open "Signature", type the line agents end their posts with, and press "Save".
6. Start a session: its header says on which host it writes as the bot.

## Good to know

- The agent account is per GitLab host. On GitHub, a fine-grained token still writes as you, and a bot needs a GitHub App, so there only the signature marks what agents write.
- A group access token reaches every project of the group, a project access token only its project. In a repo outside its reach, the agent cannot write with it.
- The signature is an instruction to the agent, not something Trackwall adds to what is sent, so an agent can still leave it out.
- Merge requests Trackwall opens for a task stay yours, since you answer for the change.
- "Remove" makes agents use your token again from their next start. The encrypted token stays in your mise config until you delete its line (`TRACKWALL_AGENT_TOKEN_<HOST>`); revoke it in GitLab when you no longer need it.
- Both settings are saved in `~/.trackwall/workspace.yaml` as `agentIdentity` (the host, the account and the variables, never the token) and `agentSignature`.
