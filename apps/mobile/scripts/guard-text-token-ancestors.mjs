#!/usr/bin/env node
/**
 * 叶子文本 token 祖先守卫（issue #41 C2/C7，PO 2026-12-12 定：静态守卫替代运行时 font-size 兜底）。
 *
 * 口径：
 *  - `apps/mobile/src/**\/*.vue` 的模板里，**任何叶子文本**（文本节点 `text` 或插值 `{{ }}`）
 *    都必须有一个祖先元素声明了 7 个字号 token 类之一：
 *    `text-display` / `text-h1` / `text-h2` / `text-body` / `text-label` / `text-caption` / `text-micro`。
 *  - 不许用「文件白名单 / 行号白名单」豁免：这类豁免把守卫变成摆设，漏网点就藏在豁免里。
 *
 * 为什么需要这条守卫（而不是给 body 加 font-size 兜底）：
 *  运行时兜底是**用全局副作用换静态漏检**——它把所有漏网文本静默压成同一档，
 *  且在 `html` 上写 font-size 会经 Tailwind `--spacing: .25rem`（基于 root em）把整页间距缩 12.5%。
 *  真实的漏网点（VIEWER 只读态里那条提示文案）必须显式补 token 类，
 *  并且由静态守卫保证「下一个人也不会再漏」。
 *
 * 判定细节：
 *  - 只认**静态** class 属性（`:class` 动态绑定无法静态解析；动态拼 token 类视为不可判定，
 *    这里按「未声明」处理，逼调用方把 token 类写死在 class 上，可读也可查）。
 *  - 祖先链上的 `<template>` / `<slot>` / `<Transition>` 等无 class 的包裹节点算透明，继续向上找。
 *  - 只扫 `.vue` 模板；`.ts` 里的字符串是数据，不是「文本节点」。
 *
 * 输出格式（硬要求）：先打印允许集与「违规总数」，再逐条打印 `文件:行号 → 元素选择器 → 文本片段`。
 * 退出码：0 = 全部叶子文本都有 token 祖先；1 = 有违规。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'vue/compiler-sfc';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC_ROOT = join(MOBILE_ROOT, 'src');

const FONT_TOKENS = ['display', 'h1', 'h2', 'body', 'label', 'caption', 'micro'].map(
  (name) => `text-${name}`
);
const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__']);

/** compiler-core 的 NodeTypes（避免额外依赖它的类型常量） */
const NODE_ELEMENT = 1;
const NODE_TEXT = 2;
const NODE_INTERPOLATION = 5;
const NODE_COMPOUND_EXPRESSION = 8;

const violations = [];
/** 统计（DEBUG_GUARD=1 时打印）：扫了多少 .vue、多少叶子文本、多少有 token 祖先 */
const stats = { files: 0, leafTexts: 0, withTokenAncestor: 0 };

function collectTokenClasses(classValue) {
  if (!classValue) return [];
  return classValue
    .split(/\s+/)
    .filter((token) => FONT_TOKENS.includes(token));
}

/** 元素的静态 class 属性值（只认 `class="..."`，不认 `:class`） */
function staticClassOf(node) {
  for (const prop of node.props ?? []) {
    if (prop.type !== 6 /* ATTRIBUTE */) continue;
    if (prop.name !== 'class') continue;
    return prop.value?.content ?? '';
  }
  return '';
}

/** 元素选择器（用于输出定位）：tag + id/testid + 前几个 class */
function selectorOf(node) {
  const cls = staticClassOf(node).trim().split(/\s+/).filter(Boolean);
  const testId = cls.find((c) => c.startsWith('data-testid')) ?? null;
  const id = cls.find((c) => c.startsWith('id-')) ?? null;
  const head = cls.slice(0, 4).join('.');
  return [
    node.tag,
    testId ? `[${testId}]` : '',
    id ?? '',
    head ? `.${head}` : ''
  ].join('');
}

function textOf(node) {
  if (node.type === NODE_TEXT) return node.content ?? '';
  if (node.type === NODE_INTERPOLATION) return node.content?.content ?? '{{ }}';
  if (node.type === NODE_COMPOUND_EXPRESSION) return '{{ compound }}';
  return '';
}

/**
 * 深度优先遍历模板 AST，维护「祖先里最近的 token 类声明者」。
 * @param {object} node
 * @param {Array<object>} ancestors 元素祖先（不含 template/slot 等透明包裹）
 * @param {object} ctx { file, templateStart }
 */
function walk(node, ancestors, ctx) {
  if (!node) return;
  const isElement = node.type === NODE_ELEMENT;
  const tokenOwner = isElement ? collectTokenClasses(staticClassOf(node)) : [];

  if (isElement || node.type === NODE_TEXT || node.type === NODE_INTERPOLATION) {
    const ownText = textOf(node).trim();
    if (ownText && node.type !== NODE_ELEMENT) {
      const hasTokenAncestor =
        tokenOwner.length > 0 || ancestors.some((a) => collectTokenClasses(staticClassOf(a)).length > 0);
      stats.leafTexts += 1;
      if (hasTokenAncestor) stats.withTokenAncestor += 1;
      if (!hasTokenAncestor) {
        // compiler 的模板 AST 行号**已经是文件绝对行号**（实测：只读提示条在 230 行，节点报 230），
        // 不要再加 template 偏移，否则会把 230 报成 407。
        const line = node.loc?.start?.line ?? 0;
        const owner = ancestors.filter((a) => a.tag !== 'template' && a.tag !== 'slot').at(-1);
        violations.push({
          file: relative(process.cwd(), ctx.file),
          line,
          selector: owner ? selectorOf(owner) : '(template root)',
          snippet: ownText.replace(/\s+/g, ' ').slice(0, 48)
        });
      }
    }
  }

  const nextAncestors = isElement ? [...ancestors, node] : ancestors;
  for (const child of node.children ?? []) walk(child, nextAncestors, ctx);
  // v-if / v-else / slot 等分支内容挂在 branches / elseBranch 上
  if (node.branches) for (const branch of node.branches) walk(branch, nextAncestors, ctx);
  if (node.elseBranch) walk(node.elseBranch, nextAncestors, ctx);
}

function scanFile(file) {
  const source = readFileSync(file, 'utf8');
  const { descriptor } = parse(source, { filename: file });
  const template = descriptor.template;
  if (!template || !template.ast) return;
  stats.files += 1;
  walk(template.ast, [], { file });
}

function walkDir(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walkDir(full);
      continue;
    }
    if (!full.endsWith('.vue')) continue;
    scanFile(full);
  }
}

console.log(`[text-token-ancestors] 允许集（7 个字号 token 类）：${FONT_TOKENS.join(' / ')}`);
console.log('[text-token-ancestors] 口径：模板里任何叶子文本（text / {{ }}）都必须有祖先声明其中之一');
console.log('[text-token-ancestors] 无白名单：不允许按文件或行号豁免');

walkDir(SRC_ROOT);

if (violations.length > 0) {
  console.error(`\n[text-token-ancestors] 违规 ${violations.length} 处：`);
  for (const v of violations) {
    console.error(`  ${v.file}:${v.line} → ${v.selector} → "${v.snippet}"`);
  }
  console.error(
    '\n修法：把对应元素（或它的祖先）的 class 换成 7 个 token 类之一，不要在 body/html 上加全局 font-size 兜底。'
  );
  process.exit(1);
}

if (process.env.DEBUG_GUARD === '1') {
  console.log(
    `[text-token-ancestors][debug] 扫描 ${stats.files} 个 .vue；叶子文本 ${stats.leafTexts} 处；其中有 token 祖先 ${stats.withTokenAncestor} 处`
  );
}
console.log('[text-token-ancestors] 全部叶子文本都有 token 祖先 ✓');
