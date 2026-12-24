/**
 * GitHub self-updater for Drift Hall (local desktop starter only).
 * Supports both git clones and public GitHub main.zip archives.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

const REPO_OWNER = "Consumer5000";
const REPO_NAME = "monarch-plaza-bison-cherry";
const BRANCH = "main";
const REPO_URL = `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
const META_PATH = path.join(os.homedir(), ".drift-hall", "install-meta.json");

const PRESERVE_PREFIXES = ["node_modules/", ".git/", ".env", ".drift-hall/"];

function hasGit(root = REPO_ROOT) {
  if (!fs.existsSync(path.join(root, ".git"))) return false;
  try {
    execFileSync("git", ["--version"], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

function readMeta() {
  try {
    return JSON.parse(fs.readFileSync(META_PATH, "utf8"));
  } catch {
    return {};
  }
}

function writeMeta(data) {
  try {
    fs.mkdirSync(path.dirname(META_PATH), { recursive: true });
    fs.writeFileSync(META_PATH, JSON.stringify(data, null, 2));
  } catch {
    /* non-fatal */
  }
}

function shouldPreserve(relPosix) {
  return PRESERVE_PREFIXES.some(
    (prefix) => relPosix === prefix.replace(/\/$/, "") || relPosix.startsWith(prefix),
  );
}

function copyDirFiltered(srcRoot, currentDir, destRoot) {
  for (const entry of fs.readdirSync(currentDir, { withFileTypes: true })) {
    const full = path.join(currentDir, entry.name);
    const rel = path.relative(srcRoot, full).split(path.sep).join("/");
    if (shouldPreserve(rel)) continue;
    if (entry.isDirectory()) {
      copyDirFiltered(srcRoot, full, destRoot);
    } else if (entry.isFile()) {
      const dest = path.join(destRoot, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(full, dest);
    }
  }
}

export async function checkForUpdates(root = REPO_ROOT) {
  const checkedAt = new Date().toISOString();

  if (hasGit(root)) {
    let currentSha = "unknown";
    let branch = BRANCH;
    let dirty = false;
    try {
      const shaRes = await execFileAsync("git", ["rev-parse", "--short=7", "HEAD"], {
        cwd: root,
        windowsHide: true,
      });
      currentSha = shaRes.stdout.trim() || "unknown";
      const brRes = await execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
        cwd: root,
        windowsHide: true,
      });
      branch = brRes.stdout.trim() || BRANCH;
      const stRes = await execFileAsync("git", ["status", "--porcelain", "--untracked-files=no"], {
        cwd: root,
        windowsHide: true,
      });
      dirty = Boolean(stRes.stdout.trim());

      await execFileAsync("git", ["fetch", "origin", BRANCH, "--quiet"], {
        cwd: root,
        timeout: 20000,
        windowsHide: true,
      });
      const latestRes = await execFileAsync("git", ["rev-parse", "--short=7", `origin/${BRANCH}`], {
        cwd: root,
        windowsHide: true,
      });
      const latestSha = latestRes.stdout.trim() || currentSha;
      const behindRes = await execFileAsync("git", ["rev-list", "--count", `HEAD..origin/${BRANCH}`], {
        cwd: root,
        windowsHide: true,
      });
      const behindCount = parseInt(behindRes.stdout.trim(), 10) || 0;
      const commits = [];

      if (behindCount > 0) {
        const logRes = await execFileAsync(
          "git",
          ["log", "--format=%h%x1f%s%x1f%cr", "-n", "8", `HEAD..origin/${BRANCH}`],
          { cwd: root, windowsHide: true },
        );
        for (const line of logRes.stdout.split(/\r?\n/)) {
          const [sha, message, date] = line.split("\x1f");
          if (sha && message) commits.push({ sha, message, date: date || "" });
        }
      }

      return {
        installMode: "git",
        branch,
        currentSha,
        latestSha,
        behindCount,
        updateAvailable: behindCount > 0,
        dirty,
        commits,
        repoUrl: REPO_URL,
        checkedAt,
        error: null,
      };
    } catch (err) {
      return {
        installMode: "git",
        branch,
        currentSha,
        latestSha: currentSha,
        behindCount: 0,
        updateAvailable: false,
        dirty,
        commits: [],
        repoUrl: REPO_URL,
        checkedAt,
        error: `Could not reach GitHub: ${String(err?.message || err).split("\n")[0]}`,
      };
    }
  }

  // Public ZIP fallback
  const meta = readMeta();
  const localFull = meta.sha || "";
  const currentSha = localFull ? localFull.slice(0, 7) : "zip";
  try {
    const resp = await fetch(
      `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/commits?sha=${BRANCH}&per_page=8`,
      {
        headers: {
          "User-Agent": "drift-hall/1.0",
          Accept: "application/vnd.github+json",
        },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!resp.ok) throw new Error(`GitHub API HTTP ${resp.status}`);
    const list = await resp.json();
    if (!Array.isArray(list) || list.length === 0) throw new Error("No commits returned.");
    const latestFull = String(list[0].sha || "");
    const latestSha = latestFull.slice(0, 7);
    const commits = [];
    for (const item of list) {
      const full = String(item.sha || "");
      if (localFull && full === localFull) break;
      commits.push({
        sha: full.slice(0, 7),
        message: String(item.commit?.message || "").split("\n")[0],
        date: String(item.commit?.committer?.date || "").slice(0, 10),
      });
    }
    const updateAvailable = Boolean(localFull && latestFull !== localFull);
    return {
      installMode: "zip",
      branch: BRANCH,
      currentSha,
      latestSha,
      behindCount: updateAvailable ? Math.max(1, commits.length) : 0,
      updateAvailable,
      dirty: false,
      commits: updateAvailable ? commits.slice(0, 8) : [],
      repoUrl: REPO_URL,
      checkedAt,
      error: localFull
        ? null
        : "Installed from ZIP without baseline SHA. Clone with git for automatic diff detection.",
    };
  } catch (err) {
    return {
      installMode: "zip",
      branch: BRANCH,
      currentSha,
      latestSha: currentSha,
      behindCount: 0,
      updateAvailable: false,
      dirty: false,
      commits: [],
      repoUrl: REPO_URL,
      checkedAt,
      error: `Could not check GitHub: ${String(err?.message || err)}`,
    };
  }
}

export async function applyUpdate(root = REPO_ROOT) {
  const prevLock = fs.existsSync(path.join(root, "package-lock.json"))
    ? fs.readFileSync(path.join(root, "package-lock.json"), "utf8")
    : "";
  let updatedToSha = "latest";

  if (hasGit(root)) {
    const stRes = await execFileAsync("git", ["status", "--porcelain", "--untracked-files=no"], {
      cwd: root,
      windowsHide: true,
    });
    if (stRes.stdout.trim()) {
      return {
        ok: false,
        updatedToSha: "",
        message: "Tracked local files have uncommitted changes. Commit or stash them before updating.",
        needsRestart: false,
        depsChanged: false,
      };
    }
    await execFileAsync("git", ["pull", "--ff-only", "origin", BRANCH], {
      cwd: root,
      timeout: 60000,
      windowsHide: true,
    });
    const shaRes = await execFileAsync("git", ["rev-parse", "--short=7", "HEAD"], {
      cwd: root,
      windowsHide: true,
    });
    updatedToSha = shaRes.stdout.trim() || "latest";
  } else {
    const metaResp = await fetch(
      `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/commits/${BRANCH}`,
      { headers: { "User-Agent": "drift-hall/1.0" } },
    );
    let fullSha = "";
    let latestMsg = "";
    if (metaResp.ok) {
      const md = await metaResp.json();
      fullSha = String(md.sha || "");
      latestMsg = String(md.commit?.message || "").split("\n")[0];
    }

    const zipResp = await fetch(
      `https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/refs/heads/${BRANCH}.zip`,
      { headers: { "User-Agent": "drift-hall/1.0" } },
    );
    if (!zipResp.ok) throw new Error(`Download failed with HTTP ${zipResp.status}`);
    const zipBuf = Buffer.from(await zipResp.arrayBuffer());
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "drift-upd-"));
    const zipPath = path.join(tmpDir, "update.zip");
    fs.writeFileSync(zipPath, zipBuf);

    const extractDir = path.join(tmpDir, "extracted");
    fs.mkdirSync(extractDir, { recursive: true });
    if (process.platform === "win32") {
      const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`;
      await execFileAsync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], {
        windowsHide: true,
      });
    } else {
      await execFileAsync("python3", ["-m", "zipfile", "-e", zipPath, extractDir]);
    }
    const topDirs = fs
      .readdirSync(extractDir)
      .map((n) => path.join(extractDir, n))
      .filter((p) => fs.statSync(p).isDirectory());
    if (topDirs.length === 0) throw new Error("Extracted archive was empty");
    copyDirFiltered(topDirs[0], topDirs[0], root);
    fs.rmSync(tmpDir, { recursive: true, force: true });

    writeMeta({ sha: fullSha, message: latestMsg, updatedAt: new Date().toISOString() });
    updatedToSha = fullSha ? fullSha.slice(0, 7) : "latest";
  }

  const nextLock = fs.existsSync(path.join(root, "package-lock.json"))
    ? fs.readFileSync(path.join(root, "package-lock.json"), "utf8")
    : "";
  const depsChanged = prevLock !== nextLock;

  return {
    ok: true,
    updatedToSha,
    message: `Updated to ${updatedToSha}. Restarting Drift Hall…`,
    needsRestart: true,
    depsChanged,
  };
}
