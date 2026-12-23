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
  const sibling = { ...t, id: "b", activeRunId: "run" };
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
