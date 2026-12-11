#!/usr/bin/env node
/**
 * z-index 收敛守卫（issue #41 §3.1 / A7）。
 *
 * 口径（红线 2）：全仓只允许 9 个层级值 `0 / 10 / 20 / 25 / 30 / 50 / 60 / 80 / 100`，
 * 且必须集中成 `style.css` 里的一组 `--z-*` 变量；组件里只允许
 * `z-[var(--z-*)]`（Tailwind arbitrary value）或这 9 个允许值本身。
 * 任何 `z-[9999]`、`z-40`、`zIndex: 1000` 都算违规。
 *
 * 为什么是 CI 静态检查而不是 Playwright（红线 2）：z 值散落是**代码形状**问题，
 * 运行时断言只能证明「当前这条路径没叠错」，挡不住下一个人再写一个 `z-[9999]`。
 *
 * 输出格式（硬要求）：先打印**允许集**，再打印**违规文件:行号**（不允许只打印「有违规」）。
 *
 * 用法（仓库根或 apps/mobile 下均可）：
 *   node apps/mobile/scripts/guard-z-index-tokens.mjs
 * 退出码：0 = 收敛；1 = 有违规（逐条打印 file:line）。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = join(MOBILE_ROOT, 'src');
const STYLE_CSS = join(SRC_ROOT, 'style.css');

/** 允许的层级值（与规范 §3.1 表一致，顺序即语义顺序） */
const ALLOWED_VALUES = [0, 10, 20, 25, 30, 50, 60, 80, 100];

/** token → 值；既是白名单，也是「必须存在」的清单 */
const REQUIRED_TOKENS = new Map([
  ['--z-scene', 0],
  ['--z-pin', 10],
  ['--z-chrome', 20],
  ['--z-hint', 25],
  ['--z-sheet', 30],
  ['--z-popover', 50],
  ['--z-task', 60],
  ['--z-toast', 80],
  ['--z-blocker', 100]
]);

const SCAN_EXTENSIONS = new Set(['.vue', '.ts', '.css', '.html']);
const SKIP_DIRS = new Set(['node_modules', 'dist']);

const violations = [];
const notes = [];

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

/**
 * 逐行扫描。三类写法都要覆盖：
 *   1. Tailwind arbitrary value：`z-[...]`
 *   2. Tailwind 预设类：`z-10` / `z-40`（含 `md:z-50`、`hover:z-30` 之类带前缀的）
 *   3. 内联样式：`z-index: 9999` / `zIndex: 9999`
 */
function scanFile(file) {
  const lines = readFileSync(file, 'utf8').split(/\r?\n/);
  lines.forEach((raw, index) => {
    const lineNo = index + 1;
    let line = raw;

    // 1) arbitrary value：z-[...]
    for (const match of line.matchAll(/z-\[([^\]]+)\]/g)) {
      const inner = match[1].trim();
      const token = /^var\((--z-[a-z-]+)\)$/.exec(inner);
      if (token) {
        if (!REQUIRED_TOKENS.has(token[1])) {
          violation(file, lineNo, match[0], `引用了未定义的层级 token ${token[1]}`);
        }
        continue;
      }
      if (/^-?\d+$/.test(inner)) {
        const value = Number(inner);
        if (!ALLOWED_VALUES.includes(value)) {
          violation(file, lineNo, match[0], `${value} 不在允许集 ${ALLOWED_VALUES.join('/')}`);
        }
        continue;
      }
      violation(file, lineNo, match[0], `只允许 z-[var(--z-*)] 或允许集内的数字，收到 ${inner}`);
    }
    // 已处理的 arbitrary value 从行内抹掉，避免第 2 步把 `z-[var(--z-pin)]` 误读成 `z-1`
    line = line.replace(/z-\[[^\]]+\]/g, '');

    // 2) Tailwind 预设类：前面的边界排除 `-`（避免 `min-z-`）与字母（避免变量名）
    for (const match of line.matchAll(/(^|[\s"'`:,{])z-(\d{1,4})\b/g)) {
      const value = Number(match[2]);
      if (!ALLOWED_VALUES.includes(value)) {
        violation(file, lineNo, `${match[1]}z-${match[2]}`, `${value} 不在允许集 ${ALLOWED_VALUES.join('/')}`);
      }
    }

    // 3) 内联样式 / JS 对象
    for (const match of raw.matchAll(/z-index\s*:\s*(-?\d+)/g)) {
      const value = Number(match[1]);
      if (!ALLOWED_VALUES.includes(value)) {
        violation(file, lineNo, match[0], `${value} 不在允许集 ${ALLOWED_VALUES.join('/')}`);
      }
    }
    for (const match of raw.matchAll(/zIndex\s*:\s*['"]?(-?\d+)/g)) {
      const value = Number(match[1]);
      if (!ALLOWED_VALUES.includes(value)) {
        violation(file, lineNo, match[0], `${value} 不在允许集 ${ALLOWED_VALUES.join('/')}`);
      }
    }
  });
}

/** 校验 token 定义表本身：9 个 token 必须齐全、值与允许集一一对应、不许有野生 --z-* */
function checkTokenTable() {
  const css = readFileSync(STYLE_CSS, 'utf8');
  const defined = new Map();
  for (const match of css.matchAll(/(--z-[a-z-]+)\s*:\s*(-?\d+)\s*;/g)) {
    defined.set(match[1], Number(match[2]));
  }
  for (const [token, expected] of REQUIRED_TOKENS) {
    if (!defined.has(token)) {
      violations.push({
        file: relative(process.cwd(), STYLE_CSS),
        line: 0,
        snippet: token,
        reason: `缺少层级 token 定义（期望 ${expected}）`
      });
      continue;
    }
    const actual = defined.get(token);
    if (actual !== expected) {
      violations.push({
        file: relative(process.cwd(), STYLE_CSS),
        line: 0,
        snippet: `${token}: ${actual}`,
        reason: `token 值 ${actual} ≠ 规范值 ${expected}`
      });
    }
  }
  for (const token of defined.keys()) {
    if (!REQUIRED_TOKENS.has(token)) {
      violations.push({
        file: relative(process.cwd(), STYLE_CSS),
        line: 0,
        snippet: token,
        reason: '允许集之外的自家 --z-* token（层级表只允许 9 个）'
      });
    }
  }
  notes.push(
    `token 定义：${[...REQUIRED_TOKENS.keys()].map((t) => `${t}=${REQUIRED_TOKENS.get(t)}`).join(' · ')}`
  );
}

function main() {
  console.log(`[z-index] 允许集 = ${ALLOWED_VALUES.join(', ')}`);
  console.log(`[z-index] 扫描目录 = ${relative(process.cwd(), SRC_ROOT)}`);
  checkTokenTable();
  walk(SRC_ROOT);

  for (const note of notes) console.log(`[z-index] ${note}`);

  if (violations.length === 0) {
    console.log('[z-index] 全仓 z 值已收敛到允许集，且只引用 --z-* token ✓');
    process.exit(0);
  }

  violations.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)));
  console.error(`[z-index] 违规 ${violations.length} 处（格式：文件:行号 → 片段 → 原因）：`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} → ${v.snippet} → ${v.reason}`);
  }
  console.error(
    '[z-index] 修复：在 apps/mobile/src/style.css 里复用 --z-scene/pin/chrome/hint/sheet/popover/task/toast/blocker，' +
      '组件里写 z-[var(--z-task)] 这类 token 引用，不要再写数字。'
  );
  process.exit(1);
}

main();
