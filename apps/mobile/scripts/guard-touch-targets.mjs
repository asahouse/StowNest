#!/usr/bin/env node
/**
 * 44dp 触摸热区守卫（issue #41 §1.4 / §8.6 第 15 条 / B 组 B8）。
 *
 * 口径：
 *  - `apps/mobile/src` 里**不允许**再出现 `min-h-[<44px]`（38/40/36/32/30/28 都在此列）。
 *    规范只认 `min-h-[44px]` 或以上；要更矮就改信息层级，不许压热区。
 *  - 32dp 是规范外漏网的两档之一（36/28 也是）：本脚本按**全量数值**扫，
 *    不按「38/40/32/30」四个值扫，避免下一次又有人写 `min-h-[42px]` 绕过。
 *
 * 为什么是 CI 静态检查（与 A7 z-index、C2 字号守卫同一思路）：热区散落是**代码形状**问题，
 * Playwright 只能证明「当前这条路径的按钮够大」，挡不住下一个人再写一个 `min-h-[38px]`。
 *
 * 输出格式（硬要求）：先打印允许集与扫描目录，再逐条打印 `文件:行号 → 片段 → 原因`。
 *
 * 用法（仓库根或 apps/mobile 下均可）：
 *   node apps/mobile/scripts/guard-touch-targets.mjs
 * 退出码：0 = 收敛；1 = 有违规（逐条打印 file:line）。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = join(MOBILE_ROOT, 'src');

/** 最小可点热区（§1.4 / §7.2 断言 3）：44dp = 44 CSS px */
const MIN_TOUCH_PX = 44;

const SCAN_EXTENSIONS = new Set(['.vue', '.ts', '.css']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__']);

const violations = [];
/** 命中统计：方便报告里直接贴「min-h-[44px] N 处、<44 0 处」 */
const histogram = new Map();

function violation(file, line, snippet, reason) {
  violations.push({ file: relative(process.cwd(), file), line, snippet: snippet.trim(), reason });
}

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stats = statSync(full);
    if (stats.isDirectory()) {
      walk(full);
      continue;
    }
    if (!SCAN_EXTENSIONS.has(full.slice(full.lastIndexOf('.')))) continue;
    scanFile(full);
  }
}

function scanFile(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    // `min-h-[38px]` / `min-height: 40px`（内联样式）两种写法都要覆盖
    for (const match of raw.matchAll(/min-h-\[(\d+)px\]/g)) {
      const value = Number(match[1]);
      histogram.set(value, (histogram.get(value) ?? 0) + 1);
      if (value < MIN_TOUCH_PX) {
        violation(
          file,
          lineNo,
          match[0],
          `${value}dp < ${MIN_TOUCH_PX}dp 可点下限（改成 min-h-[44px] 或改信息层级，不许压热区）`
        );
      }
    }
    for (const match of raw.matchAll(/min-height\s*:\s*(\d+)px/g)) {
      const value = Number(match[1]);
      histogram.set(value, (histogram.get(value) ?? 0) + 1);
      if (value < MIN_TOUCH_PX) {
        violation(file, lineNo, match[0], `${value}px < ${MIN_TOUCH_PX}px 可点下限（内联样式）`);
      }
    }
  });
}

function main() {
  console.log(`[touch-targets] 允许的最小可点热区 = ${MIN_TOUCH_PX}dp（min-h-[${MIN_TOUCH_PX}px] 及以上）`);
  console.log(`[touch-targets] 扫描目录 = ${relative(process.cwd(), SRC_ROOT)}`);
  walk(SRC_ROOT);

  const below = [...histogram.entries()].filter(([value]) => value < MIN_TOUCH_PX);
  const atLeast = [...histogram.entries()]
    .filter(([value]) => value >= MIN_TOUCH_PX)
    .sort((a, b) => a[0] - b[0]);
  console.log(
    `[touch-targets] 命中统计：${atLeast.length === 0 ? '（无）' : atLeast.map(([v, n]) => `min-h-[${v}px] ${n}`).join(' · ')}`
  );
  console.log(
    `[touch-targets] <${MIN_TOUCH_PX}dp 的命中 = ${
      below.length === 0 ? '0' : below.map(([v, n]) => `${v}px×${n}`).join(' · ')
    }`
  );

  if (violations.length === 0) {
    console.log(`[touch-targets] 全仓 min-h 已收敛到 ≥${MIN_TOUCH_PX}dp，<44 命中 = 0 ✓`);
    process.exit(0);
  }

  violations.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)));
  console.error(`[touch-targets] 违规 ${violations.length} 处（格式：文件:行号 → 片段 → 原因）：`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} → ${v.snippet} → ${v.reason}`);
  }
  console.error(
    `[touch-targets] 修复：把 min-h-[Npx] 改成 min-h-[${MIN_TOUCH_PX}px]；视觉上放不下就按 §6 改信息层级，` +
      '不要用 hot-44 之类的伪热区绕过 CI（运行时矩形断言量的是元素本身）。'
  );
  process.exit(1);
}

main();
