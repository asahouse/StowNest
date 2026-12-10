/** 小工具：APK 留档需要的文件大小 / sha256（层 1 `APK.txt` / `APK.sha256` 字段口径）。 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

export function statSize(path: string): number {
  return statSync(path).size;
}

export function sha256OfFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
