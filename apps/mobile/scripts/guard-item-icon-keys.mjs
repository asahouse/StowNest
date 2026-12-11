#!/usr/bin/env node
/**
 * 图标键跨端同源守卫（前端 `ITEM_ICON_ACCEPTED_KEYS` ↔ 服务端 `ItemIconKeys.java`）。
 *
 * 背景：`items.icon` 落库口径的唯一真源在服务端（`apps/server/stownest-domain/.../util/ItemIconKeys.java`），
 * 前端 `apps/mobile/src/constants/itemIconRegistry.ts` 负责「能选/能渲染」的同源镜像。两侧任何一侧增删键而
 * 另一侧没跟，就会出现两种静默故障：
 *   - 后端有、前端没有 → 候选 icon 传上去被拒绝或落库后在清单里退化成 `package`；
 *   - 前端有、后端没有 → 用户在图标选择器里点了，服务端按「非法 iconKey」回退派生，UI 与实际不一致。
 * 两者都只在真机联调时才暴露，所以放进 `lint-test-build` 里当构建门禁（CI + 本地都能跑）。
 *
 * 检查项：
 *   1. 前端 `ITEM_ICON_WHITELIST`（核心）+ `EXTENDED_ICON_PALETTE`（扩展）＝ 服务端 `CORE` + `EXTENDED`；
 *   2. 两侧均为 20 + 17 = 37 键，且无重复；
 *   3. 前端 `RENDERABLE_ICON_KEYS` ⊆ 前端白名单（选择器不许渲染白名单外的键）；
 *   4. 前端 `ITEM_ICON_LABELS` 覆盖全部 37 键（缺中文名 → 无障碍读成英文键）。
 *
 * 用法（仓库根目录或 apps/mobile 下均可）：
 *   node apps/mobile/scripts/guard-item-icon-keys.mjs
 * 退出码：0 = 一致；1 = 漂移（打印差集与修复提示）。
 */
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TS_FILE = join(MOBILE_ROOT, 'src', 'constants', 'itemIconRegistry.ts');
const JAVA_FILE = join(
  MOBILE_ROOT,
  '..',
  '..',
  'apps',
  'server',
  'stownest-domain',
  'src',
  'main',
  'java',
  'com',
  'stownest',
  'domain',
  'util',
  'ItemIconKeys.java'
);

const failures = [];
const notes = [];

function fail(message) {
  failures.push(message);
}

function readText(path, label) {
  if (!existsSync(path)) {
    fail(`找不到${label}：${path}`);
    return null;
  }
  return readFileSync(path, 'utf8');
}

/** 抽取 `marker = [ ... ] as const` / `List.of( ... )` 之间的单引号/双引号字符串。 */
function keysBetweenQuotes(source, startMarker, endMarker, label) {
  const start = source.indexOf(startMarker);
  if (start < 0) {
    fail(`${label}：找不到起始标记 ${startMarker}`);
    return [];
  }
  const end = source.indexOf(endMarker, start + startMarker.length);
  if (end < 0) {
    fail(`${label}：找不到结束标记 ${endMarker}`);
    return [];
  }
  const block = source.slice(start + startMarker.length, end);
  return [...block.matchAll(/['"]([a-z][a-z-]*)['"]/g)].map((m) => m[1]);
}

/** 抽取 `const EXTENDED_ICON_PALETTE ... = { key: { bg: ... } }` 的对象键。 */
function paletteKeys(source, label) {
  const start = source.indexOf('const EXTENDED_ICON_PALETTE');
  if (start < 0) {
    fail(`${label}：找不到 EXTENDED_ICON_PALETTE`);
    return [];
  }
  const block = source.slice(start, source.indexOf('};', start));
  return [...block.matchAll(/^\s+'?([a-z][a-z-]*)'?:\s*\{\s*bg:/gm)].map((m) => m[1]);
}

/**
 * 解析 `RENDERABLE_ICON_KEYS`：它允许两种写法——
 *   1) 直接内联字面量数组（`= ['pill', ...] as const`）→ 取引号键；
 *   2) 别名到核心白名单（`= ITEM_ICON_WHITELIST`）→ 直接复用已解析的核心键。
 */
function resolveRenderable(source, coreKeys) {
  const start = source.indexOf('export const RENDERABLE_ICON_KEYS');
  if (start < 0) {
    fail('前端找不到 RENDERABLE_ICON_KEYS 常量');
    return [];
  }
  const end = source.indexOf(';', start);
  const declaration = source.slice(start, end < 0 ? undefined : end);
  if (/=\s*ITEM_ICON_WHITELIST\s*$/.test(declaration.trim())) return [...coreKeys];
  return [...declaration.matchAll(/'([a-z][a-z-]*)'/g)].map((m) => m[1]);
}

function compareSets(label, actualName, actual, expectedName, expected) {
  const a = new Set(actual);
  const b = new Set(expected);
  if (a.size !== actual.length) fail(`${label}：${actualName} 内部有重复键`);
  if (b.size !== expected.length) fail(`${label}：${expectedName} 内部有重复键`);
  const onlyFrontend = [...a].filter((k) => !b.has(k)).sort();
  const onlyServer = [...b].filter((k) => !a.has(k)).sort();
  if (onlyFrontend.length > 0) {
    fail(`${label}：${actualName} 多出 ${onlyFrontend.join(', ')}（服务端 ${expectedName} 没有这些键）`);
  }
  if (onlyServer.length > 0) {
    fail(`${label}：${actualName} 缺少 ${onlyServer.join(', ')}（服务端 ${expectedName} 有这些键）`);
  }
  if (onlyFrontend.length === 0 && onlyServer.length === 0) {
    notes.push(`${label}：${a.size} 键一致 ✓`);
  }
}

function main() {
  const ts = readText(TS_FILE, '前端图标常量');
  const java = readText(JAVA_FILE, '服务端图标白名单');
  if (!ts || !java) {
    report();
    return;
  }

  const frontendCore = keysBetweenQuotes(ts, 'export const ITEM_ICON_WHITELIST = [', '] as const', '前端核心白名单');
  const frontendExtended = paletteKeys(ts, '前端扩展色板');
  const renderable = resolveRenderable(ts, frontendCore);
  const labelBlockStart = ts.indexOf('export const ITEM_ICON_LABELS');
  const labelKeys =
    labelBlockStart < 0
      ? []
      : [
          ...ts
            .slice(labelBlockStart, ts.indexOf('};', labelBlockStart))
            .matchAll(/^\s+'?([a-z][a-z-]*)'?:\s*'/gm)
        ].map((m) => m[1]);

  const serverCore = keysBetweenQuotes(java, 'public static final List<String> CORE = List.of(', ');', '服务端核心白名单');
  const serverExtended = keysBetweenQuotes(
    java,
    'public static final List<String> EXTENDED = List.of(',
    ');',
    '服务端扩展白名单'
  );

  // 1) 核心 / 扩展逐项一致
  compareSets('核心键', '前端 ITEM_ICON_WHITELIST', frontendCore, 'ItemIconKeys.CORE', serverCore);
  compareSets('扩展键', '前端 EXTENDED_ICON_PALETTE', frontendExtended, 'ItemIconKeys.EXTENDED', serverExtended);

  // 2) 规模：20 + 17 = 37
  if (frontendCore.length !== 20) fail(`核心键数量：前端 ${frontendCore.length} ≠ 期望 20`);
  if (serverCore.length !== 20) fail(`核心键数量：服务端 ${serverCore.length} ≠ 期望 20`);
  if (frontendExtended.length !== 17) fail(`扩展键数量：前端 ${frontendExtended.length} ≠ 期望 17`);
  if (serverExtended.length !== 17) fail(`扩展键数量：服务端 ${serverExtended.length} ≠ 期望 17`);
  const frontendAccepted = [...frontendCore, ...frontendExtended];
  if (new Set(frontendAccepted).size !== 37) {
    fail(`前端可接受键去重后 ${new Set(frontendAccepted).size} ≠ 37（核心/扩展有重叠）`);
  }

  // 3) 可渲染集合 ⊆ 白名单
  const coreSet = new Set(frontendCore);
  const outside = renderable.filter((k) => !coreSet.has(k));
  if (renderable.length === 0) fail('前端 RENDERABLE_ICON_KEYS 解析为空（选择器会一个图标都不渲染）');
  if (outside.length > 0) fail(`RENDERABLE_ICON_KEYS 含白名单外的键：${outside.join(', ')}`);
  if (renderable.length > 0 && outside.length === 0) {
    notes.push(`可渲染集合：${renderable.length} 键 ⊆ 核心 ${frontendCore.length} 键 ✓`);
  }

  // 4) 标签表覆盖 37 键
  const labelSet = new Set(labelKeys);
  const missingLabels = frontendAccepted.filter((k) => !labelSet.has(k));
  const extraLabels = [...labelSet].filter((k) => !frontendAccepted.includes(k));
  if (missingLabels.length > 0) fail(`ITEM_ICON_LABELS 缺少中文名：${missingLabels.join(', ')}`);
  if (extraLabels.length > 0) fail(`ITEM_ICON_LABELS 含白名单外的键：${extraLabels.join(', ')}`);
  if (labelSet.size !== 37) fail(`ITEM_ICON_LABELS 键数 ${labelSet.size} ≠ 37`);
  if (missingLabels.length === 0 && extraLabels.length === 0) notes.push('标签表：37 键全覆盖 ✓');

  report();
}

function report() {
  for (const note of notes) console.log(`[icon-keys] ${note}`);
  if (failures.length === 0) {
    console.log('[icon-keys] 前端与服务端图标键集一致，标签表覆盖完整 ✓');
    process.exit(0);
  }
  console.error('[icon-keys] 图标键集漂移：');
  for (const message of failures) console.error(`  - ${message}`);
  console.error(
    '[icon-keys] 修复：同时更新 apps/mobile/src/constants/itemIconRegistry.ts 与 ' +
      'apps/server/stownest-domain/src/main/java/com/stownest/domain/util/ItemIconKeys.java（含 ITEM_ICON_LABELS）'
  );
  process.exit(1);
}

main();
