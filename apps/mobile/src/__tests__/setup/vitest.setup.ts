import { vi } from 'vitest';

const nodeProcess = (globalThis as { process?: { env?: Record<string, string> } }).process;
if (nodeProcess?.env) {
  nodeProcess.env.TZ = 'Asia/Shanghai';
}

class ResizeObserverMock {
  observe = vi.fn();
  unobserve = vi.fn();
  disconnect = vi.fn();
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = ResizeObserverMock as unknown as typeof ResizeObserver;
}

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn()
  }));
}

let rafSeq = 0;
const rafHandles = new Map<number, ReturnType<typeof setTimeout>>();

if (typeof window !== 'undefined') {
  window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback): number => {
    const id = ++rafSeq;
    const timer = setTimeout(() => {
      rafHandles.delete(id);
      cb(performance.now());
    }, 16);
    rafHandles.set(id, timer);
    return id;
  });

  window.cancelAnimationFrame = vi.fn((id: number): void => {
    const timer = rafHandles.get(id);
    if (timer) {
      clearTimeout(timer);
      rafHandles.delete(id);
    }
  });
}

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    getPlatform: vi.fn(() => 'web')
  }
}));

vi.mock('@capacitor/camera', () => ({
  Camera: {
    getPhoto: vi.fn()
  },
  CameraResultType: {
    DataUrl: 'dataUrl'
  },
  CameraSource: {
    Prompt: 'PROMPT'
  }
}));

vi.mock('@capacitor/haptics', () => ({
  Haptics: {
    impact: vi.fn()
  },
  ImpactStyle: {
    Light: 'LIGHT'
  }
}));

vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    requestPermissions: vi.fn(async () => ({ display: 'granted' })),
    schedule: vi.fn(async () => ({ notifications: [] }))
  }
}));
