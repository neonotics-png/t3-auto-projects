# T3 Auto Projects

Start in **No project**. Once a user thread finishes successfully with a saved file, the organizer asks T3 to turn its folder into a named project. The folder stays put. T3 keeps the thread history, siblings and schedules together. The organizer initializes a local Git repository on main if needed. It never stages, commits, pushes or publishes project files.

## Run on the host

Use Node.js 22.15+ with built-in WebSocket, Git and a running T3 host with the v2 shell and projects.createFromThread APIs. Run once per host under the user who runs T3. All clients and providers sharing that host see its project changes. This is independent of Electron bundles. Tested on Linux with Node 26 and T3 nightly 0.1.17-nightly.20261213.6145.

```sh
node --test test.mjs
node main.mjs --dry-run
node main.mjs --once
node main.mjs --watch
```

The default is dry run. Set T3CODE_HOME to select another data root or T3_BIN to select the CLI executable. Use a loopback HTTP runtime. The client requests short-lived orchestration read and operate scopes via the local CLI and keeps credentials in memory. It uses T3's WebSocket API without opening SQLite or sending file contents to a model.

For Linux user services, put this checkout at ~/Projects/t3-auto-projects and ensure the service PATH resolves node, git and t3. Run `systemctl --user enable --now "$PWD/t3-auto-projects.service"`. Inspect with `journalctl --user -u t3-auto-projects -f`. Stop with `systemctl --user disable --now t3-auto-projects`. Stopping leaves projects and repositories intact. Other systems can supervise the watch command with their own process manager.

## Boundaries

The watcher checks existing unarchived threads including settled ones, listens for shell updates, and rechecks every 30 seconds for external saves and retries. Busy, failed, unnamed, archived, delegated and workflow threads wait or stay untouched. The scan considers nonempty ordinary files in up to 256 directories. It skips links, hidden entries, common caches, logs, temporary files and dependencies. It does not infer ownership from unrelated edits outside the scratch folder or combine folders by title.

An existing Git root keeps its branch. Git setup follows successful T3 adoption. If Git fails, watch mode retries during the same process. A restart between adoption and Git setup can require manual git init. No GitHub credentials are required.
