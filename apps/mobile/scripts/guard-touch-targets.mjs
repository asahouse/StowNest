#!/usr/bin/env node
/**
 * 触控盒守卫（issue #41 §1.4 规则 + §7.2 S6 / §8.6 第 15 条 · B 组 B8）。
 *
 * ## 口径（v1.3 起是**规则 + 门槛**，不再枚举档位）
 *
 * 任何**可交互元素**的触控盒 `N < 44dp` 即违规。验收口径是「**全量扫描 <44 命中 = 0**」，
 * 不是「把某个历史处数清成 0」——v1.2 及以前用枚举（38/40/32/30），实测漏掉 `min-h-[36px]`
 * 与 `min-h-[28px]` 两类；枚举式清单天生只写「眼下手里的那些值」，每轮必漏。
 *
 * 扫描的四类写法（都是**任意 px** 的显式值）：
 *   `min-h-[Npx]` · `min-w-[Npx]` · `h-[Npx]` · `w-[Npx]`
 *
 * ## 两个实现要点（都是被真实假红/假绿打出来的）
 *
 * 1. **正则负向锚定**：裸 `h-\[[0-9]*px\]` 会把 `min-h-[38px]` 的尾部当成一个独立的 `h-[38px]`，
 *    同一条样式被计两次且给出错误的选择器。故用 `(?<![a-z-])h-\[(\d+)px\]`
 *    （前面不能是小写字母或 `-`），`min-h/min-w` 同理。
 * 2. **装饰豁免按元素类型判定，不按文件:行号白名单**：行号白名单一改代码就漂，且等于把
 *    「这次先放过」写死进 CI。这里解析出**持有该 class 的元素**，只有「可交互」才算违规：
 *    `button / a / input / select / textarea / summary`，或带 `@click` / `v-on:click` /
 *    `role="button"` / `tabindex="0"` / `data-close-task` / `data-open-task` 的其它标签。
 *    纯展示的 `<span class="min-h-[28px]">计数徽章</span>`、`<img class="h-[84px]">` 插图、
 *    `h-[1px]` 分隔线等属于豁免，会单独打印成 `[豁免]` 行，**看得见、可审**。
 *
 * ## 输出格式（硬要求）
 *
 * 违规：`文件:行号 <selector> min-h=36px <44 违规`
 * 豁免：`文件:行号 <selector> min-h=28px 豁免（非交互元素，无 click/role/tabindex）`
 * 先打印规则与门槛，再打印违规，`>0` 即 `exit 1`。
 *
 * 用法（仓库根或 apps/mobile 下均可）：
 *   node apps/mobile/scripts/guard-touch-targets.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = join(MOBILE_ROOT, 'src');

/** 触控盒门槛：44dp = 44 CSS px（§1.4） */
const MIN_TOUCH_PX = 44;

/**
 * 四类写法。`(?<![a-z-])` 保证 `min-h-[38px]` 不会被再当成一次 `h-[38px]`。
 * 注意 `min-h` 也要锚定，否则 `min-min-h` 这类（不存在，但规则要闭合）才安全。
 */
const RULES = [
  { prop: 'min-h', re: /(?<![a-z-])min-h-\[(\d+)px\]/g },
  { prop: 'min-w', re: /(?<![a-z-])min-w-\[(\d+)px\]/g },
  { prop: 'h', re: /(?<![a-z-])h-\[(\d+)px\]/g },
  { prop: 'w', re: /(?<![a-z-])w-\[(\d+)px\]/g }
];

/** 天然可交互的标签 */
const INTERACTIVE_TAGS = new Set(['button', 'a', 'input', 'select', 'textarea', 'summary']);

/** 其它标签上的「可交互」证据（命中任一即视为可交互） */
const INTERACTIVE_ATTRS = [
  /\s@click(?:\.\w+)*\s*=/,
  /\sv-on:click/,
  /\srole=["']button["']/,
  /\stabindex=["']0["']/,
  /\sdata-close-task\b/,
  /\sdata-open-task\b/
];

const SCAN_EXTENSIONS = new Set(['.vue', '.ts']);
const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__']);

const violations = [];
const exemptions = [];

function lineOf(text, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) if (text.charCodeAt(i) === 10) line += 1;
  return line;
}

/**
 * 解析「持有该 class 的元素」：从匹配位置往前找最近的 `<Tag`，取到该标签的 `>` 为止。
 * Vue 模板里 class 常写在标签的第二行，所以必须按标签整体取属性，不能只看当前行。
 */
function owningElement(text, index) {
  let cursor = index;
  for (let guard = 0; guard < 4000 && cursor > 0; guard += 1) {
    const lt = text.lastIndexOf('<', cursor);
    if (lt < 0) return null;
    const nextChar = text[lt + 1] ?? '';
    if (!/[a-zA-Z]/.test(nextChar)) {
      cursor = lt - 1;
      continue;
    }
    const tagMatch = /^<([a-zA-Z][\w-]*)/.exec(text.slice(lt, lt + 64));
    if (!tagMatch) return null;
    const gt = text.indexOf('>', lt);
    const end = gt < 0 ? text.length : gt + 1;
    return { tag: tagMatch[1].toLowerCase(), attrs: text.slice(lt, end), start: lt };
  }
  return null;
}

function isInteractive(element) {
  if (!element) return false;
  if (INTERACTIVE_TAGS.has(element.tag)) return true;
  return INTERACTIVE_ATTRS.some((re) => re.test(element.attrs));
}

/** 打印用的选择器：标签 + data-testid，没有就标签 + 第一个 class token */
function selectorOf(element) {
  if (!element) return '<unknown>';
  const testId = /\bdata-testid=["'{`]([^"'}`]+)/.exec(element.attrs);
  if (testId) {
    const id = testId[1].replace(/\$\{[^}]*\}/g, '…');
    return `<${element.tag}[data-testid="${id}"]>`;
  }
  const cls = /\bclass=["']([^"']*)/.exec(element.attrs);
  const first = cls?.[1]?.trim().split(/\s+/)[0];
  return first ? `<${element.tag}.${first}>` : `<${element.tag}>`;
}

function scanFile(file) {
  const text = readFileSync(file, 'utf8');
  for (const rule of RULES) {
    rule.re.lastIndex = 0;
    for (const match of text.matchAll(rule.re)) {
      const value = Number(match[1]);
      if (value >= MIN_TOUCH_PX) continue;
      const element = owningElement(text, match.index ?? 0);
      const record = {
        file: relative(process.cwd(), file),
        line: lineOf(text, match.index ?? 0),
        selector: selectorOf(element),
        prop: rule.prop,
        value
      };
      if (isInteractive(element)) violations.push(record);
      else exemptions.push(record);
    }
  }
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

function report(records) {
  for (const r of records) {
    console.log(`  ${r.file}:${r.line} ${r.selector} ${r.prop}=${r.value}px <${MIN_TOUCH_PX}`);
  }
}

function main() {
  console.log('[touch-targets] 规则：可交互元素的触控盒 N < 44dp 即违规（不枚举档位）');
  console.log('[touch-targets] 扫描写法：(?<![a-z-])min-h-[Npx] · min-w-[Npx] · h-[Npx] · w-[Npx]');
  console.log(`[touch-targets] 扫描目录 = ${relative(process.cwd(), SRC_ROOT)}（跳过 __tests__ / dist）`);
  walk(SRC_ROOT);

  if (exemptions.length > 0) {
    console.log(`[touch-targets] 装饰豁免 ${exemptions.length} 处（非交互元素，无 click / role=button / tabindex=0）：`);
    report(exemptions);
  } else {
    console.log('[touch-targets] 装饰豁免 0 处');
  }

  if (violations.length === 0) {
    console.log(
      `[touch-targets] 全量扫描 <${MIN_TOUCH_PX} 命中 = 0 ✓（可交互元素触控盒全部 ≥${MIN_TOUCH_PX}dp）`
    );
    process.exit(0);
  }

  violations.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file.localeCompare(b.file)));
  console.error(`[touch-targets] 违规 ${violations.length} 处（文件:行号 选择器 属性=值）：`);
  report(violations);
  console.error(
    `[touch-targets] 修复：把 N 改成 ≥${MIN_TOUCH_PX}（min-h-[44px] / min-w-[44px] / h-11 w-11），` +
      '视觉上放不下就按 §6 改信息层级；不要用 .hot-44 之类伪热区绕过 —— 运行时断言量的是元素本身。'
  );
  process.exit(1);
}

main();
