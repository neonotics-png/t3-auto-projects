import { isAbsolute, relative, sep, resolve } from "node:path";
import { lstat, readdir, realpath } from "node:fs/promises";
function contains(root, path) {
  const tail = relative(root, path);
  return tail !== "" && tail !== ".." && !tail.startsWith(".." + sep) && !isAbsolute(tail);
}
// Only completed edits are evidence. A file outside all known roots vetoes the move.
export async function matchProject(items, projects, root) {
  const paths = new Set();
  for (const item of items) {
    if (item.type !== "file_change" || item.status !== "completed") continue;
    const changes = item.changes?.length ? item.changes : [{ path: item.fileName }];
    for (const change of changes) {
      if (
        !change.path ||
        !isAbsolute(change.path) ||
        change.oldPath ||
        /delete|remove|rename/i.test(change.operation || "")
      )
        return;
      paths.add(change.path);
    }
  }
  if (!paths.size || paths.size > 512) return;
  const candidates = [];
  for (const p of projects) {
    if (!p.workspaceRoot || !isAbsolute(p.workspaceRoot) || resolve(p.workspaceRoot) === root)
      continue;
    const dir = await realpath(p.workspaceRoot).catch(() => null);
    if (dir) candidates.push({ dir, p });
  }
  let winner;
  for (const path of paths) {
    const info = await lstat(path).catch(() => null);
    if (!info?.isFile()) return;
    const canonical = await realpath(path);
    const owners = candidates
      .filter((x) => contains(x.dir, canonical) && contains(x.p.workspaceRoot, path))
      .sort((a, b) => b.dir.length - a.dir.length);
    const first = owners[0];
    if (
      !first ||
      first.dir === owners[1]?.dir ||
      first.p.archivedAt ||
      first.p.deletedAt ||
      (winner && winner.id !== first.p.id)
    )
      return;
    winner = first.p;
  }
  return winner;
}
export function matcher(client) {
  const cache = new Map();
  return async (t, projects, root, apply, report) => {
    const dir = t.worktreePath;
    if (!(await lstat(dir)).isDirectory() || (await readdir(dir)).length) return;
    const key = JSON.stringify([
      t.latestRunId,
      t.updatedAt,
      projects.map((p) => [p.id, p.workspaceRoot, p.archivedAt]),
    ]);
    const last = cache.get(t.id);
    if (last?.key === key && Date.now() - last.time < 300000) return;
    const projection = await client.call("orchestration.getThreadProjection", {
      threadId: t.id,
      fields: ["turnItems"],
    });
    if (projection.thread.projectId !== t.projectId || projection.thread.worktreePath !== dir)
      return;
    const target = await matchProject(projection.turnItems, projects, root);
    if (!target) {
      cache.set(t.id, { key, time: Date.now() });
      return;
    }
    if (!apply) {
      report("match", t.id, target.title);
      return;
    }
    // The provider might have started another turn during the lookup.
    const { snapshot } = await client.call("orchestration.subscribeShell");
    const fresh = snapshot.threads.find((x) => x.id === t.id);
    if (
      !fresh ||
      fresh.updatedAt !== t.updatedAt ||
      fresh.latestRunId !== t.latestRunId ||
      fresh.worktreePath !== dir ||
      fresh.projectId !== t.projectId ||
      fresh.status !== "completed" ||
      fresh.activeRunId ||
      fresh.pendingRuntimeRequest ||
      fresh.handoff ||
      !snapshot.projects.some(
        (p) => p.id === target.id && p.workspaceRoot === target.workspaceRoot && !p.archivedAt,
      ) ||
      (await readdir(dir)).length
    )
      return;
    const result = await client.call("threads.moveWorkspace", {
      threadId: t.id,
      target: { type: "project", projectId: target.id },
    });
    if (result.projectId !== target.id) throw Error("Unexpected destination");
    report("filed", t.id, result.projectId);
  };
}
