#!/usr/bin/env node
/**
 * prep-build.mjs - 构建前置检查与修复（npm run prebuild:win 调用）。
 *
 * 三件事：
 *   1. BOM 检查：app 下所有 js / mjs / cjs / json / html 若带 UTF-8 BOM
 *      则剥掉（Electron 主进程带 BOM 会报语法错误）。
 *   2. icon.ico 必须含 256x256 层：没有就用 build/icons/512x512.png
 *      补一层（Vista+ 支持 PNG 直嵌层，Windows 会自动缩放）。
 *   3. 关键文件存在性：electron-builder.yml / icon.ico / icon.icns /
 *      icons/512x512.png。
 *
 * 自动修复打印 [FIX]，纯检查打印 [OK] / [MISS]。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let fixes = 0;

const walk = (dir, exts, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
      walk(p, exts, out);
    } else if (exts.some((x) => e.name.toLowerCase().endsWith(x))) {
      out.push(p);
    }
  }
  return out;
};

/* ── 1) BOM 剥离 ── */
const files = [
  ...walk(path.join(ROOT, "app"), [".js", ".mjs", ".cjs", ".json", ".html"]),
  path.join(ROOT, "package.json"),
];
for (const f of files) {
  try {
    const buf = fs.readFileSync(f);
    if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
      fs.writeFileSync(f, buf.subarray(3));
      console.log(`[FIX] BOM stripped: ${path.relative(ROOT, f)}`);
      fixes++;
    }
  } catch { /* ignore */ }
}
console.log(`[OK] BOM check done (${files.length} files)`);

/* ── 2) icon.ico 补 256x256 层 ──
 * ICO 布局：6 字节头（含图像数）+ n x 16 字节目录项 + 图像数据依序排。
 * PNG 层目录项：宽/高写 0 表示 256，数据为 PNG 原样字节。 */
function readIcoEntries(buf) {
  const n = buf[4];
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = 6 + i * 16;
    out.push({
      w: buf[o] || 256,
      h: buf[o + 1] || 256,
      colorCount: buf[o + 2],
      planes: buf.readUInt16LE(o + 4),
      bitCount: buf.readUInt16LE(o + 6),
      size: buf.readUInt32LE(o + 8),
      offset: buf.readUInt32LE(o + 12),
      raw: buf.subarray(o, o + 16),
    });
  }
  return out;
}

function icoWithExtraPngLayer(origBuf, pngBuf) {
  const entries = readIcoEntries(origBuf);
  if (entries.some((e) => e.w >= 256 && e.h >= 256)) return origBuf;

  const newCount = entries.length + 1;
  const head = Buffer.from(origBuf.subarray(0, 6));
  head[4] = newCount;

  // 重新布局所有层
  const images = entries.map((e) => origBuf.subarray(e.offset, e.offset + e.size));
  images.push(pngBuf);

  const dirBufs = [];
  let offset = 6 + newCount * 16;
  // 旧层：保留原目录项，只重算 offset
  entries.forEach((e) => {
    const d = Buffer.from(e.raw);
    d.writeUInt32LE(offset, 12);
    dirBufs.push(d);
    offset += e.size;
  });
  // 新 256 层目录项
  const pngEntry = Buffer.alloc(16);
  pngEntry[0] = 0; pngEntry[1] = 0;            // 0 = 256
  pngEntry[2] = 0; pngEntry[3] = 0;            // 无色板
  pngEntry[4] = 0; pngEntry[5] = 0;            // 保留
  pngEntry.writeUInt16LE(1, 4);                // planes
  pngEntry.writeUInt16LE(32, 6);               // bitCount
  pngEntry.writeUInt32LE(pngBuf.length, 8);    // data size
  pngEntry.writeUInt32LE(offset, 12);          // data offset
  dirBufs.push(pngEntry);

  return Buffer.concat([head, ...dirBufs, ...images]);
}

const icoPath = path.join(ROOT, "build", "icon.ico");
const pngPath = path.join(ROOT, "build", "icons", "512x512.png");
try {
  if (fs.existsSync(icoPath) && fs.existsSync(pngPath)) {
    const orig = fs.readFileSync(icoPath);
    const fixed = icoWithExtraPngLayer(orig, fs.readFileSync(pngPath));
    if (fixed !== orig) {
      fs.writeFileSync(icoPath, fixed);
      console.log(`[FIX] icon.ico: added 256px layer - ${fixed.length}B (was ${orig.length}B)`);
      fixes++;
    } else {
      console.log("[OK] icon.ico already has 256px layer");
    }
  } else {
    console.log(`[MISS] icon.ico or 512x512.png (ico: ${fs.existsSync(icoPath)}, png: ${fs.existsSync(pngPath)})`);
  }
} catch (e) {
  console.log(`[WARN] icon.ico failed: ${e.message}`);
}

/* ── 3) 关键文件存在性 ── */
for (const f of ["electron-builder.yml", "build/icon.ico", "build/icon.icns", "build/icons/512x512.png"]) {
  const p = path.join(ROOT, f);
  console.log(fs.existsSync(p) ? `[OK] ${f}` : `[MISS] ${f}`);
}

console.log(fixes ? `\nprep-build: ${fixes} fix(es) applied.` : "\nprep-build: clean.");
