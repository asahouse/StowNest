#!/usr/bin/env node
/**
 * 字号 token 收敛守卫（issue #41 §2.2 / §8.6 / C2 / C9）。
 *
 * 口径：
 *  - `apps/mobile/src` 里**不允许**再出现任意 `text-[Npx]` / `text-[N.5px]`；
 *    只能使用 style.css 的 7 个字号工具类（text-display/h1/h2/body/label/caption/micro）。
 *  - 不允许 `font-size` / `line-height` 出现 `.5px`（半像素清零）。
 *  - 不允许 `font-size` 小于 11px（§2.2 硬下限）。
 *  - token 表必须齐全：3 档（默认 / 115 / 130）各 7 个字号 + 7 个行高，且全部整数 px；
 *    行高必须 ≥ 字号。
 *
 * 为什么是 CI 静态检查：字号散落是**代码形状**问题，运行时断言只能证明当前页面没写坏，
 * 挡不住下一个人再写一个 `text-[10.5px]`。A7 的 z-index 守卫同一思路。
 *
 * 输出格式（硬要求）：先打印允许集与「当前违规数」，再逐条打印 `文件:行号 → 片段 → 原因`。
 * 退出码：0 = 收敛；1 = 有违规。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = join(MOBILE_ROOT, 'src');
const STYLE_CSS = join(SRC_ROOT, 'style.css');

const FONT_TOKENS = ['display', 'h1', 'h2', 'body', 'label', 'caption', 'micro'];
const MIN_FONT_PX = 11;
/** 3 档：默认（100）/ 115 / 130。键为 data-fs-scale 选择器，null = :root 默认档 */
const SCALES = new Map([
  [null, '100'],
  ['115', '115'],
  ['130', '130']
]);

const SCAN_EXTENSIONS = new Set(['.vue', '.ts', '.css']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__']);

const violations = [];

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

    // 1) 任意 px 字号：text-[11px] / text-[10.5px] / text-[9.5px]
    for (const match of raw.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)) {
      violation(
        file,
        lineNo,
        match[0],
        `${match[1]}px 是硬编码字号，必须换成 text-display/h1/h2/body/label/caption/micro`
      );
    }

    // 2) font-size / line-height 半像素或低于硬下限
    for (const match of raw.matchAll(/(?:font-size|line-height)\s*:\s*(\d+(?:\.\d+)?)px/g)) {
      const value = Number(match[1]);
      if (match[1].includes('.')) {
        violation(file, lineNo, match[0], '字号/行高禁止半像素（§2.2 取整规则）');
      }
      if (/font-size/.test(match[0]) && value < MIN_FONT_PX) {
        violation(file, lineNo, match[0], `font-size ${value}px < 硬下限 ${MIN_FONT_PX}px`);
      }
    }
  });
}

/**
 * 校验 token 表：每个字号档都要有 7 个 `--fs-*` + 7 个 `--lh-*`，全整数、行高 ≥ 字号。
 * 不做「写死 22/28」这种字号值比对——值以 §2.2 为准，但三档覆盖完整性才是防漏的关键。
 */
function checkTokenTable() {
  const css = readFileSync(STYLE_CSS, 'utf8');
  const blocks = new Map();

  const rootMatch = /:root\s*\{([\s\S]*?)\n\}/.exec(css);
  if (!rootMatch) {
    violations.push({ file: relative(process.cwd(), STYLE_CSS), line: 0, snippet: ':root', reason: '找不到 :root 块' });
    return;
  }
  blocks.set('100', rootMatch[1]);

  for (const scale of ['115', '130']) {
    const match = new RegExp(`html\\[data-fs-scale="${scale}"\\]\\s*\\{([\\s\\S]*?)\\n\\}`).exec(css);
    if (!match) {
      violations.push({
        file: relative(process.cwd(), STYLE_CSS),
        line: 0,
        snippet: `html[data-fs-scale="${scale}"]`,
        reason: '缺少字号档覆盖块'
      });
      continue;
    }
    blocks.set(scale, match[1]);
  }

  for (const [scale, body] of blocks) {
    const sizes = new Map();
    const heights = new Map();
    for (const match of body.matchAll(/--fs-([a-z0-9]+)\s*:\s*(\d+(?:\.\d+)?)px/g)) {
      sizes.set(match[1], match[2]);
    }
    for (const match of body.matchAll(/--lh-([a-z0-9]+)\s*:\s*(\d+(?:\.\d+)?)px/g)) {
      heights.set(match[1], match[2]);
    }
    for (const token of FONT_TOKENS) {
      if (!sizes.has(token)) {
        violation(STYLE_CSS, 0, `--fs-${token}`, `${scale}% 档缺字号 token`);
        continue;
      }
      if (!heights.has(token)) {
        violation(STYLE_CSS, 0, `--lh-${token}`, `${scale}% 档缺行高 token`);
        continue;
      }
      const size = sizes.get(token);
      const height = heights.get(token);
      for (const [name, value] of [
        [`--fs-${token}`, size],
        [`--lh-${token}`, height]
      ]) {
        if (String(value).includes('.')) {
          violation(STYLE_CSS, 0, `${name}: ${value}px`, '字号/行高禁止半像素');
        }
        if (Number(value) < MIN_FONT_PX) {
          violation(STYLE_CSS, 0, `${name}: ${value}px`, `低于硬下限 ${MIN_FONT_PX}px`);
        }
      }
      if (Number(height) < Number(size)) {
        violation(STYLE_CSS, 0, `--lh-${token}: ${height}px`, `行高必须 ≥ 字号（${size}px）`);
      }
    }
  }

  // 组件里只允许 7 个工具类：出现 text-display/h1/h2/body/label/caption/micro 之外的
  // `text-[...]` 已在 scanFile 里挡掉；这里额外防止误加新工具类名。
  const defined = new Set(FONT_TOKENS);
  for (const match of css.matchAll(/^\.text-([a-z0-9-]+)\s*\{/gm)) {
    if (!defined.has(match[1])) {
      violation(STYLE_CSS, 0, `.text-${match[1]}`, '未登记的字号工具类（只允许 7 个 token 类）');
    }
  }
}

function main() {
  console.log(`[text-tokens] 允许的字号工具类 = ${FONT_TOKENS.map((t) => `text-${t}`).join(' / ')}`);
  console.log(`[text-tokens] 硬下限 = ${MIN_FONT_PX}px · 禁止半像素 · 禁止任意 text-[Npx]`);
  console.log(`[text-tokens] 扫描目录 = ${relative(process.cwd(), SRC_ROOT)}`);
  checkTokenTable();
  walk(SRC_ROOT);

  if (violations.length === 0) {
    console.log('[text-tokens] 全仓字号已收敛到 3 档 token，无任意 px / 半像素 / 低于 11px ✓');
    process.exit(0);
  }

  violations.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)));
  console.error(`[text-tokens] 违规 ${violations.length} 处（格式：文件:行号 → 片段 → 原因）：`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} → ${v.snippet} → ${v.reason}`);
  }
  process.exit(1);
}

main();
