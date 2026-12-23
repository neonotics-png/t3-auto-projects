import { matcher } from "./matching.mjs";
import { watch } from "./watcher.mjs";
import { connect, home } from "./client.mjs";
import { organize, verifyFolder } from "./organizer.mjs";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
const root = resolve(home, "scratch");
const mode = process.argv[2] || "--dry-run";
if (!["--watch", "--once", "--dry-run"].includes(mode))
  throw Error("Use --dry-run, --once or --watch");
async function scan() {
  const c = await connect();
  try {
    if (mode === "--watch") {
      await watch(c, root);
      return;
    }
    const { snapshot } = await c.call("orchestration.subscribeShell");
    if (!snapshot?.threads || !snapshot.projects) throw Error("Unsupported T3 protocol");
    await organize(
      snapshot,
      root,
      mode === "--dry-run" ? null : (threadId) => c.call("projects.createFromThread", { threadId }),
      console.log,
      matcher(c),
      verifyFolder(c),
    );
  } finally {
    c.close();
  }
}
do {
  try {
    await scan();
  } catch (e) {
    if (mode !== "--watch") {
      console.error("Scan failed", e.code || e.name);
      process.exitCode = 1;
    } else if (e.code !== "ENOENT") console.error("Waiting for T3", e.code || e.name);
  }
  if (mode === "--watch") await wait(15000);
} while (mode === "--watch");
