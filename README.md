# T3 Auto Projects

Start in **No project**. Save a file and finish a turn. T3 Auto Projects creates a named project in the same folder and initializes a local Git repository. If you edited an existing project instead, the organizer can file the conversation there.

## Install on the T3 host

Have T3 running with its CLI on PATH, Git, Node.js 22.15+ and npm. Run once as the T3 user on each host. All clients connected to that host share the results.

```sh
npx --yes https://codeload.github.com/neonotics-png/t3-auto-projects/tar.gz/refs/tags/v0.2.1
```

Installation starts a scan of **existing and future** unarchived threads, including settled ones. To preview before installing, clone the repository and run `node main.mjs --dry-run` first. To remove auto-start, repeat the installation command with ` --uninstall`. Your projects, Git history and program files stay in place.

The installer copies the runtime into `~/.t3-auto-projects` and registers a systemd user service on Linux, a LaunchAgent on macOS or a login task on Windows. Set T3CODE_HOME or T3_BIN before installation to select a custom data root or executable. Reinstall after moving Node or T3. Linux is verified with live T3. macOS and Windows have platform-specific startup configurations and still need live T3 validation.

## How filing works

- **Saved work in scratch** uses T3’s native project promotion. It keeps the thread title, folder, sibling threads and schedules together. Git setup preserves existing branches and never stages, commits, pushes or publishes your files.
- **An empty scratch folder and edits elsewhere** can match an existing project. All completed file changes returned by T3 must resolve to existing files with the same unique, deepest registered owner. T3 changes the thread’s working directory and detaches its provider session. The conversation stays in T3. No files move. Unrelated titles alone never trigger a move.
- **Shared scratch folders** are eligible only when the root and every sibling belong to one idle thread family. The organizer checks T3’s folder membership and a fresh shell snapshot, including archived threads. Unknown members, independent roots, or an existing project name in the title can block promotion. A name alone never moves a session.
- **Unclear matches** stay put. Mixed roots, missing files, ambiguous owners, active work, archived threads, side chats and delegated work are excluded. Logs, hidden files, dependency caches and empty files alone do not create projects. The scan visits up to 256 directories.

The watcher listens for shell changes and checks again every 30 seconds. It requires a local loopback T3 v2 host with shell subscriptions, thread projections, projects.createFromThread threads.moveWorkspace and orchestration.getWorktreeThreadIds. It requests one-hour orchestration read and operate sessions through the CLI and keeps credentials in memory. Matching runs locally on the file paths reported by T3. No additional model calls or direct database edits.

## Development and diagnostics

```sh
node --test test.mjs
node main.mjs --dry-run
node main.mjs --once
node main.mjs --watch
```

Use one watcher per host. On Linux inspect `journalctl --user -u t3-auto-projects -n 30`. Git setup follows successful T3 adoption. Watch mode retries Git failures in the same process. A restart during that gap can require manual Git initialization.
