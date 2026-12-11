#!/usr/bin/env node
/**
 * 生产包探针守卫（issue #41 A 组红线 1「探针不进生产包」）。
 *
 * 背景：A 组为了让 Playwright 能断言浮层互斥，引入了几个**开发/E2E 专用**入口，
 * 其中 `?state=offline` 强制状态注入与 `window.__stowTest` 任务层钩子绝不能随包发出去：
 * 前者会让线上用户可以通过 URL 把应用钉死在离线态，后者暴露内部状态机。
 *
 * 本脚本对 `apps/mobile/dist` 逐条 grep 五个**硬性关键字**（红线 1 指定）：
 *   state=offline · __stownet · __STOWNEST_E2E · stownest123 · allowMixedContent
 * 另外额外检查本次新增的两个开发面（__stowTest / e2eStateOverrides），以及确认没有
 * 单独的 e2e 覆盖 chunk 被打出来。
 *
 * 输出格式：每个关键字一行「关键字 → 命中文件数（并列出文件）」；任一命中即退出码 1。
 *
 * 用法：先 `pnpm build`，再 `node apps/mobile/scripts/guard-prod-bundle-probes.mjs`
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST_ROOT = join(MOBILE_ROOT, 'dist');

/** 红线 1 指定的五个关键字：生产包必须 0 命中 */
const FORBIDDEN_KEYWORDS = [
  'state=offline',
  '__stownet',
  '__STOWNEST_E2E',
  'stownest123',
  'allowMixedContent'
];

/** 本次新增的开发/E2E 面（同样不允许进生产包） */
const FORBIDDEN_DEV_SURFACES = ['__stowTest', 'e2eStateOverrides'];

const TEXT_EXTENSIONS = new Set(['.js', '.mjs', '.css', '.html', '.json', '.map', '.txt', '.svg']);

function collectFiles(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      const stats = statSync(full);
      if (stats.isDirectory()) walk(full);
      else if (TEXT_EXTENSIONS.has(full.slice(full.lastIndexOf('.')))) files.push(full);
    }
  };
  walk(dir);
  return files;
}

function grep(files, keyword) {
  const hits = [];
  for (const file of files) {
    const content = readFileSync(file, 'utf8');
    if (content.includes(keyword)) hits.push(relative(process.cwd(), file));
  }
  return hits;
}

function reportGroup(title, keywords, files) {
  console.log(`[prod-probes] ${title}`);
  let failed = false;
  for (const keyword of keywords) {
    const hits = grep(files, keyword);
    const verdict = hits.length === 0 ? '0 命中 ✓' : `${hits.length} 个文件命中 ✗`;
    console.log(`  ${keyword.padEnd(20, ' ')} → ${verdict}`);
    for (const hit of hits) console.log(`      命中：${hit}`);
    if (hits.length > 0) failed = true;
  }
  return failed;
}

function main() {
  if (!existsSync(DIST_ROOT)) {
    console.error(`[prod-probes] 找不到生产构建产物：${relative(process.cwd(), DIST_ROOT)}`);
    console.error('[prod-probes] 先执行 `pnpm build`，再跑本脚本。');
    process.exit(1);
  }

  const files = collectFiles(DIST_ROOT);
  console.log(
    `[prod-probes] 扫描 ${relative(process.cwd(), DIST_ROOT)}：${files.length} 个文本产物文件`
  );

  let failed = false;
  failed = reportGroup('红线 1 五关键字（生产包必须 0 命中）', FORBIDDEN_KEYWORDS, files) || failed;
  failed =
    reportGroup('本次新增的开发/E2E 面（同样必须 0 命中）', FORBIDDEN_DEV_SURFACES, files) || failed;

  // 额外证据：开发态模块不应被拆成独立 chunk 发出来
  const suspicious = files.filter((file) => /e2eStateOverrides|stowTest/i.test(file));
  if (suspicious.length > 0) {
    console.error(`[prod-probes] 疑似开发态 chunk：${suspicious.join(', ')} ✗`);
    failed = true;
  } else {
    console.log('[prod-probes] 未生成任何 dev/e2e 专用 chunk ✓');
  }

  if (failed) {
    console.error(
      '[prod-probes] 生产包含有探针：检查 gating 是否仍为 `import.meta.env.DEV || import.meta.env.VITE_E2E_HOOKS === \'true\'`，' +
        '且字符串是否落在常量折叠分支里。'
    );
    process.exit(1);
  }

  console.log('[prod-probes] 生产包无任何开发/E2E 探针，红线 1 通过 ✓');
}

main();
