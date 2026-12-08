#!/usr/bin/env node
/**
 * 小鸭壁纸桌面端构建脚本（零额外 npm 依赖）。
 *
 * 流程：
 *   1. 运行 `node build.mjs` 生成 原型/小鸭骑行.html；
 *   2. 复制为 desktop/frontend/index.html（并在缺失时生成 icons/icon.ico）；
 *   3. 在 desktop/ 运行 `npm run build`（tauri build --no-bundle）；
 *   4. 把 target/release 下的 exe 复制到 dist/小鸭壁纸.exe 并校验大小。
 *
 * 用法：node scripts/build-desktop.mjs
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PROTOTYPE_FILE = join(ROOT, "原型", "小鸭骑行.html");
const DESKTOP_DIR = join(ROOT, "desktop");
const FRONTEND_DIR = join(DESKTOP_DIR, "frontend");
const FRONTEND_FILE = join(FRONTEND_DIR, "index.html");
const RELEASE_DIR = join(DESKTOP_DIR, "src-tauri", "target", "release");
const ICON_DIR = join(DESKTOP_DIR, "src-tauri", "icons");
const ICON_FILE = join(ICON_DIR, "icon.ico");
const DIST_DIR = join(ROOT, "dist");
const DIST_FILE = join(DIST_DIR, "小鸭壁纸.exe");
const EXPECTED_EXE = join(RELEASE_DIR, "duck-wallpaper.exe");
const MIN_EXE_BYTES = 1024 * 1024;
const MB = 1024 * 1024;

function fail(message) {
  console.error(`[desktop] 错误：${message}`);
  process.exit(1);
}

function checkResult(label, result) {
  if (result.error) {
    fail(`${label}启动失败：${result.error.message}`);
  }
  if (result.status !== 0) {
    const reason =
      result.signal !== null
        ? `被信号 ${result.signal} 终止`
        : `退出码 ${result.status}`;
    fail(`${label}失败（${reason}）`);
  }
}

function run(label, command, args, cwd) {
  console.log(`[desktop] ${label}：${command} ${args.join(" ")}（cwd=${cwd}）`);
  checkResult(label, spawnSync(command, args, { cwd, stdio: "inherit" }));
}

function runShell(label, commandLine, cwd) {
  console.log(`[desktop] ${label}：${commandLine}（cwd=${cwd}）`);
  checkResult(
    label,
    spawnSync(commandLine, { cwd, stdio: "inherit", shell: true }),
  );
}

function findBuiltExe() {
  if (!existsSync(RELEASE_DIR)) {
    fail(`找不到 Tauri 构建输出目录：${RELEASE_DIR}`);
  }

  if (existsSync(EXPECTED_EXE)) return EXPECTED_EXE;

  const candidates = readdirSync(RELEASE_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".exe"))
    .map((entry) => {
      const filePath = join(RELEASE_DIR, entry.name);
      return { path: filePath, size: statSync(filePath).size };
    })
    .sort((a, b) => b.size - a.size);

  if (candidates.length === 0) {
    fail(`在 ${RELEASE_DIR} 中没有找到任何 .exe 产物`);
  }

  console.log(
    `[desktop] 未找到预期文件名 duck-wallpaper.exe，改用实际产物：${candidates[0].path}`,
  );
  return candidates[0].path;
}

/**
 * T-112：小鸭主题应用图标（零依赖生成，可重复构建）。
 *
 * 设计：透明背景的小黄鸭（身体 + 头 + 尾巴 + 橙色嘴 + 深色眼睛 +
 * 深黄翅膀），整体使用深棕描边保证在浅色任务栏/标题栏上也有对比。
 * 16px 下保留嘴、眼睛与翅膀三种识别特征。
 *
 * 产物：
 * - icons/icon.ico：16/24/32/48/64/128/256 共 7 个 32bpp 带 alpha 的
 *   BMP 条目（兼容 Windows 资源编译器与旧版 LoadIcon）；
 * - icons/32x32.png、icons/128x128.png、icons/128x128@2x.png；
 * - icons/.icon-version：设计版本戳，版本不匹配时强制重新生成。
 *
 * 每个尺寸独立按 16x（<=32px）或 8x 超采样渲染再降采样，边缘带
 * 部分透明，不是简单缩放。
 */
const ICON_VERSION = "t112-1";
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const PNG_ICONS = [
  { name: "32x32.png", size: 32 },
  { name: "128x128.png", size: 128 },
  { name: "128x128@2x.png", size: 256 },
];
const ICON_STAMP = join(ICON_DIR, ".icon-version");

const OUTLINE = [64, 42, 14, 255];
const BODY = [250, 201, 71, 255];
const HEAD = [255, 211, 82, 255];
const WING = [226, 160, 45, 255];
const BEAK_UPPER = [247, 146, 39, 255];
const BEAK_LOWER = [213, 112, 24, 255];
const EYE = [40, 31, 46, 255];
const EYE_SHINE = [255, 246, 214, 255];
const BODY_SHINE = [255, 221, 120, 255];

function inEllipse(x, y, cx, cy, rx, ry) {
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  return dx * dx + dy * dy <= 1;
}

function inRotatedEllipse(x, y, cx, cy, rx, ry, degrees) {
  const angle = (-degrees * Math.PI) / 180;
  const dx = x - cx;
  const dy = y - cy;
  const u = dx * Math.cos(angle) - dy * Math.sin(angle);
  const v = dx * Math.sin(angle) + dy * Math.cos(angle);
  return (u / rx) ** 2 + (v / ry) ** 2 <= 1;
}

function inTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNegative && hasPositive);
}

/** 64x64 设计坐标系中的小鸭颜色；透明返回 null。 */
function duckColor(x, y) {
  const inSilhouette =
    inEllipse(x, y, 27.5, 41.5, 21.5, 14.4) ||
    inEllipse(x, y, 43, 23.5, 15.2, 15.2) ||
    inEllipse(x, y, 55, 29.5, 6.3, 5.4) ||
    inTriangle(x, y, 13.5, 40.8, 1.5, 31, 14, 26.8);
  if (!inSilhouette) return null;

  // 嘴：先画下喙，再画上喙，形成一条可辨识的嘴缝。
  if (inEllipse(x, y, 54.8, 31.2, 4.2, 2.0)) return BEAK_LOWER;
  if (inEllipse(x, y, 55.2, 28.5, 4.8, 2.3)) return BEAK_UPPER;
  if (inEllipse(x, y, 55, 29.5, 5.0, 4.2)) return BEAK_UPPER;

  // 眼睛在头部之上。
  if (inEllipse(x, y, 47.8, 19.0, 2.55, 2.55)) return EYE;
  if (inEllipse(x, y, 48.5, 18.2, 0.85, 0.85)) return EYE_SHINE;

  if (inEllipse(x, y, 43, 23.5, 14.0, 14.0)) return HEAD;

  if (inRotatedEllipse(x, y, 26.5, 41.5, 9.8, 5.8, -16)) return WING;
  if (inRotatedEllipse(x, y, 21, 36.5, 5.5, 2.8, -18)) return BODY_SHINE;

  const inBody =
    inEllipse(x, y, 27.5, 41.5, 20.3, 13.1) ||
    inTriangle(x, y, 12.6, 40, 2.4, 30.7, 13.2, 28.2);
  if (inBody) return BODY;

  return OUTLINE;
}

/** 渲染指定尺寸的 RGBA 像素（透明背景 + 超采样边缘）。 */
function renderDuck(size) {
  const scale = size <= 32 ? 16 : 8;
  const samples = scale * scale;
  const pixels = Buffer.alloc(size * size * 4);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let red = 0;
      let green = 0;
      let blue = 0;
      let covered = 0;
      // 目标像素映射回 64x64 设计坐标系（含超采样偏移）。
      const unit = 64 / (size * scale);

      for (let sy = 0; sy < scale; sy += 1) {
        const ny = (y * scale + sy + 0.5) * unit;
        for (let sx = 0; sx < scale; sx += 1) {
          const nx = (x * scale + sx + 0.5) * unit;
          const color = duckColor(nx, ny);
          if (!color) continue;
          covered += 1;
          red += color[0];
          green += color[1];
          blue += color[2];
        }
      }

      if (covered === 0) continue;
      const offset = (y * size + x) * 4;
      pixels[offset] = Math.round(red / covered);
      pixels[offset + 1] = Math.round(green / covered);
      pixels[offset + 2] = Math.round(blue / covered);
      pixels[offset + 3] = Math.round((covered / samples) * 255);
    }
  }

  return pixels;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let value = n;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[n] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let value = 0xffffffff;
  for (const byte of buffer) {
    value = CRC_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBytes = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 0);
  return Buffer.concat([length, typeBytes, data, crc]);
}

function encodePng(size, rgba) {
  const rowBytes = size * 4;
  const raw = Buffer.alloc((rowBytes + 1) * size);
  for (let y = 0; y < size; y += 1) {
    const target = y * (rowBytes + 1);
    raw[target] = 0; // filter: none
    rgba.copy(raw, target + 1, y * rowBytes, (y + 1) * rowBytes);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", deflateSync(raw, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 32bpp ICO 单条目：BITMAPINFOHEADER + 自底向上 BGRA + AND 掩码。 */
function icoEntryImage(size, rgba) {
  const maskRowBytes = Math.ceil(size / 32) * 4;
  const maskBytes = maskRowBytes * size;
  const image = Buffer.alloc(40 + size * size * 4 + maskBytes);

  image.writeUInt32LE(40, 0); // biSize
  image.writeInt32LE(size, 4); // biWidth
  image.writeInt32LE(size * 2, 8); // biHeight（XOR + AND 两张图）
  image.writeUInt16LE(1, 12); // biPlanes
  image.writeUInt16LE(32, 14); // biBitCount
  image.writeUInt32LE(0, 16); // BI_RGB
  image.writeUInt32LE(size * size * 4, 20); // biSizeImage

  const bitmapOffset = 40;
  const maskOffset = bitmapOffset + size * size * 4;
  for (let y = 0; y < size; y += 1) {
    const sourceRow = size - 1 - y;
    for (let x = 0; x < size; x += 1) {
      const source = (sourceRow * size + x) * 4;
      const target = bitmapOffset + (y * size + x) * 4;
      image[target] = rgba[source + 2];
      image[target + 1] = rgba[source + 1];
      image[target + 2] = rgba[source];
      image[target + 3] = rgba[source + 3];
      if (rgba[source + 3] < 128) {
        image[maskOffset + y * maskRowBytes + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  return image;
}

function buildIco(images) {
  const headerBytes = 6 + images.length * 16;
  const entries = [];
  let offset = headerBytes;

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry[0] = size === 256 ? 0 : size;
    entry[1] = size === 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += data.length;
  }

  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

function inspectIco(path) {
  try {
    const buffer = readFileSync(path);
    if (buffer.length < 6 || buffer.readUInt16LE(0) !== 0 || buffer.readUInt16LE(2) !== 1) {
      return null;
    }
    const count = buffer.readUInt16LE(4);
    if (count <= 0 || buffer.length < 6 + count * 16) return null;

    const entries = [];
    for (let index = 0; index < count; index += 1) {
      const base = 6 + index * 16;
      const width = buffer[base] === 0 ? 256 : buffer[base];
      const height = buffer[base + 1] === 0 ? 256 : buffer[base + 1];
      const bitCount = buffer.readUInt16LE(base + 6);
      const bytes = buffer.readUInt32LE(base + 8);
      const offset = buffer.readUInt32LE(base + 12);
      if (width !== height || bitCount !== 32) return null;
      if (offset + bytes > buffer.length || bytes < 40) return null;
      entries.push(width);
    }

    return { bytes: buffer.length, entries };
  } catch (error) {
    return null;
  }
}

function inspectPng(path) {
  try {
    const buffer = readFileSync(path);
    if (buffer.length < 24) return null;
    const signature = buffer.subarray(0, 8).toString("hex");
    if (signature !== "89504e470d0a1a0a") return null;
    if (buffer.subarray(12, 16).toString("ascii") !== "IHDR") return null;
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
  } catch (error) {
    return null;
  }
}

/** 版本戳、多尺寸 ICO 与 PNG 都存在且尺寸正确时视为最新。 */
function iconAssetsCurrent() {
  if (!existsSync(ICON_FILE)) return false;
  try {
    if (
      !existsSync(ICON_STAMP) ||
      readFileSync(ICON_STAMP, "utf8").trim() !== ICON_VERSION
    ) {
      return false;
    }
  } catch (error) {
    return false;
  }

  const ico = inspectIco(ICON_FILE);
  if (!ico || ico.bytes < 150 * 1024) return false;
  if (ico.entries.join(",") !== ICO_SIZES.join(",")) return false;

  for (const asset of PNG_ICONS) {
    const file = join(ICON_DIR, asset.name);
    if (!existsSync(file) || statSync(file).size < 250) return false;
    const dimensions = inspectPng(file);
    if (
      !dimensions ||
      dimensions.width !== asset.size ||
      dimensions.height !== asset.size
    ) {
      return false;
    }
  }

  return true;
}

function generateIconAssets() {
  mkdirSync(ICON_DIR, { recursive: true });

  const images = ICO_SIZES.map((size) => ({
    size,
    data: icoEntryImage(size, renderDuck(size)),
  }));
  const ico = buildIco(images);
  writeFileSync(ICON_FILE, ico);
  console.log(
    `[desktop] 已生成 icon.ico：${ICO_SIZES.join("/")}（${ico.length} 字节）`,
  );

  for (const asset of PNG_ICONS) {
    const png = encodePng(asset.size, renderDuck(asset.size));
    writeFileSync(join(ICON_DIR, asset.name), png);
    console.log(
      `[desktop] 已生成 ${asset.name}：${asset.size}x${asset.size}（${png.length} 字节）`,
    );
  }

  writeFileSync(ICON_STAMP, `${ICON_VERSION}\n`);
}

function ensureIcon() {
  if (iconAssetsCurrent()) {
    console.log(
      `[desktop] 图标资源已是最新（ICO ${ICO_SIZES.join("/")} + PNG），跳过生成`,
    );
    return;
  }

  console.log("[desktop] 生成小鸭主题图标（多尺寸 32bpp ICO + PNG）...");
  generateIconAssets();
  if (!iconAssetsCurrent()) {
    fail("图标生成后校验失败：尺寸/位深/透明通道不符合要求");
  }
}

function main() {
  // 仅重新生成图标（不触发 Tauri 构建），便于验证图标设计。
  if (process.argv.includes("--icons-only")) {
    ensureIcon();
    console.log("[desktop] 仅图标生成完成");
    return;
  }

  if (!existsSync(join(DESKTOP_DIR, "package.json"))) {
    fail(`缺少 desktop/package.json：${join(DESKTOP_DIR, "package.json")}`);
  }
  if (!existsSync(join(DESKTOP_DIR, "node_modules", "@tauri-apps", "cli"))) {
    fail("未安装 Tauri CLI 依赖，请先在 desktop/ 执行 npm install。");
  }

  run("生成原型", process.execPath, ["build.mjs"], ROOT);

  if (!existsSync(PROTOTYPE_FILE)) {
    fail(`原型 HTML 未生成：${PROTOTYPE_FILE}`);
  }

  mkdirSync(FRONTEND_DIR, { recursive: true });
  try {
    copyFileSync(PROTOTYPE_FILE, FRONTEND_FILE);
  } catch (error) {
    fail(`复制前端资源失败：${error.message}`);
  }
  console.log(`[desktop] 前端资源已复制：${FRONTEND_FILE}`);

  ensureIcon();

  if (process.platform === "win32") {
    // Node 在 Windows 上不能直接 spawn .cmd，必须走 shell。
    runShell("Tauri 构建", "npm run build", DESKTOP_DIR);
  } else {
    run("Tauri 构建", "npm", ["run", "build"], DESKTOP_DIR);
  }

  const builtExe = findBuiltExe();

  mkdirSync(DIST_DIR, { recursive: true });
  try {
    copyFileSync(builtExe, DIST_FILE);
  } catch (error) {
    fail(`复制 exe 到 dist 失败：${error.message}`);
  }

  if (!existsSync(DIST_FILE)) {
    fail(`dist 产物不存在：${DIST_FILE}`);
  }

  const size = statSync(DIST_FILE).size;
  if (size <= MIN_EXE_BYTES) {
    fail(
      `dist 产物大小异常：${DIST_FILE} 仅 ${size} 字节，要求大于 ${MIN_EXE_BYTES} 字节。`,
    );
  }

  console.log(`[desktop] 构建完成：${DIST_FILE}`);
  console.log(`[desktop] 产物大小：${size} 字节（${(size / MB).toFixed(2)} MB）`);
}

main();
