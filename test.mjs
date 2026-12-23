import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { eligible, organize, saved, ensureRepo } from "./organizer.mjs";
const root = await mkdtemp(join(tmpdir(), "auto-projects-"));
const dir = join(root, "demo");
await mkdir(dir);
const p = { workspaceRoot: root, id: "scratch" };
const t = {
  createdBy: "user",
  id: "a",
  projectId: p.id,
  title: "Map",
  status: "completed",
  worktreePath: dir,
};
test.after(() => rm(root, { recursive: true, force: true }));
for (const [key, value] of Object.entries({
  activeRunId: "busy",
  archivedAt: "today",
  deletedAt: "today",
  status: "failed",
  workflowRun: {},
  lineage: { sideChat: true },
  handoff: {},
  delegatedFrom: {},
  createdBy: "agent",
  projectId: "other",
  pendingRuntimeRequest: {},
  title: "New thread",
  worktreePath: join(dir, "sub"),
})) {
  test("skip " + key, () => assert.ok(!eligible({ ...t, [key]: value }, root, p)));
}
test("ignore debris and symlinks then detect nested work", async () => {
  for (const name of [".env", "debug.log", "notes.tmp", "empty.md"])
    await writeFile(join(dir, name), name === "empty.md" ? "" : "x");
  await mkdir(join(dir, "node_modules"));
  await writeFile(join(dir, "node_modules", "x"), "x");
  if (process.platform !== "win32") await symlink(root, join(dir, "link"));
  assert.equal(await saved(dir), false);
  await mkdir(join(dir, "src"));
  await writeFile(join(dir, "src", "index.js"), "ok");
  assert.equal(await saved(dir), true);
});
test("defer busy sibling, then adopt once, preserve Git and stage nothing", async () => {
  const sibling = {
    ...t,
    id: "b",
    activeRunId: "run",
    lineage: { parentThreadId: t.id, rootThreadId: t.id },
  };
  const state = { threads: [t, sibling], projects: [p] };
  let calls = 0;
  const apply = () =>
    organize(
      state,
      root,
      async () => {
        calls++;
        return { projectId: "map" };
      },
      () => {},
    );
  await apply();
  assert.equal(calls, 0);
  sibling.activeRunId = null;
  await apply();
  assert.equal(calls, 1);
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  assert.equal(git("symbolic-ref", "--short", "HEAD"), "main");
  git("symbolic-ref", "HEAD", "refs/heads/custom");
  await ensureRepo(dir);
  assert.equal(git("symbolic-ref", "--short", "HEAD"), "custom");
  assert.equal(git("ls-files"), "");
});
import { update } from "./watcher.mjs";
test("live shell handles completion, archive, deletion and reconnect", () => {
  const s = {};
  update(s, {
    kind: "snapshot",
    snapshot: { threads: [{ ...t, status: "running" }], projects: [p] },
  });
  assert.ok(!eligible(s.threads.get(t.id), root, p));
  update(s, { kind: "thread.updated", location: "active", thread: t });
  assert.ok(eligible(s.threads.get(t.id), root, p));
  update(s, { kind: "thread.updated", location: "archive", thread: t });
  assert.equal(s.threads.size, 0);
  update(s, { kind: "project.removed", projectId: p.id });
  assert.equal(s.projects.size, 0);
  update(s, { kind: "snapshot", snapshot: { threads: [t], projects: [p] } });
  assert.equal(s.threads.size, 1);
});
import { matchProject } from "./matching.mjs";
test("route only verified edits to a single deepest project", async () => {
  const project = { id: "demo", workspaceRoot: dir };
  const nested = { id: "src", workspaceRoot: join(dir, "src") };
  const change = {
    type: "file_change",
    status: "completed",
    fileName: join(dir, "src", "index.js"),
  };
  const match = (changes, projects = [p, project, nested]) => matchProject(changes, projects, root);
  assert.equal((await match([change])).id, "src");
  assert.equal((await match([change], [p, project])).id, "demo");
  assert.equal(await match([change, { ...change, fileName: join(dir, "empty.md") }]), undefined);
  for (const attrs of [
    { status: "failed" },
    { fileName: "relative.js" },
    { fileName: join(dir, "missing") },
    { changes: [{ path: change.fileName, operation: "delete" }] },
  ])
    assert.equal(await match([{ ...change, ...attrs }]), undefined);
  assert.equal(await match([change], [project, { ...nested, archivedAt: "now" }]), undefined);
  assert.equal(await match([change], [nested, { ...nested, id: "duplicate" }]), undefined);
});
import { plan } from "./install.mjs";
for (const platform of ["linux", "darwin", "win32"])
  test("installer " + platform, () => {
    const config = plan(platform, "/Users/A & B's", "/Node path/node", { PATH: "/bin" });
    assert.match(config.body, /--watch/);
    assert.match(config.body, /main\.mjs/);
    if (platform === "darwin") assert.match(config.body, /&amp;/);
    if (platform === "win32") assert.match(config.body, /B''s/);
    if (platform === "linux") assert.match(config.body, /ExecStart="\/Node path\/node"/);
  });
import { invocation } from "./client.mjs";
test("Windows CLI shim keeps arguments quoted and rejects metacharacters", () => {
  const [, args] = invocation("C:\\Program Files\\t3.cmd", ["auth", "Auto Projects"], "win32");
  assert.match(args.at(-1), /"Auto Projects"/);
  assert.throws(() => invocation("t3&x.cmd", [], "win32"));
});
import { matcher } from "./matching.mjs";
test("filing rechecks the idle thread and never moves scratch artifacts", async () => {
  const folder = join(root, "blank");
  await mkdir(folder);
  const thread = { ...t, worktreePath: folder, latestRunId: "run" };
  const project = { id: "atlas", workspaceRoot: dir, title: "Atlas" };
  const projects = [p, project];
  let busy = true;
  const moves = [];
  const route = matcher({
    call: async (tag, input) => {
      if (tag === "orchestration.getThreadProjection")
        return {
          thread,
          turnItems: [
            { type: "file_change", status: "completed", fileName: join(dir, "src", "index.js") },
          ],
        };
      if (tag === "orchestration.subscribeShell")
        return {
          snapshot: { threads: [{ ...thread, activeRunId: busy ? "run" : null }], projects },
        };
      assert.equal(tag, "threads.moveWorkspace");
      moves.push(input);
      return { projectId: "atlas" };
    },
  });
  const apply = () => route(thread, projects, root, true, () => {});
  await apply();
  assert.equal(moves.length, 0);
  busy = false;
  await apply();
  assert.deepEqual(moves, [{ threadId: "a", target: { type: "project", projectId: "atlas" } }]);
  await writeFile(join(folder, ".keep"), "");
  await apply();
  assert.equal(moves.length, 1);
});
import { safeFamily, verifyFolder } from "./organizer.mjs";
test("shared scratch requires one idle family, including archived and omitted siblings", async () => {
  const child = { ...t, id: "child", lineage: { parentThreadId: t.id, rootThreadId: t.id } };
  const snapshot = { threads: [t], archivedThreads: [child], projects: [p] };
  assert.equal(safeFamily(t, snapshot), true);
  assert.equal(safeFamily(t, snapshot, [t.id, "unknown"]), false);
  for (const override of [
    { lineage: {} },
    { projectId: "other" },
    { handoff: {} },
    { status: "running" },
    { pendingRuntimeRequest: {} },
    { workflowRun: {} },
    { pendingBackgroundTasks: [{}] },
  ]) {
    assert.equal(
      safeFamily(t, { ...snapshot, archivedThreads: [{ ...child, ...override }] }),
      false,
    );
  }
  const verify = verifyFolder({
    call: async (method) =>
      method.endsWith("ThreadIds") ? { threadIds: [t.id, child.id] } : { snapshot },
  });
  assert.equal(await verify(t), true);
  assert.equal(await verify({ ...t, updatedAt: "stale" }), false);
  assert.equal(
    safeFamily(
      { ...t, title: "Create Hyperreal Speed Racer Game" },
      {
        ...snapshot,
        projects: [p, { id: "elsewhere", title: "Speed Racer", workspaceRoot: "/elsewhere" }],
      },
    ),
    false,
  );
});
