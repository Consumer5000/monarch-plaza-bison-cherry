import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");
export const ICON_PATH = path.join(REPO_ROOT, "public", "drift-hall.ico");

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(tag, data) {
  const tagBuf = Buffer.from(tag, "ascii");
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([tagBuf, data])), 0);
  return Buffer.concat([len, tagBuf, data, crcBuf]);
}

function renderDriftHallPng(size) {
  const stride = 1 + size * 4;
  const raw = Buffer.alloc(stride * size);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outer = size * 0.45;
  const border = Math.max(1.5, size * 0.055);

  for (let y = 0; y < size; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowOff + 1 + x * 4;
      const rad = size * 0.14;
      const dx = Math.abs(x - cx) - (outer - rad);
      const dy = Math.abs(y - cy) - (outer - rad);
      const sdf = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - rad;
      if (sdf > 0.7) continue;
      const alpha = sdf > -0.6 ? Math.round(Math.max(0, Math.min(1, (0.7 - sdf) / 1.3)) * 255) : 255;

      // Warm cream gallery stone + perspective corridor motif
      let r = 24;
      let g = 23;
      let b = 22;

      if (sdf > -border) {
        r = 228;
        g = 216;
        b = 196;
      } else {
        const nx = (x - cx) / (size * 0.36);
        const ny = (y - cy) / (size * 0.36);
        const inInnerHall = Math.abs(nx) < 0.42 && Math.abs(ny) < 0.48;
        const onDiag = Math.abs(Math.abs(nx) - Math.abs(ny)) < 0.06 && Math.abs(nx) >= 0.4;
        if (onDiag) {
          r = 196;
          g = 178;
          b = 152;
        } else if (inInnerHall) {
          const glow = Math.max(0, 1 - Math.hypot(nx * 1.4, ny * 1.3));
          r = Math.min(255, Math.round(212 + 38 * glow));
          g = Math.min(255, Math.round(196 + 44 * glow));
          b = Math.min(255, Math.round(168 + 52 * glow));
        } else {
          const shade = ny > 0 ? 48 : 34;
          r = shade;
          g = shade - 2;
          b = shade - 5;
        }
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function ensureIconFile(dest = ICON_PATH) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const sizes = [32, 64, 256];
  const pngs = sizes.map(renderDriftHallPng);
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);

  let offset = 6 + 16 * sizes.length;
  const entries = sizes.map((s, idx) => {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s;
    e[1] = s >= 256 ? 0 : s;
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(pngs[idx].length, 8);
    e.writeUInt32LE(offset, 12);
    offset += pngs[idx].length;
    return e;
  });

  fs.writeFileSync(dest, Buffer.concat([header, ...entries, ...pngs]));
  return dest;
}

export function installDesktopShortcut() {
  const icon = ensureIconFile();
  if (process.platform === "win32") {
    const vbsPath = path.join(REPO_ROOT, "Launch-Drift-Hall-Silent.vbs");
    const desktop = path.join(process.env.USERPROFILE || os.homedir(), "Desktop");
    const lnkPath = path.join(desktop, "Drift Hall.lnk");
    const esc = (s) => String(s).replace(/'/g, "''");
    const ps =
      "$ws = New-Object -ComObject WScript.Shell; " +
      `$s = $ws.CreateShortcut('${esc(lnkPath)}'); ` +
      "$s.TargetPath = 'wscript.exe'; " +
      `$s.Arguments = '"${esc(vbsPath)}"'; ` +
      `$s.WorkingDirectory = '${esc(REPO_ROOT)}'; ` +
      `$s.IconLocation = '${esc(icon)},0'; ` +
      "$s.Description = 'Drift Hall — Walkable Local Photo Gallery'; " +
      "$s.Save()";
    execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], {
      windowsHide: true,
    });
    return { ok: true, path: lnkPath, iconPath: icon };
  }

  const desktopDir = path.join(os.homedir(), "Desktop");
  fs.mkdirSync(desktopDir, { recursive: true });
  if (process.platform === "darwin") {
    const target = path.join(desktopDir, "Drift Hall.command");
    fs.writeFileSync(target, `#!/bin/bash\ncd '${REPO_ROOT}'\nexec node scripts/start-local.mjs\n`);
    fs.chmodSync(target, 0o755);
    return { ok: true, path: target, iconPath: icon };
  }

  const pngPath = path.join(REPO_ROOT, "public", "drift-hall-icon.png");
  fs.writeFileSync(pngPath, renderDriftHallPng(256));
  const target = path.join(desktopDir, "Drift Hall.desktop");
  fs.writeFileSync(
    target,
    [
      "[Desktop Entry]",
      "Type=Application",
      "Name=Drift Hall",
      "Comment=Walkable Local Photo Gallery",
      `Exec=node ${path.join(REPO_ROOT, "scripts", "start-local.mjs")}`,
      `Path=${REPO_ROOT}`,
      `Icon=${pngPath}`,
      "Terminal=false",
      "Categories=Graphics;Viewer;",
      "",
    ].join("\n"),
  );
  fs.chmodSync(target, 0o755);
  return { ok: true, path: target, iconPath: icon };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes("--icon-only")) {
    console.log(`Generated icon: ${ensureIconFile()}`);
  } else {
    const res = installDesktopShortcut();
    console.log(`Desktop shortcut created: ${res.path}`);
  }
}
