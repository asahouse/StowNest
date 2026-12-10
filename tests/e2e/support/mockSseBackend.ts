import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/**
 * 可编程的 SSE 后端替身（只在 e2e worker 进程里跑，不属于产品代码）。
 *
 * 为什么需要它：`page.route` 只能 `fulfill` 一次性响应体，无法**分块/挂起/中途断流**，
 * 而本轮要验的正是「心跳还在不在」「半个字节都没有时看门狗判不判死」「连接被掐后能不能自动重连」
 * 这三类**时间维度**的行为。因此这里起一个真实 http server（真实 socket、真实分块 flush），
 * 由用例显式控制：
 *   - `stream`：正常发 connected + 心跳（heartbeatMs 可配），业务事件由用例 push；
 *   - `hang`  ：返回 200 + `text/event-stream` 响应头，然后**一个字节都不写、也不关闭**
 *               （= 半死 (a)：心跳和业务事件都被挡住，连接既不 flush 也不 abort）；
 *   - `silent`：只发 connected 握手，之后**不再发心跳**（= 半死 (b)：连接活着，心跳停了）；
 *   - `abort` ：建连即 `socket.destroy()`（= 会话中途断流）。
 *
 * 压缩时钟（压钟）：`heartbeatMs` 由用例设置（默认 1000ms），配合压钟 Vite 实例注入的
 * `VITE_SSE_WATCHDOG_MS=3000`，就能在几秒内跑完本应 45s 才判死的路径。
 *
 * 跨域：压钟 Vite 实例通过 `VITE_API_BASE_URL` 指向本 server 的绝对地址，
 * 因此必须回 CORS 头（带 Authorization 的请求会先发 OPTIONS 预检）。
 */

export type MockSseMode = 'stream' | 'hang' | 'silent' | 'abort';

export interface MockSseItem {
  id: string;
  householdId: number;
  compartmentId: string;
  name: string;
  category: string;
  icon: string;
  quantity: number;
  expireAt: string | null;
  seasonal: boolean;
  takenByName: string | null;
  updatedByName: string;
  version: number;
}

export interface MockSseBackendOptions {
  /** 监听端口（必须与压钟 Vite 实例的 VITE_API_BASE_URL 端口一致） */
  port: number;
  householdId?: number;
}

const COMPARTMENT_ID = 'comp_wb_top';

export class MockSseBackend {
  readonly port: number;
  readonly householdId: number;

  /** 当前 SSE 行为（见类注释） */
  mode: MockSseMode = 'stream';
  /** 心跳间隔（压钟值；会随 connected 事件下发给客户端用于自证断言） */
  heartbeatMs = 1000;
  /** 是否拦截业务事件（阴性对照：心跳照常，只挡业务事件） */
  blockBusinessEvents = false;
  /** 与快照对齐的版本号（对账分支判定的输入） */
  snapshotVersion = 12;
  items: MockSseItem[] = [];
  /** SSE 建连次数（自动重连证据） */
  connectCount = 0;
  /** 快照请求次数（去重证据：重复事件不得触发第二次快照） */
  snapshotRequestCount = 0;

  private server: Server | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private readonly streams = new Set<ServerResponse>();

  constructor(options: MockSseBackendOptions) {
    this.port = options.port;
    this.householdId = options.householdId ?? 1001;
    this.items = [this.buildItem('item_seed_1', '布洛芬缓释胶囊', 1)];
  }

  get origin(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get apiBase(): string {
    return `${this.origin}/api/v1`;
  }

  async start(): Promise<void> {
    const server = createServer((req, res) => {
      this.handle(req, res);
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, '127.0.0.1', () => resolve());
    });
  }

  async stop(): Promise<void> {
    this.stopHeartbeatTimer();
    for (const stream of this.streams) {
      stream.destroy();
    }
    this.streams.clear();
    const server = this.server;
    this.server = null;
    if (!server) return;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  /** 用例之间重置全部可观测状态（不重启 server，避免端口抖动） */
  reset(): void {
    this.stopHeartbeatTimer();
    for (const stream of this.streams) {
      stream.destroy();
    }
    this.streams.clear();
    this.mode = 'stream';
    this.heartbeatMs = 1000;
    this.blockBusinessEvents = false;
    this.snapshotVersion = 12;
    this.items = [this.buildItem('item_seed_1', '布洛芬缓释胶囊', 1)];
    this.connectCount = 0;
    this.snapshotRequestCount = 0;
  }

  /** 切换 SSE 行为；从 `stream` 切走时同时掐掉既有连接，让客户端立刻观察到断流 */
  setMode(mode: MockSseMode, options: { dropExisting?: boolean } = {}): void {
    this.mode = mode;
    if (mode !== 'stream') {
      this.stopHeartbeatTimer();
      if (options.dropExisting !== false) {
        this.dropConnections();
      }
    }
  }

  /** 掐掉当前所有 SSE 连接（模拟会话中途断流） */
  dropConnections(): void {
    for (const stream of this.streams) {
      stream.destroy();
    }
    this.streams.clear();
  }

  /** 另一路客户端改了物品：版本 +1 并向所有在线端广播 item-changed */
  applyItemChange(name: string, actorName = '妈妈'): { snapshotVersion: number; itemId: string } {
    this.snapshotVersion += 1;
    const item = this.buildItem(`item_${this.snapshotVersion}`, name, this.snapshotVersion);
    this.items = [item, ...this.items];
    return { snapshotVersion: this.snapshotVersion, itemId: item.id };
  }

  /** 只改版本不动数据（对账 skip 分支用） */
  touchSnapshotVersion(): number {
    this.snapshotVersion += 1;
    return this.snapshotVersion;
  }

  /** 手动推一条业务事件（默认带上服务端真实载荷的四个字段） */
  pushBusinessEvent(
    eventName: string,
    payload: Record<string, unknown> = {
      householdId: this.householdId,
      snapshotVersion: this.snapshotVersion,
      actorName: '妈妈',
      summary: '妈妈新增了「护手霜」'
    }
  ): void {
    if (this.blockBusinessEvents) return;
    this.writeToStreams(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
  }

  private buildItem(id: string, name: string, version: number): MockSseItem {
    return {
      id,
      householdId: this.householdId,
      compartmentId: COMPARTMENT_ID,
      name,
      category: '药品',
      icon: 'pill',
      quantity: 1,
      expireAt: null,
      seasonal: false,
      takenByName: null,
      updatedByName: '我',
      version
    };
  }

  private snapshot(): Record<string, unknown> {
    return {
      householdId: this.householdId,
      name: '我的屋企',
      myRole: 'OWNER',
      snapshotVersion: this.snapshotVersion,
      members: [{ userId: 1, name: '我', initials: '我', avatarBg: '#BA532E', role: 'OWNER' }],
      rooms: [
        {
          id: 'bedroom',
          name: '主卧',
          areaSqm: 14.5,
          sortOrder: 0,
          size: { w: 5.4, d: 4.8 },
          furnitures: [
            {
              id: 'bed_wardrobe_b',
              roomId: 'bedroom',
              name: '衣柜 B · 换季顶柜',
              shortName: '衣柜 B',
              subtitle: '高处收纳格 · 冬季用品',
              templateType: 'wardrobe_tall',
              pos: [1.35, 1.15, -1.75],
              size: [1.55, 2.3, 0.72],
              rotationY: 0,
              sharedMemberIds: [1],
              compartments: [
                {
                  id: COMPARTMENT_ID,
                  furnitureId: 'bed_wardrobe_b',
                  parentId: null,
                  name: '换季顶柜格',
                  kind: 'shelf',
                  localOffset: [0, 0.48, 0.02],
                  size: [1.32, 0.56, 0.6],
                  slideDir: [0, 0, 0.44]
                }
              ]
            }
          ]
        }
      ],
      items: this.items,
      logs: []
    };
  }

  private authPayload(): Record<string, unknown> {
    return {
      token: 'e2e-token',
      userId: 1,
      username: 'demo',
      nickname: '我',
      avatarBg: '#BA532E',
      deviceType: 'WEB',
      defaultHouseholdId: this.householdId,
      households: [
        { householdId: this.householdId, name: '我的屋企', role: 'OWNER', snapshotVersion: this.snapshotVersion }
      ]
    };
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = new URL(req.url ?? '/', this.origin);
    const path = url.pathname;

    // CORS：压钟实例与替身后端不同源，带 Authorization 的请求会先发预检
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin ?? '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,PATCH,OPTIONS');
    // 直接回显预检请求要的头：客户端还会带上 SkyWalking 的 `sw8` 传播头，白名单写死会漏
    res.setHeader(
      'Access-Control-Allow-Headers',
      req.headers['access-control-request-headers'] ?? 'authorization,content-type,x-household-id,sw8'
    );
    res.setHeader('Access-Control-Max-Age', '600');
    res.setHeader('Vary', 'Origin');

    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }

    if (path === '/api/v1/health') {
      this.json(res, { service: 'stownest-api', status: 'UP' });
      return;
    }
    if (path === '/api/v1/auth/login' || path === '/api/v1/auth/me') {
      this.json(res, this.authPayload());
      return;
    }
    if (path === '/api/v1/households') {
      this.json(res, [
        { householdId: this.householdId, name: '我的屋企', role: 'OWNER', snapshotVersion: this.snapshotVersion }
      ]);
      return;
    }
    if (path === `/api/v1/households/${this.householdId}/snapshot`) {
      this.snapshotRequestCount += 1;
      this.json(res, this.snapshot());
      return;
    }
    if (path === `/api/v1/households/${this.householdId}/events`) {
      this.openStream(req, res);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({ code: 'NOT_FOUND', message: `no mock for ${path}`, data: null, timestamp: '' })
    );
  }

  private json(res: ServerResponse, data: unknown): void {
    const body = JSON.stringify({ code: 'OK', message: 'success', data, timestamp: new Date().toISOString() });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
    res.end(body);
  }

  private openStream(req: IncomingMessage, res: ServerResponse): void {
    this.connectCount += 1;
    if (this.mode === 'abort') {
      req.socket.destroy();
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    // 逐字节 flush：让浏览器侧 fetch 立刻拿到响应头，body 停留在「已 open、无数据」
    res.flushHeaders?.();

    if (this.mode === 'hang') {
      // 半死 (a)：只保留连接，不写任何字节，也不结束
      this.streams.add(res);
      return;
    }

    this.streams.add(res);
    // 握手事件：真实服务端在 subscribe() 里下发 connected，这里带上 heartbeatMs 供客户端自证
    this.write(res, `event: connected\ndata: ${JSON.stringify({ householdId: this.householdId, heartbeatMs: this.heartbeatMs })}\n\n`);

    if (this.mode === 'silent') {
      // 半死 (b)：握手正常，之后心跳全停
      return;
    }

    this.startHeartbeatTimer();
    req.on('close', () => {
      this.streams.delete(res);
    });
  }

  private startHeartbeatTimer(): void {
    this.stopHeartbeatTimer();
    this.heartbeatTimer = setInterval(() => {
      this.writeToStreams(`event: heartbeat\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    }, this.heartbeatMs);
    this.heartbeatTimer.unref?.();
  }

  private stopHeartbeatTimer(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private writeToStreams(chunk: string): void {
    for (const stream of this.streams) {
      this.write(stream, chunk);
    }
  }

  private write(res: ServerResponse, chunk: string): void {
    try {
      res.write(chunk);
    } catch {
      this.streams.delete(res);
    }
  }
}
