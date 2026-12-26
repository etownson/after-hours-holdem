---
name: holdem-server
description: >-
  Quickly start, stop, restart, or check the status of the local After-Hours
  Hold'em server (server.mjs on http://127.0.0.1:4173). Use when the user asks
  to start, stop, restart, bounce, or check the Hold'em dev server.
---

# Hold'em Server Control

The After-Hours Hold'em server runs from `server.mjs` on `http://127.0.0.1:4173` (overrideable via `PORT`).

> [!IMPORTANT]
> Non-login shells do not include `/usr/local/bin` in `PATH`. Always invoke `/usr/local/bin/node` directly instead of bare `node`. The server runs cleanly in Standard Sandbox Mode (`BypassSandbox: false`).

## Start the Server

1. Run `/usr/local/bin/node server.mjs` with `run_command`:
   - `IsDaemon: true`
   - `WaitMsBeforeAsync: 2000`
   - `BypassSandbox: false`
2. Verify the output contains:
   `After-Hours Hold'em running at http://127.0.0.1:4173`
3. If startup fails with `EADDRINUSE`, stop the existing instance first (see **Stop the Server**) and re-run step 1.

## Stop the Server

1. Call `manage_task` with `Action: "list"` to check for an active `server.mjs` daemon task in this conversation.
2. If found, stop it with `manage_task(Action: "kill", TaskId: "<task-id>")`.
3. If no daemon task is listed (e.g., started in a previous conversation or external terminal), stop any running instance with:
   ```bash
   pkill -f "node server.mjs"
   ```

## Restart the Server

1. Perform **Stop the Server** (kill the tracked daemon task via `manage_task`, or run `pkill -f "node server.mjs"` if untracked).
2. Immediately perform **Start the Server** (`/usr/local/bin/node server.mjs` with `IsDaemon: true`, `WaitMsBeforeAsync: 2000`).
3. Confirm the new log output prints `After-Hours Hold'em running at http://127.0.0.1:4173`.

## Check Status

- Check active tasks in this conversation via `manage_task(Action: "list")`.
- To check if any process is listening on port `4173`:
  ```bash
  lsof -nP -iTCP:4173 -sTCP:LISTEN
  ```
