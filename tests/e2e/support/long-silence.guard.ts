import type { FullConfig } from '@playwright/test';

/**
 * 发布门禁的**生效值断言**（`playwright.long-silence.config.ts` 的 globalSetup）。
 *
 * 为什么要有这一步：config 里写了 `retries: 0` / `timeout: 900_000` 不代表**实际生效**的就是它们
 * （CLI 参数、环境变量、base config 的 spread 都可能把它覆盖掉）。发布证据必须能证明
 * 「这次跑的就是零重跑、15 分钟上限、单 project、没有任何压缩时钟注入」。
 *
 * 任一不满足直接 `process.exit(1)`：宁可让门禁起不来，也不能让「靠重跑变绿」或
 * 「心跳被压到 1s 却当成 25s 的真实尺度证据」混过去。
 */
const FORBIDDEN_ENV_KEYS = ['STOWNEST_SSE_HEARTBEAT_MS', 'VITE_SSE_WATCHDOG_MS'] as const;
/** 单用例上限下限：3 分钟静默 + 断流判死 + 后台 60s，低于 10 分钟一定是配置被改坏了 */
const MIN_TIMEOUT_MS = 600_000;

export default function longSilenceConfigGuard(config: FullConfig): void {
  // 注意：Playwright 的 FullConfig 不暴露 retries/timeout —— 它们在**project 级别**生效
  // （顶层 `timeout` / `retries` 会被 materialize 到每个 project）。这里读 project 的实际生效值，
  // 避免「config 里写了 0，实际被 CLI/环境覆盖成 1」这种假绿。
  const firstProject = config.projects?.[0];
  const retries = firstProject?.retries ?? 0;
  const timeout = firstProject?.timeout ?? 0;
  const projectNames = (config.projects ?? []).map((project) => project.name);
  const leakedEnv = FORBIDDEN_ENV_KEYS.filter((key) => (process.env[key] ?? '').trim() !== '');

  console.log(
    '[long-silence] 生效值：' +
      `retries=${retries} timeout=${timeout}ms projects=${projectNames.join(',') || '(none)'} ` +
      `compressedClockEnv=${
        leakedEnv.length > 0
          ? leakedEnv.map((key) => `${key}=${process.env[key]}`).join(',')
          : '(none)'
      }`
  );

  const problems: string[] = [];
  if (retries !== 0) {
    problems.push(`retries 必须为 0（实际 ${retries}）：发布门禁不允许靠重跑变绿`);
  }
  if (timeout < MIN_TIMEOUT_MS) {
    problems.push(`单用例上限必须 ≥ ${MIN_TIMEOUT_MS}ms（实际 ${timeout}ms）`);
  }
  if (projectNames.length !== 1) {
    problems.push(`只允许 1 个 project（实际 ${projectNames.length}：${projectNames.join(',')}）`);
  }
  for (const key of leakedEnv) {
    problems.push(
      `${key}=${process.env[key]} 必须被 unset：本门禁只允许默认 25s 心跳 / 45s 看门狗，` +
        '注入压缩时钟会毁掉「真实尺度」的语义'
    );
  }

  if (problems.length > 0) {
    console.error(`[long-silence] FAIL 生效值断言\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(
    `[long-silence] 生效值断言 OK：retries=0 / timeout=${timeout}ms(≥${MIN_TIMEOUT_MS}) / 单 project / 无压缩时钟 env`
  );
}
