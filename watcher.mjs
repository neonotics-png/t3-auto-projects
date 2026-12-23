import { matcher } from "./matching.mjs";
import { organize, verifyFolder } from "./organizer.mjs";
export function update(state, event) {
  switch (event.kind) {
    case "snapshot":
      state.threads = new Map(event.snapshot.threads.map((t) => [t.id, t]));
      state.projects = new Map(event.snapshot.projects.map((p) => [p.id, p]));
      break;
    case "thread.updated":
      if (event.location === "active") state.threads.set(event.thread.id, event.thread);
      else state.threads.delete(event.thread.id);
      break;
    case "thread.removed":
      state.threads.delete(event.threadId);
      break;
    case "project.updated":
      state.projects.set(event.project.id, event.project);
      break;
    case "project.removed":
      state.projects.delete(event.projectId);
      break;
  }
}
export async function watch(c, root) {
  const classify = matcher(c);
  const state = { threads: new Map(), projects: new Map() };
  let running = false,
    timer;
  const flush = async () => {
    if (running) return;
    running = true;
    try {
      await organize(
        { threads: [...state.threads.values()], projects: [...state.projects.values()] },
        root,
        async (threadId) => {
          const result = await c.call("projects.createFromThread", { threadId });
          state.threads.delete(threadId);
          return result;
        },
        console.log,
        classify,
        verifyFolder(c),
      );
    } finally {
      running = false;
    }
  };
  const refresh = setInterval(flush, 30000);
  const reconnect = setTimeout(() => c.close(), 3300000);
  const deadline = setTimeout(() => c.close(), 15000);
  try {
    await c.watch((event) => {
      update(state, event);
      if (event.kind === "snapshot") {
        clearTimeout(deadline);
        console.log("Connected to T3");
      }
      if (!timer)
        timer = setTimeout(() => {
          timer = null;
          void flush();
        }, 750);
    });
  } finally {
    clearInterval(refresh);
    clearTimeout(reconnect);
    clearTimeout(deadline);
    clearTimeout(timer);
  }
}
