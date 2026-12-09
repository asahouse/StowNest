import ClientMonitor from 'skywalking-client-js';
import type { RenderTelemetrySample } from '@/engine/SpaceViewportEngine';

const TELEMETRY_URL = `${import.meta.env.VITE_API_BASE_URL ?? '/api/v1'}/telemetry/frontend`;

let initialized = false;

export function initFrontendTelemetry(vueApp?: unknown): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  try {
    ClientMonitor.register({
      // 通过 Vite / 网关 /browser 代理直达 SkyWalking OAP :12800，零 CORS 报错
      collector: window.location.origin,
      service: 'stownest-mobile',
      serviceVersion: '0.1.0',
      pagePath: window.location.pathname || '/',
      jsErrors: true,
      apiErrors: true,
      resourceErrors: true,
      autoTracePerf: true,
      useWebVitals: true,
      enableSPA: true,
      noTraceOrigins: [/\/browser/, /\/telemetry\/frontend/, /\/events$/],
      vue: vueApp
    });
  } catch {
    // 浏览器环境降级时静默忽略，绝不阻塞业务启动
  }
}

export function reportRenderMetrics(sample: RenderTelemetrySample): void {
  if (typeof window === 'undefined') return;
  void fetch(TELEMETRY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      frameMs: sample.frameMs,
      drawCalls: sample.drawCalls,
      geometries: sample.geometries,
      textures: sample.textures
    }),
    keepalive: true
  }).catch(() => {
    // ignore telemetry upload errors
  });
}

export function reportFrontendError(errorKind: string, errorMessage: string): void {
  if (typeof window === 'undefined') return;
  void fetch(TELEMETRY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      errorKind,
      errorMessage
    }),
    keepalive: true
  }).catch(() => {
    // ignore
  });
}
