import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const noise =
  /^(?:node_modules|__pycache__|venv|coverage|target|tmp|cache|vendor|dist|build|thumbs\.db|package-lock\.json|pnpm-lock\.yaml)$|(?:~|\.(?:log|tmp|temp|swp|bak|lock|pyc|part|crdownload))$/i;
export async function saved(folder) {
  const queue = [folder];
  for (let i = 0; i < queue.length && i < 256; i++) {
    const dir = queue[i];
    if (!(await lstat(dir)).isDirectory()) continue;
    for (const ent of await readdir(dir, { withFileTypes: true })) {
      if (ent.name.startsWith(".") || noise.test(ent.name)) continue;
      const path = join(dir, ent.name);
      if (ent.isDirectory() && queue.length < 256) queue.push(path);
      if (ent.isFile()) {
        const stat = await lstat(path);
        if (stat.isFile() && stat.size > 0) return true;
      }
    }
  }
  return false;
}
export function eligible(t, root, project) {
  return (
    project?.workspaceRoot === root &&
    !project.archivedAt &&
    !project.deletedAt &&
    t.projectId === project.id &&
    t.createdBy === "user" &&
    t.worktreePath &&
    dirname(resolve(t.worktreePath)) === root &&
    !t.archivedAt &&
    !t.deletedAt &&
    !t.handoff &&
    !t.delegatedFrom &&
    !t.workflowRun &&
    !t.lineage?.sideChat &&
    !t.lineage?.workflowStep &&
    t.lineage?.relationshipToParent !== "subagent" &&
    !t.activeRunId &&
    !t.pendingRuntimeRequest &&
    !t.titleRegeneration &&
    t.status === "completed" &&
    t.title?.trim() &&
    !/^(new thread|no project|untitled)$/i.test(t.title.trim())
  );
}
export async function ensureRepo(dir) {
  if (!(await lstat(dir)).isDirectory()) throw Error("Unsafe folder");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")),
  );
  const git = async (...args) =>
    (await run("git", args, { cwd: dir, env, timeout: 10000 })).stdout.trim();
  const dot = await lstat(join(dir, ".git")).catch((e) => {
    if (e.code !== "ENOENT") throw e;
  });
  if (dot?.isSymbolicLink()) throw Error("Unsafe Git metadata");
  if (!dot) {
    const parent = await git("rev-parse", "--show-toplevel").catch((e) => {
      if (e.code !== 128) throw e;
      return null;
    });
    if (parent) throw Error("Nested repository");
    await git("init", "--quiet", "--initial-branch=main");
  }
  if ((await realpath(await git("rev-parse", "--show-toplevel"))) !== (await realpath(dir)))
    throw Error("Unexpected repository root");
}
const pendingRepos = new Map();
export async function organize(snapshot, root, promote, report = console.log, classify) {
  if (promote)
    for (const [id, dir] of pendingRepos) {
      const project = snapshot.projects.find((p) => p.id === id);
      if (!project || project.workspaceRoot !== dir || project.archivedAt || project.deletedAt) {
        pendingRepos.delete(id);
        continue;
      }
      try {
        await ensureRepo(dir);
        pendingRepos.delete(id);
        report("repo-ready", id);
      } catch (e) {
        report("repo-deferred", id, e.code || e.name);
      }
    }
  const scratch = snapshot.projects.find((p) => p.workspaceRoot === root);
  if (!scratch) return;
  const done = new Set();
  for (const t of snapshot.threads) {
    if (!eligible(t, root, scratch) || done.has(t.worktreePath)) continue;
    const dir = t.worktreePath;
    if (
      snapshot.threads.some(
        (x) => x.worktreePath === dir && (x.activeRunId || x.pendingRuntimeRequest),
      )
    )
      continue;
    try {
      if (!(await saved(dir))) {
        if (classify && snapshot.threads.filter((x) => x.worktreePath === dir).length === 1)
          await classify(t, snapshot.projects, root, !!promote, report);
        continue;
      }
      const owner = snapshot.projects.find((p) => p.workspaceRoot === dir);
      if (owner?.archivedAt || owner?.deletedAt) continue;
      done.add(dir);
      if (!promote) {
        report("eligible", basename(dir));
        continue;
      }
      const result = await promote(t.id);
      if (!result?.projectId || result.projectId === scratch.id) throw Error("Missing destination");
      report("promoted", t.id, result.projectId);
      pendingRepos.set(result.projectId, dir);
      await ensureRepo(dir);
      pendingRepos.delete(result.projectId);
      report("repo-ready", result.projectId);
    } catch (e) {
      if (e.code !== "ENOENT") report("deferred", t.id, e.code || e.name);
    }
  }
}
