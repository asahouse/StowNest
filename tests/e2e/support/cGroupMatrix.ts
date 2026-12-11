/**
 * C 组（issue #41 C / item:66）6 视口 × 3 字号矩阵常量。
 *
 * 放在 support/ 而不是 spec 文件里：截图剧本 09f 也要复用同一份矩阵，
 * 若从 09e（spec）import 会把 09e 的 test() 一起注册进 09f 的 run（实测 48 条）。
 */

export interface CGroupRow {
  readonly name: string;
  readonly viewport: { width: number; height: number };
  readonly deviceScaleFactor: number;
  readonly note: string;
}

/**
 * C1 的 6 档视口（逐档列名，PR 可逐条对照）：
 *  1. 360×640（S0 小屏；dpr 2.0）
 *  2. 411×914（S1 基准；dpr 2.625 = 1080×2400 物理）
 *  3. 360×800（S1″ 高危变体；dpr 3.0 = 1080×2400 物理）
 *  4. 800×1280（S2 平板竖；dpr 2.0 = 1600×2560 物理）
 *  5. 1280×800（S3 平板横；dpr 2.0 = 2560×1600 物理）
 *  6. 1080×2400（物理分辨率直用；与 09d 第二行同口径，覆盖超宽桌面几何）
 */
export const C_GROUP_MATRIX: readonly CGroupRow[] = [
  { name: '360x640-dpr2', viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, note: 'S0 小屏' },
  {
    name: '411x914-dpr2.625',
    viewport: { width: 411, height: 914 },
    deviceScaleFactor: 2.625,
    note: 'S1 基准 = 1080×2400@2.625'
  },
  {
    name: '360x800-dpr3',
    viewport: { width: 360, height: 800 },
    deviceScaleFactor: 3,
    note: 'S1″ 高危变体 = 1080×2400@3.0'
  },
  {
    name: '800x1280-dpr2',
    viewport: { width: 800, height: 1280 },
    deviceScaleFactor: 2,
    note: 'S2 平板竖 = 1600×2560'
  },
  {
    name: '1280x800-dpr2',
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 2,
    note: 'S3 平板横 = 2560×1600'
  },
  { name: '1080x2400', viewport: { width: 1080, height: 2400 }, deviceScaleFactor: 1, note: '物理分辨率直用' }
];

export const C_GROUP_SCALES = [100, 115, 130] as const;

/** §2.2 / §2.3 的三档期望值（断言与截图剧本共用） */
export const C_GROUP_EXPECTED_TOKENS: Record<
  number,
  { body: number; label: number; caption: number; micro: number; topBar: number }
> = {
  100: { body: 14, label: 13, caption: 12, micro: 11, topBar: 44 },
  115: { body: 16, label: 15, caption: 14, micro: 13, topBar: 48 },
  130: { body: 18, label: 17, caption: 16, micro: 14, topBar: 52 }
};
