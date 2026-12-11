import backendContractGlobalSetup from './backend-contract.global-setup';
import goldenCountsGlobalSetup from './golden-counts.global-setup';

/**
 * `playwright.config.ts` 的**唯一** globalSetup（组合入口）。
 *
 * 顺序是契约断言的**一部分**：
 * 1. 先跑 `backend-contract`：后端构建版本 / SSE 契约不对就直接起跑失败，后面的清目录、
 *    跑用例全都不发生（「禁止跑到一半才红」的要求靠这一步兑现）；
 * 2. 再清 `test-results/golden-counts/`：这个计数是落盘累加的，不清空会把上一次运行的记录
 *    当成本次覆盖率（本地连续两次运行尤其要注意）。
 */
export default async function globalSetup(): Promise<void> {
  await backendContractGlobalSetup();
  goldenCountsGlobalSetup();
}
