#!/usr/bin/env node
/**
 * 搭空间（SpaceBuilder）静态守卫（Phase B-3）。
 *
 * 口径来自 PRD §7（AC-ENT-01 / AC-UX-03 / AC-UX-05 / AC-FR-01 / AC-SC-02/05）与架构评审：
 *  1. `TaskLayer` 联合类型仍为 6 值（search/itemEdit/bulkImport/household/scan/spaceEdit），不新增第 7 层；
 *  2. 每个任务层在 `.vue` 源码里的 `data-overlay-task="<task>"` 根节点定义恰好 1 处（不重复根节点）；
 *  3. `data-testid="space-edit-sheet"` 静态定义恰好 1 处（高级编辑内嵌不得重复 testid）；
 *  4. 不新增 `spaceBuilderOpen` 这类散装 overlay 布尔真值；
 *  5. 禁用命名「捏空间」= 0；
 *  6. `FURNITURE_TEMPLATES` 恰为现有 6 款（不含 P1 三款冰箱/置物架/叠放箱）；
 *  7. `layoutSource` 枚举三端一致（前端类型 / 后端迁移 V9 CHECK / API 契约文档）均为 MANUAL/ESTIMATED/SCANNED；
 *  8. 前端源码不出现 `.glb` 资产引用（一期零 .glb）。
 *
 * 违规逐条打印 `文件:行号 规则 原因`，任一命中 exit 1（无白名单）。
 * 用法：node tests/e2e/scripts/guard-space-builder.mjs
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SRC_ROOT = join(REPO_ROOT, 'apps', 'mobile', 'src');

const violations = [];
const checks = [];
function ok(name, detail) { checks.push({ name, detail }); }
function fail(file, line, rule, reason) {
  violations.push({ file: relative(REPO_ROOT, file), line, rule, reason });
}
function rel(file) { return relative(REPO_ROOT, file); }

function walk(dir, exts) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '__tests__') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full, exts));
    else if (exts.has(full.slice(full.lastIndexOf('.')))) out.push(full);
  }
  return out;
}

const vueFiles = walk(SRC_ROOT, new Set(['.vue']));
const allSrcFiles = walk(SRC_ROOT, new Set(['.vue', '.ts', '.css', '.html']));

// 1) TaskLayer 仍为 6 值
const storeFile = join(SRC_ROOT, 'stores', 'useSpaceStore.ts');
const storeText = readFileSync(storeFile, 'utf8');
const taskLayerMatch = /export type TaskLayer\s*=([\s\S]*?);/.exec(storeText);
if (!taskLayerMatch) {
  fail(storeFile, 1, 'task-layer', '找不到 export type TaskLayer 定义');
} else {
  const union = [...taskLayerMatch[1].matchAll(/'([a-zA-Z]+)'/g)].map((m) => m[1]);
  // 'none' 是空态哨兵；6 个任务层为 search/itemEdit/bulkImport/household/scan/spaceEdit
  const expected = ['none', 'search', 'itemEdit', 'bulkImport', 'household', 'scan', 'spaceEdit'];
  if (union.join(',') !== expected.join(',')) {
    fail(storeFile, storeText.slice(0, taskLayerMatch.index).split('\n').length, 'task-layer',
      `TaskLayer 应为 6 任务层 + none [${expected.join(',')}]，实际 [${union.join(',')}]`);
  } else {
    ok('task-layer', `TaskLayer = ${union.join(',')}`);
  }
}

// 2) 每个任务层 data-overlay-task 根节点恰好 1 处（仅 .vue，按属性形态匹配）
const taskLayers = ['search', 'itemEdit', 'bulkImport', 'household', 'scan', 'spaceEdit'];
for (const task of taskLayers) {
  const hits = [];
  for (const file of vueFiles) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/(^|\s)data-overlay-task="([^"]+)"/.test(line) && line.includes(`data-overlay-task="${task}"`)) {
        hits.push(`${rel(file)}:${idx + 1}`);
      }
    });
  }
  if (hits.length !== 1) {
    fail(storeFile, 1, 'overlay-root-unique',
      `data-overlay-task="${task}" 在 .vue 中应恰定义 1 处，实际 ${hits.length} 处：${hits.join(', ') || '(无)'}`);
  } else {
    ok(`overlay-root ${task}`, hits[0]);
  }
}

// 3) data-testid="space-edit-sheet" 静态定义恰好 1 处
{
  const hits = [];
  for (const file of allSrcFiles) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/data-testid="space-edit-sheet"/.test(line)) hits.push(`${rel(file)}:${idx + 1}`);
    });
  }
  if (hits.length !== 1) {
    fail(join(SRC_ROOT, 'components', 'SpaceBuilderSheet.vue'), 1, 'space-edit-sheet-unique',
      `data-testid="space-edit-sheet" 静态定义应恰 1 处，实际 ${hits.length} 处：${hits.join(', ') || '(无)'}`);
  } else {
    ok('space-edit-sheet-unique', hits[0]);
  }
}

// 4) 不得新增 spaceBuilderOpen 等散装 overlay 布尔真值
{
  const pattern = /\b(spaceBuilderOpen|spaceBuilderSheetOpen|activeOverlay)\b/;
  let hit = false;
  for (const file of allSrcFiles) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (pattern.test(line)) {
        hit = true;
        fail(file, idx + 1, 'overlay-boolean', `禁止新增散装 overlay 布尔/旧命名（命中 ${pattern.source}）`);
      }
    });
  }
  if (!hit) ok('overlay-boolean', '无 spaceBuilderOpen / activeOverlay 散装真值');
}

// 5) 禁用命名「捏空间」
{
  let hit = false;
  for (const file of allSrcFiles) {
    const text = readFileSync(file, 'utf8');
    if (text.includes('捏空间')) {
      hit = true;
      const line = text.slice(0, text.indexOf('捏空间')).split('\n').length;
      fail(file, line, 'banned-name', '禁止使用「捏空间」，正式名称为「搭空间」/ SpaceBuilder');
    }
  }
  if (!hit) ok('banned-name', '「捏空间」命中 = 0');
}

// 6) FURNITURE_TEMPLATES 恰为现有 6 款
{
  const layoutFile = join(SRC_ROOT, 'engine', 'spaceLayout.ts');
  const text = readFileSync(layoutFile, 'utf8');
  const m = /export const FURNITURE_TEMPLATES:[^=]*=\s*\{([\s\S]*?)\};/.exec(text);
  if (!m) {
    fail(layoutFile, 1, 'furniture-templates', '找不到 FURNITURE_TEMPLATES 定义');
  } else {
    const keys = [...m[1].matchAll(/^\s*([a-z_]+)\s*:/gm)].map((x) => x[1]);
    const expected = ['wardrobe_tall', 'drawer_unit', 'bed_storage', 'desk', 'low_console', 'wall_cabinet'];
    if (keys.join(',') !== expected.join(',')) {
      fail(layoutFile, 1, 'furniture-templates',
        `FURNITURE_TEMPLATES 应恰为 6 款 [${expected.join(',')}]，实际 [${keys.join(',')}]`);
    } else {
      ok('furniture-templates', `6 款：${keys.join(',')}`);
    }
  }
}

// 7) layoutSource 枚举三端一致
{
  const expected = ['MANUAL', 'ESTIMATED', 'SCANNED'];
  const spatialFile = join(SRC_ROOT, 'types', 'spatial.ts');
  const spatial = readFileSync(spatialFile, 'utf8');
  const typeMatch = /export type LayoutSource\s*=\s*([^;]+);/.exec(spatial);
  const typeVals = typeMatch ? [...typeMatch[1].matchAll(/'([A-Z]+)'/g)].map((m) => m[1]) : [];
  if (typeVals.join(',') !== expected.join(',')) {
    fail(spatialFile, 1, 'layout-source-enum', `前端 LayoutSource 应为 ${expected.join('/')}，实际 ${typeVals.join('/') || '(无)'}`);
  } else ok('layout-source frontend', typeVals.join('/'));

  const migration = join(REPO_ROOT, 'apps', 'server', 'stownest-domain', 'src', 'main', 'resources', 'db', 'migration', 'V9__space_layout_source.sql');
  if (!existsSync(migration)) {
    fail(migration, 1, 'layout-source-migration', '找不到 V9__space_layout_source.sql');
  } else {
    const sql = readFileSync(migration, 'utf8');
    const missing = expected.filter((v) => !sql.includes(`'${v}'`));
    if (missing.length > 0) fail(migration, 1, 'layout-source-migration', `迁移 CHECK 缺少枚举 ${missing.join(',')}`);
    else ok('layout-source migration', 'V9 CHECK 含 MANUAL/ESTIMATED/SCANNED');
  }

  const contract = join(REPO_ROOT, 'docs', '04-api-contract.md');
  if (!existsSync(contract)) {
    fail(contract, 1, 'layout-source-contract', '找不到 docs/04-api-contract.md');
  } else {
    const md = readFileSync(contract, 'utf8');
    const missing = expected.filter((v) => !md.includes(v));
    if (missing.length > 0) fail(contract, 1, 'layout-source-contract', `契约文档缺少枚举 ${missing.join(',')}`);
    else ok('layout-source contract', 'docs/04-api-contract.md 含三枚举');
  }
}

// 8) 一期零 .glb
{
  let hit = false;
  for (const file of allSrcFiles) {
    const text = readFileSync(file, 'utf8');
    if (/\.glb\b/i.test(text)) {
      hit = true;
      fail(file, text.slice(0, text.search(/\.glb\b/i)).split('\n').length, 'no-glb', '一期零 .glb，禁止引用 .glb 资产');
    }
  }
  if (!hit) ok('no-glb', '.glb 引用命中 = 0');
}

console.log('[guard:space-builder] 规则: TaskLayer 6 值 / 每层 data-overlay-task 唯一根 / space-edit-sheet 唯一 / 无散装 overlay 布尔 / 无「捏空间」/ 6 款家具模板 / layoutSource 三端一致 / 零 .glb');
for (const c of checks) console.log(`  [PASS] ${c.name}: ${c.detail}`);
if (violations.length > 0) {
  console.error(`[guard:space-builder] FAIL 命中 ${violations.length} 条：`);
  for (const v of violations) console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.reason}`);
  process.exit(1);
}
console.log('[guard:space-builder] OK 全部命中 = 0');
