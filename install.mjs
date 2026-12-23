#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdir, copyFile, writeFile, lstat, readFile, rename, unlink } from "node:fs/promises";
const name = "t3-auto-projects";
const label = "io.github.neonotics-png." + name;
const source = dirname(fileURLToPath(import.meta.url));
const files = ["client.mjs", "main.mjs", "matching.mjs", "organizer.mjs", "watcher.mjs"];
const xml = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const unit = (s) =>
  '"' +
  s.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("$", "$$") +
  '"';
const ps = (s) => "'" + s.replaceAll("'", "''") + "'";
export function plan(platform, home, node, env) {
  const folder = join(home, ".t3-auto-projects");
  const main = join(folder, "main.mjs");
  const vars = {
    PATH: env.PATH,
    ...(env.T3CODE_HOME ? { T3CODE_HOME: env.T3CODE_HOME } : {}),
    ...(env.T3_BIN ? { T3_BIN: env.T3_BIN } : {}),
  };
  if (platform === "linux")
    return {
      folder,
      file: join(
        env.XDG_CONFIG_HOME || join(home, ".config"),
        "systemd",
        "user",
        name + ".service",
      ),
      body: `[Unit]
Description=T3 Auto Projects
[Service]
${Object.entries(vars)
  .map(([k, v]) => "Environment=" + unit(k + "=" + v))
  .join("\n")}
ExecStart=${unit(node)} ${unit(main)} --watch
Restart=on-failure
RestartSec=15
UMask=0077
[Install]
WantedBy=default.target
`,
    };
  if (platform === "darwin")
    return {
      folder,
      file: join(home, "Library", "LaunchAgents", label + ".plist"),
      body: `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(main)}</string><string>--watch</string></array>
<key>EnvironmentVariables</key><dict>${Object.entries(vars)
        .map(([k, v]) => "<key>" + k + "</key><string>" + xml(v) + "</string>")
        .join("")}</dict>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/></dict></plist>`,
    };
  if (platform === "win32")
    return {
      folder,
      body: `$ErrorActionPreference='Stop'
$a=New-ScheduledTaskAction -Execute ${ps(node)} -Argument ${ps('"' + main + '" --watch')}
$u=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$t=New-ScheduledTaskTrigger -AtLogOn -User $u
$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero)
if(Get-ScheduledTask -TaskName 't3-auto-projects' -ErrorAction SilentlyContinue){Stop-ScheduledTask -TaskName 't3-auto-projects'}
Register-ScheduledTask -TaskName '${name}' -Action $a -Trigger $t -Settings $s -User $u -Force | Out-Null
Start-ScheduledTask -TaskName '${name}'`,
    };
  throw Error("Unsupported platform");
}
export async function install() {
  const uninstall = process.argv.includes("--uninstall");
  const platform = process.platform;
  const env = {
    ...process.env,
    PATH: (process.env.PATH || "")
      .split(platform === "win32" ? ";" : ":")
      .filter((x) => x && !x.includes("node_modules"))
      .join(platform === "win32" ? ";" : ":"),
  };
  const { folder, file, body } = plan(platform, homedir(), process.execPath, env);
  const run = (cmd, ...args) => execFileSync(cmd, args, { stdio: "inherit", env });
  if (!uninstall) {
    run("git", "--version");
    run(process.execPath, join(source, "main.mjs"), "--dry-run");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    if (!(await lstat(folder)).isDirectory()) throw Error("Unsafe installation directory");
    for (const f of files) {
      const dest = join(folder, f);
      await copyFile(join(source, f), dest + ".new", 1);
      await rename(dest + ".new", dest);
    }
    await writeFile(
      join(folder, "settings.json"),
      JSON.stringify({ T3_BIN: env.T3_BIN, T3CODE_HOME: env.T3CODE_HOME }),
      { mode: 0o600 },
    );
  }
  if (platform === "win32") {
    run(
      "powershell.exe",
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      uninstall
        ? `Stop-ScheduledTask -TaskName '${name}'; Unregister-ScheduledTask -TaskName '${name}' -Confirm:$false`
        : body,
    );
  } else {
    const existing = await readFile(file, "utf8").catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (existing && !existing.includes("T3 Auto Projects") && !existing.includes(label))
      throw Error("Unrecognized service file");
    if (existing && platform === "darwin")
      try {
        execFileSync("launchctl", ["bootout", "gui/" + process.getuid(), file], {
          stdio: "ignore",
        });
      } catch (e) {
        if (![3, 113].includes(e.status)) throw e;
      }
    if (existing && platform === "linux" && (uninstall || (await lstat(file)).isSymbolicLink()))
      run("systemctl", "--user", "disable", "--now", name + ".service");
    if (uninstall) {
      await unlink(file).catch((e) => {
        if (e.code !== "ENOENT") throw e;
      });
    } else {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file + ".new", body, { flag: "wx", mode: 0o600 });
      await rename(file + ".new", file);
    }
    if (platform === "linux") {
      run("systemctl", "--user", "daemon-reload");
      if (!uninstall) {
        run("systemctl", "--user", "enable", name + ".service");
        run("systemctl", "--user", "restart", name + ".service");
        run("systemctl", "--user", "is-active", name + ".service");
      }
    } else if (!uninstall) run("launchctl", "bootstrap", "gui/" + process.getuid(), file);
  }
  console.log(
    uninstall
      ? "Auto-start removed. Projects and program files retained."
      : "T3 Auto Projects installed.",
  );
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL((await import("node:fs")).realpathSync(process.argv[1])).href
)
  await install();
