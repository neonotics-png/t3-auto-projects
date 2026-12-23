import { readFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { homedir } from "node:os";
export const home = process.env.T3CODE_HOME || join(homedir(), ".t3");
let session;
export async function connect() {
  const { origin, pid } = JSON.parse(
    await readFile(join(home, "userdata", "server-runtime.json"), "utf8"),
  );
  if (!/^http:\/\/(127\.0\.0\.1|\[::1\]):\d+$/.test(origin))
    throw Error("Expected loopback server");
  process.kill(pid, 0);
  if (!session || session.origin !== origin || session.until < Date.now()) {
    const { stdout } = await promisify(execFile)(
      process.env.T3_BIN || "t3",
      [
        "auth",
        "session",
        "issue",
        "--base-dir",
        home,
        "--label",
        "Auto Projects",
        "--scope",
        "orchestration:read",
        "--scope",
        "orchestration:operate",
        "--ttl",
        "1h",
        "--token-only",
      ],
      { timeout: 15000 },
    );
    session = { origin, token: stdout.trim(), until: Date.now() + 3500000 };
  }
  const response = await fetch(origin + "/api/auth/websocket-ticket/rpc", {
    method: "POST",
    headers: { authorization: "Bearer " + session.token },
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    if (response.status === 401) session = null;
    throw Error("Ticket status " + response.status);
  }
  const { ticket } = await response.json();
  const ws = new WebSocket(
    origin.replace("http:", "ws:") +
      "/ws?orchestrationProtocol=2&wsTicket=" +
      encodeURIComponent(ticket),
  );
  let id = 0;
  const pending = new Map();
  const fail = () => {
    for (const p of pending.values()) p.reject(Error("Disconnected"));
    pending.clear();
  };
  let heartbeat;
  let alive = true;
  ws.onclose = () => {
    clearInterval(heartbeat);
    fail();
  };
  ws.onmessage = ({ data }) => {
    for (const msg of [JSON.parse(data)].flat()) {
      alive = true;
      const p = pending.get(String(msg.requestId));
      if (!p) continue;
      if (msg._tag === "Chunk" && p.listener) {
        for (const event of msg.values) p.listener(event);
        ws.send(JSON.stringify({ _tag: "Ack", requestId: msg.requestId }));
        continue;
      }
      if (msg._tag === "Chunk") {
        p.resolve(msg.values[0]);
        ws.send(JSON.stringify({ _tag: "Interrupt", requestId: msg.requestId, interruptors: [] }));
      } else if (msg._tag === "Exit") {
        if (msg.exit._tag === "Success") p.resolve(msg.exit.value);
        else p.reject(Error("RPC refused " + p.tag));
      } else continue;
      pending.delete(String(msg.requestId));
    }
  };
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.close();
      reject(Error("Connect timeout"));
    }, 8000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(Error("Socket failure"));
    };
  });
  heartbeat = setInterval(() => {
    if (!alive) {
      ws.close();
      fail();
      return;
    }
    alive = false;
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ _tag: "Ping" }));
  }, 20000);
  return {
    close: () => ws.close(),
    watch: (listener) =>
      new Promise((resolve, reject) => {
        const key = String(++id);
        pending.set(key, { tag: "shell", listener, resolve, reject });
        ws.send(
          JSON.stringify({
            _tag: "Request",
            id: key,
            tag: "orchestration.subscribeShell",
            payload: {},
            headers: [],
          }),
        );
      }),
    call: (tag, payload = {}) =>
      new Promise((resolve, reject) => {
        const key = String(++id);
        const timer = setTimeout(() => {
          pending.delete(key);
          reject(Error("Timeout " + tag));
        }, 12000);
        pending.set(key, {
          tag,
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          reject: (e) => {
            clearTimeout(timer);
            reject(e);
          },
        });
        ws.send(JSON.stringify({ _tag: "Request", id: key, tag, payload, headers: [] }));
      }),
  };
}
