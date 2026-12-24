/**
 * Starts Drift Hall on this computer and opens it as a clean desktop app window.
 * Supports --silent (logs to ~/.drift-hall/server.log), --no-open, and automatic restart on exit code 75.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const viteJs = join(root, "node_modules", "vite", "bin", "vite.js");
const port = 8787;
const url = `http://127.0.0.1:${port}/`;
const RESTART_EXIT_CODE = 75;

const args = process.argv.slice(2);
const silent = args.includes("--silent");
const noOpen = args.includes("--no-open") || process.env.DRIFT_NO_OPEN === "1";
const dropped = args.find((a) => !a.startsWith("--"));

const stateDir = join(homedir(), ".drift-hall");
const stampFile = join(stateDir, "deps-stamp.json");

function setupSilentLog() {
  if (!silent) return null;
  try {
    mkdirSync(stateDir, { recursive: true });
    return openSync(join(stateDir, "server.log"), "a");
  } catch {
    return null;
  }
}

function lockHash() {
  try {
    return createHash("sha1")
      .update(readFileSync(join(root, "package-lock.json")))
      .digest("hex");
  } catch {
    return "";
  }
}

function readStamp() {
  try {
    return JSON.parse(readFileSync(stampFile, "utf8"));
  } catch {
    return {};
  }
}

function writeStamp(data) {
  try {
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(stampFile, JSON.stringify(data, null, 2));
  } catch {
    /* non-fatal */
  }
}

function openBrowser(target) {
  if (noOpen) return;
  const platform = process.platform;
  if (platform === "win32") {
    const candidates = [
      join(process.env["PROGRAMFILES(X86)"] || "", "Microsoft/Edge/Application/msedge.exe"),
      join(process.env.PROGRAMFILES || "", "Microsoft/Edge/Application/msedge.exe"),
      join(process.env.PROGRAMFILES || "", "Google/Chrome/Application/chrome.exe"),
      join(process.env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe"),
    ];
    for (const exe of candidates) {
      if (exe && existsSync(exe)) {
        spawn(exe, [`--app=${target}`, "--window-size=1320,860"], {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
        }).unref();
        return;
      }
    }
    spawn("cmd", ["/c", "start", "", target], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    return;
  }
  const command = platform === "darwin" ? "open" : "xdg-open";
  spawn(command, [target], { detached: true, stdio: "ignore" }).unref();
}

async function alreadyUp() {
  try {
    const response = await fetch(`${url}api/local/status`, { signal: AbortSignal.timeout(700) });
    if (!response.ok) return false;
    const body = await response.json();
    return body?.local === true;
  } catch {
    return false;
  }
}

function ensureDeps(forceCheck = false) {
  const hash = lockHash();
  const stamp = readStamp();
  const missingVite = !existsSync(viteJs);
  const hashChanged = forceCheck && hash && stamp.lockHash !== hash;
  if (!missingVite && !hashChanged) return true;

  if (!silent) console.log("First-time setup / updating dependencies. Leave this window open.");
  const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
  const result = spawnSync(npmCmd, ["install"], {
    cwd: root,
    stdio: silent ? "ignore" : "inherit",
    shell: process.platform === "win32",
  });
  if (result.status === 0) {
    writeStamp({ lockHash: hash });
    return true;
  }
  return false;
}

if (!noOpen && (await alreadyUp())) {
  if (dropped) {
    await fetch(`${url}api/local/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: dropped }),
    });
  }
  openBrowser(url);
  if (!silent) console.log("Drift Hall is already open in your browser.");
  process.exit(0);
}

if (!ensureDeps(false)) {
  if (!silent) console.log("Setup did not finish. Check the messages above, then double-click the starter again.");
  process.exit(1);
}

const logFd = setupSilentLog();
let activeChild = null;
let shuttingDown = false;

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    shuttingDown = true;
    activeChild?.kill(signal);
  });
}

function runServer(alreadyOpened) {
  const env = { ...process.env, DRIFT_LOCAL: "1" };
  if (dropped && !alreadyOpened) env.DRIFT_FOLDER = dropped;

  const child = spawn(
    process.execPath,
    [join(root, "scripts", "with-app-env.mjs"), process.execPath, viteJs, "dev"],
    {
      cwd: root,
      env,
      stdio: logFd != null ? ["ignore", logFd, logFd] : "inherit",
      windowsHide: silent,
    },
  );
  activeChild = child;

  let opened = alreadyOpened;
  const timer = setInterval(() => {
    if (opened) return;
    void alreadyUp().then((up) => {
      if (!up || opened) return;
      opened = true;
      clearInterval(timer);
      openBrowser(url);
      if (!silent) {
        console.log("\nDrift Hall is open.");
        console.log("Leave this window open while you walk the hall, or use Settings → Quit.\n");
      }
    });
  }, 400);

  child.on("exit", (code) => {
    clearInterval(timer);
    if (!shuttingDown && code === RESTART_EXIT_CODE) {
      if (!silent) console.log("\nApplying update and restarting Drift Hall…\n");
      ensureDeps(true);
      setTimeout(() => runServer(true), 250);
      return;
    }
    process.exit(code ?? 0);
  });
}

runServer(false);
