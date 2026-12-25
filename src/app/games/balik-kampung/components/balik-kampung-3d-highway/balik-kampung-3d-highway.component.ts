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
import { CAR_PERSONA_MAP } from '../../data/balik-kampung-cards.data';
import {
  ActiveRoadCard,
  BalikKampungPublicPlayer,
  ReachableMoveOption,
  RoadCorridor,
  SpaceFeature,
  TrackPosition,
} from '../../models/balik-kampung.model';

const LANE_Z_MAP: ReadonlyMap<RoadCorridor, number> = new Map([
  ['TRUNK', -1.85],
  ['LEFT', 0.15],
  ['RIGHT', 1.65],
  ['KUBUR', -1.85],
  ['BENDANG', 0.15],
  ['UTAMA', 1.65],
  ['FINISH', 0.15],
]);

@Component({
  selector: 'app-balik-kampung-3d-highway',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div
      #viewport
      class="bk-3d-viewport"
      [class.is-ready]="webglReady()"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)"
      (pointercancel)="onPointerLeave()"
      (pointerleave)="onPointerLeave()"
      (wheel)="onWheel($event)"
    >
      <canvas #glCanvas class="bk-3d-canvas"></canvas>

      @if (hoveredLabel(); as hLabel) {
        <div class="bk-3d-tooltip">
          <span>🎯</span>
          <strong>{{ hLabel }}</strong>
        </div>
      }

      <div class="cam-preset-bar" (pointerdown)="$event.stopPropagation()">
        <button type="button" class="cam-pill" [class.active]="camPreset() === 'highway'" (click)="setPreset('highway')">
          3D Highway
        </button>
        <button type="button" class="cam-pill" [class.active]="camPreset() === 'top'" (click)="setPreset('top')">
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
      .bk-3d-viewport {
        position: relative;
        width: 100%;
        height: 100%;
        min-height: 215px;
        border-radius: 14px;
        overflow: hidden;
        background: radial-gradient(circle at 50% 35%, #16302b 0%, #091118 88%);
        border: 1px solid rgba(255, 209, 0, 0.35);
        cursor: grab;
        touch-action: none;
      }
      .bk-3d-viewport:active {
        cursor: grabbing;
      }
      .bk-3d-canvas {
        display: block;
        width: 100%;
        height: 100%;
      }
      .bk-3d-tooltip {
        position: absolute;
        top: 10px;
        left: 12px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 4px 12px;
        border-radius: 999px;
        background: rgba(6, 20, 16, 0.9);
        border: 1px solid rgba(52, 211, 153, 0.55);
        color: #a7f3d0;
        font-size: 12px;
        pointer-events: none;
        z-index: 4;
      }
      .cam-preset-bar {
        position: absolute;
        top: 10px;
        right: 10px;
        display: inline-flex;
        gap: 4px;
        padding: 3px;
        border-radius: 999px;
        background: rgba(6, 15, 22, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.16);
        backdrop-filter: blur(8px);
        z-index: 4;
      }
      .cam-pill {
        border: 1px solid transparent;
        background: transparent;
        color: #cbd5e1;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 10px;
        border-radius: 999px;
        cursor: pointer;
      }
      .cam-pill.active {
        background: rgba(255, 209, 0, 0.22);
        border-color: rgba(255, 209, 0, 0.55);
        color: #fef08a;
      }
      @media (max-width: 640px) {
        .cam-preset-bar {
          top: 6px;
          right: 6px;
          padding: 2px;
        }
        .cam-pill {
          font-size: 10px;
          padding: 3px 8px;
          min-height: 26px;
        }
      }
    `,
  ],
})
export class BalikKampung3dHighwayComponent implements AfterViewInit, OnDestroy {
  private readonly loadThreeKit = inject(THREE_KIT_LOADER);
  private readonly createRenderer = inject(THREE_RENDERER_FACTORY);

  readonly segments = input.required<readonly ActiveRoadCard[]>();
  readonly players = input.required<readonly BalikKampungPublicPlayer[]>();
  readonly mySeat = input<number>(0);
  readonly activeSeat = input<number>(0);
  readonly animatedPositions = input<ReadonlyMap<number, TrackPosition>>(new Map());
  readonly reachableOptions = input<readonly ReachableMoveOption[]>([]);
  readonly previewOptions = input<readonly ReachableMoveOption[]>([]);
  readonly optionClicked = output<ReachableMoveOption>();
  readonly optionHovered = output<string | null>();
  readonly readyChange = output<boolean>();

  @ViewChild('viewport') private viewportRef?: ElementRef<HTMLElement>;
  @ViewChild('glCanvas') private canvasRef?: ElementRef<HTMLCanvasElement>;

  readonly webglReady = signal<boolean>(false);
  readonly hoveredLabel = signal<string | null>(null);
  readonly camPreset = signal<'highway' | 'top'>('highway');

  private kit: ThreeKit | null = null;
  private destroyed = false;
  private renderer: ThreeLikeRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private dynamicGroup: Group | null = null;

  private targetHitMeshes: Mesh[] = [];
  private optionByMesh = new Map<string, ReachableMoveOption>();
  private dynamicGeos: BufferGeometry[] = [];
  private dynamicMats: Material[] = [];
  private dynamicTexs: Texture[] = [];
  private staticGeos: BufferGeometry[] = [];
  private staticMats: Material[] = [];

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private burstFrames = 0;
  private lastViewportW = 0;
  private lastViewportH = 0;

  private camYaw = -0.18;
  private targetYaw = -0.18;
  private camPitch = 0.68;
  private targetPitch = 0.68;
  private camRadius = 13.4;
  private targetRadius = 13.4;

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
      const segs = this.segments();
      const pls = this.players();
      const me = this.mySeat();
      const act = this.activeSeat();
      const anim = this.animatedPositions();
      const reach = this.reachableOptions();
      const prev = this.previewOptions();
      if (!this.webglReady() || !this.kit) return;
      this.syncHighway(segs, pls, me, act, anim, reach, prev);
    });
  }

  ngAfterViewInit(): void {
    const loaded = this.loadThreeKit();
    if (loaded && 'then' in loaded) {
      void loaded.then((kit) => {
        if (!this.destroyed && kit) this.initScene(kit);
      });
    } else if (loaded) {
      this.initScene(loaded);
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
    this.clearDynamic();
    for (const g of this.staticGeos) g.dispose();
    for (const m of this.staticMats) m.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }

  setPreset(preset: 'highway' | 'top'): void {
    this.camPreset.set(preset);
    if (preset === 'highway') {
      this.targetYaw = -0.18;
      this.targetPitch = 0.68;
      this.targetRadius = 13.4;
    } else {
      this.targetYaw = 0;
      this.targetPitch = 1.46;
      this.targetRadius = 13.2;
    }
    this.wake(34);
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
            8.5,
            Math.min(20.5, this.targetRadius - (dist - this.lastPinchDist) * 0.045)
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
      this.targetYaw = Math.max(-0.95, Math.min(0.95, this.targetYaw - dx * 0.008));
      this.targetPitch = Math.max(0.42, Math.min(1.48, this.targetPitch + dy * 0.007));
      this.wake(24);
      return;
    }

    const opt = this.raycastOption(event);
    const nextLabel = opt
      ? `Move to ${opt.destination.lane} #${opt.destination.trackOrder}.${opt.destination.slot + 1}`
      : null;
    if (nextLabel !== this.hoveredLabel()) {
      this.hoveredLabel.set(nextLabel);
      this.optionHovered.emit(opt?.optionId ?? null);
    }
  }

  onPointerUp(event: PointerEvent): void {
    this.activePointers.delete(event.pointerId ?? 0);
    if (this.activePointers.size < 2) this.lastPinchDist = null;
    const wasClick = this.pointerDown && !this.dragMoved && this.activePointers.size === 0;
    if (this.activePointers.size === 0) this.pointerDown = false;
    if (wasClick) {
      const opt = this.raycastOption(event);
      if (opt) {
        this.optionClicked.emit(opt);
      }
    }
  }

  onPointerLeave(): void {
    this.pointerDown = false;
    this.activePointers.clear();
    this.lastPinchDist = null;
    if (this.hoveredLabel() !== null) {
      this.hoveredLabel.set(null);
      this.optionHovered.emit(null);
    }
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.targetRadius = Math.max(8.5, Math.min(18.5, this.targetRadius + (event.deltaY > 0 ? 0.85 : -0.85)));
    this.wake(20);
  }

  private raycastOption(event: PointerEvent): ReachableMoveOption | null {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.kit || !this.camera || this.targetHitMeshes.length === 0) return null;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndc = new this.kit.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new this.kit.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const hits = raycaster.intersectObjects(this.targetHitMeshes as unknown as Object3D[], false);
    const first = hits.at(0);
    if (!first) return null;
    const optId = (first.object.userData as { optionId?: string }).optionId;
    return typeof optId === 'string' ? (this.optionByMesh.get(optId) ?? null) : null;
  }

  private clearDynamic(): void {
    if (this.dynamicGroup) {
      while (this.dynamicGroup.children.length > 0) {
        const ch = this.dynamicGroup.children.at(0);
        if (ch) this.dynamicGroup.remove(ch);
      }
    }
    this.targetHitMeshes = [];
    this.optionByMesh.clear();
    for (const g of this.dynamicGeos) g.dispose();
    for (const m of this.dynamicMats) m.dispose();
    for (const t of this.dynamicTexs) t.dispose();
    this.dynamicGeos = [];
    this.dynamicMats = [];
    this.dynamicTexs = [];
  }

  private parseHex(css: string, fallback: number): number {
    const clean = css.trim().replace(/^#/, '');
    return /^[0-9a-fA-F]{6}$/.test(clean) ? Number.parseInt(clean, 16) : fallback;
  }

  private initScene(kit: ThreeKit): void {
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
    const camera = new kit.PerspectiveCamera(36, 2.2, 0.1, 70);

    const ambient = new kit.AmbientLight(0xfffbeb, 1.0);
    const sunset = new kit.DirectionalLight(0xffedd5, 1.8);
    sunset.position.set(8, 14, 7);
    const rim = new kit.PointLight(0x34d399, 1.5, 30);
    rim.position.set(-9, 6, -7);

    // Tropical Malaysian green valley embankment under the highway
    const groundGeo = new kit.BoxGeometry(22, 0.3, 9.6);
    const groundMat = new kit.MeshStandardMaterial({ color: 0x0f2e22, roughness: 0.85, metalness: 0.05 });
    this.staticGeos.push(groundGeo);
    this.staticMats.push(groundMat);
    const ground = new kit.Mesh(groundGeo, groundMat);
    ground.position.y = -0.2;

    const dynGroup = new kit.Group();
    scene.add(ambient, sunset, rim, ground, dynGroup);

    this.scene = scene;
    this.camera = camera;
    this.dynamicGroup = dynGroup;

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
    this.syncHighway(
      this.segments(),
      this.players(),
      this.mySeat(),
      this.activeSeat(),
      this.animatedPositions(),
      this.reachableOptions(),
      this.previewOptions()
    );
  }

  private buildKmSignTexture(kit: ThreeKit, label: string): Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 192;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#00663d';
    ctx.fillRect(0, 0, 192, 64);
    ctx.strokeStyle = '#ffd100';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 186, 58);

    ctx.fillStyle = '#ffffff';
    ctx.font = '900 28px "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 96, 33);

    const tex = new kit.CanvasTexture(canvas);
    tex.colorSpace = kit.SRGBColorSpace;
    this.dynamicTexs.push(tex);
    return tex;
  }

  private buildCarMesh(kit: ThreeKit, hexColor: number, isMe: boolean): Group {
    const g = new kit.Group();
    const bodyMat = new kit.MeshStandardMaterial({
      color: hexColor,
      roughness: 0.24,
      metalness: 0.62,
    });
    const glassMat = new kit.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.14, metalness: 0.85 });
    const headMat = new kit.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfacc15,
      emissiveIntensity: 0.9,
    });
    const wheelMat = new kit.MeshStandardMaterial({ color: 0x111827, roughness: 0.85 });
    this.dynamicMats.push(bodyMat, glassMat, headMat, wheelMat);

    const chassisGeo = new kit.BoxGeometry(0.92, 0.24, 0.48);
    const cabinGeo = new kit.BoxGeometry(0.46, 0.18, 0.42);
    const lampGeo = new kit.BoxGeometry(0.06, 0.08, 0.1);
    const wheelGeo = new kit.CylinderGeometry(0.11, 0.11, 0.08, 12);
    this.dynamicGeos.push(chassisGeo, cabinGeo, lampGeo, wheelGeo);

    const chassis = new kit.Mesh(chassisGeo, bodyMat);
    chassis.position.y = 0.2;
    const cabin = new kit.Mesh(cabinGeo, glassMat);
    cabin.position.set(-0.05, 0.39, 0);
    g.add(chassis, cabin);

    for (const lz of [-0.15, 0.15]) {
      const lamp = new kit.Mesh(lampGeo, headMat);
      lamp.position.set(0.47, 0.21, lz);
      g.add(lamp);
    }

    for (const [wx, wz] of [[-0.28, -0.24], [0.28, -0.24], [-0.28, 0.24], [0.28, 0.24]] as const) {
      const w = new kit.Mesh(wheelGeo, wheelMat);
      w.rotation.x = Math.PI / 2;
      w.position.set(wx, 0.11, wz);
      g.add(w);
    }

    if (isMe) {
      const beaconGeo = new kit.OctahedronGeometry(0.14, 0);
      const beaconMat = new kit.MeshStandardMaterial({
        color: 0xffd100,
        emissive: 0xfacc15,
        emissiveIntensity: 0.9,
      });
      this.dynamicGeos.push(beaconGeo);
      this.dynamicMats.push(beaconMat);
      const beacon = new kit.Mesh(beaconGeo, beaconMat);
      beacon.position.set(0, 0.78, 0);
      g.add(beacon);
    }

    return g;
  }

  private addFeatureProp(
    kit: ThreeKit,
    feature: SpaceFeature,
    x: number,
    z: number,
    awasDisarmed: boolean
  ): void {
    if (feature === 'CLEAR') return;

    if (feature === 'AWAS') {
      const poleGeo = new kit.CylinderGeometry(0.05, 0.06, 0.72, 10);
      const lensGeo = new kit.BoxGeometry(0.22, 0.2, 0.18);
      const poleMat = new kit.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7 });
      const lensMat = new kit.MeshStandardMaterial({
        color: awasDisarmed ? 0x475569 : 0xef4444,
        emissive: awasDisarmed ? 0x000000 : 0xdc2626,
        emissiveIntensity: awasDisarmed ? 0 : 0.85,
      });
      this.dynamicGeos.push(poleGeo, lensGeo);
      this.dynamicMats.push(poleMat, lensMat);
      const pole = new kit.Mesh(poleGeo, poleMat);
      pole.position.set(x, 0.4, z - 0.48);
      const lens = new kit.Mesh(lensGeo, lensMat);
      lens.position.set(x, 0.76, z - 0.48);
      this.dynamicGroup?.add(pole, lens);
      return;
    }

    if (feature === 'RNR' || feature === 'WARUNG') {
      const roofGeo = new kit.BoxGeometry(0.86, 0.12, 0.56);
      const roofMat = new kit.MeshStandardMaterial({
        color: feature === 'RNR' ? 0x059669 : 0xd97706,
        emissive: feature === 'RNR' ? 0x047857 : 0xb45309,
        emissiveIntensity: 0.35,
      });
      this.dynamicGeos.push(roofGeo);
      this.dynamicMats.push(roofMat);
      const canopy = new kit.Mesh(roofGeo, roofMat);
      canopy.position.set(x, 0.76, z - 0.52);
      this.dynamicGroup?.add(canopy);
      return;
    }

    if (feature === 'OBSTACLE' || feature === 'SPEED_BUMP' || feature === 'TOLL') {
      const coneGeo = new kit.ConeGeometry(0.14, 0.34, 10);
      const coneMat = new kit.MeshStandardMaterial({
        color: feature === 'TOLL' ? 0x38bdf8 : 0xf97316,
        emissive: feature === 'TOLL' ? 0x0284c7 : 0xea580c,
        emissiveIntensity: 0.4,
      });
      this.dynamicGeos.push(coneGeo);
      this.dynamicMats.push(coneMat);
      const cone = new kit.Mesh(coneGeo, coneMat);
      cone.position.set(x, 0.22, z);
      this.dynamicGroup?.add(cone);
    }
  }

  private syncHighway(
    segments: readonly ActiveRoadCard[],
    players: readonly BalikKampungPublicPlayer[],
    mySeat: number,
    activeSeat: number,
    animatedPositions: ReadonlyMap<number, TrackPosition>,
    reachableOptions: readonly ReachableMoveOption[],
    previewOptions: readonly ReachableMoveOption[]
  ): void {
    const kit = this.kit;
    if (!kit || !this.dynamicGroup) return;

    this.clearDynamic();

    const segWidth = 3.2;
    const totalW = Math.max(1, segments.length) * segWidth;
    const startX = -totalW / 2 + segWidth / 2;

    const segCenterX = new Map<number, number>();
    const trunkMat = new kit.MeshStandardMaterial({ color: 0x38281d, roughness: 0.8 });
    const asphaltMat = new kit.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.75 });
    const stripeMat = new kit.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
    const yellowLineMat = new kit.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.4 });
    const railMat = new kit.MeshStandardMaterial({ color: 0x64748b, metalness: 0.75, roughness: 0.35 });
    const interchangeMat = new kit.MeshStandardMaterial({
      color: 0x059669,
      emissive: 0x10b981,
      emissiveIntensity: 0.35,
    });
    const pillarMat = new kit.MeshStandardMaterial({ color: 0x475569, metalness: 0.7, roughness: 0.35 });
    this.dynamicMats.push(
      trunkMat,
      asphaltMat,
      stripeMat,
      yellowLineMat,
      railMat,
      interchangeMat,
      pillarMat
    );

    const trunkGeo = new kit.BoxGeometry(segWidth - 0.08, 0.14, 1.35);
    const plusGeo = new kit.BoxGeometry(segWidth - 0.08, 0.14, 2.95);
    const dashGeo = new kit.BoxGeometry(0.65, 0.02, 0.08);
    const yellowGeo = new kit.BoxGeometry(segWidth - 0.1, 0.02, 0.08);
    const railGeo = new kit.BoxGeometry(segWidth - 0.14, 0.24, 0.16);
    const pillarGeo = new kit.CylinderGeometry(0.08, 0.09, 1.9, 10);
    const gantryGeo = new kit.BoxGeometry(0.18, 0.42, 4.9);
    const signGeo = new kit.BoxGeometry(0.08, 0.44, 1.45);
    this.dynamicGeos.push(trunkGeo, plusGeo, dashGeo, yellowGeo, railGeo, pillarGeo, gantryGeo, signGeo);

    segments.forEach((seg, idx) => {
      const cx = startX + idx * segWidth;
      segCenterX.set(seg.trackOrder, cx);

      // 1. FT1 Trunk Road & PLUS E1 Dual-Lane Deck
      const trunkMesh = new kit.Mesh(trunkGeo, trunkMat);
      trunkMesh.position.set(cx, 0, -1.85);
      const plusMesh = new kit.Mesh(plusGeo, asphaltMat);
      plusMesh.position.set(cx, 0, 0.9);
      this.dynamicGroup?.add(trunkMesh, plusMesh);

      // Center white dashed divider between LEFT & RIGHT lanes + Yellow fast shoulder
      for (const dx of [-0.75, 0.75]) {
        const dash = new kit.Mesh(dashGeo, stripeMat);
        dash.position.set(cx + dx, 0.08, 0.9);
        this.dynamicGroup?.add(dash);
      }
      const yellowEdge = new kit.Mesh(yellowGeo, yellowLineMat);
      yellowEdge.position.set(cx, 0.08, 2.3);
      this.dynamicGroup?.add(yellowEdge);

      // Guardrail vs Open Emerald Interchange
      const divider = new kit.Mesh(
        railGeo,
        seg.card.hasInterchange ? interchangeMat : railMat
      );
      divider.position.set(cx, seg.card.hasInterchange ? 0.05 : 0.16, -0.88);
      this.dynamicGroup?.add(divider);

      // PLUS Green KM Overhead Gantry at segment entry
      const pL = new kit.Mesh(pillarGeo, pillarMat);
      pL.position.set(cx - segWidth / 2 + 0.12, 0.95, -2.55);
      const pR = new kit.Mesh(pillarGeo, pillarMat);
      pR.position.set(cx - segWidth / 2 + 0.12, 0.95, 2.45);
      const beam = new kit.Mesh(gantryGeo, pillarMat);
      beam.position.set(cx - segWidth / 2 + 0.12, 1.88, -0.05);
      this.dynamicGroup?.add(pL, pR, beam);

      const kmLabel = seg.card.kind === 'FINISH' ? 'KM 0 🏡' : `KM ${seg.card.km}`;
      const signTex = this.buildKmSignTexture(kit, kmLabel);
      if (signTex) {
        const signMat = new kit.MeshStandardMaterial({ map: signTex, roughness: 0.25 });
        this.dynamicMats.push(signMat);
        const sign = new kit.Mesh(signGeo, signMat);
        sign.position.set(cx - segWidth / 2 + 0.22, 1.9, 0.1);
        this.dynamicGroup?.add(sign);
      }

      // 2. Road Features & Hazard Cones
      if (seg.card.kind === 'FINISH') {
        // Charming 3D Rumah Kampung House on Finish
        const houseGeo = new kit.BoxGeometry(1.1, 0.72, 1.1);
        const roofGeo = new kit.ConeGeometry(0.95, 0.55, 4);
        const houseMat = new kit.MeshStandardMaterial({ color: 0xd97706, roughness: 0.55 });
        const roofMat = new kit.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.45 });
        this.dynamicGeos.push(houseGeo, roofGeo);
        this.dynamicMats.push(houseMat, roofMat);
        const house = new kit.Mesh(houseGeo, houseMat);
        house.position.set(cx + 0.3, 0.44, 0.15);
        const roof = new kit.Mesh(roofGeo, roofMat);
        roof.position.set(cx + 0.3, 1.06, 0.15);
        roof.rotation.y = Math.PI / 4;
        this.dynamicGroup?.add(house, roof);
      } else {
        for (let sl = 0; sl < 2; sl++) {
          const sx = cx + (sl === 0 ? -0.75 : 0.75);
          this.addFeatureProp(kit, seg.card.trunk.at(sl) ?? 'CLEAR', sx, -1.85, seg.awasDisarmed);
          this.addFeatureProp(kit, seg.card.left.at(sl) ?? 'CLEAR', sx, 0.15, seg.awasDisarmed);
          this.addFeatureProp(kit, seg.card.right.at(sl) ?? 'CLEAR', sx, 1.65, seg.awasDisarmed);
        }
        if (seg.hasHazardCone) {
          this.addFeatureProp(kit, 'OBSTACLE', cx + 0.75, 1.65, false);
        }
      }
    });

    const posToWorld = (pos: TrackPosition): { x: number; z: number } | null => {
      const cx = segCenterX.get(pos.trackOrder);
      if (cx === undefined) return null;
      const laneZ = LANE_Z_MAP.get(pos.lane) ?? 0.15;
      const maxSlots = pos.lane === 'UTAMA' ? 4 : pos.lane === 'BENDANG' ? 3 : 2;
      const slotOffset =
        pos.lane === 'FINISH'
          ? 0
          : ((pos.slot + 0.5) / maxSlots - 0.5) * (segWidth - 0.36);
      return { x: cx + slotOffset, z: laneZ };
    };

    // 3. Sculpted 3D Convoy Cars
    for (const pl of players) {
      const drawPos = animatedPositions.get(pl.seat) ?? pl.pos;
      const world = posToWorld(drawPos);
      if (!world) continue;
      const hexStr = CAR_PERSONA_MAP.get(pl.persona)?.hexColor ?? '#ef4444';
      const car = this.buildCarMesh(kit, this.parseHex(hexStr, 0xef4444), pl.seat === mySeat);
      const activeLift = pl.seat === activeSeat ? 0.04 : 0;
      car.position.set(world.x, 0.08 + activeLift, world.z);
      this.dynamicGroup.add(car);
    }

    // 4. Raycast-Clickable 3D Emerald Destination Pads & Amber Preview Pads
    const padGeo = new kit.CylinderGeometry(0.42, 0.46, 0.12, 20);
    const hitGeo = new kit.CylinderGeometry(0.55, 0.55, 0.65, 16);
    const reachMat = new kit.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x34d399,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });
    const previewMat = new kit.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xeab308,
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.72,
    });
    const hitMat = new kit.MeshBasicMaterial({ transparent: true, opacity: 0 });
    this.dynamicGeos.push(padGeo, hitGeo);
    this.dynamicMats.push(reachMat, previewMat, hitMat);

    for (const opt of previewOptions) {
      const world = posToWorld(opt.destination);
      if (!world) continue;
      const pad = new kit.Mesh(padGeo, previewMat);
      pad.position.set(world.x, 0.12, world.z);
      this.dynamicGroup.add(pad);
    }

    for (const opt of reachableOptions) {
      const world = posToWorld(opt.destination);
      if (!world) continue;
      const pad = new kit.Mesh(padGeo, reachMat);
      pad.position.set(world.x, 0.14, world.z);
      const hit = new kit.Mesh(hitGeo, hitMat);
      hit.position.set(world.x, 0.38, world.z);
      hit.userData = { optionId: opt.optionId };
      this.optionByMesh.set(opt.optionId, opt);
      this.targetHitMeshes.push(hit);
      this.dynamicGroup.add(pad, hit);
    }

    this.wake(28);
  }

  private syncViewport(): void {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.renderer || !this.camera) return;
    const w = Math.max(260, Math.round(vp.clientWidth || 780));
    const h = Math.max(210, Math.round(vp.clientHeight || 320));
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

  private stepFrame(): void {
    this.rafId = null;
    this.camYaw += (this.targetYaw - this.camYaw) * 0.15;
    this.camPitch += (this.targetPitch - this.camPitch) * 0.15;
    this.camRadius += (this.targetRadius - this.camRadius) * 0.15;
    this.renderFrame();
    this.burstFrames -= 1;
    if (
      this.burstFrames > 0 &&
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      this.rafId = window.requestAnimationFrame(() => this.stepFrame());
    }
  }

  private renderFrame(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.syncViewport();
    const aspect = this.camera.aspect || 2.1;
    const radiusScale = aspect < 1.9 ? Math.min(1.55, 1.9 / Math.max(1.05, aspect)) : 1;
    const effRadius = this.camRadius * radiusScale;
    const horiz = Math.cos(this.camPitch) * effRadius;
    const camY = Math.sin(this.camPitch) * effRadius;
    this.camera.position.set(Math.sin(this.camYaw) * horiz, camY, Math.cos(this.camYaw) * horiz);
    this.camera.lookAt(0, 0.25, 0);
    this.renderer.render(this.scene, this.camera);
  }
}
