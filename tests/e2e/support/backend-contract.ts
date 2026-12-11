import { createHash } from 'node:crypto';

/**
 * 后端契约断言 —— e2e 公共 fixture 的**起跑闸门**（issue #43 / item 70）。
 *
 * 为什么要有它：本机 8080 长期挂着一个 12 月 10 日构建的旧 jar，它的 SSE `connected` 事件
 * 只有 `{"householdId":1001}`、没有 `heartbeatMs`。这个「环境不是代码」的问题已经三次把 e2e
 * 打成红（A 组 02/03 各一次、B 组 `03:381 默认值守卫` 一次），每次都要人去查、去解释。
 * 于是把「后端版本对不对」提前到**任何用例跑之前**判一次：命中就直接起跑失败，
 * 错误信息里带齐两侧标识，不再出现「跑到一半才红、还得人工复盘」。
 *
 * 判别口径（优先 build SHA，取不到就退到 SSE 契约字段）：
 *
 * **防退化守卫（不可绕过）**：一旦 `/actuator/info` 里出现了后端 build SHA，就必须真的做双侧比对。
 * 「后端有 SHA、前端侧却拿不到可比标识」= 探针正在**悄悄降级**成更弱的判据（退路看起来照样绿），
 * 因此这里直接起跑失败，而不是默默走退路——否则将来有人给后端注入 SHA 后，双侧比对可能永远没发生过，
 * 而且没人会发现（见 README「可信后端的三个判据 · 防退化守卫」）。
 * 1. **优先** `/actuator/info` 的 build SHA（后端标识）与前端口令里的 build SHA（前端标识）比对；
 * 2. 若该端点不存在 / 没有注入 build 信息（本仓库现状：`/actuator/info` 返回 `{}`），
 *    则用 SSE `connected` 事件**必须**含 `heartbeatMs` 作为契约判别，并额外要求
 *    「服务端实际下发的 heartbeatMs == 期望值（默认 25000，对齐 application.yml 默认值）」
 *    与「被服务的前端产物确实消费 heartbeatMs」——两条一起构成前后端双侧判定。
 *
 * 约定：
 * - 本文件只属于 `tests/` 侧，**不得**被 `apps/**` 引用（探针关键字在 `dist` 里必须 0 命中）；
 * - 后端完全不可达时是 **SKIP 还是 FAIL，由模式判据决定**（见下节 `REQUIRE_BACKEND_ENV`）：
 *   契约断言本身只负责「后端在，但它老了」；「后端根本没起来」要不要静默，是 job 的属性，不是探针的猜测。
 *
 * ## 模式判据（item 79 / PO 12:34Z 裁定）
 *
 * `#51` 让探针在「后端有 SHA 但前端没有可比标识」时 fail（能拦住退化），但**还有一种静默**没堵：
 * 后端**完全不可达**时探针 SKIP。于是在 `e2e` job（每条用例都依赖后端）里若后端起不来，两件事同时静默——
 * **守卫没生效** + **整套 e2e 跑在一个没起来的后端上**，而报告是绿的。
 * 所以：`#51` 的价值是「能拦住退化」，本条是「保证它真的被调用」。
 *
 * - 设 `E2E_REQUIRE_BACKEND=1`（**只有** CI `e2e` job 显式设，见 `.github/workflows/ci-e2e-security.yml`）：
 *   后端探测失败 / 不可达 → **FAIL**（不是 SKIP），Playwright globalSetup 抛错、0 用例执行，
 *   失败日志带**探测 URL + 实际 HTTP 状态码**（或连接错误原文），一眼能区分「没起后端」和「后端老了」；
 * - 不设（或 ≠ 1，如 `e2e-visual-golden`）：允许 SKIP，但**必须**多打一行
 *   「本 job 无后端为设计意图」（`DESIGN_INTENT_SKIP_LINE`），防止后来人把 SKIP 当默认行为。
 *
 * **默认值是「没设就不强制」**：代码里**不得**给这个变量兜底成 1；同样不允许为了「让它绿」
 * 把 e2e 模式的 FAIL 分支改回 SKIP。
 */

/** 服务端心跳默认值（`application.yml` 的 `stownest.sse.heartbeat-ms: ${STOWNEST_SSE_HEARTBEAT_MS:25000}`） */
export const EXPECTED_HEARTBEAT_MS = 25_000;

/**
 * 模式判据的环境变量名：本 job 是否**必须有**真实后端。
 *
 * 只认字符串 `1`（` 1 ` 这种带空白的也认）；未设 / 空 / 其它值一律视为「不强制」。
 * 默认值必须是「没设就不强制」——只有 CI 的 `e2e` job 才显式设 1。
 */
export const REQUIRE_BACKEND_ENV = 'E2E_REQUIRE_BACKEND';

/**
 * 允许 SKIP 时**固定**打印的「设计意图」行（反证②要求贴这一行，措辞别随手改）。
 *
 * 为什么必须有这一行：SKIP 是给「本 job 按设计没有后端」用的（如只起 Vite 的 `e2e-visual-golden`），
 * 不是给「后端起不来」用的。把它打出来，后来人才不会把 SKIP 当成默认行为、
 * 也才会在新增一个「依赖后端」的 job 时想到要设 `E2E_REQUIRE_BACKEND=1`。
 */
export const DESIGN_INTENT_SKIP_LINE =
  '[backend-contract] SKIP-DESIGN 本 job 无后端为设计意图（未设 E2E_REQUIRE_BACKEND=1 的 job 才允许 SKIP；' +
  'CI 的 e2e job 显式设 1，后端不可达即 FAIL）';

/** 契约探针用的登录账号（与既有全栈剧本一致：`demo / stownest123`，屋企 1001） */
const PROBE_CREDENTIALS = { username: 'demo', password: 'stownest123', deviceType: 'WEB' } as const;
const PROBE_HOUSEHOLD_ID = 1001;

/** 单次 HTTP 探测上限（起跑阶段不允许挂住） */
const HTTP_TIMEOUT_MS = 5_000;
/** SSE 首帧（connected）等待上限 */
const SSE_CONNECTED_TIMEOUT_MS = 8_000;

export type BackendContractOptions = {
  /** 前端 baseURL（`STOWNEST_E2E_URL`，默认 `http://localhost:5173`） */
  baseURL: string;
  /** 后端直连 baseURL（`STOWNEST_E2E_API_BASE`，可选）；不设时一律走 frontend 代理 */
  apiBase?: string;
  /** 期望心跳（默认 25000；`STOWNEST_E2E_EXPECT_HEARTBEAT_MS` 可覆盖） */
  expectedHeartbeatMs?: number;
  /**
   * 模式判据：`true` = 本 job 每条用例都依赖真实后端（`E2E_REQUIRE_BACKEND=1`）→
   * 前端 / 后端探测失败即**起跑失败**，不 SKIP。缺省 `false`（= 不强制，允许 SKIP）。
   */
  requireBackend?: boolean;
  log?: (line: string) => void;
};

/** 前端产物标识（build 时间 / chunk hash 这一侧） */
type FrontendIdentity = {
  /** 前端口令文档的 sha256 前 12 位（dev 与 prod 都算得出来） */
  documentHash: string;
  /** 口令文档里的 script src 列表 */
  scriptSources: string[];
  /** prod 构建的 `assets/*-<hash>.js` chunk hash（dev 时为空） */
  assetHashes: string[];
  /** 是否 vite dev server */
  devServer: boolean;
  /** 是否能在被服务的产物里找到 heartbeatMs 消费逻辑 */
  consumesHeartbeat: boolean;
  /**
   * 该项检查是否**适用于**当前服务形态：
   * - dev（vite dev server）→ 适用于且必须通过（`/src/services/apiClient.ts` 直接可取）；
   * - prod（`vite preview` / nginx）→ 产物是压缩+按 chunk 切分的，取不到标记不算失败
   *   （e2e 的两个 CI job 跑的都是 dev server，见 README「可信后端三判据」）。
   */
  consumeCheckApplicable: boolean;
  /** 前端口令里自带的 build SHA（若未来注入） */
  buildSha: string | null;
  /** 人类可读的一行标识（打印用） */
  label: string;
};

type BuildInfoProbe = {
  endpoint: string;
  /** 端点自身的可读结论：命中 / 不存在 / 无 build 信息 / 不可达 */
  verdict: string;
  buildSha: string | null;
  raw: string;
};

type SseConnectedProbe =
  | { ok: true; base: string; raw: string; data: Record<string, unknown> }
  | { ok: false; base: string; reason: string; raw: string };

type TextResponse = { ok: true; status: number; contentType: string; body: string } | { ok: false; error: string };

/**
 * 可达性探测的单条结果。
 *
 * `detail` 必须是「实际 HTTP 状态码」或「连接错误原文」——模式判据的 FAIL 日志靠它一眼区分
 * 「后端根本没起来」（连接错误 / 5xx）与「后端老了」（200 但契约不对），这两件事的处置完全不同。
 */
type ReachabilityAttempt = { url: string; reachable: boolean; detail: string };

async function fetchText(url: string, init: RequestInit = {}): Promise<TextResponse> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
    const body = await res.text().catch(() => '');
    return { ok: true, status: res.status, contentType: res.headers.get('content-type') ?? '', body };
  } catch (error) {
    return { ok: false, error: describeFetchError(error) };
  }
}

/**
 * 把一个 `fetch` 异常展开成「原文 + cause」—— 连接类失败时 Node 只给 `TypeError: fetch failed`，
 * 真正的原因（如 `ECONNREFUSED 127.0.0.1:19999`）藏在 `error.cause` 里。
 * 模式判据的 FAIL 日志要一眼看出「没起后端」还是「端口指错」，所以这里必须把 cause 一并带出。
 */
function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const parts = [`${error.name}: ${error.message}`];
  const cause = (error as { cause?: unknown }).cause;
  if (cause instanceof Error) {
    parts.push(`cause=${cause.name}: ${cause.message}`);
    const code = (cause as { code?: unknown }).code;
    if (typeof code === 'string' && !cause.message.includes(code)) parts.push(`code=${code}`);
  } else if (cause !== undefined) {
    parts.push(`cause=${String(cause)}`);
  }
  return parts.join('，');
}

function sha256Short(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 12);
}

/** 从 `/actuator/info` 或前端口令里抽 build SHA：容忍 spring 的几种常见字段名 */
function extractBuildSha(raw: string): string | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const candidates = [
    ['build', 'sha'],
    ['build', 'commit'],
    ['build', 'commitId'],
    ['build', 'git', 'commit', 'id'],
    ['git', 'commit', 'id'],
    ['git', 'commit', 'id.abbrev'],
    ['git', 'sha'],
    ['sha']
  ] as const;
  for (const path of candidates) {
    let node: unknown = parsed;
    for (const key of path) {
      if (typeof node !== 'object' || node === null) {
        node = undefined;
        break;
      }
      node = (node as Record<string, unknown>)[key];
    }
    if (typeof node === 'string' && node.trim() !== '') return node.trim();
  }
  return null;
}

function describeFrontend(html: string): FrontendIdentity {
  const scriptSources = [...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map((match) => match[1]);
  const assetHashes = scriptSources
    .map((src) => /-([0-9a-zA-Z_]{8,})\.js(?:\?|$)/.exec(src)?.[1])
    .filter((hash): hash is string => Boolean(hash));
  // 前端 build SHA 的两个来源（任一即可）：口令里的 <meta name="build-sha">，或 CI/本地显式注入
  // STOWNEST_E2E_FRONTEND_BUILD_SHA=<同一 commit>（dev server 不产物化口令时用它，仍然是**真实比对**，不是跳过）。
  const buildShaMeta =
    /<meta[^>]+name="build-sha"[^>]+content="([^"]+)"/i.exec(html)?.[1]?.trim() ??
    process.env.STOWNEST_E2E_FRONTEND_BUILD_SHA?.trim() ??
    null;
  const devServer = scriptSources.some((src) => src.includes('/@vite/client')) || html.includes('@vite/client');
  const documentHash = sha256Short(html);
  return {
    documentHash,
    scriptSources,
    assetHashes,
    devServer,
    consumesHeartbeat: false,
    consumeCheckApplicable: devServer,
    buildSha: buildShaMeta,
    label:
      `doc-sha256=${documentHash} ` +
      `chunk-hash=${assetHashes.length > 0 ? assetHashes.join(',') : '(dev: 无 hash 文件名)'} ` +
      `scripts=${scriptSources.join(',') || '(none)'}`
  };
}

/**
 * 前端是否真的消费 `heartbeatMs`。
 *
 * dev（vite dev server）下 `apiClient.ts` 是按 URL 直接可取的服务端模块，取它最可靠；
 * prod（vite preview / nginx）下取口令引用的 chunk。两边都取不到时标记为 unverified，
 * 由调用方决定是否算失败（dev 下取不到即失败，prod 下只告警，避免依赖服务形态）。
 */
async function detectFrontendConsumesHeartbeat(
  frontend: FrontendIdentity,
  baseURL: string
): Promise<{ verified: boolean; detail: string }> {
  const tried: string[] = [];

  if (frontend.devServer) {
    const url = `${baseURL}/src/services/apiClient.ts`;
    tried.push(url);
    const res = await fetchText(url);
    if (res.ok && res.status === 200) {
      if (res.body.includes('heartbeatMs')) return { verified: true, detail: `命中 ${url}` };
      return { verified: false, detail: `${url} 里没有 heartbeatMs` };
    }
  }

  for (const src of frontend.scriptSources) {
    if (src.includes('/@vite/client')) continue;
    const url = new URL(src, baseURL).toString();
    tried.push(url);
    const res = await fetchText(url);
    if (res.ok && res.status === 200 && res.body.includes('heartbeatMs')) {
      return { verified: true, detail: `命中 ${url}` };
    }
  }

  return { verified: false, detail: `取不到含 heartbeatMs 的前端产物（试过 ${tried.join(' , ') || '(无可取 URL)'}）` };
}

async function probeBuildInfo(probeBase: string, directToBackend: boolean): Promise<BuildInfoProbe> {
  const endpoint = `${probeBase}/actuator/info`;
  const viaFrontendHint = directToBackend
    ? ''
    : '（未设 STOWNEST_E2E_API_BASE：前端 dev 代理只转发 /api 与 /browser，/actuator 走不到后端）';
  const res = await fetchText(endpoint);
  if (!res.ok) {
    return { endpoint, verdict: `不可达（${res.error}）`, buildSha: null, raw: '' };
  }
  const json = /json/i.test(res.contentType) && res.body.trim().startsWith('{');
  if (!json) {
    return {
      endpoint,
      verdict: `端点不存在（HTTP ${res.status}，${res.contentType || 'no content-type'}，非 JSON：疑似被前端/dev server 兜底）${viaFrontendHint}`,
      buildSha: null,
      raw: res.body.slice(0, 120)
    };
  }
  const buildSha = extractBuildSha(res.body);
  if (!buildSha) {
    return {
      endpoint,
      verdict: `端点存在但无 build 信息（HTTP ${res.status}，body=${res.body.trim().slice(0, 120)}）${viaFrontendHint}`,
      buildSha: null,
      raw: res.body.slice(0, 200)
    };
  }
  return { endpoint, verdict: `命中 build SHA（HTTP ${res.status}）`, buildSha, raw: res.body.slice(0, 200) };
}

/**
 * 对所有候选 base 各探一次 `/actuator/info`，返回**第一个带 build SHA** 的结果。
 *
 * 为什么要遍历：baseURL（前端 dev 代理）通常拿不到 `/actuator`（代理只转发 `/api`），而
 * `STOWNEST_E2E_API_BASE` 才是后端直连。只看单一 base 会在「代理拿不到 + 直连配错/漏配」时
 * 静默走退路——那正是本条防退化守卫生效之前最容易被忽略的降级路径。
 */
async function probeBuildInfoOverBases(
  probeBases: string[],
  frontendBase: string
): Promise<BuildInfoProbe> {
  let firstVerdict: BuildInfoProbe | null = null;
  // 后端直连 base（apiBase）的结论更可读：没 SHA 时它才是「端点存在但没有 build 信息」，
  // 而 baseURL（前端 dev 代理）只会得到「端点不存在/被前端兜底」。打印优先用直连那份。
  let directVerdict: BuildInfoProbe | null = null;
  for (const base of probeBases) {
    const isDirect = base !== frontendBase;
    const probe = await probeBuildInfo(base, isDirect);
    if (probe.buildSha) return probe;
    if (isDirect) directVerdict ??= probe;
    firstVerdict ??= probe;
  }
  return (
    directVerdict ??
    firstVerdict ?? { endpoint: '(none)', verdict: '没有可探测的 base', buildSha: null, raw: '' }
  );
}

/**
 * 对所有候选 base 各探一次 `/api/v1/health`，返回**第一条**可达（HTTP 200）的结果与全部尝试记录。
 *
 * 为什么要遍历（同 `probeBuildInfoOverBases`）：前端 dev 代理只转发 `/api`，它能探到后端；
 * 而 `STOWNEST_E2E_API_BASE` 是后端直连，代理配错时它才是唯一能探到的一侧。
 * 只看单一 base 会把「后端明明活着、只是探错了端口」误判成「后端不可达」——
 * 那在模式判据（FAIL）下就是一条假红，反而会让人去改回 SKIP。
 */
async function probeHealthOverBases(
  probeBases: string[]
): Promise<{ reachable: ReachabilityAttempt | null; attempts: ReachabilityAttempt[] }> {
  const attempts: ReachabilityAttempt[] = [];
  for (const base of probeBases) {
    const url = `${base}/api/v1/health`;
    const res = await fetchText(url);
    if (res.ok && res.status === 200) {
      const attempt = { url, reachable: true, detail: `HTTP 200（${res.body.trim().slice(0, 120) || '空 body'}）` };
      attempts.push(attempt);
      return { reachable: attempt, attempts };
    }
    attempts.push({
      url,
      reachable: false,
      detail: res.ok
        ? `HTTP ${res.status}（${res.contentType || 'no content-type'}，body=${res.body.trim().slice(0, 120) || '空'}）`
        : `连接错误：${res.error}`
    });
  }
  return { reachable: null, attempts };
}

/** 把探测尝试拼成「探测 URL : … → 实际状态/错误」行，FAIL 与 SKIP 共用同一套可读格式 */
function formatReachability(attempts: ReachabilityAttempt[]): string[] {
  return attempts.map((attempt) => `探测 URL : ${attempt.url} → ${attempt.detail}`);
}

function parseSseFrames(text: string): Array<{ event: string; data: string }> {
  return text
    .split(/\r?\n\r?\n/)
    .map((block) => {
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split(/\r?\n/)) {
        if (line.startsWith('event:')) event = line.slice('event:'.length).trim();
        else if (line.startsWith('data:')) data.push(line.slice('data:'.length).replace(/^ /, ''));
      }
      return { event, data: data.join('\n') };
    })
    .filter((frame) => frame.data !== '' || frame.event !== 'message');
}

async function probeSseConnected(probeBase: string): Promise<SseConnectedProbe> {
  const loginUrl = `${probeBase}/api/v1/auth/login`;
  const login = await fetchText(loginUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(PROBE_CREDENTIALS)
  });
  if (!login.ok) {
    return { ok: false, base: probeBase, reason: `登录端点不可达（${login.error}）`, raw: '' };
  }
  if (login.status !== 200) {
    return {
      ok: false,
      base: probeBase,
      reason: `登录失败 HTTP ${login.status}（${loginUrl}）：${login.body.slice(0, 160)}`,
      raw: login.body.slice(0, 160)
    };
  }
  let token: string | undefined;
  try {
    const parsed = login.body ? (JSON.parse(login.body) as Record<string, unknown>) : {};
    const data = (parsed.data ?? parsed) as Record<string, unknown>;
    token = typeof data.token === 'string' ? data.token : undefined;
  } catch {
    token = undefined;
  }
  if (!token) {
    return { ok: false, base: probeBase, reason: '登录响应里没有 token（响应结构变了？）', raw: login.body.slice(0, 160) };
  }

  const sseUrl = `${probeBase}/api/v1/households/${PROBE_HOUSEHOLD_ID}/events`;
  const controller = new AbortController();
  const deadline = Date.now() + SSE_CONNECTED_TIMEOUT_MS;
  let raw = '';
  try {
    const res = await fetch(sseUrl, {
      headers: { Accept: 'text/event-stream', Authorization: `Bearer ${token}` },
      signal: controller.signal
    });
    if (res.status !== 200 || !res.body) {
      controller.abort();
      return { ok: false, base: probeBase, reason: `SSE HTTP ${res.status}（${sseUrl}）`, raw: '' };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    try {
      while (Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        raw += decoder.decode(value, { stream: true });
        if (parseSseFrames(raw).some((frame) => frame.event === 'connected')) break;
      }
    } finally {
      controller.abort();
      reader.cancel().catch(() => {});
    }
  } catch (error) {
    const aborted = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');
    if (!aborted && !raw.includes('event')) {
      return {
        ok: false,
        base: probeBase,
        reason: `SSE 连接失败（${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}）`,
        raw
      };
    }
    if (!aborted) throw error;
  }

  const connected = parseSseFrames(raw).find((frame) => frame.event === 'connected');
  if (!connected) {
    return { ok: false, base: probeBase, reason: `SSE 连通但 ${SSE_CONNECTED_TIMEOUT_MS}ms 内没等到 connected 事件`, raw };
  }
  const connectedRaw = `event:connected\ndata:${connected.data}`;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(connected.data) as Record<string, unknown>;
  } catch {
    return { ok: false, base: probeBase, reason: `connected 事件 data 不是 JSON：${connected.data}`, raw: connectedRaw };
  }
  return { ok: true, base: probeBase, raw: connectedRaw, data };
}

/**
 * 两侧 build SHA 是否指向同一 commit。
 *
 * 后端常给**全 SHA**（`git.commit.id`），前端口令里常是 7~12 位**短 SHA**；直接 `===` 会把这种
 * 正常组合判成不一致（假红）。因此按「较短一方是较长一方的前缀、且不短于 7 位」判等——
 * 真正不同的 commit（哪怕同前缀 6 位以内）仍然红。
 */
function sameBuildSha(a: string, b: string): boolean {
  const left = a.trim().toLowerCase();
  const right = b.trim().toLowerCase();
  if (left === '' || right === '') return false;
  const [shortSide, longSide] = left.length <= right.length ? [left, right] : [right, left];
  return shortSide.length >= 7 && longSide.startsWith(shortSide);
}

function dedupe(values: string[]): string[] {
  return [...new Set(values.filter((value) => value.trim() !== ''))];
}

/**
 * 起跑断言本体：任一不满足直接 **抛错**（Playwright 在 globalSetup 阶段就中止整轮，
 * 不会出现「跑到一半才红」）。
 *
 * 前端 / 后端不可达时怎么做，由模式判据（`options.requireBackend`）决定：
 * `true`（`E2E_REQUIRE_BACKEND=1`）→ FAIL；`false`（未设）→ SKIP 且必打「本 job 无后端为设计意图」。
 */
export async function assertBackendContract(options: BackendContractOptions): Promise<void> {
  const log = options.log ?? ((line: string) => console.log(line));
  const baseURL = options.baseURL.replace(/\/$/, '');
  const expectedHeartbeatMs = options.expectedHeartbeatMs ?? EXPECTED_HEARTBEAT_MS;
  const probeBases = dedupe([baseURL, options.apiBase?.replace(/\/$/, '') ?? '']);
  const requireBackend = options.requireBackend === true;

  log('[backend-contract] 起跑闸门：在任何用例之前判一次「后端构建版本 / SSE 契约」（issue #43 / item 70）');
  log(
    `[backend-contract] 模式判据：${REQUIRE_BACKEND_ENV}=${requireBackend ? '1' : '(未设或≠1)'} → ` +
      (requireBackend
        ? '本 job 每条用例都依赖真实后端：前端/后端探测失败即 **FAIL**（不 SKIP）'
        : '不强制后端：不可达时允许 SKIP（仅限「无后端为设计意图」的 job）') +
      `；探测 base = ${probeBases.join(' , ')}`
  );

  // ---------- 1. 前端产物标识 ----------
  const frontDoc = await fetchText(`${baseURL}/`);
  if (!frontDoc.ok || frontDoc.status !== 200) {
    const frontendUrl = `${baseURL}/`;
    const frontendDetail = frontDoc.ok ? `HTTP ${frontDoc.status}` : `连接错误：${frontDoc.error}`;
    if (requireBackend) {
      throw contractError(
        `模式判据：${REQUIRE_BACKEND_ENV}=1 时前端不可达也不是「跳过」—— 没有前端就没有可比对的一侧标识，且整轮 0 用例执行`,
        `探测 URL : ${frontendUrl}`,
        `实际结果 : ${frontendDetail}`,
        `处置     : 先按 tests/e2e/README.md「运行前置条件」起 Vite dev server（${baseURL}）；` +
          `e2e job 里前端没起来属于基础设施失败，不得被当成「本 job 无后端」悄悄 SKIP`
      );
    }
    log(
      `[backend-contract] SKIP 前端不可达（${frontendUrl} → ${frontendDetail}），无从比对前后端标识；` +
        '依赖真实后端的剧本会自行 skip，Golden 剧本用 page.route/Mock'
    );
    log(DESIGN_INTENT_SKIP_LINE);
    return;
  }
  const frontend = describeFrontend(frontDoc.body);
  const consume = await detectFrontendConsumesHeartbeat(frontend, baseURL);
  frontend.consumesHeartbeat = consume.verified;

  // ---------- 2. 后端可达性（模式判据的主战场：e2e job 必 FAIL，golden job 允许 SKIP） ----------
  const healthProbe = await probeHealthOverBases(probeBases);
  if (!healthProbe.reachable) {
    const attemptLines = formatReachability(healthProbe.attempts);
    if (requireBackend) {
      throw contractError(
        `模式判据：${REQUIRE_BACKEND_ENV}=1 本 job 每条用例都依赖真实后端，后端探测失败即起跑失败（不是 SKIP）—— ` +
          '否则「守卫没生效」与「整套 e2e 跑在一个没起来的后端上」会同时静默，而报告是绿的',
        ...attemptLines,
        `判据     : 期望至少一个探测 URL 返回 HTTP 200（/api/v1/health）；实际全部失败`,
        `处置     : ①按 tests/e2e/README.md「可信后端的三个判据」起后端（SERVER_PORT=18080 + STOWNEST_LOGIN_IP_LIMIT=400 等）；` +
          `②确认 STOWNEST_E2E_URL / STOWNEST_E2E_API_BASE 指对了端口；` +
          `③若该 job 确实按设计不需要后端（如 e2e-visual-golden），就不要设 ${REQUIRE_BACKEND_ENV}`
      );
    }
    log(`[backend-contract] SKIP 后端不可达（${probeBases.length} 个 base 全不可达）`);
    for (const attempt of healthProbe.attempts) {
      log(`[backend-contract]   ${attempt.url} → ${attempt.detail}`);
    }
    log(DESIGN_INTENT_SKIP_LINE);
    log('[backend-contract]   影响：依赖真实后端的剧本会自行 skip/失败；Golden 剧本用 page.route/Mock，不受影响');
    return;
  }
  log(`[backend-contract] 后端可达：${healthProbe.reachable.url} → ${healthProbe.reachable.detail}`);

  // ---------- 3. 优先：/actuator/info 的 build SHA（对所有候选 base 探，取第一个有 SHA 的） ----------
  const buildInfo = await probeBuildInfoOverBases(probeBases, baseURL);

  if (buildInfo.buildSha) {
    const backendSha = buildInfo.buildSha;
    const frontendSha = frontend.buildSha;

    // ===== 防退化守卫（硬）：后端有 SHA，就**必须**真的做双侧比对 =====
    // 退化形态：后端开始返回 build SHA、前端侧却拿不到可比标识 → 探针会悄悄退回
    // `connected.heartbeatMs` 判据（更弱），输出仍然是绿的，没人会注意到双重比对从未发生。
    // 这里直接起跑失败，把「降级」变回必须显式决定的事。
    if (!frontendSha) {
      throw contractError(
        '契约探针退化：后端已注入 build SHA，但前端侧没有可比的产物标识 —— 双侧 SHA 比对从未发生' +
          '（探针会退化成更弱的退路判据，看起来仍然绿，这才是最危险的部分）',
        `后端 SHA 实际值 : ${backendSha}（${buildInfo.endpoint}，raw=${buildInfo.raw}）`,
        `前端侧缺什么   : 被服务的口令里没有 <meta name="build-sha">，也没有注入 STOWNEST_E2E_FRONTEND_BUILD_SHA` +
          `（前端标识=${frontend.label}）`,
        `处置           : ①补前端口令——构建期注入 <meta name="build-sha" content="<commit>">，` +
          `或在跑 e2e 时设 STOWNEST_E2E_FRONTEND_BUILD_SHA=<同一 commit>（仍是真实比对）；` +
          `②若确定长期只用退路判据，就**显式降级**并同步修改本条守卫（support/backend-contract.ts「防退化守卫」分支），不要让它悄悄降级`
      );
    }

    const failures: string[] = [];
    if (!sameBuildSha(frontendSha, backendSha)) {
      failures.push(
        `前后端 build SHA 不一致：后端 ${backendSha}（${buildInfo.endpoint}）vs 前端 ${frontendSha}` +
          `（前端口令 build-sha meta 或 STOWNEST_E2E_FRONTEND_BUILD_SHA）`
      );
    }
    if (frontend.consumeCheckApplicable && !frontend.consumesHeartbeat) {
      failures.push(`前端产物不含 heartbeatMs 消费逻辑（${consume.detail}）`);
    }
    if (failures.length > 0) {
      throw contractError(
        `后端契约不匹配：${failures.join('；')}`,
        `后端标识 : build-sha=${backendSha}（${buildInfo.endpoint}，raw=${buildInfo.raw}）`,
        `前端标识 : build-sha=${frontendSha} ${frontend.label}`,
        `期望     : 前后端 build SHA 一致且前端能消费 heartbeatMs（说明见 tests/e2e/README.md「可信后端三判据」）`
      );
    }
    log('[backend-contract] OK 后端契约标识齐全且一致（/actuator/info 有 build SHA → 走双侧 SHA 比对）');
    log(`[backend-contract]   后端标识 : build-sha=${backendSha}（${buildInfo.endpoint}）`);
    log(`[backend-contract]   前端标识 : build-sha=${frontendSha} ${frontend.label}`);
    return;
  }

  // ---------- 4. 退路：SSE `connected` 必须含 heartbeatMs ----------
  const attempts: string[] = [];
  let connected: SseConnectedProbe | null = null;
  for (const base of probeBases) {
    const probe = await probeSseConnected(base);
    attempts.push(`${base} → ${probe.ok ? 'connected' : probe.reason}`);
    if (probe.ok) {
      connected = probe;
      break;
    }
  }

  if (!connected) {
    throw contractError(
      `后端契约不可判定：SSE connected 事件取不到（${attempts.join('；')}）`,
      `后端标识 : （无）`,
      `前端标识 : ${frontend.label}`,
      `期望     : ${probeBases.map((base) => `${base}/api/v1/households/${PROBE_HOUSEHOLD_ID}/events`).join(' 或 ')} 能返回 event:connected`
    );
  }

  const heartbeatMs = connected.data.heartbeatMs;
  const heartbeatOk = typeof heartbeatMs === 'number' && Number.isFinite(heartbeatMs) && heartbeatMs > 0;
  const heartbeatMatched = heartbeatOk && heartbeatMs === expectedHeartbeatMs;

  const failures: string[] = [];
  if (heartbeatMs === undefined) {
    failures.push('SSE connected 事件缺 heartbeatMs 字段（旧后端：12 月 10 日及更早的 jar 就是这个形态）');
  } else if (!heartbeatOk) {
    failures.push(`SSE connected 的 heartbeatMs 不是正整数（实际 ${JSON.stringify(heartbeatMs)}）`);
  } else if (!heartbeatMatched) {
    failures.push(
      `SSE connected 的 heartbeatMs=${String(heartbeatMs)} 与期望 ${expectedHeartbeatMs} 不一致（服务端心跳被改过，或前端/文档口径不同步）`
    );
  }
  if (frontend.consumeCheckApplicable && !frontend.consumesHeartbeat) {
    failures.push(`被服务的前端产物不含 heartbeatMs 消费逻辑（${consume.detail}）`);
  }

  if (failures.length > 0) {
    throw contractError(
      `后端契约不匹配：${failures.join('；')}`,
      `后端标识 : ${connected.raw.replace(/\n/g, ' ')}（${connected.base}；/actuator/info：${buildInfo.verdict}）`,
      `前端标识 : ${frontend.label}`,
      `期望     : data.heartbeatMs=${expectedHeartbeatMs}（契约判别口径见 tests/e2e/README.md「可信后端三判据」；` +
        `确认后端后用 SERVER_PORT=18080 起当前分支 jar，并设 STOWNEST_E2E_API_BASE=http://127.0.0.1:18080）`
    );
  }

  log('[backend-contract] OK 后端契约标识齐全且一致（/actuator/info 无 build SHA → 走 SSE connected 契约判别）');
  log(`[backend-contract]   /actuator/info : ${buildInfo.verdict}`);
  log(`[backend-contract]   后端标识       : ${connected.raw.replace(/\n/g, ' ')}（${connected.base}）`);
  log(`[backend-contract]   前端标识       : ${frontend.label}`);
  log(
    `[backend-contract]   契约值         : heartbeatMs=${String(heartbeatMs)}（期望 ${expectedHeartbeatMs}），` +
      `前端消费逻辑=${frontend.consumeCheckApplicable ? consume.detail : `${consume.detail}（prod 形态不判定）`}`
  );
}

/** 统一的起跑失败文案：标题 + 两侧标识 + 期望，便于 PR/issue 直接粘贴 */
function contractError(title: string, ...details: string[]): Error {
  const lines = [`[backend-contract] FAIL ${title}`, ...details.map((line) => `  ${line}`)];
  const message = lines.join('\n');
  console.error(message);
  return new Error(message);
}

/** 供 globalSetup 使用的环境变量口径（集中在这里，README 与代码不会漂） */
export function resolveBackendContractOptions(env: NodeJS.ProcessEnv = process.env): BackendContractOptions {
  const expected = Number(env.STOWNEST_E2E_EXPECT_HEARTBEAT_MS ?? '');
  return {
    baseURL: (env.STOWNEST_E2E_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
    apiBase: env.STOWNEST_E2E_API_BASE?.trim() || undefined,
    expectedHeartbeatMs: Number.isFinite(expected) && expected > 0 ? expected : EXPECTED_HEARTBEAT_MS,
    requireBackend: isRequireBackendEnabled(env)
  };
}

/**
 * 模式判据的**唯一**解读处：只有显式 `E2E_REQUIRE_BACKEND=1` 才算「必须有后端」。
 *
 * 未设 / 空 / 其它值一律不强制——默认值不得在代码里兜底成 1（否则「没设就不强制」的口径就没了，
 * 且 golden job 会跟着变成 FAIL）。
 */
export function isRequireBackendEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env[REQUIRE_BACKEND_ENV] ?? '').trim() === '1';
}
