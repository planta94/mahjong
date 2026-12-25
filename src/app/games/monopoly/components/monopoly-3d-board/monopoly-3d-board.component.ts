import { CommonModule } from '@angular/common';
import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import type {
  BufferGeometry,
  Group,
  Material,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Scene,
  Texture,
} from '../../../../shared/three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeKit,
  ThreeLikeRenderer,
} from '../../../../shared/three/three-renderer.token';
import { COLOR_GROUP_HEX_MAP } from '../../data/monopoly-board.data';
import {
  BoardSpace,
  MonopolyPlayer,
  MonopolyPlayerView,
  PropertyState,
} from '../../models/monopoly.model';

interface SpacePose3d {
  readonly x: number;
  readonly z: number;
  readonly w: number;
  readonly d: number;
  readonly rotY: number;
  readonly isCorner: boolean;
}

const PIP_CELLS_MAP: ReadonlyMap<number, readonly number[]> = new Map([
  [1, [4]],
  [2, [2, 6]],
  [3, [2, 4, 6]],
  [4, [0, 2, 6, 8]],
  [5, [0, 2, 4, 6, 8]],
  [6, [0, 2, 3, 5, 6, 8]],
]);

const DIE_TOP_ROT_MAP: ReadonlyMap<number, readonly [number, number]> = new Map([
  [1, [0, 0]],
  [2, [-Math.PI / 2, 0]],
  [3, [0, Math.PI / 2]],
  [4, [0, -Math.PI / 2]],
  [5, [Math.PI / 2, 0]],
  [6, [Math.PI, 0]],
]);

const DIE_BOX_FACES: readonly number[] = [3, 4, 1, 6, 2, 5];

function computeSpacePose(index: number): SpacePose3d {
  const cornerSize = 1.56;
  const edgeW = 1.08;
  const edgeD = 1.56;
  const ringCoord = 5.66;

  if (index === 0) return { x: ringCoord, z: ringCoord, w: cornerSize, d: cornerSize, rotY: 0, isCorner: true };
  if (index > 0 && index < 10) {
    const offset = (5 - index) * 1.1;
    return { x: offset, z: ringCoord, w: edgeW, d: edgeD, rotY: 0, isCorner: false };
  }
  if (index === 10) return { x: -ringCoord, z: ringCoord, w: cornerSize, d: cornerSize, rotY: Math.PI / 2, isCorner: true };
  if (index > 10 && index < 20) {
    const offset = (15 - index) * 1.1;
    return { x: -ringCoord, z: offset, w: edgeW, d: edgeD, rotY: Math.PI / 2, isCorner: false };
  }
  if (index === 20) return { x: -ringCoord, z: -ringCoord, w: cornerSize, d: cornerSize, rotY: Math.PI, isCorner: true };
  if (index > 20 && index < 30) {
    const offset = (index - 25) * 1.1;
    return { x: offset, z: -ringCoord, w: edgeW, d: edgeD, rotY: Math.PI, isCorner: false };
  }
  if (index === 30) return { x: ringCoord, z: -ringCoord, w: cornerSize, d: cornerSize, rotY: -Math.PI / 2, isCorner: true };
  const offset = (index - 35) * 1.1;
  return { x: ringCoord, z: offset, w: edgeW, d: edgeD, rotY: -Math.PI / 2, isCorner: false };
}

@Component({
  selector: 'app-monopoly-3d-board',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div
      #viewport
      class="mono-3d-viewport"
      [class.is-ready]="webglReady()"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)"
      (pointercancel)="onPointerLeave()"
      (pointerleave)="onPointerLeave()"
      (wheel)="onWheel($event)"
    >
      <canvas #glCanvas class="mono-3d-canvas"></canvas>

      @if (hoveredSpace(); as hSpace) {
        <div class="space-3d-tooltip">
          @if (hSpace.colorGroup) {
            <span class="tooltip-dot" [style.background-color]="groupHex(hSpace.colorGroup)"></span>
          }
          <strong>{{ hSpace.name }}</strong>
          @if (hSpace.cost) {
            <span class="tooltip-cost">RM {{ hSpace.cost }}</span>
          }
        </div>
      }

      <div class="cam-preset-bar" (pointerdown)="$event.stopPropagation()">
        <button type="button" class="cam-pill" [class.active]="camPreset() === 'iso'" (click)="setCameraPreset('iso')">
          3D Angle
        </button>
        <button type="button" class="cam-pill" [class.active]="camPreset() === 'follow'" (click)="setCameraPreset('follow')">
          Follow Pawn
        </button>
        <button type="button" class="cam-pill" [class.active]="camPreset() === 'top'" (click)="setCameraPreset('top')">
          Overhead
        </button>
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
        width: 100%;
        height: 100%;
      }
      .mono-3d-viewport {
        position: relative;
        width: 100%;
        height: 100%;
        border-radius: 16px;
        overflow: hidden;
        background: radial-gradient(circle at 50% 42%, #114232 0%, #061812 88%);
        border: 1px solid rgba(224, 179, 126, 0.42);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14), 0 24px 56px rgba(0, 0, 0, 0.72);
        cursor: grab;
        touch-action: none;
      }
      .mono-3d-viewport:active {
        cursor: grabbing;
      }
      .mono-3d-canvas {
        display: block;
        width: 100%;
        height: 100%;
      }
      .space-3d-tooltip {
        position: absolute;
        top: 56px;
        left: 14px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 6px 13px;
        border-radius: 999px;
        background: rgba(7, 17, 24, 0.88);
        border: 1px solid rgba(253, 230, 138, 0.48);
        backdrop-filter: blur(10px);
        color: #f8fafc;
        font-size: 12px;
        pointer-events: none;
        z-index: 9;
      }
      .tooltip-dot {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.6);
      }
      .tooltip-cost {
        color: #6ee7b7;
        font-weight: 800;
      }
      .cam-preset-bar {
        position: absolute;
        top: 56px;
        right: 12px;
        display: inline-flex;
        gap: 5px;
        padding: 3px;
        border-radius: 999px;
        background: rgba(6, 15, 20, 0.84);
        border: 1px solid rgba(255, 255, 255, 0.16);
        backdrop-filter: blur(8px);
        z-index: 9;
      }
      .cam-pill {
        border: 1px solid transparent;
        background: transparent;
        color: #cbd5e1;
        font-size: 11px;
        font-weight: 700;
        padding: 4px 10px;
        border-radius: 999px;
        cursor: pointer;
      }
      .cam-pill.active {
        background: rgba(234, 179, 8, 0.24);
        border-color: rgba(250, 204, 21, 0.55);
        color: #fef08a;
      }
      @media (max-width: 640px) {
        .space-3d-tooltip {
          top: 42px;
          left: 8px;
          padding: 4px 10px;
          font-size: 11px;
        }
        .cam-preset-bar {
          top: 42px;
          right: 8px;
          gap: 2px;
          padding: 2px;
        }
        .cam-pill {
          font-size: 10px;
          padding: 4px 8px;
          min-height: 26px;
        }
      }
    `,
  ],
})
export class Monopoly3dBoardComponent implements AfterViewInit, OnDestroy {
  private readonly loadThreeKit = inject(THREE_KIT_LOADER);
  private readonly createRenderer = inject(THREE_RENDERER_FACTORY);

  readonly view = input.required<MonopolyPlayerView>();
  readonly spaces = input.required<readonly BoardSpace[]>();
  readonly rolling = input<boolean>(false);
  readonly spaceClicked = output<number>();
  readonly readyChange = output<boolean>();

  @ViewChild('viewport') private viewportRef?: ElementRef<HTMLElement>;
  @ViewChild('glCanvas') private canvasRef?: ElementRef<HTMLCanvasElement>;

  readonly webglReady = signal<boolean>(false);
  readonly hoveredSpaceIndex = signal<number | null>(null);
  readonly hoveredSpace = signal<BoardSpace | null>(null);
  readonly camPreset = signal<'iso' | 'follow' | 'top'>('iso');

  private kit: ThreeKit | null = null;
  private destroyed = false;
  private renderer: ThreeLikeRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private boardGroup: Group | null = null;
  private dynamicBuildingsGroup: Group | null = null;
  private pawnsGroup: Group | null = null;
  private dieOneMesh: Mesh | null = null;
  private dieTwoMesh: Mesh | null = null;

  private spaceMeshes: Mesh[] = [];
  private spacePoses = new Map<number, SpacePose3d>();
  private ownerTrimMats = new Map<number, MeshStandardMaterial>();
  private pawnGroups = new Map<number, Group>();
  private pawnTargets = new Map<number, { x: number; z: number }>();
  private activeHaloMesh: Mesh | null = null;

  private geometries: BufferGeometry[] = [];
  private materials: Material[] = [];
  private textures: Texture[] = [];
  private buildingGeos: BufferGeometry[] = [];
  private buildingMats: Material[] = [];

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private burstFrames = 0;
  private lastViewportW = 0;
  private lastViewportH = 0;

  // Orbit camera spherical coordinates
  private camYaw = 0.52;
  private targetYaw = 0.52;
  private camPitch = 0.78;
  private targetPitch = 0.78;
  private camRadius = 18.2;
  private targetRadius = 18.2;
  private lookTargetX = 0;
  private lookTargetZ = 0.5;
  private curLookX = 0;
  private curLookZ = 0.5;

  private diceStep = 26;
  private lastDiceKey = '';

  private pointerDown = false;
  private dragMoved = false;
  private downX = 0;
  private downY = 0;
  private lastX = 0;
  private lastY = 0;
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist: number | null = null;

  constructor() {
    effect(() => {
      const v = this.view();
      const isRoll = this.rolling();
      if (!this.webglReady() || !this.kit) return;
      this.syncBoardState(v, isRoll);
    });
  }

  ngAfterViewInit(): void {
    const loaded = this.loadThreeKit();
    if (loaded && 'then' in loaded) {
      void loaded.then((kit) => {
        if (!this.destroyed && kit) {
          this.initBoard(kit);
        }
      });
    } else if (loaded) {
      this.initBoard(loaded);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (
      this.rafId !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver?.disconnect();
    this.clearBuildingMeshes();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }

  groupHex(group?: string): string {
    if (!group) return '#94a3b8';
    return COLOR_GROUP_HEX_MAP.get(group as never) ?? '#94a3b8';
  }

  setCameraPreset(preset: 'iso' | 'follow' | 'top'): void {
    this.camPreset.set(preset);
    if (preset === 'iso') {
      this.targetYaw = 0.52;
      this.targetPitch = 0.78;
      this.targetRadius = 18.2;
      this.lookTargetX = 0;
      this.lookTargetZ = 0.45;
    } else if (preset === 'top') {
      this.targetYaw = 0;
      this.targetPitch = 1.46;
      this.targetRadius = 17.4;
      this.lookTargetX = 0;
      this.lookTargetZ = 0;
    } else {
      this.focusActivePlayer();
    }
    this.wake(48);
  }

  onPointerDown(event: PointerEvent): void {
    const pid = event.pointerId ?? 0;
    this.activePointers.set(pid, { x: event.clientX, y: event.clientY });
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const a = pts.at(0);
      const b = pts.at(1);
      if (a && b) this.lastPinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      this.dragMoved = true;
      return;
    }
    this.pointerDown = true;
    this.dragMoved = false;
    this.downX = event.clientX;
    this.downY = event.clientY;
    this.lastX = event.clientX;
    this.lastY = event.clientY;
  }

  onPointerMove(event: PointerEvent): void {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.kit || !this.camera) return;

    const pid = event.pointerId ?? 0;
    if (this.activePointers.has(pid)) {
      this.activePointers.set(pid, { x: event.clientX, y: event.clientY });
    }
    if (this.activePointers.size >= 2) {
      const pts = Array.from(this.activePointers.values());
      const a = pts.at(0);
      const b = pts.at(1);
      if (a && b) {
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.lastPinchDist !== null) {
          this.targetRadius = Math.max(
            10.5,
            Math.min(23.5, this.targetRadius - (dist - this.lastPinchDist) * 0.045)
          );
          this.wake(24);
        }
        this.lastPinchDist = dist;
      }
      return;
    }

    if (this.pointerDown) {
      const dx = event.clientX - this.lastX;
      const dy = event.clientY - this.lastY;
      if (Math.hypot(event.clientX - this.downX, event.clientY - this.downY) > 5) {
        this.dragMoved = true;
      }
      this.lastX = event.clientX;
      this.lastY = event.clientY;
      this.targetYaw -= dx * 0.0085;
      this.targetPitch = Math.max(0.42, Math.min(1.48, this.targetPitch + dy * 0.007));
      this.wake(32);
      return;
    }

    const hitIdx = this.raycastSpace(event);
    if (hitIdx !== this.hoveredSpaceIndex()) {
      this.hoveredSpaceIndex.set(hitIdx);
      const found = hitIdx !== null ? (this.spaces().find((s) => s.index === hitIdx) ?? null) : null;
      this.hoveredSpace.set(found);
      this.spaceMeshes.forEach((mesh) => {
        const idx = (mesh.userData as { spaceIndex?: number }).spaceIndex;
        mesh.position.y = idx === hitIdx ? 0.22 : 0.12;
      });
      this.wake(16);
    }
  }

  onPointerUp(event: PointerEvent): void {
    const pid = event.pointerId ?? 0;
    this.activePointers.delete(pid);
    if (this.activePointers.size < 2) {
      this.lastPinchDist = null;
    }
    const wasClick = this.pointerDown && !this.dragMoved && this.activePointers.size === 0;
    if (this.activePointers.size === 0) {
      this.pointerDown = false;
    }
    if (wasClick) {
      const hitIdx = this.raycastSpace(event);
      if (hitIdx !== null) {
        this.spaceClicked.emit(hitIdx);
      }
    }
  }

  onPointerLeave(): void {
    this.pointerDown = false;
    this.activePointers.clear();
    this.lastPinchDist = null;
    if (this.hoveredSpaceIndex() !== null) {
      this.hoveredSpaceIndex.set(null);
      this.hoveredSpace.set(null);
      for (const mesh of this.spaceMeshes) {
        mesh.position.y = 0.12;
      }
      this.wake(12);
    }
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    const delta = event.deltaY > 0 ? 1.1 : -1.1;
    this.targetRadius = Math.max(10.5, Math.min(23.5, this.targetRadius + delta));
    this.wake(24);
  }

  private raycastSpace(event: PointerEvent): number | null {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.kit || !this.camera || this.spaceMeshes.length === 0) return null;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndc = new this.kit.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new this.kit.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const hits = raycaster.intersectObjects(this.spaceMeshes as unknown as Object3D[], false);
    const first = hits.at(0);
    if (!first) return null;
    const idx = (first.object.userData as { spaceIndex?: number }).spaceIndex;
    return typeof idx === 'number' ? idx : null;
  }

  private initBoard(kit: ThreeKit): void {
    const canvas = this.canvasRef?.nativeElement;
    const vp = this.viewportRef?.nativeElement;
    if (!canvas || !vp) return;
    const renderer = this.createRenderer(canvas, kit);
    if (!renderer) {
      this.webglReady.set(false);
      this.readyChange.emit(false);
      return;
    }

    this.kit = kit;
    this.renderer = renderer;

    const scene = new kit.Scene();
    const camera = new kit.PerspectiveCamera(38, 1, 0.1, 70);

    const ambient = new kit.AmbientLight(0xfffbeb, 1.05);
    const sun = new kit.DirectionalLight(0xfff7ed, 1.75);
    sun.position.set(8, 16, 10);
    const rim = new kit.PointLight(0x34d399, 1.6, 30);
    rim.position.set(-9, 8, -9);

    const boardGroup = new kit.Group();
    const buildingsGroup = new kit.Group();
    const pawnsGroup = new kit.Group();
    boardGroup.add(buildingsGroup, pawnsGroup);
    scene.add(ambient, sun, rim, boardGroup);

    this.scene = scene;
    this.camera = camera;
    this.boardGroup = boardGroup;
    this.dynamicBuildingsGroup = buildingsGroup;
    this.pawnsGroup = pawnsGroup;

    this.buildStatic3dBoard(kit, boardGroup);
    this.syncViewport();

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.destroyed) return;
        this.wake(2);
      });
      this.resizeObserver.observe(vp);
    }

    this.webglReady.set(true);
    this.readyChange.emit(true);
    this.syncBoardState(this.view(), this.rolling());
  }

  private syncViewport(): void {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.renderer || !this.camera) return;
    const w = Math.max(260, Math.round(vp.clientWidth || 680));
    const h = Math.max(260, Math.round(vp.clientHeight || 680));
    if (w === this.lastViewportW && h === this.lastViewportH) return;
    this.lastViewportW = w;
    this.lastViewportH = h;
    const maxDpr = w < 640 ? 1.5 : 2;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, maxDpr) : 1;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private trackGeo<T extends BufferGeometry>(g: T): T {
    this.geometries.push(g);
    return g;
  }

  private trackMat<T extends Material>(m: T): T {
    this.materials.push(m);
    return m;
  }

  private trackTex<T extends Texture>(t: T): T {
    this.textures.push(t);
    return t;
  }

  private parseHex(css: string, fallback: number): number {
    const clean = css.trim().replace(/^#/, '');
    return /^[0-9a-fA-F]{6}$/.test(clean) ? Number.parseInt(clean, 16) : fallback;
  }

  private buildStatic3dBoard(kit: ThreeKit, group: Group): void {
    // 1. Carved Mahogany Wood Slab & Gilded Brass Trim
    const woodSlab = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(13.6, 0.44, 13.6)),
      this.trackMat(new kit.MeshStandardMaterial({ color: 0x2e1a0e, roughness: 0.45, metalness: 0.18 }))
    );
    woodSlab.position.y = -0.22;

    const brassRim = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(13.84, 0.34, 13.84)),
      this.trackMat(new kit.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.28, metalness: 0.72 }))
    );
    brassRim.position.y = -0.25;

    // 2. Recessed Emerald Felt Center Court
    const feltCourt = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(9.82, 0.1, 9.82)),
      this.trackMat(new kit.MeshStandardMaterial({ color: 0x0e4d38, roughness: 0.68, metalness: 0.06 }))
    );
    feltCourt.position.y = 0.02;

    group.add(brassRim, woodSlab, feltCourt);

    // 3. 40 Raised 3D Landmark Tiles Around the Perimeter
    const sideMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xe6dcc5, roughness: 0.36, metalness: 0.08 })
    );

    for (const sp of this.spaces()) {
      const pose = computeSpacePose(sp.index);
      this.spacePoses.set(sp.index, pose);

      const tileGeo = this.trackGeo(new kit.BoxGeometry(pose.w, 0.16, pose.d));
      const topTex = this.buildSpaceTexture(kit, sp, pose.isCorner);
      const topMat = this.trackMat(
        new kit.MeshStandardMaterial({
          color: 0xffffff,
          map: topTex,
          roughness: 0.26,
          metalness: 0.05,
        })
      );
      const mats: Material[] = [sideMat, sideMat, topMat, sideMat, sideMat, sideMat];
      const mesh = new kit.Mesh(tileGeo, mats);
      mesh.position.set(pose.x, 0.12, pose.z);
      mesh.rotation.y = pose.rotY;
      mesh.userData = { spaceIndex: sp.index };
      this.spaceMeshes.push(mesh);

      // All-around 3D ownership base plinth under each tile
      const trimMat = this.trackMat(
        new kit.MeshStandardMaterial({
          color: 0x2e1a0e,
          emissive: 0x000000,
          emissiveIntensity: 0,
          roughness: 0.3,
        })
      );
      this.ownerTrimMats.set(sp.index, trimMat);
      const trimMesh = new kit.Mesh(
        this.trackGeo(new kit.BoxGeometry(pose.w + 0.05, 0.06, pose.d + 0.05)),
        trimMat
      );
      trimMesh.position.set(pose.x, 0.03, pose.z);
      trimMesh.rotation.y = pose.rotY;

      group.add(trimMesh, mesh);
    }

    // 4. Centerpiece: 3D Brushed-Silver Petronas Twin Towers + Nasib & Dana 3D Card Stacks + 3D Dice
    const steelMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0xe2e8f0,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.1,
        roughness: 0.2,
        metalness: 0.88,
      })
    );
    const towerLower = this.trackGeo(new kit.CylinderGeometry(0.32, 0.42, 1.85, 8));
    const towerUpper = this.trackGeo(new kit.CylinderGeometry(0.2, 0.3, 1.15, 8));
    const spireGeo = this.trackGeo(new kit.ConeGeometry(0.16, 0.72, 8));

    for (const tx of [-0.68, 0.68]) {
      const low = new kit.Mesh(towerLower, steelMat);
      low.position.set(tx, 0.98, -1.55);
      const up = new kit.Mesh(towerUpper, steelMat);
      up.position.set(tx, 2.38, -1.55);
      const sp = new kit.Mesh(spireGeo, steelMat);
      sp.position.set(tx, 3.28, -1.55);
      group.add(low, up, sp);
    }
    const bridge = new kit.Mesh(this.trackGeo(new kit.BoxGeometry(1.12, 0.12, 0.18)), steelMat);
    bridge.position.set(0, 1.52, -1.55);
    group.add(bridge);

    // 3D Nasib & Dana Card Decks angled at 45° on the felt
    const deckGeo = this.trackGeo(new kit.BoxGeometry(1.75, 0.18, 1.15));
    const nasibDeck = new kit.Mesh(
      deckGeo,
      this.trackMat(new kit.MeshStandardMaterial({ color: 0xd97706, roughness: 0.32, metalness: 0.2 }))
    );
    nasibDeck.position.set(-2.55, 0.16, -2.25);
    nasibDeck.rotation.y = Math.PI / 4;

    const danaDeck = new kit.Mesh(
      deckGeo,
      this.trackMat(new kit.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.32, metalness: 0.2 }))
    );
    danaDeck.position.set(2.55, 0.16, 2.25);
    danaDeck.rotation.y = Math.PI / 4;

    // 3D Tumbling Bone-Ivory Dice Pair in Center Court
    const dieMats = DIE_BOX_FACES.map((face) =>
      this.trackMat(
        new kit.MeshStandardMaterial({
          color: 0xffffff,
          map: this.buildDieTexture(kit, face),
          roughness: 0.2,
          metalness: 0.06,
        })
      )
    );
    const dieGeo = this.trackGeo(new kit.BoxGeometry(0.68, 0.68, 0.68));
    const d1 = new kit.Mesh(dieGeo, dieMats);
    d1.position.set(-0.55, 0.41, 1.15);
    const d2 = new kit.Mesh(dieGeo, dieMats);
    d2.position.set(0.55, 0.41, 1.25);
    this.dieOneMesh = d1;
    this.dieTwoMesh = d2;

    // Active Pawn Glowing Gold Halo Ring
    const halo = new kit.Mesh(
      this.trackGeo(new kit.RingGeometry(0.32, 0.46, 28)),
      this.trackMat(
        new kit.MeshStandardMaterial({
          color: 0xfacc15,
          emissive: 0xfacc15,
          emissiveIntensity: 0.85,
          roughness: 0.2,
        })
      )
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.y = 0.22;
    this.activeHaloMesh = halo;

    group.add(nasibDeck, danaDeck, d1, d2, halo);
  }

  private buildSpaceTexture(kit: ThreeKit, space: BoardSpace, isCorner: boolean): Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = isCorner ? 256 : 320;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const h = canvas.height;
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, isCorner ? '#fbf3df' : '#fffef9');
    bg.addColorStop(1, isCorner ? '#e4d2ad' : '#ebe1c8');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 256, h);

    // Color group band at top (which faces INWARD due to tile mesh rotation!)
    if (space.colorGroup) {
      ctx.fillStyle = this.groupHex(space.colorGroup);
      ctx.fillRect(0, 0, 256, 72);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      ctx.fillRect(0, 68, 256, 4);
    }

    ctx.strokeStyle = '#bfa980';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 248, h - 8);

    const label = space.shortName ?? space.name;
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = isCorner ? '900 34px "Inter", "Microsoft YaHei", sans-serif' : '800 28px "Inter", "Microsoft YaHei", sans-serif';

    const words = label.split(/\s+/);
    const startY = space.colorGroup ? 142 : isCorner ? 120 : 126;
    if (words.length <= 1 || label.length <= 8) {
      ctx.fillText(label.slice(0, 12), 128, startY);
    } else {
      const mid = Math.ceil(words.length / 2);
      ctx.fillText(words.slice(0, mid).join(' ').slice(0, 12), 128, startY - 18);
      ctx.fillText(words.slice(mid).join(' ').slice(0, 12), 128, startY + 18);
    }

    if (space.cost) {
      ctx.fillStyle = '#0f766e';
      ctx.font = '900 28px "Inter", sans-serif';
      ctx.fillText(`RM ${space.cost}`, 128, h - 42);
    }

    const tex = new kit.CanvasTexture(canvas);
    tex.colorSpace = kit.SRGBColorSpace;
    return this.trackTex(tex);
  }

  private buildDieTexture(kit: ThreeKit, face: number): Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 160;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#fdfaf0';
    ctx.fillRect(0, 0, 160, 160);
    ctx.strokeStyle = '#cbbda0';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 152, 152);

    const cells = PIP_CELLS_MAP.get(face) ?? [4];
    const isRed = face === 1 || face === 4;
    const r = face === 1 ? 22 : 13.5;
    const pts = [38, 80, 122];

    for (const c of cells) {
      const cx = pts.at(c % 3) ?? 80;
      const cy = pts.at(Math.floor(c / 3)) ?? 80;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fillStyle = isRed ? '#dc2626' : '#0f172a';
      ctx.fill();
    }

    const tex = new kit.CanvasTexture(canvas);
    tex.colorSpace = kit.SRGBColorSpace;
    return this.trackTex(tex);
  }

  private clearBuildingMeshes(): void {
    if (this.dynamicBuildingsGroup) {
      while (this.dynamicBuildingsGroup.children.length > 0) {
        const ch = this.dynamicBuildingsGroup.children.at(0);
        if (ch) this.dynamicBuildingsGroup.remove(ch);
      }
    }
    for (const g of this.buildingGeos) g.dispose();
    for (const m of this.buildingMats) m.dispose();
    this.buildingGeos = [];
    this.buildingMats = [];
  }

  private syncBoardState(view: MonopolyPlayerView, isRoll: boolean): void {
    const kit = this.kit;
    if (!kit || !this.pawnsGroup || !this.dynamicBuildingsGroup) return;

    // 1. Update Ownership Plinth Colors & 3D Houses / 3D Hotels
    this.clearBuildingMeshes();
    const houseBodyGeo = new kit.BoxGeometry(0.2, 0.18, 0.2);
    const houseRoofGeo = new kit.ConeGeometry(0.17, 0.14, 4);
    const hotelBodyGeo = new kit.BoxGeometry(0.42, 0.42, 0.32);
    const hotelRoofGeo = new kit.ConeGeometry(0.32, 0.22, 4);
    this.buildingGeos.push(houseBodyGeo, houseRoofGeo, hotelBodyGeo, hotelRoofGeo);

    const houseMat = new kit.MeshStandardMaterial({ color: 0x10b981, roughness: 0.28 });
    const hotelMat = new kit.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.26 });
    const goldRoofMat = new kit.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.24, metalness: 0.7 });
    this.buildingMats.push(houseMat, hotelMat, goldRoofMat);

    const propMap = new Map<number, PropertyState>(view.properties);
    for (const [idx, trimMat] of this.ownerTrimMats.entries()) {
      const prop = propMap.get(idx);
      const owner =
        prop && prop.ownerSeat !== null
          ? view.players.find((p) => p.seat === prop.ownerSeat)
          : undefined;
      if (owner && !prop?.isMortgaged) {
        const hex = this.parseHex(owner.color, 0x38bdf8);
        trimMat.color.setHex(hex);
        trimMat.emissive.setHex(hex);
        trimMat.emissiveIntensity = 0.45;
      } else if (prop?.isMortgaged) {
        trimMat.color.setHex(0x7f1d1d);
        trimMat.emissive.setHex(0x991b1b);
        trimMat.emissiveIntensity = 0.25;
      } else {
        trimMat.color.setHex(0x2e1a0e);
        trimMat.emissive.setHex(0x000000);
        trimMat.emissiveIntensity = 0;
      }

      const houses = prop?.houses ?? 0;
      const pose = this.spacePoses.get(idx);
      if (houses > 0 && pose) {
        const holder = new kit.Group();
        holder.position.set(pose.x, 0.2, pose.z);
        holder.rotation.y = pose.rotY;

        if (houses >= 5) {
          const hBody = new kit.Mesh(hotelBodyGeo, hotelMat);
          hBody.position.set(0, 0.21, -0.5);
          const hRoof = new kit.Mesh(hotelRoofGeo, goldRoofMat);
          hRoof.position.set(0, 0.52, -0.5);
          hRoof.rotation.y = Math.PI / 4;
          holder.add(hBody, hRoof);
        } else {
          for (let h = 0; h < houses; h++) {
            const hx = (h - (houses - 1) / 2) * 0.24;
            const b = new kit.Mesh(houseBodyGeo, houseMat);
            b.position.set(hx, 0.09, -0.52);
            const r = new kit.Mesh(houseRoofGeo, houseMat);
            r.position.set(hx, 0.24, -0.52);
            r.rotation.y = Math.PI / 4;
            holder.add(b, r);
          }
        }
        this.dynamicBuildingsGroup.add(holder);
      }
    }

    // 2. Sync 3D Player Pawns & Multi-Occupant Offsets
    const occupantsBySpace = new Map<number, MonopolyPlayer[]>();
    for (const p of view.players) {
      if (p.bankrupt) {
        const existing = this.pawnGroups.get(p.seat);
        if (existing) existing.visible = false;
        continue;
      }
      const list = occupantsBySpace.get(p.position) ?? [];
      list.push(p);
      occupantsBySpace.set(p.position, list);
    }

    for (const [spaceIdx, list] of occupantsBySpace.entries()) {
      const pose = this.spacePoses.get(spaceIdx) ?? computeSpacePose(0);
      list.forEach((p, slotIdx) => {
        let pawn = this.pawnGroups.get(p.seat);
        if (!pawn) {
          pawn = this.createPlayerPawnMesh(kit, p.color);
          pawn.position.set(pose.x, 0.2, pose.z);
          this.pawnGroups.set(p.seat, pawn);
          this.pawnsGroup?.add(pawn);
        }
        pawn.visible = true;
        const spreadAngle = (slotIdx / Math.max(1, list.length)) * Math.PI * 2;
        const spreadR = list.length > 1 ? 0.28 : 0;
        const tx = pose.x + Math.cos(spreadAngle) * spreadR;
        const tz = pose.z + Math.sin(spreadAngle) * spreadR;
        this.pawnTargets.set(p.seat, { x: tx, z: tz });

        if (p.seat === view.activeSeat && this.activeHaloMesh) {
          this.activeHaloMesh.position.set(tx, 0.21, tz);
        }
      });
    }

    // 3. 3D Dice Tumble Trigger
    const dKey = `${view.lastDice.at(0) ?? 1}-${view.lastDice.at(1) ?? 1}-${isRoll}`;
    if (dKey !== this.lastDiceKey) {
      this.lastDiceKey = dKey;
      this.diceStep = isRoll ? 0 : 14;
    }

    if (this.camPreset() === 'follow') {
      this.focusActivePlayer();
    }

    this.wake(44);
  }

  private focusActivePlayer(): void {
    const active = this.view().players.find((p) => p.seat === this.view().activeSeat);
    if (!active) return;
    const pose = this.spacePoses.get(active.position) ?? computeSpacePose(0);
    this.lookTargetX = pose.x * 0.45;
    this.lookTargetZ = pose.z * 0.45;
    this.targetRadius = 14.5;
    this.targetPitch = 0.72;
  }

  private createPlayerPawnMesh(kit: ThreeKit, cssColor: string): Group {
    const g = new kit.Group();
    const hex = this.parseHex(cssColor, 0xef4444);
    const mat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: hex,
        roughness: 0.22,
        metalness: 0.65,
      })
    );
    const goldMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xfef08a, roughness: 0.25, metalness: 0.85 })
    );

    const base = new kit.Mesh(this.trackGeo(new kit.CylinderGeometry(0.24, 0.3, 0.14, 20)), mat);
    base.position.y = 0.07;
    const collar = new kit.Mesh(this.trackGeo(new kit.CylinderGeometry(0.26, 0.26, 0.04, 20)), goldMat);
    collar.position.y = 0.15;
    const stem = new kit.Mesh(this.trackGeo(new kit.CylinderGeometry(0.11, 0.21, 0.44, 18)), mat);
    stem.position.y = 0.38;
    const head = new kit.Mesh(this.trackGeo(new kit.SphereGeometry(0.18, 18, 18)), mat);
    head.position.y = 0.68;

    g.add(base, collar, stem, head);
    return g;
  }

  private wake(frames: number): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    const reduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      this.camYaw = this.targetYaw;
      this.camPitch = this.targetPitch;
      this.camRadius = this.targetRadius;
      this.curLookX = this.lookTargetX;
      this.curLookZ = this.lookTargetZ;
      for (const [seat, tgt] of this.pawnTargets.entries()) {
        const pg = this.pawnGroups.get(seat);
        if (pg) pg.position.set(tgt.x, 0.2, tgt.z);
      }
      this.applyRestingDice();
      this.renderFrame();
      return;
    }

    this.burstFrames = Math.max(this.burstFrames, frames);
    if (
      this.rafId === null &&
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      this.rafId = window.requestAnimationFrame(() => this.stepFrame());
    }
  }

  private applyRestingDice(): void {
    if (!this.dieOneMesh || !this.dieTwoMesh) return;
    const f1 = Math.max(1, Math.min(6, this.view().lastDice.at(0) ?? 1));
    const f2 = Math.max(1, Math.min(6, this.view().lastDice.at(1) ?? 1));
    const r1 = DIE_TOP_ROT_MAP.get(f1) ?? [0, 0];
    const r2 = DIE_TOP_ROT_MAP.get(f2) ?? [0, 0];
    this.dieOneMesh.rotation.set(r1.at(0) ?? 0, -0.22, r1.at(1) ?? 0, 'YXZ');
    this.dieTwoMesh.rotation.set(r2.at(0) ?? 0, 0.31, r2.at(1) ?? 0, 'YXZ');
    this.dieOneMesh.position.y = 0.41;
    this.dieTwoMesh.position.y = 0.41;
  }

  private stepFrame(): void {
    this.rafId = null;
    if (!this.renderer || !this.scene || !this.camera) return;

    this.camYaw += (this.targetYaw - this.camYaw) * 0.14;
    this.camPitch += (this.targetPitch - this.camPitch) * 0.14;
    this.camRadius += (this.targetRadius - this.camRadius) * 0.14;
    this.curLookX += (this.lookTargetX - this.curLookX) * 0.14;
    this.curLookZ += (this.lookTargetZ - this.curLookZ) * 0.14;

    let pawnsMoving = false;
    for (const [seat, tgt] of this.pawnTargets.entries()) {
      const pg = this.pawnGroups.get(seat);
      if (!pg) continue;
      const dx = tgt.x - pg.position.x;
      const dz = tgt.z - pg.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.015) {
        pawnsMoving = true;
        pg.position.x += dx * 0.18;
        pg.position.z += dz * 0.18;
        pg.position.y = 0.2 + Math.min(0.42, dist * 0.18);
      } else {
        pg.position.set(tgt.x, 0.2, tgt.z);
      }
    }

    if (this.diceStep < 26 && this.dieOneMesh && this.dieTwoMesh) {
      this.diceStep += 1;
      const t = this.diceStep / 26;
      const spin = (1 - t) * Math.PI * 3;
      const bounce = Math.sin(t * Math.PI) * 1.35;
      const f1 = Math.max(1, Math.min(6, this.view().lastDice.at(0) ?? 1));
      const f2 = Math.max(1, Math.min(6, this.view().lastDice.at(1) ?? 1));
      const r1 = DIE_TOP_ROT_MAP.get(f1) ?? [0, 0];
      const r2 = DIE_TOP_ROT_MAP.get(f2) ?? [0, 0];
      this.dieOneMesh.rotation.set((r1.at(0) ?? 0) + spin, -0.22 + spin, (r1.at(1) ?? 0) - spin, 'YXZ');
      this.dieTwoMesh.rotation.set((r2.at(0) ?? 0) - spin, 0.31 - spin, (r2.at(1) ?? 0) + spin, 'YXZ');
      this.dieOneMesh.position.y = 0.41 + bounce;
      this.dieTwoMesh.position.y = 0.41 + bounce * 0.88;
    } else {
      this.applyRestingDice();
    }

    this.renderFrame();
    this.burstFrames -= 1;

    if (this.burstFrames > 0 || pawnsMoving || this.diceStep < 26) {
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        this.rafId = window.requestAnimationFrame(() => this.stepFrame());
      }
    }
  }

  private renderFrame(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.syncViewport();
    const aspect = this.camera.aspect || 1;
    const radiusScale = aspect < 1.05 ? Math.min(1.62, 1.18 / Math.max(0.62, aspect)) : 1;
    const effRadius = this.camRadius * radiusScale;
    const horiz = Math.cos(this.camPitch) * effRadius;
    const camY = Math.sin(this.camPitch) * effRadius;
    const camX = this.curLookX + Math.sin(this.camYaw) * horiz;
    const camZ = this.curLookZ + Math.cos(this.camYaw) * horiz;

    this.camera.position.set(camX, camY, camZ);
    this.camera.lookAt(this.curLookX, 0, this.curLookZ);
    this.renderer.render(this.scene, this.camera);
  }
}
