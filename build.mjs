#!/usr/bin/env node
/**
 * 零依赖构建脚本：把 src/ 源码与 vendor/Three.js 拼装成单文件 HTML。
 *
 * 用法：node build.mjs
 * 产物：原型/小鸭骑行.html
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(fileURLToPath(import.meta.url));
const SRC_DIR = join(ROOT, "src");
const THREE_FILE = join(ROOT, "vendor", "three.min.js");
const OUT_DIR = join(ROOT, "原型");
const OUT_FILE = join(OUT_DIR, "小鸭骑行.html");
const MB = 1024 * 1024;

function fail(message) {
  console.error(`[build] 错误：${message}`);
  process.exit(1);
}

function readRequired(filePath, label) {
  if (!existsSync(filePath)) {
    fail(`缺少${label}：${filePath}`);
  }
  try {
    return readFileSync(filePath, "utf8");
  } catch (error) {
    fail(`无法读取${label}：${filePath}（${error.message}）`);
  }
}

function readOptional(fileName) {
  const filePath = join(SRC_DIR, fileName);
  if (!existsSync(filePath)) return "";
  try {
    return readFileSync(filePath, "utf8");
  } catch (error) {
    fail(`无法读取可选源文件：${filePath}（${error.message}）`);
  }
}

/**
 * 移除 Three.js 首行的构建弃用警告。
 * r158 UMD 首行形如：
 *   console.warn('... deprecation ...'),
 *   随后是许可证注释，再跟一个匿名函数表达式。
 * 为了让剩余代码仍然是合法的逗号表达式，用 `void 0,` 替代该调用。
 */
function stripThreeDeprecationWarning(source) {
  const newlineIndex = source.indexOf("\n");
  const firstLine =
    newlineIndex === -1 ? source : source.slice(0, newlineIndex);

  if (!/^\s*console\.warn\(/.test(firstLine)) return source;

  const rest = newlineIndex === -1 ? "" : source.slice(newlineIndex + 1);

  if (/,\s*$/.test(firstLine)) {
    return `void 0,\n${rest}`;
  }

  return rest;
}

/** 防止内联脚本中的 `</script` 提前闭合标签。 */
function escapeInlineScript(source) {
  return source.replace(/<\/script/gi, "<\\/script");
}

function main() {
  const template = readRequired(join(SRC_DIR, "index.html"), " HTML 模板");
  const styles = readRequired(join(SRC_DIR, "styles.css"), "样式表");

  if (!existsSync(THREE_FILE)) {
    fail(
      "缺少 vendor/three.min.js。请先下载 Three.js r158 UMD：\n" +
        "  curl -sL https://unpkg.com/three@0.158.0/build/three.min.js -o vendor/three.min.js",
    );
  }

  let three = readRequired(THREE_FILE, " Three.js 运行时");
  if (!three.trim()) {
    fail("vendor/three.min.js 是空文件，无法内联。");
  }
  three = stripThreeDeprecationWarning(three);

  const logic = readOptional("logic.js");
  const scene = readOptional("scene.js");
  const ui = readOptional("ui.js");
  const desktopHost = readOptional("desktopHost.js");
  const mainScript = readOptional("main.js");

  const replacements = [
    ["<!-- INLINE:STYLES -->", styles],
    ["<!-- INLINE:THREE -->", escapeInlineScript(three)],
    ["<!-- INLINE:LOGIC -->", escapeInlineScript(logic)],
    ["<!-- INLINE:SCENE -->", escapeInlineScript(scene)],
    ["<!-- INLINE:UI -->", escapeInlineScript(ui)],
    ["<!-- INLINE:DESKTOP_HOST -->", escapeInlineScript(desktopHost)],
    ["<!-- INLINE:MAIN -->", escapeInlineScript(mainScript)],
  ];

  for (const [placeholder] of replacements) {
    const count = template.split(placeholder).length - 1;
    if (count !== 1) {
      fail(
        `模板占位符 ${placeholder} 应恰好出现 1 次，实际出现 ${count} 次。`,
      );
    }
  }

  let html = template;
  for (const [placeholder, content] of replacements) {
    html = html.split(placeholder).join(content);
  }

  mkdirSync(OUT_DIR, { recursive: true });

  const tempFile = join(OUT_DIR, `.小鸭骑行.html.${process.pid}.tmp`);
  try {
    writeFileSync(tempFile, html, "utf8");
    try {
      renameSync(tempFile, OUT_FILE);
    } catch (error) {
      // Windows 上已存在的目标文件偶尔会让 rename 失败，先删除再重试。
      if (error.code === "EEXIST" || error.code === "EPERM") {
        rmSync(OUT_FILE, { force: true });
        renameSync(tempFile, OUT_FILE);
      } else {
        throw error;
      }
    }
  } catch (error) {
    try {
      rmSync(tempFile, { force: true });
    } catch {
      // 清理失败时忽略，仅报告原始错误。
    }
    fail(`写入输出文件失败：${error.message}`);
  }

  const bytes = statSync(OUT_FILE).size;
  console.log(`[build] 构建完成：${OUT_FILE}`);
  console.log(
    `[build] 输出大小：${bytes} 字节（${(bytes / MB).toFixed(2)} MB）`,
  );
  if (bytes > 2 * MB) {
    console.warn(
      `[build] 警告：输出文件超过 2 MB（当前 ${(bytes / MB).toFixed(2)} MB），请检查是否内联了多余资源。`,
    );
  }
}

main();
