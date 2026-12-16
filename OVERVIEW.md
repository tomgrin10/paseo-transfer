# Transfer

**Copy or move a workspace to another host.**

Take a workspace to another machine with its Git history, local changes, and Claude and Codex conversations. Preview
exactly what goes and what stays behind, watch each step land with its time, then open the workspace on the other host.

## What it does

- **One button.** **Transfer** at the top right of a workspace: pick a connected host and a new folder, choose **Copy**
  or **Move**, and review the preview before anything starts. Nothing to pair, no passwords.
- **A preview you can trust.** It lists what goes (branch, files with their uncommitted changes, each conversation) and
  what stays (Git-ignored files, sign-ins, MCP and launch settings).
- **Every step timed.** Check the source, copy, verify and import on the destination, and archive the source for a
  move. Close the popup and the button's icon keeps the progress.
- **Stops cleanly.** A stopped transfer says at which step and where each copy is; the source stays open. With
  Follow-up installed, it shows in its Needs you.
- **Use SSH** reaches hosts without the plugin, with your own SSH aliases, keys and host-key checks.
- **Brings Follow-up's data along.** With Follow-up on both hosts, a move also brings its tasks, linked items and pull
  requests; a copy brings the linked items.
- **Tools for agents.** `transfer_list_hosts` lists SSH and Tailscale destinations without connecting, and
  `transfer_run_status` reads a transfer's progress by run ID. Set the agent label `plugin-tools/enabled` to `"false"`
  to turn them off.

## What it never does on its own

It never starts a transfer without your preview and confirmation; the agent tools only read. **Move** archives the
source only after the destination is verified. Credentials, MCP settings, launch settings and Git-ignored files stay on
the original host.

## Requirements

Paseo 0.14 or newer, Node 22 or newer and Git on both hosts, on Linux, macOS or WSL. Install Transfer on each host and
connect both in Paseo. The receiving host needs its own provider CLIs and sign-ins.
