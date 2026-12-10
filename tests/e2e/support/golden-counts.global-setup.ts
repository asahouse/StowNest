import { resetGoldenCounts } from './golden-counts';

/**
 * 每次 `playwright test` 运行前清空 `test-results/golden-counts/`。
 *
 * 计数是「落盘累加」的（见 golden-counts.ts）：不清空的话，上一次运行留下的 jsonl
 * 会让 `afterAll` 的汇总把「本次没跑」误判成「已经拍过」，等于给假绿开口子。
 * CI 每次都是干净 checkout，本地连续跑两次则需要这里兜住。
 */
export default function goldenCountsGlobalSetup(): void {
  const dir = resetGoldenCounts();
  console.log(`[golden-counts] globalSetup cleared ${dir}`);
}
