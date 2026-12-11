import { assertBackendContract, resolveBackendContractOptions } from './backend-contract';

/**
 * 契约断言的 globalSetup 入口。
 *
 * 必须是 globalSetup（而不是某个 spec 的 `beforeAll`）：`beforeAll` 只属于那一支剧本，
 * 换个 `--grep` / `--project` 就能绕过；而「后端是不是当前分支的构建」是**整轮运行**的前提，
 * 判错一次就会让后面的红/绿全部失去意义（issue #43 / item 70）。
 */
export default async function backendContractGlobalSetup(): Promise<void> {
  await assertBackendContract(resolveBackendContractOptions());
}
