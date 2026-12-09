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
