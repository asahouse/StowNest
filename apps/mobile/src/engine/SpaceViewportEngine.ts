import * as THREE from 'three';
import {
  isExpiringSoon,
  type Furniture,
  type ProjectedPin,
  type Room,
  type SpaceLens,
  type StorageItem
} from '@/types/spatial';

interface CompartmentAnimHandle {
  compartmentId: string;
  drawerGroup: THREE.Group;
  basePos: THREE.Vector3;
  slideDir: THREE.Vector3;
  drawerMat: THREE.MeshStandardMaterial;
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
}

export interface RenderTelemetrySample {
  frameMs: number;
  drawCalls: number;
  geometries: number;
  textures: number;
  triangles: number;
}

export interface ViewportCallbacks {
  onSelectFurniture: (furnitureId: string, compartmentId?: string) => void;
  onPinsUpdated: (pins: ProjectedPin[]) => void;
  onRenderMetrics?: (sample: RenderTelemetrySample) => void;
  onWebGlError?: (reason: string) => void;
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
  private pointerDownPos = { x: 0, y: 0 };
  private lastPointer = { x: 0, y: 0 };
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNDC = new THREE.Vector2();

  private rafId: number | null = null;
  private disposed = false;
  private lastMetricsEmitAt = 0;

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

  public syncState(input: ViewportStateInput): void {
    const roomChanged = this.currentRoomId !== input.room.id;
    const prevFurId = this.latestState?.selectedFurnitureId;
    const prevFocused = this.latestState?.focusedMode;
    this.latestState = input;

    if (roomChanged) {
      this.currentRoomId = input.room.id;
      this.buildRoom(input.room);
      this.targetZoom = 1.0;
      this.targetLookAt.copy(this.overviewLookAt);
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
    if (this.disposed || this.rafId !== null) return;
    this.rafId = window.requestAnimationFrame(this.tick);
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
    if (this.disposed) return;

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
          const compItems = s.items.filter((it) => it.compartmentId === comp.compartmentId);
          const hasExp = compItems.some((it) => isExpiringSoon(it));
          const hasSeas = compItems.some((it) => it.seasonal);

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
    const frameMs = Math.round((performance.now() - renderStart) * 100) / 100;
    this.emitPins();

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

    if (moving || this.isDragging) {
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
    this.roomGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
    while (this.roomGroup.children.length > 0) {
      this.roomGroup.remove(this.roomGroup.children[0]);
    }
    this.handles = [];
  }

  private buildRoom(room: Room): void {
    this.clearRoomGeometry();

    const rw = room.size.w;
    const rd = room.size.d;

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf0ece4, roughness: 0.92 });
    const floorMat = new THREE.MeshStandardMaterial({ color: 0xe3ddd2, roughness: 0.9 });
    const lineMat = new THREE.LineBasicMaterial({ color: 0xbdb4a5, transparent: true, opacity: 0.85 });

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

    const rug = new THREE.Mesh(
      new THREE.BoxGeometry(rw * 0.48, 0.02, rd * 0.36),
      new THREE.MeshStandardMaterial({ color: 0xd8cfc1, roughness: 0.96 })
    );
    rug.position.set(0.2, 0.01, 0.6);
    rug.receiveShadow = true;
    this.roomGroup.add(rug);

    for (const fur of room.furnitures) {
      const group = new THREE.Group();
      group.position.set(fur.pos[0], fur.pos[1], fur.pos[2]);

      const shellMat = new THREE.MeshStandardMaterial({
        color: 0xf4f0e8,
        roughness: 0.85,
        transparent: true,
        opacity: 1
      });
      const woodMat = new THREE.MeshStandardMaterial({
        color: 0xd4b284,
        roughness: 0.72,
        transparent: true,
        opacity: 1
      });
      const handleMat = new THREE.MeshStandardMaterial({
        color: 0x9c7c55,
        roughness: 0.55
      });

      const [sx, sy, sz] = fur.size;
      const shell = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), shellMat);
      shell.castShadow = true;
      shell.receiveShadow = true;
      shell.userData = { furnitureId: fur.id };
      group.add(shell);

      const edges = new THREE.EdgesGeometry(new THREE.BoxGeometry(sx + 0.005, sy + 0.005, sz + 0.005));
      group.add(
        new THREE.LineSegments(
          edges,
          new THREE.LineBasicMaterial({ color: 0xb8afa0, transparent: true, opacity: 0.75 })
        )
      );

      if (fur.templateType === 'bed_storage') {
        const mattress = new THREE.Mesh(
          new THREE.BoxGeometry(sx * 0.94, 0.22, sz * 0.94),
          new THREE.MeshStandardMaterial({ color: 0xe8e1d5, roughness: 0.92 })
        );
        mattress.position.set(0, sy / 2 + 0.11, 0);
        mattress.castShadow = true;
        mattress.userData = { furnitureId: fur.id };
        group.add(mattress);

        const pillow = new THREE.Mesh(
          new THREE.BoxGeometry(sx * 0.65, 0.12, 0.42),
          new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 })
        );
        pillow.position.set(0, sy / 2 + 0.26, -sz * 0.28);
        pillow.userData = { furnitureId: fur.id };
        group.add(pillow);
      } else {
        const frontDoor = new THREE.Mesh(new THREE.BoxGeometry(sx * 0.92, sy * 0.9, 0.05), woodMat);
        frontDoor.position.set(0, 0, sz / 2 + 0.01);
        frontDoor.castShadow = true;
        frontDoor.userData = { furnitureId: fur.id };
        group.add(frontDoor);
      }

      const compHandles: CompartmentAnimHandle[] = [];
      for (const comp of fur.compartments) {
        const drawerGroup = new THREE.Group();
        const [dw, dh, dd] = comp.size;
        const drawerMat = new THREE.MeshStandardMaterial({ color: 0xcfaf82, roughness: 0.68 });

        const drawerBox = new THREE.Mesh(new THREE.BoxGeometry(dw, dh, dd), drawerMat);
        drawerBox.castShadow = true;
        drawerBox.userData = { furnitureId: fur.id, compartmentId: comp.id };
        drawerGroup.add(drawerBox);

        const miniColors = [0xfaf7f2, 0xe8dcc8, 0xf3e6d3];
        for (let m = 0; m < 3; m++) {
          const mini = new THREE.Mesh(
            new THREE.BoxGeometry(dw * 0.24, dh * 0.56, dd * 0.52),
            new THREE.MeshStandardMaterial({ color: miniColors[m], roughness: 0.85 })
          );
          mini.position.set((m - 1) * (dw * 0.28), dh * 0.16, 0);
          mini.userData = { furnitureId: fur.id, compartmentId: comp.id };
          drawerGroup.add(mini);
        }

        const handle = new THREE.Mesh(new THREE.BoxGeometry(dw * 0.26, 0.04, 0.05), handleMat);
        handle.position.set(0, 0, dd / 2 + 0.03);
        handle.userData = { furnitureId: fur.id, compartmentId: comp.id };
        drawerGroup.add(handle);

        const basePos = new THREE.Vector3(comp.localOffset[0], comp.localOffset[1], comp.localOffset[2]);
        drawerGroup.position.copy(basePos);
        group.add(drawerGroup);

        compHandles.push({
          compartmentId: comp.id,
          drawerGroup,
          basePos,
          slideDir: new THREE.Vector3(comp.slideDir[0], comp.slideDir[1], comp.slideDir[2]),
          drawerMat,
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
      const furCompIds = new Set(h.furniture.compartments.map((c) => c.id));
      const furItems = s.items.filter((it) => furCompIds.has(it.compartmentId));
      const furHasExp = furItems.some((it) => isExpiringSoon(it));
      const furHasSeas = furItems.some((it) => it.seasonal);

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

      h.shellMat.color.setHex(shellColor);
      h.woodMat.color.setHex(woodColor);
      h.shellMat.opacity = isSelected && s.xray ? 0.28 : opacity;
      h.woodMat.opacity = s.xray ? 0.32 : 1.0;

      for (const comp of h.compartments) {
        const compItems = furItems.filter((it) => it.compartmentId === comp.compartmentId);
        const compHasExp = compItems.some((it) => isExpiringSoon(it));
        const compHasSeas = compItems.some((it) => it.seasonal);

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
      const y = (-v.y * 0.5 + 0.5) * h;
      if (x < 56 || x > w - 24 || y < 60 || y > h - 30) continue;

      const compIds = new Set(handle.furniture.compartments.map((c) => c.id));
      const furItems = s.items.filter((it) => compIds.has(it.compartmentId));
      const expiringCount = furItems.filter((it) => isExpiringSoon(it)).length;
      const dotColor = s.lens === 'expiry' && expiringCount > 0 ? '#D99B26' : '#D46B43';

      pins.push({
        furnitureId: handle.furniture.id,
        shortName: handle.furniture.shortName,
        itemCount: furItems.length,
        expiringCount,
        x,
        y,
        isSelected: s.focusedMode && handle.furniture.id === s.selectedFurnitureId,
        dotColor
      });
    }
    this.callbacks.onPinsUpdated(pins);
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.isDragging = true;
    this.pointerDownPos = { x: e.clientX, y: e.clientY };
    this.lastPointer = { x: e.clientX, y: e.clientY };
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointer.x;
    const dy = e.clientY - this.lastPointer.y;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.targetYaw -= dx * 0.008;
    this.targetPitch = Math.max(0.35, Math.min(1.05, this.targetPitch + dy * 0.006));
    this.invalidate();
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    this.isDragging = false;
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (dist < 6) {
      const rect = this.canvas.getBoundingClientRect();
      this.pointerNDC.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNDC.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNDC, this.camera);
      const hits = this.raycaster.intersectObjects(this.roomGroup.children, true);
      const hit = hits.find((h) => h.object.userData?.furnitureId);
      if (hit) {
        const { furnitureId, compartmentId } = hit.object.userData as {
          furnitureId: string;
          compartmentId?: string;
        };
        this.callbacks.onSelectFurniture(furnitureId, compartmentId);
      }
    }
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onWebGlError?.('WebGL context lost');
  };

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
  }

  private unbindEvents(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
  }
}
