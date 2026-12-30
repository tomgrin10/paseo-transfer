<img src="https://raw.githubusercontent.com/tomgrin10/paseo-transfer/main/assets/icon.png" width="80" height="80" alt="Transfer icon">

# Transfer

[![npm version](https://img.shields.io/npm/v/paseo-transfer?style=for-the-badge&color=cb3837)](https://www.npmjs.com/package/paseo-transfer)
[![npm downloads](https://img.shields.io/npm/dm/paseo-transfer?style=for-the-badge&color=cb3837)](https://www.npmjs.com/package/paseo-transfer)
[![Paseo](https://img.shields.io/badge/Paseo-%E2%89%A5%200.14.0-8A63D2?style=for-the-badge)](https://paseo.sh/plugins/tomgrin10/transfer)
[![License](https://img.shields.io/github/license/tomgrin10/paseo-transfer?style=for-the-badge&color=2563eb)](LICENSE)

Copy or move a workspace to another host, with its Git history, local changes, and Claude and Codex conversations. Preview exactly what goes and what stays behind, watch each step land with its time, then open the workspace on the other host.

<picture>
  <source media="(prefers-color-scheme: light)" srcset="docs/media/transfer-hero-light.png">
  <img alt="Three states of the Transfer popup on Invoice retry backoff. Ready to copy: Laptop to Build server into ~/Projects/invoice-retries-transfer; goes to Build server: feat/invoice-retries, 20 files and 5.0 MiB with uncommitted changes, 2 conversations from Claude and Codex; stays on Laptop: Git-ignored files like .env, sign-ins, MCP and launch settings. Copying to Build server: Check Laptop 4s and Copy 5.0 MiB 2s done, Verify on Build server running. Copied to Build server: the route ends in a checked Build server, every step has its time, Verified end to end 19s, and Open on Build server" src="docs/media/transfer-hero.png">
</picture>

Screenshots and the GIF come from real transfers between two local test hosts, Laptop and Build server, with synthetic repositories and conversations. The GIF plays the waits for the hosts at 4× speed.

## Install

Run on both hosts:

```sh
paseo plugin install npm:paseo-transfer
```

Or press Install on its [plugin page](https://paseo.sh/plugins/tomgrin10/transfer).

Both hosts need Node 22+, Git, and Linux, macOS or WSL. Connect both hosts in Paseo. The receiving host needs its own provider CLIs and credentials.

## Use

1. Stop running agents, open the workspace, and press **Transfer** at the top right. On a phone it's in the workspace's **···** menu.
2. Pick the host and a new folder there. Connected hosts show their status; nothing to pair, no passwords.
3. Choose **Copy** or **Move** and press **Preview transfer**. The preview lists what goes (branch, files with their uncommitted changes, each conversation) and what stays (Git-ignored files, sign-ins and MCP settings). Press **Copy workspace** or **Move workspace**.

Each step shows its own time: check the source, copy, verify and import on the destination, and archive the source for a move. You can close the popup; the Transfer button's icon fills as the steps land and ends in a check, and a toast says when it's done. Then **Open on** the other host takes you to the copy.

![Transfer, Preview transfer, Copy workspace, the steps landing one by one with their times, Copied to Build server, then Open on Build server opening the copied workspace with its conversation](docs/media/transfer-flow.gif)

**Copy** keeps the source open. **Move** archives it only after the destination is verified. Keep Paseo open and both hosts connected until it finishes. With [Follow-up](https://github.com/tomgrin10/paseo-follow-up) on both hosts, a move also brings its tasks, linked items and PRs (a copy brings the linked items); without it, nothing changes. See [Follow-up's tasks and links](docs/behavior.md#follow-ups-tasks-and-links).

### When something stops

Preview problems sit next to their fix. A Move blocked by Git-ignored files offers **Use Copy instead**; an existing folder, running agents, and conversations that can't travel are named in plain words.

If a transfer stops, the popup says at which step, and where each copy is: the source is still open, and the destination is either removed or, when it was already registered, kept for recovery at the path shown. The provider's own error and the command output are under **Show details**.

With Follow-up on the host the transfer started from, a stopped transfer shows in its Needs you instead of a toast; the Transfer button and the popup still show it. Without Follow-up the toast shows as before ([details](docs/behavior.md)).

![Left: a Move refused because the worktree has Git-ignored files, with Use Copy instead as the one action. Right: a copy from Build server that stopped at Verify on Laptop because Laptop couldn't import one of the conversations; Build server's workspace is still open and the partial copy is kept for recovery on Laptop, with Show details for the raw error](docs/media/transfer-recovery.png)

### The Transfer screen

**⌘K / Ctrl+K → Transfer a workspace** (or **Transfer this workspace** inside one) opens the full screen: send a workspace from this host or bring one to it, the same receipt and steps, and this session's transfers. A sidebar row is available in Settings → Plugins → Transfer → Display.

![The Transfer screen: Send from Laptop to Build server with Invoice retry backoff selected on the left; on the right, Copied to Build server with each step's time, Verified end to end 13s, Open on Build server, and This session listing the copy](docs/media/transfer-screen.png)

**Use SSH** reaches hosts without the plugin, using your SSH aliases, keys and host-key checks. Suggestions come from your SSH config and online Tailscale peers.

![The Transfer popup on a phone: the host and folder, the receipt, and the finished copy with Open on Build server](docs/media/transfer-mobile.png)

### For agents

With Paseo tools enabled, Claude and Codex sessions get two read-only tools. Their calls show in the chat as one line each.

| Tool                  | What it does                                                           |
| --------------------- | ---------------------------------------------------------------------- |
| `transfer_list_hosts` | Lists SSH config and Tailscale destinations without connecting to them |
| `transfer_run_status` | Reads a transfer's progress and verification by run ID                 |

Starting a transfer always goes through the preview in the Transfer popup or screen.

![An agent's tool calls: Listed transfer destinations · 3 found, opened to build-box, gpu-vm and studio-mac; and Checked the transfer · copied to build-box and verified in 38s](docs/media/transfer-chat.png)

## Limits

- Git-ignored files, provider credentials, MCP settings and launch settings stay on the original host. Move refuses worktrees that contain ignored files.
- Transfer project workspaces, not your whole home directory.
- Running agents, unsupported providers and missing transcripts block a transfer instead of dropping history.
- Connected transfers run in the app. Reloading the app or the plugin clears preview and status; check both hosts before retrying.

The [transfer details](docs/behavior.md) cover supported content and failure handling.

## Development

```sh
npm ci
npm run verify
paseo plugin reload transfer   # after changes
npm run test:live              # provider checks
```

<!-- other-plugins:start (generated from paseo-plugin-kit's other-plugins/plugins.mjs; refresh with `npm run readme:other-plugins`) -->

<!-- prettier-ignore-start -->

## Other plugins

| | Plugin | What it does |
| --- | --- | --- |
| <a href="https://paseo.sh/plugins/tomgrin10/attach-secrets"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-attach-secrets/main/assets/icon.png" width="32" height="32" alt=""></a> | [Attach Secrets](https://paseo.sh/plugins/tomgrin10/attach-secrets) | Give an agent a key or password without pasting it into the chat. |
| <a href="https://paseo.sh/plugins/tomgrin10/edit-messages"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-edit-messages/main/assets/icon.png" width="32" height="32" alt=""></a> | [Changed my mind](https://paseo.sh/plugins/tomgrin10/edit-messages) | Edit and delete messages you already sent; the agent gets a short correction. |
| <a href="https://paseo.sh/plugins/tomgrin10/defer"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-defer/main/assets/icon.png" width="32" height="32" alt=""></a> | [Defer](https://paseo.sh/plugins/tomgrin10/defer) | Send a message to an agent later: after a delay, at a set time, or when your usage resets. |
| <a href="https://paseo.sh/plugins/tomgrin10/dictation"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-dictation/main/assets/icon.png" width="32" height="32" alt=""></a> | [Dictation](https://paseo.sh/plugins/tomgrin10/dictation) | Dictate with a local model, and never lose a recording. |
| <a href="https://paseo.sh/plugins/tomgrin10/follow-up"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-follow-up/main/assets/icon.png" width="32" height="32" alt=""></a> | [Follow-up](https://paseo.sh/plugins/tomgrin10/follow-up) | Every agent, one inbox: what all your agents need from you, ranked. |
| <a href="https://paseo.sh/plugins/tomgrin10/switcher"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-switcher/main/assets/icon.png" width="32" height="32" alt=""></a> | [Navigator](https://paseo.sh/plugins/tomgrin10/switcher) | Back and forward through the workspaces, sessions and pages you visited. |
| <a href="https://paseo.sh/plugins/tomgrin10/voice"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-by-voice/main/assets/icon.png" width="32" height="32" alt=""></a> | [Paseo by voice](https://paseo.sh/plugins/tomgrin10/voice) | Talk with one of your agents in the ChatGPT or Claude app, when your hands are busy. |
| <a href="https://paseo.sh/plugins/tomgrin10/slack"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-slack/main/assets/icon.png" width="32" height="32" alt=""></a> | [Paseo for Slack](https://paseo.sh/plugins/tomgrin10/slack) | Write to your agents from Slack, and get their answers in the thread. |
| <a href="https://paseo.sh/plugins/tomgrin10/send-to-paseo"><img src="https://raw.githubusercontent.com/tomgrin10/send-to-paseo/main/plugin/assets/icon.png" width="32" height="32" alt=""></a> | [Send to Paseo](https://paseo.sh/plugins/tomgrin10/send-to-paseo) | Start an agent on the GitHub or Graphite pull request you're looking at. |
| <a href="https://paseo.sh/plugins/tomgrin10/smart-session"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-smart-session/main/assets/icon.png" width="32" height="32" alt=""></a> | [Smart Session](https://paseo.sh/plugins/tomgrin10/smart-session) | See when your plan runs out, and let agents compact themselves at a safe point. |
| <a href="https://paseo.sh/plugins/tomgrin10/transcript-search"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-transcript-search/main/assets/icon.png" width="32" height="32" alt=""></a> | [Transcript Search](https://paseo.sh/plugins/tomgrin10/transcript-search) | Find what was said in any past session, on every connected host. |
| <a href="https://paseo.sh/plugins/tomgrin10/vitals"><img src="https://raw.githubusercontent.com/tomgrin10/paseo-vitals/main/assets/icon.png" width="32" height="32" alt=""></a> | [Vitals](https://paseo.sh/plugins/tomgrin10/vitals) | CPU, RAM and disk meters, and how much memory each agent uses. |

<!-- prettier-ignore-end -->

<!-- other-plugins:end -->

## License

[MIT](LICENSE). Rebuilt from [itsjustanks/paseo-plugin-sync](https://github.com/itsjustanks/paseo-plugin-sync); its original attribution is preserved.
