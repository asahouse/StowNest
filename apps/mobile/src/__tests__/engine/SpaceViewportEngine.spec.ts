import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ThreeNamespace from 'three';

const threeMockState = vi.hoisted(() => ({
  renderCalls: 0,
  lastRenderer: null as null | {
    outputColorSpace: unknown;
    toneMapping: unknown;
    toneMappingExposure: unknown;
    shadowMap: { enabled: boolean; type: unknown };
    info: { render: { calls: number; triangles: number }; memory: { geometries: number; textures: number } };
    setPixelRatio: ReturnType<typeof vi.fn>;
    setSize: ReturnType<typeof vi.fn>;
    render: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  },
  lastRenderedScene: null as ThreeNamespace.Scene | null,
  lastRenderedCamera: null as ThreeNamespace.OrthographicCamera | null,
  boxGeoCreated: 0,
  boxGeoDisposed: 0
}));

vi.mock('three', async () => {
  const actual = await vi.importActual<typeof import('three')>('three');

  class MockWebGLRenderer {
    public outputColorSpace: unknown = undefined;
    public toneMapping: unknown = undefined;
    public toneMappingExposure: unknown = undefined;
    public shadowMap = { enabled: false, type: actual.PCFShadowMap };
    public info = {
      render: { calls: 48, triangles: 4120 },
      memory: { geometries: 64, textures: 2 }
    };
    public setPixelRatio = vi.fn();
    public setSize = vi.fn();
    public dispose = vi.fn();
    public render = vi.fn((scene: ThreeNamespace.Scene, camera: ThreeNamespace.OrthographicCamera) => {
      threeMockState.renderCalls += 1;
      threeMockState.lastRenderedScene = scene;
      threeMockState.lastRenderedCamera = camera;
    });

    constructor(_params?: unknown) {
      threeMockState.lastRenderer = this;
    }
  }

  class TrackedBoxGeometry extends actual.BoxGeometry {
    constructor(width?: number, height?: number, depth?: number) {
      super(width, height, depth);
      threeMockState.boxGeoCreated += 1;
    }

    override dispose(): void {
      threeMockState.boxGeoDisposed += 1;
      super.dispose();
    }
  }

  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
    BoxGeometry: TrackedBoxGeometry
  };
});

import * as THREE from 'three';
import { MOCK_HOUSEHOLDS } from '@/data/mockHousehold';
import { SpaceViewportEngine, type ViewportCallbacks } from '@/engine/SpaceViewportEngine';

function createDomHarness() {
  const container = document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { value: 420, configurable: true });
  Object.defineProperty(container, 'clientHeight', { value: 480, configurable: true });
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      width: 420,
      height: 480,
      right: 420,
      bottom: 480,
      x: 0,
      y: 0,
      toJSON: () => ({})
    }) as DOMRect;
  container.appendChild(canvas);
  return { container, canvas };
}

describe('SpaceViewportEngine', () => {
  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }>;
  let rafIdCounter: number;

  function flushFrames(maxFrames = 120): number {
    let executed = 0;
    while (rafQueue.length > 0 && executed < maxFrames) {
      const next = rafQueue.shift()!;
      executed += 1;
      next.cb(performance.now());
    }
    return executed;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    threeMockState.renderCalls = 0;
    threeMockState.lastRenderer = null;
    threeMockState.lastRenderedScene = null;
    threeMockState.lastRenderedCamera = null;
    threeMockState.boxGeoCreated = 0;
    threeMockState.boxGeoDisposed = 0;

    rafQueue = [];
    rafIdCounter = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
      const id = ++rafIdCounter;
      rafQueue.push({ id, cb });
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => {
      rafQueue = rafQueue.filter((item) => item.id !== id);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function createEngine(overrides: Partial<ViewportCallbacks> = {}) {
    const { container, canvas } = createDomHarness();
    const callbacks: ViewportCallbacks = {
      onSelectFurniture: vi.fn(),
      onPinsUpdated: vi.fn(),
      onRenderMetrics: vi.fn(),
      onWebGlError: vi.fn(),
      ...overrides
    };
    const engine = new SpaceViewportEngine(canvas, container, callbacks);
    return { engine, container, canvas, callbacks };
  }

  it('sleeps when Dirty-Flag animation converges so requestAnimationFrame stops scheduling', () => {
    const { engine } = createEngine();
    const bedroom = MOCK_HOUSEHOLDS[0].rooms[0];

    engine.syncState({
      room: bedroom,
      items: MOCK_HOUSEHOLDS[0].items,
      focusedMode: false,
      selectedFurnitureId: null,
      selectedCompartmentId: null,
      lens: 'normal',
      xray: false
    });

    expect(rafQueue.length).toBe(1);
    const executed = flushFrames(50);
    expect(executed).toBeGreaterThanOrEqual(1);
    expect(rafQueue.length).toBe(0);
    engine.dispose();
  });

  it('focuses furniture at zoom 1.85, resets yaw/pitch while keeping focus zoom, and restores overview zoom 1.0', () => {
    const { engine } = createEngine();
    const bedroom = MOCK_HOUSEHOLDS[0].rooms[0];
    const items = MOCK_HOUSEHOLDS[0].items;

    engine.syncState({
      room: bedroom,
      items,
      focusedMode: true,
      selectedFurnitureId: 'bed_medicine_drawer',
      selectedCompartmentId: 'comp_med_top',
      lens: 'normal',
      xray: false
    });
    flushFrames(200);
    expect(threeMockState.lastRenderedCamera?.zoom).toBeCloseTo(1.85, 2);

    engine.resetCamera(true);
    flushFrames(200);
    expect(threeMockState.lastRenderedCamera?.zoom).toBeCloseTo(1.85, 2);

    engine.syncState({
      room: bedroom,
      items,
      focusedMode: false,
      selectedFurnitureId: null,
      selectedCompartmentId: null,
      lens: 'normal',
      xray: false
    });
    flushFrames(200);
    expect(threeMockState.lastRenderedCamera?.zoom).toBeCloseTo(1.0, 2);

    engine.dispose();
  });

  it('animates selected compartment slideProgress to 1 while sibling compartment remains 0', () => {
    const { engine } = createEngine();
    const bedroom = MOCK_HOUSEHOLDS[0].rooms[0];
    const items = MOCK_HOUSEHOLDS[0].items;

    engine.syncState({
      room: bedroom,
      items,
      focusedMode: true,
      selectedFurnitureId: 'bed_medicine_drawer',
      selectedCompartmentId: 'comp_med_top',
      lens: 'normal',
      xray: false
    });
    flushFrames(200);

    const internal = engine as unknown as {
      handles: Array<{
        furniture: { id: string };
        shellMat: THREE.MeshStandardMaterial;
        woodMat: THREE.MeshStandardMaterial;
        compartments: Array<{ compartmentId: string; slideProgress: number }>;
      }>;
    };
    const medHandle = internal.handles.find((h) => h.furniture.id === 'bed_medicine_drawer')!;
    expect(medHandle.compartments.find((c) => c.compartmentId === 'comp_med_top')?.slideProgress).toBe(1);
    expect(medHandle.compartments.find((c) => c.compartmentId === 'comp_med_bottom')?.slideProgress).toBe(0);

    engine.syncState({
      room: bedroom,
      items,
      focusedMode: true,
      selectedFurnitureId: 'bed_medicine_drawer',
      selectedCompartmentId: 'comp_med_bottom',
      lens: 'normal',
      xray: false
    });
    flushFrames(200);

    expect(medHandle.compartments.find((c) => c.compartmentId === 'comp_med_top')?.slideProgress).toBe(0);
    expect(medHandle.compartments.find((c) => c.compartmentId === 'comp_med_bottom')?.slideProgress).toBe(1);
    engine.dispose();
  });

  it('applies X-Ray material opacities (0.28 selected shell, 0.36 unselected shell, 0.32 wood) and restores 1.0', () => {
    const { engine } = createEngine();
    const bedroom = MOCK_HOUSEHOLDS[0].rooms[0];
    const items = MOCK_HOUSEHOLDS[0].items;

    engine.syncState({
      room: bedroom,
      items,
      focusedMode: true,
      selectedFurnitureId: 'bed_medicine_drawer',
      selectedCompartmentId: 'comp_med_top',
      lens: 'normal',
      xray: true
    });

    const internal = engine as unknown as {
      handles: Array<{
        furniture: { id: string };
        shellMat: THREE.MeshStandardMaterial;
        woodMat: THREE.MeshStandardMaterial;
      }>;
    };
    const selected = internal.handles.find((h) => h.furniture.id === 'bed_medicine_drawer')!;
    const unselected = internal.handles.find((h) => h.furniture.id === 'bed_wardrobe_b')!;

    expect(selected.shellMat.opacity).toBeCloseTo(0.28, 2);
    expect(unselected.shellMat.opacity).toBeCloseTo(0.36, 2);
    expect(selected.woodMat.opacity).toBeCloseTo(0.32, 2);

    engine.syncState({
      room: bedroom,
      items,
      focusedMode: true,
      selectedFurnitureId: 'bed_medicine_drawer',
      selectedCompartmentId: 'comp_med_top',
      lens: 'normal',
      xray: false
    });
    expect(selected.shellMat.opacity).toBe(1.0);
    expect(unselected.shellMat.opacity).toBe(1.0);
    expect(selected.woodMat.opacity).toBe(1.0);
    engine.dispose();
  });

  it('distinguishes <6px click picking from >=6px drag orbit and clamps pitch within [0.35, 1.05]', () => {
    const { engine, canvas, callbacks } = createEngine();
    engine.syncState({
      room: MOCK_HOUSEHOLDS[0].rooms[0],
      items: MOCK_HOUSEHOLDS[0].items,
      focusedMode: false,
      selectedFurnitureId: null,
      selectedCompartmentId: null,
      lens: 'normal',
      xray: false
    });
    flushFrames(50);

    const intersectSpy = vi
      .spyOn(THREE.Raycaster.prototype, 'intersectObjects')
      .mockReturnValue([
        {
          object: { userData: { furnitureId: 'bed_medicine_drawer', compartmentId: 'comp_med_top' } }
        } as unknown as THREE.Intersection
      ]);

    // >= 6px drag: rotates without selecting furniture
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 140, clientY: 500 }));
    window.dispatchEvent(new MouseEvent('pointerup', { clientX: 140, clientY: 500 }));
    expect(callbacks.onSelectFurniture).not.toHaveBeenCalled();

    const internal = engine as unknown as { targetPitch: number };
    expect(internal.targetPitch).toBeLessThanOrEqual(1.05);
    expect(internal.targetPitch).toBeGreaterThanOrEqual(0.35);

    // < 6px tap: triggers Raycaster picking
    canvas.dispatchEvent(new MouseEvent('pointerdown', { clientX: 200, clientY: 200 }));
    window.dispatchEvent(new MouseEvent('pointermove', { clientX: 202, clientY: 202 }));
    window.dispatchEvent(new MouseEvent('pointerup', { clientX: 202, clientY: 202 }));
    expect(intersectSpy).toHaveBeenCalledTimes(1);
    expect(callbacks.onSelectFurniture).toHaveBeenCalledWith('bed_medicine_drawer', 'comp_med_top');

    engine.dispose();
  });

  it('handles webglcontextlost callback and cleans up timers and renderer on dispose()', () => {
    const { engine, canvas, callbacks } = createEngine();
    engine.syncState({
      room: MOCK_HOUSEHOLDS[0].rooms[0],
      items: MOCK_HOUSEHOLDS[0].items,
      focusedMode: false,
      selectedFurnitureId: null,
      selectedCompartmentId: null,
      lens: 'normal',
      xray: false
    });

    const lostEvent = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(lostEvent);
    expect(lostEvent.defaultPrevented).toBe(true);
    expect(callbacks.onWebGlError).toHaveBeenCalledWith('WEBGL_CONTEXT_LOST', 'WebGL context lost');

    engine.dispose();
    expect(threeMockState.lastRenderer?.dispose).toHaveBeenCalledTimes(1);
    expect(rafQueue).toHaveLength(0);

    engine.invalidate();
    expect(rafQueue).toHaveLength(0);
  });

  it('keeps ambient + sun direct diffuse light intensity <= 1.25 per Lane D visual freeze', () => {
    const { engine } = createEngine();
    engine.syncState({
      room: MOCK_HOUSEHOLDS[0].rooms[0],
      items: MOCK_HOUSEHOLDS[0].items,
      focusedMode: false,
      selectedFurnitureId: null,
      selectedCompartmentId: null,
      lens: 'normal',
      xray: false
    });
    flushFrames(5);

    const scene = threeMockState.lastRenderedScene!;
    const ambient = scene.children.find((c): c is THREE.AmbientLight => c instanceof THREE.AmbientLight);
    const sun = scene.children.find(
      (c): c is THREE.DirectionalLight => c instanceof THREE.DirectionalLight && c.castShadow
    );
    expect(ambient).toBeDefined();
    expect(sun).toBeDefined();
    expect(ambient!.intensity + sun!.intensity).toBeLessThanOrEqual(1.25);

    engine.dispose();
  });

  it('[QA-BUG-018] applies rotationY=180 on living room TV console group', () => {
    const { engine } = createEngine();
    const livingRoom = MOCK_HOUSEHOLDS[0].rooms.find((r) => r.id === 'living')!;

    engine.syncState({
      room: livingRoom,
      items: MOCK_HOUSEHOLDS[0].items,
      focusedMode: false,
      selectedFurnitureId: null,
      selectedCompartmentId: null,
      lens: 'normal',
      xray: false
    });

    const internal = engine as unknown as {
      handles: Array<{ furniture: { id: string }; group: THREE.Group }>;
    };
    const tvHandle = internal.handles.find((h) => h.furniture.id === 'liv_tv_console')!;
    expect(Math.abs(tvHandle.group.rotation.y - Math.PI)).toBeLessThan(0.01);
    engine.dispose();
  });

  it('[QA-BUG-019] disposes temporary BoxGeometry used for EdgesGeometry on dispose()', () => {
    const { engine } = createEngine();
    engine.syncState({
      room: MOCK_HOUSEHOLDS[0].rooms[0],
      items: MOCK_HOUSEHOLDS[0].items,
      focusedMode: false,
      selectedFurnitureId: null,
      selectedCompartmentId: null,
      lens: 'normal',
      xray: false
    });

    engine.dispose();
    expect(threeMockState.boxGeoDisposed).toBe(threeMockState.boxGeoCreated);
  });

  it('触发 onFurnitureDragCancel 当家具拖拽被 pointercancel / 第二指中断（must-fix 1）', () => {
    const onFurnitureDragCancel = vi.fn();
    const { engine } = createEngine({ onFurnitureDragCancel });
    engine.syncState({
      room: MOCK_HOUSEHOLDS[0].rooms[0],
      items: MOCK_HOUSEHOLDS[0].items,
      focusedMode: false,
      selectedFurnitureId: null,
      selectedCompartmentId: null,
      lens: 'normal',
      xray: false,
      editMode: true
    });
    const internal = engine as unknown as {
      draggingFurnitureId: string | null;
      dragOriginPos: [number, number, number] | null;
      cancelFurnitureDrag: () => void;
    };
    internal.draggingFurnitureId = 'bed_medicine_drawer';
    internal.dragOriginPos = [-0.3, 0.65, -1.75];
    internal.cancelFurnitureDrag();
    expect(onFurnitureDragCancel).toHaveBeenCalledWith('bed_medicine_drawer');
    expect(internal.draggingFurnitureId).toBeNull();
    engine.dispose();
  });

  it('[Lane-D ToneMapping Freeze] locks SRGBColorSpace, NoToneMapping, and toneMappingExposure=1.0', () => {
    const { engine } = createEngine();
    const renderer = threeMockState.lastRenderer!;

    expect(renderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
    expect(renderer.toneMapping).toBe(THREE.NoToneMapping);
    expect(renderer.toneMappingExposure).toBe(1.0);
    engine.dispose();
  });
});
