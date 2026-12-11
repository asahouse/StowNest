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
 * - 后端完全不可达时怎么办，**由模式判据决定**（item 79，见下）：
 *   · `E2E_REQUIRE_BACKEND=1` 的 job（`.github/workflows/ci-e2e-security.yml` 的 `e2e`）→ **FAIL**；
 *   · 未设该变量的 job（`e2e-visual-golden`）→ **SKIP**，且必须打印「本 job 无后端为设计意图」。
 *   为什么必须有模式判据：SKIP 会让两件事**同时静默**——「防退化守卫没生效」和「整套 e2e 跑在一个
 *   没起来的后端上」。PR #51 的 golden 日志里就出现过 `SKIP 后端不可达（…/api/v1/health：HTTP 502）`，
 *   它是对的（golden 只要 Vite），但同一行文案在 e2e job 里出现就是事故。所以「能不能 SKIP」不再
 *   取决于探测结果，而取决于 job 自己声明的模式。
 */

/** 服务端心跳默认值（`application.yml` 的 `stownest.sse.heartbeat-ms: ${STOWNEST_SSE_HEARTBEAT_MS:25000}`） */
export const EXPECTED_HEARTBEAT_MS = 25_000;

/**
 * 模式判据开关（item 79）：**只有真的有后端的 job（e2e）设它**，值必须是真值 `1`。
 * 未设 = 「本 job 无后端为设计意图」（golden），后端不可达才允许 SKIP。
 */
export const REQUIRE_BACKEND_ENV = 'E2E_REQUIRE_BACKEND';

const REQUIRE_BACKEND_TRUE = new Set(['1', 'true', 'yes', 'on']);
const REQUIRE_BACKEND_FALSE = new Set(['0', 'false', 'no', 'off', '']);

/**
 * 解析模式判据。
 *
 * **无法识别的值直接起跑失败**（不是默默当成「不要求后端」）：`E2E_REQUIRE_BACKEND=truee` 这类笔误若
 * 被静默解释成 false，本 job 就悄悄退回收「后端不可达就 SKIP」——那正是 item 79 要治的病，
 * 与「防退化守卫」同一个判据哲学：宁可红一次，不要静默降级。
 */
function parseRequireBackend(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const value = raw.trim().toLowerCase();
  if (REQUIRE_BACKEND_TRUE.has(value)) return true;
  if (REQUIRE_BACKEND_FALSE.has(value)) return false;
  throw contractError(
    `模式判据写错：${REQUIRE_BACKEND_ENV}=${JSON.stringify(raw)} 不是可识别的开关值`,
    `允许值   : 真 → 1 / true / yes / on；假 → 0 / false / no / off / （空）；不设 = 本 job 无后端（golden 形态）`,
    `为什么红 : 认不出来的值若被当成「不要求后端」，本 job 会悄悄退回「后端不可达就 SKIP」，` +
      `与 item 79 要治的静默退化是同一个病，因此这里直接起跑失败`
  );
}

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
   * 模式判据（item 79）：true = 本 job 必须有后端，前端/后端探测失败即 **FAIL**；
   * false/未给 = 本 job 无后端为设计意图（golden），不可达时 **SKIP** 并打印明确文案。
   * 生产路径由 `resolveBackendContractOptions()` 从 `E2E_REQUIRE_BACKEND` 解析。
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

async function fetchText(url: string, init: RequestInit = {}): Promise<TextResponse> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
    const body = await res.text().catch(() => '');
    return { ok: true, status: res.status, contentType: res.headers.get('content-type') ?? '', body };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
  }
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
 * 不会出现「跑到一半才红」）。后端完全不可达时的行为由模式判据决定（item 79）：
 * `E2E_REQUIRE_BACKEND=1`（e2e job）→ 抛错 FAIL；未设（golden job）→ 打印 SKIP + 设计意图文案后返回。
 */
export async function assertBackendContract(options: BackendContractOptions): Promise<void> {
  const log = options.log ?? ((line: string) => console.log(line));
  const baseURL = options.baseURL.replace(/\/$/, '');
  const expectedHeartbeatMs = options.expectedHeartbeatMs ?? EXPECTED_HEARTBEAT_MS;
  const probeBases = dedupe([baseURL, options.apiBase?.replace(/\/$/, '') ?? '']);
  const requireBackend = options.requireBackend ?? false;

  log('[backend-contract] 起跑闸门：在任何用例之前判一次「后端构建版本 / SSE 契约」（issue #43 / item 70）');
  log(
    requireBackend
      ? `[backend-contract] 模式判据：${REQUIRE_BACKEND_ENV}=1 → 本 job 必须有后端，探测失败即 **FAIL**（不允许 SKIP）`
      : `[backend-contract] 模式判据：${REQUIRE_BACKEND_ENV} 未设 → 本 job 无后端为设计意图（golden），后端不可达时 SKIP`
  );

  // ---------- 1. 前端产物标识 ----------
  const frontDoc = await fetchText(`${baseURL}/`);
  if (!frontDoc.ok || frontDoc.status !== 200) {
    const frontProbe = frontDoc.ok ? `HTTP ${frontDoc.status}` : frontDoc.error;
    if (requireBackend) {
      throw contractError(
        `前端不可达：${REQUIRE_BACKEND_ENV}=1 的 job 必须有前端，探测失败即 FAIL（不是 SKIP）`,
        `探测 URL : ${baseURL}/`,
        `探测结果 : ${frontProbe}`,
        `处置     : 启动前端 dev server（e2e job 的「Install mobile & E2E dependencies and start Vite dev servers」步骤）`
      );
    }
    log(
      `[backend-contract] SKIP 前端不可达（${baseURL}/：${frontProbe}）—— 本 job 无后端为设计意图` +
        `（${REQUIRE_BACKEND_ENV} 未设：Golden 剧本用 page.route/Mock，不需要真实后端或契约比对）；` +
        `注意这不是「探测失败被静默吞掉」：真有后端的 e2e job 设了 ${REQUIRE_BACKEND_ENV}=1，那里探测失败是 FAIL`
    );
    return;
  }
  const frontend = describeFrontend(frontDoc.body);
  const consume = await detectFrontendConsumesHeartbeat(frontend, baseURL);
  frontend.consumesHeartbeat = consume.verified;

  // ---------- 2. 后端可达性（判定口径由模式判据决定，item 79） ----------
  const healthUrl = `${baseURL}/api/v1/health`;
  const health = await fetchText(healthUrl);
  if (!health.ok || health.status !== 200) {
    const healthProbe = health.ok
      ? `HTTP ${health.status}`
      : `${health.error}（连接错误类型 = fetch 抛出的异常名，如上例的 TypeError / TimeoutError）`;
    if (requireBackend) {
      // 这里必须 FAIL：FAIL 才能同时暴露「防退化守卫没生效」与「整套 e2e 跑在没起来的后台上」。
      throw contractError(
        `后端不可达：${REQUIRE_BACKEND_ENV}=1 的 job（e2e）必须有后端，探测失败即 FAIL（不是 SKIP）`,
        `探测 URL : ${healthUrl}`,
        `探测结果 : ${healthProbe}`,
        `模式判据 : ${REQUIRE_BACKEND_ENV}=1（.github/workflows/ci-e2e-security.yml 的 e2e job 设置；e2e-visual-golden 不设）`,
        `为什么红 : SKIP 会同时静默两件事——「防退化守卫没生效」和「整套 e2e 跑在一个没起来的后端上」，` +
          `PR #51 的 golden 日志里那句 \`SKIP 后端不可达（…/api/v1/health：HTTP 502）\` 在 e2e job 里出现就是事故`,
        `处置     : 起后端（tests/e2e/README.md「可信后端三判据」），或确认该 job 本就不该有后端后**显式**移除 ${REQUIRE_BACKEND_ENV}`
      );
    }
    log(
      `[backend-contract] SKIP 后端不可达（${healthUrl}：${healthProbe}）—— 本 job 无后端为设计意图` +
        `（${REQUIRE_BACKEND_ENV} 未设：e2e-visual-golden（windows-latest）只起 Vite、剧本用 page.route / 本地 Mock）；` +
        `这不是静默退化：真有后端的 e2e job 设了 ${REQUIRE_BACKEND_ENV}=1，那条路径后端不可达即 FAIL`
    );
    return;
  }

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
    // 模式判据（item 79）：`E2E_REQUIRE_BACKEND=1` → 探测失败即 FAIL；未设 → golden 允许 SKIP。
    requireBackend: parseRequireBackend(env[REQUIRE_BACKEND_ENV])
  };
}
