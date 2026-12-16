import * as THREE from 'three';
import { snapFurniturePosition } from '@/engine/spaceLayout';
import {
  isExpiringSoon,
  type Furniture,
  type ProjectedPin,
  type Room,
  type SpaceLens,
  type StorageItem,
  type Vec3
} from '@/types/spatial';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 2.8;

interface CompartmentStat {
  count: number;
  hasExp: boolean;
  hasSeas: boolean;
}

interface CompartmentAnimHandle {
  compartmentId: string;
  drawerGroup: THREE.Group;
  basePos: THREE.Vector3;
  slideDir: THREE.Vector3;
  drawerMat: THREE.MeshStandardMaterial;
  miniMeshes: THREE.Mesh[];
  emptyPlate: THREE.Mesh;
  slideProgress: number;
}

interface FurnitureVisualHandle {
  furniture: Furniture;
  group: THREE.Group;
  shellMat: THREE.MeshStandardMaterial;
  woodMat: THREE.MeshStandardMaterial;
  focusTarget: THREE.Vector3;
  pinAnchor: THREE.Vector3;
  compartments: CompartmentAnimHandle[];
}

export interface ViewportStateInput {
  room: Room;
  items: StorageItem[];
  focusedMode: boolean;
  selectedFurnitureId: string | null;
  selectedCompartmentId: string | null;
  lens: SpaceLens;
  xray: boolean;
  /** 空间编辑模式（PKG-03）：开启后可直接在 3D 视口内拖动家具，落点按网格/墙体吸附。 */
  editMode?: boolean;
  /**
   * 「必须有标签」的那一件（issue #41 A8 / C4-R2 / D4）：
   *  - 物品编辑卡片打开时 = 被编辑的家具；
   *  - 面板 expanded 时 = 选中/编辑目标（96px 视口里仍要看到锚点）。
   *
   * 名字是**强调**而不是「选中」：它只用于跳过下面的屏幕外裁剪，不改变选中态与样式。
   * 为什么放在引擎：裁剪发生在投影这一层（`emitPins`），只有它能区分「投影到屏幕外」与
   * 「标签层决定不画」。极窄高比视口（如 1080×2400、舞台 660×2400 的正交相机横轴只有 ~2.15m）
   * 会把目标家具裁掉，编辑态就一个 Pin 都不剩——A8 的「恰 1 个 editing Pin」在那里会假红。
   */
  emphasisFurnitureId?: string | null;
}

export interface RenderTelemetrySample {
  frameMs: number;
  drawCalls: number;
  geometries: number;
  textures: number;
  triangles: number;
}

/**
 * 只读运动快照：仅用于 E2E 的稳定等待与超时诊断（tests/e2e 的 SpaceShellPage.waitForViewportIdle）。
 * 不参与、也不影响任何渲染与动画决策。
 */
export interface ViewportMotionSnapshot {
  /** Dirty-Flag 循环已停帧（rafId === null）且无拖拽重绘请求 */
  idle: boolean;
  /** 最近一次渲染帧的时间戳（performance.now()，0 表示尚未渲染过） */
  lastFrameAt: number;
  /** 是否已有下一帧在调度（rafId !== null） */
  rafScheduled: boolean;
  /** 当前参与缓动的量与其目标值的残差（超时诊断用，越小越接近静止） */
  residuals: Record<string, number>;
}

export interface ViewportCallbacks {
  onSelectFurniture: (furnitureId: string, compartmentId?: string) => void;
  onPinsUpdated: (pins: ProjectedPin[]) => void;
  onRenderMetrics?: (sample: RenderTelemetrySample) => void;
  onWebGlError?: (errorKind: string, reason: string) => void;
  onWebGlRestored?: () => void;
  /** 拖动开始（编辑模式命中家具） */
  onFurnitureDragStart?: (furnitureId: string) => void;
  /** 拖动过程中（已是吸附后的落点，用于提示/预览，不落库） */
  onFurnitureDragMove?: (furnitureId: string, pos: Vec3) => void;
  /** 松手提交（唯一落库入口） */
  onFurnitureDragEnd?: (furnitureId: string, pos: Vec3) => void;
  /** 拖拽被中断（第二指按下 / pointercancel / 上下文丢失）：调用方清除 ghost 提示并保持原位置 */
  onFurnitureDragCancel?: (furnitureId: string) => void;
  /** 每帧投影更新（房间手柄 DOM 叠加层用它读投影坐标；不作为业务状态真值） */
  onProjectionFrame?: () => void;
}

/**
 * 与 Vue 响应式完全解耦的 Three.js 3D 空间引擎：
 * - Dirty-Flag 按需渲染：仅在镜头缓动、抽屉位移动画或用户拖拽时渲染，静止即休眠；
 * - 多抽屉独立滑出：每件家具支持多个 Compartment 分别动画；
 * - Pin 仅输出屏幕投影坐标，由 Vue 复用节点渲染。
 */
export class SpaceViewportEngine {
  private readonly canvas: HTMLCanvasElement;
  private readonly container: HTMLElement;
  private readonly callbacks: ViewportCallbacks;

  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private roomGroup: THREE.Group;

  private handles: FurnitureVisualHandle[] = [];
  private latestState: ViewportStateInput | null = null;
  private currentRoomId: string | null = null;
  private currentRoomSignature: string | null = null;
  private compartmentStats = new Map<string, CompartmentStat>();

  private targetYaw = Math.PI / 4;
  private currentYaw = Math.PI / 4;
  private targetPitch = 0.62;
  private currentPitch = 0.62;
  private targetZoom = 1.0;
  private currentZoom = 1.0;

  private readonly overviewLookAt = new THREE.Vector3(0, 0.55, 0);
  private targetLookAt = new THREE.Vector3(0, 0.55, 0);
  private currentLookAt = new THREE.Vector3(0, 0.55, 0);

  private isDragging = false;
  private wasPinching = false;
  private activePointers = new Map<number, { x: number; y: number }>();
  private pinchStartDist: number | null = null;
  private pinchStartZoom = 1.0;
  private pointerDownPos = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0 };
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();

  /** PKG-03 编辑模式拖拽状态：命中家具后只移动该家具，镜头不跟着转。 */
  private draggingFurnitureId: string | null = null;
  private dragMoved = false;
  private dragCurrentPos: Vec3 | null = null;
  private dragOriginPos: Vec3 | null = null;
  private readonly dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly dragIntersection = new THREE.Vector3();

  /** 房间手柄拖拽期间锁相机（yaw/pitch/zoom 全部不变，AC-RM-02） */
  private cameraLocked = false;
  private rafId: number | null = null;
  private disposed = false;
  private contextLost = false;
  private lastMetricsEmitAt = 0;
  /** 最近一次真正渲染出帧的时间戳（只读探针 getMotionSnapshot().lastFrameAt 的数据源） */
  private lastFrameAt = 0;

  constructor(canvas: HTMLCanvasElement, container: HTMLElement, callbacks: ViewportCallbacks) {
    this.canvas = canvas;
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.background = null;

    const w = container.clientWidth || 600;
    const h = container.clientHeight || 500;
    const aspect = w / h;
    const frustum = w < 520 ? 8.8 : 7.8;

    this.camera = new THREE.OrthographicCamera(
      (-frustum * aspect) / 2,
      (frustum * aspect) / 2,
      frustum / 2,
      -frustum / 2,
      0.1,
      50
    );

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const ambient = new THREE.AmbientLight(0xfff8ee, 0.52);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xfff4e0, 0.62);
    sun.position.set(7, 12, 8);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 28;
    const d = 6;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.001;
    this.scene.add(sun);

    const fill = new THREE.DirectionalLight(0xddd6c8, 0.22);
    fill.position.set(-6, 5, -4);
    this.scene.add(fill);

    this.roomGroup = new THREE.Group();
    this.scene.add(this.roomGroup);

    this.bindEvents();
    this.updateCameraTransform();
  }

  private computeRoomSignature(room: Room): string {
    return JSON.stringify({
      id: room.id,
      w: room.size.w,
      d: room.size.d,
      furnitures: room.furnitures.map((f) => ({
        id: f.id,
        t: f.templateType,
        p: f.pos,
        s: f.size,
        r: f.rotationY || 0,
        c: f.compartments.map((c) => [c.id, c.localOffset, c.size, c.slideDir])
      }))
    });
  }

  public syncState(input: ViewportStateInput): void {
    const roomChanged = this.currentRoomId !== input.room.id;
    const nextSignature = this.computeRoomSignature(input.room);
    const structureChanged = roomChanged || this.currentRoomSignature !== nextSignature;
    const prevFurId = this.latestState?.selectedFurnitureId;
    const prevFocused = this.latestState?.focusedMode;
    this.latestState = input;

    this.compartmentStats.clear();
    for (const item of input.items) {
      let stat = this.compartmentStats.get(item.compartmentId);
      if (!stat) {
        stat = { count: 0, hasExp: false, hasSeas: false };
        this.compartmentStats.set(item.compartmentId, stat);
      }
      stat.count += 1;
      if (isExpiringSoon(item)) stat.hasExp = true;
      if (item.seasonal) stat.hasSeas = true;
    }

    if (structureChanged) {
      this.currentRoomId = input.room.id;
      this.currentRoomSignature = nextSignature;
      this.buildRoom(input.room);
      if (roomChanged) {
        this.targetZoom = 1.0;
        this.targetLookAt.copy(this.overviewLookAt);
      }
    }

    if (input.focusedMode && input.selectedFurnitureId) {
      const handle = this.handles.find((h) => h.furniture.id === input.selectedFurnitureId);
      if (handle && (prevFurId !== input.selectedFurnitureId || !prevFocused)) {
        this.targetLookAt.copy(handle.focusTarget);
        this.targetZoom = 1.85;
      }
    } else if (prevFocused && !input.focusedMode) {
      this.targetZoom = 1.0;
      this.targetLookAt.copy(this.overviewLookAt);
      this.targetYaw = Math.PI / 4;
      this.targetPitch = 0.62;
    }

    this.updateMaterials();
    this.invalidate();
  }

  /** 拖手柄期间锁相机（按下到松手）；解锁后恢复正常旋转/缩放 */
  public setCameraLocked(locked: boolean): void {
    this.cameraLocked = locked;
    if (locked) {
      this.isDragging = false;
      this.wasPinching = false;
      this.pinchStartDist = null;
    }
  }

  public isCameraLocked(): boolean {
    return this.cameraLocked;
  }

  /** 世界坐标 → 容器内屏幕像素（房间手柄/标尺定位） */
  public projectWorldPoint(x: number, y: number, z: number): { x: number; y: number } | null {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return null;
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h };
  }

  /** 屏幕客户端坐标 → 地面（y=0 平面）世界坐标（房间手柄拖拽用） */
  public clientToFloor(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointerNDC.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    const ok = this.raycaster.ray.intersectPlane(plane, hit);
    if (!ok) return null;
    return { x: hit.x, z: hit.z };
  }

  /**
   * 清空 3D 房间几何（E0-A/E0-B 无屋企/无房间空态）：只留暖白点阵背景，
   * 不渲染任何“假房间”（P1 预审修复）。再次 syncState 有真实房间时会完整重建。
   */
  public clearRoom(): void {
    if (this.currentRoomId === null && this.handles.length === 0) return;
    this.currentRoomId = null;
    this.currentRoomSignature = null;
    this.handles = [];
    this.clearRoomGeometry();
    this.callbacks.onPinsUpdated([]);
    this.callbacks.onProjectionFrame?.();
    this.invalidate();
  }

  /** 拖拽被拒绝/回弹：按最近一次 store 状态重建家具几何（无幽灵位置） */
  public forceRebuild(): void {
    if (this.disposed || this.contextLost || !this.latestState) return;
    this.buildRoom(this.latestState.room);
    this.updateMaterials();
    this.invalidate();
  }

  public resetCamera(focusedMode: boolean): void {
    this.targetYaw = Math.PI / 4;
    this.targetPitch = 0.62;
    if (!focusedMode) {
      this.targetZoom = 1.0;
      this.targetLookAt.copy(this.overviewLookAt);
    }
    this.invalidate();
  }

  public handleResize(): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || 600;
    const h = this.container.clientHeight || 500;
    const aspect = w / h;
    const frustum = w < 520 ? 8.8 : 7.8;
    this.camera.left = (-frustum * aspect) / 2;
    this.camera.right = (frustum * aspect) / 2;
    this.camera.top = frustum / 2;
    this.camera.bottom = -frustum / 2;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.invalidate();
  }

  public invalidate(): void {
    if (this.disposed || this.contextLost || this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(this.tick);
  }

  /**
   * 只读探针：当前是否静止。
   * 语义 = Dirty-Flag 渲染循环已停帧（rafId === null）且没有拖拽造成的连续重绘请求。
   * 只读：不调度、不取消任何帧，调用它不会改变渲染/动画行为。
   */
  public isIdle(): boolean {
    return this.rafId === null && !this.isDragging && this.draggingFurnitureId === null;
  }

  /**
   * 只读探针（PKG-03）：家具包围盒中心在页面坐标系里的投影点（CSS px）。
   * 仅供 E2E 驱动真实拖动（与 `__STOWNEST_VIEWPORT__` 同一门控），不参与渲染。
   */
  public getFurnitureScreenPoint(furnitureId: string): { x: number; y: number } | null {
    const handle = this.handles.find((h) => h.furniture.id === furnitureId);
    if (!handle) return null;
    const rect = this.canvas.getBoundingClientRect();
    const projected = handle.group.position.clone().project(this.camera);
    return {
      x: rect.left + (projected.x * 0.5 + 0.5) * rect.width,
      y: rect.top + (-projected.y * 0.5 + 0.5) * rect.height
    };
  }

  /**
   * 只读探针：镜头/抽屉缓动的运动快照，供 E2E 等待超时打印残差（区分「动画停不下来」与「机器慢」）。
   * 只读：仅取当前状态做算术，不写任何字段、不触发 invalidate。
   */
  public getMotionSnapshot(): ViewportMotionSnapshot {
    let drawerSlide = 0;
    const s = this.latestState;
    if (s) {
      // 与 tick() 里的 shouldOpen 判定保持一致（此处仅用于算出抽屉残差，不参与渲染决策）
      for (const furHandle of this.handles) {
        const isFurFocused = s.focusedMode && furHandle.furniture.id === s.selectedFurnitureId;
        for (const comp of furHandle.compartments) {
          const stat = this.compartmentStats.get(comp.compartmentId);
          const hasExp = stat?.hasExp ?? false;
          const hasSeas = stat?.hasSeas ?? false;
          const shouldOpen =
            (isFurFocused &&
              (s.selectedCompartmentId === null ||
                s.selectedCompartmentId === comp.compartmentId)) ||
            (s.lens === 'expiry' && hasExp) ||
            (s.lens === 'seasonal' && hasSeas);
          const residual = Math.abs((shouldOpen ? 1 : 0) - comp.slideProgress);
          if (residual > drawerSlide) drawerSlide = residual;
        }
      }
    }

    return {
      idle: this.isIdle(),
      lastFrameAt: this.lastFrameAt,
      rafScheduled: this.rafId !== null,
      residuals: {
        zoom: Math.abs(this.targetZoom - this.currentZoom),
        yaw: Math.abs(this.targetYaw - this.currentYaw),
        pitch: Math.abs(this.targetPitch - this.currentPitch),
        lookAt: Math.sqrt(this.currentLookAt.distanceToSquared(this.targetLookAt)),
        drawerSlide
      }
    };
  }

  public dispose(): void {
    this.disposed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unbindEvents();
    this.clearRoomGeometry();
    this.renderer.dispose();
  }

  private tick = (): void => {
    this.rafId = null;
    if (this.disposed || this.contextLost) return;

    let moving = false;

    const dyaw = this.targetYaw - this.currentYaw;
    const dpitch = this.targetPitch - this.currentPitch;
    const dzoom = this.targetZoom - this.currentZoom;
    if (Math.abs(dyaw) > 0.0008 || Math.abs(dpitch) > 0.0008 || Math.abs(dzoom) > 0.0008) {
      this.currentYaw += dyaw * 0.12;
      this.currentPitch += dpitch * 0.12;
      this.currentZoom += dzoom * 0.13;
      moving = true;
    } else {
      this.currentYaw = this.targetYaw;
      this.currentPitch = this.targetPitch;
      this.currentZoom = this.targetZoom;
    }

    if (this.currentLookAt.distanceToSquared(this.targetLookAt) > 0.00001) {
      this.currentLookAt.lerp(this.targetLookAt, 0.13);
      moving = true;
    } else {
      this.currentLookAt.copy(this.targetLookAt);
    }

    this.updateCameraTransform();

    if (this.latestState) {
      const s = this.latestState;
      for (const furHandle of this.handles) {
        const isFurFocused = s.focusedMode && furHandle.furniture.id === s.selectedFurnitureId;
        for (const comp of furHandle.compartments) {
          const stat = this.compartmentStats.get(comp.compartmentId);
          const hasExp = stat?.hasExp ?? false;
          const hasSeas = stat?.hasSeas ?? false;

          const shouldOpen =
            (isFurFocused &&
              (s.selectedCompartmentId === null ||
                s.selectedCompartmentId === comp.compartmentId)) ||
            (s.lens === 'expiry' && hasExp) ||
            (s.lens === 'seasonal' && hasSeas);

          const target = shouldOpen ? 1 : 0;
          const diff = target - comp.slideProgress;
          if (Math.abs(diff) > 0.003) {
            comp.slideProgress += diff * 0.16;
            moving = true;
          } else {
            comp.slideProgress = target;
          }

          comp.drawerGroup.position.set(
            comp.basePos.x + comp.slideDir.x * comp.slideProgress,
            comp.basePos.y + comp.slideDir.y * comp.slideProgress,
            comp.basePos.z + comp.slideDir.z * comp.slideProgress
          );
        }
      }
    }

    const renderStart = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.lastFrameAt = performance.now();
    const frameMs = Math.round((performance.now() - renderStart) * 100) / 100;
    this.emitPins();
    this.callbacks.onProjectionFrame?.();

    const now = performance.now();
    if (this.callbacks.onRenderMetrics && now - this.lastMetricsEmitAt >= 4500) {
      this.lastMetricsEmitAt = now;
      this.callbacks.onRenderMetrics({
        frameMs,
        drawCalls: this.renderer.info.render.calls,
        geometries: this.renderer.info.memory.geometries,
        textures: this.renderer.info.memory.textures,
        triangles: this.renderer.info.render.triangles
      });
    }

    if (moving || this.isDragging || this.draggingFurnitureId !== null) {
      this.invalidate();
    }
  };

  private updateCameraTransform(): void {
    const dist = 12;
    this.camera.position.x =
      this.currentLookAt.x + dist * Math.sin(this.currentYaw) * Math.cos(this.currentPitch);
    this.camera.position.y = this.currentLookAt.y + dist * Math.sin(this.currentPitch);
    this.camera.position.z =
      this.currentLookAt.z + dist * Math.cos(this.currentYaw) * Math.cos(this.currentPitch);
    this.camera.zoom = this.currentZoom;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.currentLookAt);
  }

  private clearRoomGeometry(): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.roomGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        geometries.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => materials.add(m));
        } else if (obj.material) {
          materials.add(obj.material);
        }
      }
    });
    geometries.forEach((g) => g.dispose());
    materials.forEach((m) => m.dispose());
    this.roomGroup.clear();
    this.handles = [];
  }

  private addOutlineBox(
    parent: THREE.Object3D,
    w: number,
    h: number,
    d: number,
    pos: [number, number, number],
    mat: THREE.LineBasicMaterial
  ): void {
    const tempBox = new THREE.BoxGeometry(w + 0.005, h + 0.005, d + 0.005);
    const edges = new THREE.EdgesGeometry(tempBox);
    tempBox.dispose();
    const lines = new THREE.LineSegments(edges, mat);
    lines.position.set(pos[0], pos[1], pos[2]);
    parent.add(lines);
  }

  private buildRoom(room: Room): void {
    this.clearRoomGeometry();

    const rw = room.size.w;
    const rd = room.size.d;

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf0ece4, roughness: 0.92 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xe3ddd2, roughness: 0.9 });
    const lineMat = new THREE.LineBasicMaterial({ color: 0xbdb4a5, transparent: true, opacity: 0.85 });
    const edgeMat = new THREE.LineBasicMaterial({ color: 0xb8afa0, transparent: true, opacity: 0.75 });

    const floor = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.16, rd), floorMat);
    floor.position.set(0, -0.08, 0);
    floor.receiveShadow = true;
    this.roomGroup.add(floor);

    const backWallH = 2.65;
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(rw, backWallH, 0.16), wallMat);
    backWall.position.set(0, backWallH / 2, -rd / 2 - 0.08);
    backWall.receiveShadow = true;
    backWall.castShadow = true;
    this.roomGroup.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.16, backWallH, rd + 0.16), wallMat);
    leftWall.position.set(-rw / 2 - 0.08, backWallH / 2, -0.08);
    leftWall.receiveShadow = true;
    leftWall.castShadow = true;
    this.roomGroup.add(leftWall);

    const rimFront = new THREE.Mesh(new THREE.BoxGeometry(rw + 0.16, 0.24, 0.12), wallMat);
    rimFront.position.set(0, 0.12, rd / 2 + 0.06);
    this.roomGroup.add(rimFront);

    const dimOffset = 0.45;
    this.roomGroup.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-rw / 2, 0.01, rd / 2 + dimOffset),
          new THREE.Vector3(rw / 2, 0.01, rd / 2 + dimOffset)
        ]),
        lineMat
      )
    );
    this.roomGroup.add(
      new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(rw / 2 + dimOffset, 0.01, -rd / 2),
          new THREE.Vector3(rw / 2 + dimOffset, 0.01, rd / 2)
        ]),
        lineMat
      )
    );

    const isWetArea = /厨房|阳台|卫/.test(room.name) || /kitchen|balcony|bath/i.test(room.id);
    if (isWetArea) {
      const tileMat = new THREE.LineBasicMaterial({ color: 0xd0c8b9, transparent: true, opacity: 0.55 });
      const step = 0.6;
      const pts: THREE.Vector3[] = [];
      for (let x = -rw / 2 + step; x < rw / 2; x += step) {
        pts.push(new THREE.Vector3(x, 0.005, -rd / 2), new THREE.Vector3(x, 0.005, rd / 2));
      }
      for (let z = -rd / 2 + step; z < rd / 2; z += step) {
        pts.push(new THREE.Vector3(-rw / 2, 0.005, z), new THREE.Vector3(rw / 2, 0.005, z));
      }
      if (pts.length > 0) {
        this.roomGroup.add(
          new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(pts), tileMat)
        );
      }
    } else {
      const rug = new THREE.Mesh(
        new THREE.BoxGeometry(rw * 0.48, 0.015, rd * 0.36),
        new THREE.MeshStandardMaterial({ color: 0xd8cfc1, roughness: 0.96 })
      );
      rug.position.set(0.2, 0.008, 0.6);
      rug.receiveShadow = true;
      this.roomGroup.add(rug);
    }

    for (const fur of room.furnitures) {
      const group = new THREE.Group();
      const rotRad = THREE.MathUtils.degToRad(fur.rotationY || 0);
      group.position.set(fur.pos[0], fur.pos[1], fur.pos[2]);
      group.rotation.y = rotRad;

      const shellMat = new THREE.MeshStandardMaterial({
        color: 0xf4f0e8,
        roughness: 0.85,
        transparent: false,
        opacity: 1
      });
      const woodMat = new THREE.MeshStandardMaterial({
        color: 0xd4b284,
        roughness: 0.72,
        transparent: false,
        opacity: 1
      });
      const handleMat = new THREE.MeshStandardMaterial({
        color: 0x9c7c55,
        roughness: 0.55,
        metalness: 0.15
      });

      const [sx, sy, sz] = fur.size;
      const addPart = (
        w: number,
        h: number,
        d: number,
        mat: THREE.Material,
        pos: [number, number, number],
        withEdge = false
      ): THREE.Mesh => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        mesh.position.set(pos[0], pos[1], pos[2]);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        mesh.userData = { furnitureId: fur.id };
        group.add(mesh);
        if (withEdge) {
          this.addOutlineBox(group, w, h, d, pos, edgeMat);
        }
        return mesh;
      };

      if (fur.templateType === 'bed_storage') {
        addPart(sx, sy, sz, shellMat, [0, 0, 0], true);

        const headboardMat = new THREE.MeshStandardMaterial({ color: 0xe5dfd3, roughness: 0.9 });
        addPart(sx, 0.62, 0.09, headboardMat, [0, sy / 2 + 0.31, -sz / 2 + 0.045]);

        const mattressMat = new THREE.MeshStandardMaterial({ color: 0xefebe2, roughness: 0.92 });
        addPart(sx * 0.94, 0.2, sz * 0.92, mattressMat, [0, sy / 2 + 0.1, 0.03]);

        const pillowMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
        addPart(sx * 0.36, 0.11, 0.36, pillowMat, [-sx * 0.22, sy / 2 + 0.25, -sz * 0.28]);
        addPart(sx * 0.36, 0.11, 0.36, pillowMat, [sx * 0.22, sy / 2 + 0.25, -sz * 0.28]);
      } else if (fur.templateType === 'desk') {
        const topH = 0.055;
        const legH = sy - topH;
        const legSize = 0.055;
        const legX = sx / 2 - 0.045;
        const legZ = sz / 2 - 0.045;

        addPart(sx, topH, sz, woodMat, [0, sy / 2 - topH / 2, 0], true);
        addPart(legSize, legH, legSize, handleMat, [-legX, -topH / 2, -legZ]);
        addPart(legSize, legH, legSize, handleMat, [legX, -topH / 2, -legZ]);
        addPart(legSize, legH, legSize, handleMat, [-legX, -topH / 2, legZ]);
        addPart(legSize, legH, legSize, handleMat, [legX, -topH / 2, legZ]);

        const apronH = Math.min(sy * 0.44, 0.34);
        addPart(
          sx * 0.9,
          apronH,
          Math.max(0.2, sz - 0.08),
          shellMat,
          [0, sy / 2 - topH - apronH / 2, -0.02],
          true
        );
        addPart(0.08, 0.11, 0.08, handleMat, [-sx * 0.34, sy / 2 + 0.055, -sz * 0.22]);
      } else if (fur.templateType === 'low_console') {
        const legH = Math.min(0.14, sy * 0.24);
        const bodyH = sy - legH;
        const legX = sx / 2 - 0.08;
        const legZ = sz / 2 - 0.08;

        addPart(0.055, legH, 0.055, handleMat, [-legX, -sy / 2 + legH / 2, -legZ]);
        addPart(0.055, legH, 0.055, handleMat, [legX, -sy / 2 + legH / 2, -legZ]);
        addPart(0.055, legH, 0.055, handleMat, [-legX, -sy / 2 + legH / 2, legZ]);
        addPart(0.055, legH, 0.055, handleMat, [legX, -sy / 2 + legH / 2, legZ]);

        addPart(sx, bodyH, Math.max(0.2, sz - 0.04), shellMat, [0, legH / 2, -0.02], true);
        addPart(sx, 0.024, sz, woodMat, [0, sy / 2 - 0.012, 0]);
      } else if (fur.templateType === 'drawer_unit') {
        const plinthH = Math.min(0.06, sy * 0.08);
        addPart(sx * 0.92, plinthH, sz * 0.9, handleMat, [0, -sy / 2 + plinthH / 2, -0.01]);
        addPart(sx, sy - plinthH, Math.max(0.2, sz - 0.04), shellMat, [0, plinthH / 2, -0.02], true);
        addPart(sx, 0.022, sz, woodMat, [0, sy / 2 - 0.011, 0]);
      } else if (fur.templateType === 'wall_cabinet') {
        addPart(sx, sy, Math.max(0.2, sz - 0.03), shellMat, [0, 0, -0.015], true);
        addPart(sx, 0.024, sz, woodMat, [0, sy / 2 - 0.012, 0]);
        addPart(sx * 0.94, 0.024, 0.03, handleMat, [0, -sy / 2 + 0.012, sz / 2 - 0.015]);
      } else {
        // wardrobe_tall: 外框侧立柱与顶檐装饰，不遮挡内部抽屉与顶格滑出
        const plinthH = 0.06;
        const bodyH = sy - plinthH;
        const stileW = Math.max(0.05, sx * 0.065);
        addPart(sx * 0.94, plinthH, sz * 0.9, handleMat, [0, -sy / 2 + plinthH / 2, -0.01]);
        addPart(sx, bodyH, Math.max(0.2, sz - 0.04), shellMat, [0, plinthH / 2, -0.02], true);
        addPart(stileW, bodyH - 0.02, 0.035, woodMat, [-sx / 2 + stileW / 2, plinthH / 2, sz / 2 - 0.005]);
        addPart(stileW, bodyH - 0.02, 0.035, woodMat, [sx / 2 - stileW / 2, plinthH / 2, sz / 2 - 0.005]);
        addPart(sx, 0.045, 0.035, woodMat, [0, sy / 2 - 0.022, sz / 2 - 0.005]);
      }

      const compHandles: CompartmentAnimHandle[] = [];
      for (const comp of fur.compartments) {
        const drawerGroup = new THREE.Group();
        const [dw, dh, dd] = comp.size;
        const drawerMat = new THREE.MeshStandardMaterial({ color: 0xcfaf82, roughness: 0.68 });

        const drawerBox = new THREE.Mesh(new THREE.BoxGeometry(dw, dh, dd), drawerMat);
        drawerBox.castShadow = true;
        drawerBox.receiveShadow = true;
        drawerBox.userData = { furnitureId: fur.id, compartmentId: comp.id };
        drawerGroup.add(drawerBox);

        const emptyPlate = new THREE.Mesh(
          new THREE.BoxGeometry(dw * 0.86, 0.012, dd * 0.82),
          new THREE.MeshStandardMaterial({ color: 0xc4a478, roughness: 0.88 })
        );
        emptyPlate.position.set(0, dh / 2 + 0.006, 0);
        emptyPlate.userData = { furnitureId: fur.id, compartmentId: comp.id };
        emptyPlate.visible = false;
        drawerGroup.add(emptyPlate);

        const miniColors = [0xfaf7f2, 0xe8dcc8, 0xdfceb5];
        const miniHeightScales = [0.44, 0.62, 0.52];
        const miniMeshes: THREE.Mesh[] = [];
        for (let m = 0; m < 3; m++) {
          const mh = dh * miniHeightScales[m];
          const mini = new THREE.Mesh(
            new THREE.BoxGeometry(dw * 0.24, mh, dd * 0.52),
            new THREE.MeshStandardMaterial({ color: miniColors[m], roughness: 0.85 })
          );
          mini.position.set((m - 1) * (dw * 0.28), dh * 0.2 + (mh - dh * 0.44) * 0.5, 0);
          mini.userData = { furnitureId: fur.id, compartmentId: comp.id };
          drawerGroup.add(mini);
          miniMeshes.push(mini);
        }

        // 将配置的世界坐标系 slideDir 经逆旋转映射为家具局部正向，杜绝 rotationY 家具向墙外穿模
        const slideDir = new THREE.Vector3(comp.slideDir[0], comp.slideDir[1], comp.slideDir[2]);
        if (rotRad !== 0) {
          slideDir.applyAxisAngle(Y_AXIS, -rotRad);
        }

        const isSideSlide = Math.abs(slideDir.x) > Math.abs(slideDir.z);
        const handle = new THREE.Mesh(
          isSideSlide
            ? new THREE.BoxGeometry(0.05, 0.04, dd * 0.24)
            : new THREE.BoxGeometry(dw * 0.26, 0.04, 0.05),
          handleMat
        );
        if (isSideSlide) {
          handle.position.set(Math.sign(slideDir.x || 1) * (dw / 2 + 0.025), 0, 0);
        } else {
          handle.position.set(0, 0, Math.sign(slideDir.z || 1) * (dd / 2 + 0.025));
        }
        handle.userData = { furnitureId: fur.id, compartmentId: comp.id };
        drawerGroup.add(handle);

        const basePos = new THREE.Vector3(comp.localOffset[0], comp.localOffset[1], comp.localOffset[2]);
        drawerGroup.position.copy(basePos);
        group.add(drawerGroup);

        compHandles.push({
          compartmentId: comp.id,
          drawerGroup,
          basePos,
          slideDir,
          drawerMat,
          miniMeshes,
          emptyPlate,
          slideProgress: 0
        });
      }

      this.roomGroup.add(group);
      this.handles.push({
        furniture: fur,
        group,
        shellMat,
        woodMat,
        focusTarget: new THREE.Vector3(fur.pos[0], fur.pos[1] * 0.85 + 0.15, fur.pos[2]),
        pinAnchor: new THREE.Vector3(fur.pos[0], fur.pos[1] + sy / 2 + 0.15, fur.pos[2]),
        compartments: compHandles
      });
    }
  }

  private updateMaterials(): void {
    const s = this.latestState;
    if (!s) return;

    for (const h of this.handles) {
      const isSelected = s.focusedMode && h.furniture.id === s.selectedFurnitureId;
      let furHasExp = false;
      let furHasSeas = false;
      for (const comp of h.compartments) {
        const stat = this.compartmentStats.get(comp.compartmentId);
        if (stat?.hasExp) furHasExp = true;
        if (stat?.hasSeas) furHasSeas = true;
      }

      let shellColor = 0xf4f0e8;
      let woodColor = 0xd4b284;
      const opacity = s.xray ? 0.36 : 1.0;

      if (s.lens === 'expiry') {
        if (furHasExp) {
          woodColor = 0xe6c386;
        } else {
          shellColor = 0xf2efea;
          woodColor = 0xe6e2da;
        }
      } else if (s.lens === 'seasonal') {
        if (furHasSeas) {
          woodColor = 0xe3b298;
        } else {
          shellColor = 0xf2efea;
          woodColor = 0xe6e2da;
        }
      } else if (s.focusedMode && !isSelected) {
        woodColor = 0xe1d8c8;
      }

      if (h.shellMat.transparent !== s.xray) {
        h.shellMat.transparent = s.xray;
        h.shellMat.needsUpdate = true;
      }
      if (h.woodMat.transparent !== s.xray) {
        h.woodMat.transparent = s.xray;
        h.woodMat.needsUpdate = true;
      }

      h.shellMat.color.setHex(shellColor);
      h.woodMat.color.setHex(woodColor);
      h.shellMat.opacity = isSelected && s.xray ? 0.28 : opacity;
      h.woodMat.opacity = s.xray ? 0.32 : 1.0;

      for (const comp of h.compartments) {
        const stat = this.compartmentStats.get(comp.compartmentId);
        const itemCount = stat?.count ?? 0;
        const compHasExp = stat?.hasExp ?? false;
        const compHasSeas = stat?.hasSeas ?? false;

        let drawerColor = 0xcfaf82;
        if (s.lens === 'expiry') {
          drawerColor = compHasExp ? 0xd99b26 : 0xded9cf;
        } else if (s.lens === 'seasonal') {
          drawerColor = compHasSeas ? 0xd46b43 : 0xded9cf;
        } else if (isSelected) {
          drawerColor =
            s.selectedCompartmentId === comp.compartmentId ? 0xd46b43 : 0xdcc6a4;
        } else if (s.focusedMode && !isSelected) {
          drawerColor = 0xdcd2c2;
        }
        comp.drawerMat.color.setHex(drawerColor);

        const visibleMinis = Math.min(3, itemCount);
        for (let m = 0; m < comp.miniMeshes.length; m++) {
          comp.miniMeshes[m].visible = m < visibleMinis;
        }
        comp.emptyPlate.visible = itemCount === 0;
      }
    }
  }

  private emitPins(): void {
    const s = this.latestState;
    if (!s) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h) return;

    const pins: ProjectedPin[] = [];
    for (const handle of this.handles) {
      if (s.focusedMode && handle.furniture.id !== s.selectedFurnitureId) continue;
      const v = handle.pinAnchor.clone().project(this.camera);
      const x = (v.x * 0.5 + 0.5) * w;
      let y = (-v.y * 0.5 + 0.5) * h;
      // 强调目标（编辑态 / expanded 上下文目标）不做屏幕外裁剪：否则极窄高比视口下
      // 连「唯一例外」的那一个 Pin 都发不出来（见 ViewportStateInput.emphasisFurnitureId）。
      const isEmphasis = s.emphasisFurnitureId != null && handle.furniture.id === s.emphasisFurnitureId;
      if (!isEmphasis && (x < 56 || x > w - 24 || y < 60 || y > h - 30)) continue;

      let itemCount = 0;
      let expiringCount = 0;
      for (const comp of handle.compartments) {
        const stat = this.compartmentStats.get(comp.compartmentId);
        if (stat) {
          itemCount += stat.count;
          if (stat.hasExp) expiringCount += 1;
        }
      }
      const dotColor = s.lens === 'expiry' && expiringCount > 0 ? '#D99B26' : '#D46B43';

      // 抽稀 / 间距 / 溢出聚合已统一收到 `SpaceCanvas` + `engine/pinLayout.ts`（issue #41 D1~D3）：
      // 那里能看到**真实渲染矩形**（Pin 高度随字号档 100/115/130 变化），而这里只有投影点，
      // 用 76×28 的近似框避让会把「已经够远的标签」也推开、把「其实仍重叠的标签」留下。
      // 引擎只负责几何投影，不再做标签层排版。

      pins.push({
        furnitureId: handle.furniture.id,
        shortName: handle.furniture.shortName,
        itemCount,
        expiringCount,
        x,
        y,
        isSelected: s.focusedMode && handle.furniture.id === s.selectedFurnitureId,
        dotColor
      });
    }
    this.callbacks.onPinsUpdated(pins);
  }

  private getPinchDistance(): number {
    const pts = Array.from(this.activePointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  }

  private clampZoom(zoom: number): number {
    return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom));
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.activePointers.size === 1) {
      this.wasPinching = false;
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
      this.lastPointer = { x: e.clientX, y: e.clientY };

      // PKG-03：编辑模式下优先命中家具 → 拖家具；空白处仍保留轨道镜头拖拽。
      if (this.latestState?.editMode && (e.button === 0 || e.pointerType !== 'mouse')) {
        const hit = this.pickFurnitureAt(e);
        if (hit) {
          this.beginFurnitureDrag(hit.furnitureId);
          return;
        }
      }
      this.isDragging = !this.cameraLocked;
    } else if (this.activePointers.size >= 2) {
      if (this.draggingFurnitureId !== null) {
        this.cancelFurnitureDrag();
      }
      this.isDragging = false;
      this.wasPinching = true;
      this.pinchStartDist = this.getPinchDistance();
      this.pinchStartZoom = this.targetZoom;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.activePointers.has(e.pointerId)) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (this.activePointers.size >= 2) {
      const dist = this.getPinchDistance();
      if (!this.cameraLocked && this.pinchStartDist && this.pinchStartDist > 0 && dist > 0) {
        this.targetZoom = this.clampZoom(this.pinchStartZoom * (dist / this.pinchStartDist));
        this.invalidate();
      }
      return;
    }

    if (this.draggingFurnitureId !== null) {
      this.updateFurnitureDrag(e);
      return;
    }

    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    if (this.cameraLocked) return;
    this.targetYaw -= dx * 0.008;
    this.targetPitch = Math.max(0.35, Math.min(1.05, this.targetPitch + dy * 0.006));
    this.invalidate();
  };

  private onPointerUp = (e: PointerEvent): void => {
    const hadPointer = this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.pinchStartDist = null;
    }
    if (!hadPointer) return;

    // 家具拖拽：只有真正移动过才落库；原地点击视为选中，不触发镜头拾取。
    if (this.draggingFurnitureId !== null) {
      if (this.activePointers.size === 0) {
        const furnitureId = this.draggingFurnitureId;
        const pos = this.dragCurrentPos ? ([...this.dragCurrentPos] as Vec3) : null;
        const moved = this.dragMoved;
        this.endFurnitureDrag();
        if (moved && pos) {
          this.callbacks.onFurnitureDragEnd?.(furnitureId, pos);
        } else {
          this.callbacks.onSelectFurniture(furnitureId);
        }
      }
      return;
    }

    const shouldCheckClick =
      this.isDragging && !this.wasPinching && this.activePointers.size === 0;
    if (this.activePointers.size === 0) {
      this.isDragging = false;
    }

    if (shouldCheckClick) {
      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (dist < 6) {
        const hit = this.pickFurnitureAt(e);
        if (hit) {
          this.callbacks.onSelectFurniture(hit.furnitureId, hit.compartmentId);
        }
      }
    }

    if (this.activePointers.size === 0) {
      this.wasPinching = false;
    }
  };

  private onPointerCancel = (e: PointerEvent): void => {
    this.activePointers.delete(e.pointerId);
    if (this.activePointers.size < 2) {
      this.pinchStartDist = null;
    }
    if (this.draggingFurnitureId !== null) {
      this.cancelFurnitureDrag();
    }
    if (this.activePointers.size === 0) {
      this.isDragging = false;
      this.wasPinching = false;
    }
  };

  /** 把事件坐标转成 canvas NDC，并返回射线命中的家具（含抽屉 id 供选中）。 */
  private pickFurnitureAt(e: PointerEvent): { furnitureId: string; compartmentId?: string } | null {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hits = this.raycaster.intersectObjects(this.roomGroup.children, true);
    const hit = hits.find((h) => h.object.userData?.furnitureId);
    if (!hit) return null;
    const data = hit.object.userData as { furnitureId: string; compartmentId?: string };
    return { furnitureId: data.furnitureId, compartmentId: data.compartmentId };
  }

  private beginFurnitureDrag(furnitureId: string): void {
    const handle = this.handles.find((h) => h.furniture.id === furnitureId);
    if (!handle) return;
    this.isDragging = false;
    this.wasPinching = false;
    this.draggingFurnitureId = furnitureId;
    this.dragMoved = false;
    this.dragOriginPos = [...handle.furniture.pos] as Vec3;
    this.dragCurrentPos = [...handle.furniture.pos] as Vec3;
    // 水平面固定在当前家具中心高度：拖动不会因为斜视角而突然“跳高/跳低”。
    this.dragPlane.set(new THREE.Vector3(0, 1, 0), -handle.group.position.y);
    this.callbacks.onFurnitureDragStart?.(furnitureId);
    this.invalidate();
  }

  private updateFurnitureDrag(e: PointerEvent): void {
    const furnitureId = this.draggingFurnitureId;
    if (!furnitureId) return;
    const handle = this.handles.find((h) => h.furniture.id === furnitureId);
    const room = this.latestState?.room;
    if (!handle || !room) return;

    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.dragPlane, this.dragIntersection);
    if (!hit) return;

    const origin = this.dragOriginPos ?? handle.furniture.pos;
    const next = snapFurniturePosition({
      pos: [this.dragIntersection.x, origin[1], this.dragIntersection.z],
      size: handle.furniture.size,
      rotationY: handle.furniture.rotationY,
      roomSize: { w: room.size.w, d: room.size.d }
    });
    this.dragCurrentPos = next;
    this.dragMoved = Math.hypot(next[0] - origin[0], next[2] - origin[2]) >= 0.001;
    this.applyDragPreview(handle, next);
    this.callbacks.onFurnitureDragMove?.(furnitureId, next);
  }

  /** 拖动预览只改 Three 对象与 Pin 锚点，不写回 store（避免整房重建打断拖拽）。 */
  private applyDragPreview(handle: FurnitureVisualHandle, pos: Vec3): void {
    handle.group.position.set(pos[0], pos[1], pos[2]);
    const sy = handle.furniture.size[1];
    handle.pinAnchor.set(pos[0], pos[1] + sy / 2 + 0.15, pos[2]);
    handle.focusTarget.set(pos[0], pos[1] * 0.85 + 0.15, pos[2]);
    this.invalidate();
  }

  private endFurnitureDrag(): void {
    this.draggingFurnitureId = null;
    this.dragMoved = false;
    this.dragCurrentPos = null;
    this.dragOriginPos = null;
  }

  /** 取消（pointercancel / 第二指按下 / 上下文丢失）：恢复拖动前位置，不落库，并通知调用方清掉 ghost 提示。 */
  private cancelFurnitureDrag(): void {
    const furnitureId = this.draggingFurnitureId;
    const handle = furnitureId ? this.handles.find((h) => h.furniture.id === furnitureId) : null;
    if (handle && this.dragOriginPos) {
      this.applyDragPreview(handle, this.dragOriginPos);
    }
    this.endFurnitureDrag();
    if (furnitureId) {
      this.callbacks.onFurnitureDragCancel?.(furnitureId);
    }
  }

  private onWheel = (e: WheelEvent): void => {
    e.preventDefault();
    if (this.cameraLocked) return;
    const factor = e.deltaY > 0 ? 0.92 : 1.08;
    this.targetZoom = this.clampZoom(this.targetZoom * factor);
    this.invalidate();
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.contextLost = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.isDragging = false;
    this.wasPinching = false;
    this.pinchStartDist = null;
    this.activePointers.clear();
    this.cancelFurnitureDrag();
    this.callbacks.onWebGlError?.('WEBGL_CONTEXT_LOST', 'WebGL context lost');
  };

  private onContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    if (this.latestState) {
      this.buildRoom(this.latestState.room);
      this.updateMaterials();
      this.invalidate();
    }
    this.callbacks.onWebGlRestored?.();
  };

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointercancel', this.onPointerCancel);
    this.canvas.addEventListener('wheel', this.onWheel, { passive: false });
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancel);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
  }
}
