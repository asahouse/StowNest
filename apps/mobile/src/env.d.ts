/// <reference types="vite/client" />

declare module 'skywalking-client-js' {
  export interface SkyWalkingClientOptions {
    collector?: string;
    service?: string;
    serviceVersion?: string;
    pagePath?: string;
    jsErrors?: boolean;
    apiErrors?: boolean;
    resourceErrors?: boolean;
    autoTracePerf?: boolean;
    useWebVitals?: boolean;
    enableSPA?: boolean;
    noTraceOrigins?: (string | RegExp)[];
    vue?: unknown;
  }

  const ClientMonitor: {
    register(configs: SkyWalkingClientOptions): void;
  };
  export default ClientMonitor;
}

/**
 * 开发/E2E 钩子（仅 `import.meta.env.DEV` 或 `VITE_E2E_HOOKS=true` 时由
 * `src/dev/e2eStateOverrides.ts` 挂载；生产构建里该模块被摇树掉，window 上不存在该字段）。
 * 30+6 有序组合矩阵靠它直接驱动任务层单例状态机（真实入口无法在「一层已开」时点到下一层）。
 */
interface Window {
  __stowTest?: {
    openTask: (kind: 'none' | 'search' | 'itemEdit' | 'bulkImport' | 'household' | 'scan' | 'spaceEdit') => void;
    closeTask: () => void;
    currentTask: () => 'none' | 'search' | 'itemEdit' | 'bulkImport' | 'household' | 'scan' | 'spaceEdit';
  };
}
