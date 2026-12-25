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
import { AvalonPlayerView } from '../../models/avalon.model';

@Component({
  selector: 'app-avalon-3d-board',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div
      #viewport
      class="avalon-3d-viewport"
      [class.is-ready]="webglReady()"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)"
      (pointercancel)="onPointerLeave()"
      (pointerleave)="onPointerLeave()"
      (wheel)="onWheel($event)"
    >
      <canvas #glCanvas class="avalon-3d-canvas"></canvas>

      @if (hoveredSeatName(); as hName) {
        <div class="knight-3d-tooltip">
          <span>⚔️</span>
          <strong>{{ hName }}</strong>
        </div>
      }

      <div class="cam-preset-bar" (pointerdown)="$event.stopPropagation()">
        <button type="button" class="cam-pill" [class.active]="camPreset() === 'sanctum'" (click)="setPreset('sanctum')">
          3D Sanctum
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
      .avalon-3d-viewport {
        position: relative;
        width: 100%;
        height: 100%;
        min-height: 280px;
        border-radius: 16px;
        overflow: hidden;
        background: radial-gradient(circle at 50% 42%, #291438 0%, #090817 85%);
        border: 1px solid rgba(234, 179, 8, 0.36);
        cursor: grab;
        touch-action: none;
      }
      .avalon-3d-viewport:active {
        cursor: grabbing;
      }
      .avalon-3d-canvas {
        display: block;
        width: 100%;
        height: 100%;
      }
      .knight-3d-tooltip {
        position: absolute;
        top: 12px;
        left: 12px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 12px;
        border-radius: 999px;
        background: rgba(11, 13, 28, 0.88);
        border: 1px solid rgba(250, 204, 21, 0.45);
        color: #fef08a;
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
        background: rgba(9, 10, 24, 0.84);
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
        background: rgba(234, 179, 8, 0.24);
        border-color: rgba(250, 204, 21, 0.55);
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
export class Avalon3dBoardComponent implements AfterViewInit, OnDestroy {
  private readonly loadThreeKit = inject(THREE_KIT_LOADER);
  private readonly createRenderer = inject(THREE_RENDERER_FACTORY);

  readonly view = input.required<AvalonPlayerView>();
  readonly selectedSeats = input<readonly number[]>([]);
  readonly questStates = input<readonly string[]>([]);
  readonly seatClicked = output<number>();
  readonly readyChange = output<boolean>();

  @ViewChild('viewport') private viewportRef?: ElementRef<HTMLElement>;
  @ViewChild('glCanvas') private canvasRef?: ElementRef<HTMLCanvasElement>;

  readonly webglReady = signal<boolean>(false);
  readonly hoveredSeat = signal<number | null>(null);
  readonly hoveredSeatName = signal<string | null>(null);
  readonly camPreset = signal<'sanctum' | 'top'>('sanctum');

  private kit: ThreeKit | null = null;
  private destroyed = false;
  private renderer: ThreeLikeRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private dynamicGroup: Group | null = null;
  private grailGroup: Group | null = null;

  private hitMeshes: Mesh[] = [];
  private knightGroups = new Map<number, Group>();
  private staticGeos: BufferGeometry[] = [];
  private staticMats: Material[] = [];
  private dynamicGeos: BufferGeometry[] = [];
  private dynamicMats: Material[] = [];
  private dynamicTexs: Texture[] = [];

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private burstFrames = 0;
  private lastViewportW = 0;
  private lastViewportH = 0;

  private camYaw = 0;
  private targetYaw = 0;
  private camPitch = 0.72;
  private targetPitch = 0.72;
  private camRadius = 14.8;
  private targetRadius = 14.8;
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
      const sel = this.selectedSeats();
      const qStates = this.questStates();
      if (!this.webglReady() || !this.kit) return;
      this.syncRoundTable(v, sel, qStates);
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

  setPreset(preset: 'sanctum' | 'top'): void {
    this.camPreset.set(preset);
    if (preset === 'sanctum') {
      this.targetYaw = 0;
      this.targetPitch = 0.72;
      this.targetRadius = 14.8;
    } else {
      this.targetYaw = 0;
      this.targetPitch = 1.44;
      this.targetRadius = 14.2;
    }
    this.wake(38);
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
            8.4,
            Math.min(18.5, this.targetRadius - (dist - this.lastPinchDist) * 0.04)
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
      this.targetPitch = Math.max(0.45, Math.min(1.48, this.targetPitch + dy * 0.007));
      this.wake(28);
      return;
    }

    const hitSeat = this.raycastSeat(event);
    if (hitSeat !== this.hoveredSeat()) {
      this.hoveredSeat.set(hitSeat);
      const pl = hitSeat !== null ? this.view().players.find((p) => p.seat === hitSeat) : undefined;
      this.hoveredSeatName.set(pl ? `#${pl.seat + 1} ${pl.name}` : null);
      for (const [seat, grp] of this.knightGroups.entries()) {
        grp.position.y = seat === hitSeat ? 0.3 : 0.16;
      }
      this.wake(16);
    }
  }

  onPointerUp(event: PointerEvent): void {
    this.activePointers.delete(event.pointerId ?? 0);
    if (this.activePointers.size < 2) this.lastPinchDist = null;
    const wasClick = this.pointerDown && !this.dragMoved && this.activePointers.size === 0;
    if (this.activePointers.size === 0) this.pointerDown = false;
    if (wasClick) {
      const hitSeat = this.raycastSeat(event);
      if (hitSeat !== null) {
        this.seatClicked.emit(hitSeat);
      }
    }
  }

  onPointerLeave(): void {
    this.pointerDown = false;
    this.activePointers.clear();
    this.lastPinchDist = null;
    if (this.hoveredSeat() !== null) {
      this.hoveredSeat.set(null);
      this.hoveredSeatName.set(null);
      for (const grp of this.knightGroups.values()) {
        grp.position.y = 0.16;
      }
      this.wake(12);
    }
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.targetRadius = Math.max(8.4, Math.min(15.5, this.targetRadius + (event.deltaY > 0 ? 0.75 : -0.75)));
    this.wake(22);
  }

  private raycastSeat(event: PointerEvent): number | null {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.kit || !this.camera || this.hitMeshes.length === 0) return null;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndc = new this.kit.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new this.kit.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const hits = raycaster.intersectObjects(this.hitMeshes as unknown as Object3D[], false);
    const first = hits.at(0);
    if (!first) return null;
    const seat = (first.object.userData as { seat?: number }).seat;
    return typeof seat === 'number' ? seat : null;
  }

  private trackStaticGeo<T extends BufferGeometry>(g: T): T {
    this.staticGeos.push(g);
    return g;
  }

  private trackStaticMat<T extends Material>(m: T): T {
    this.staticMats.push(m);
    return m;
  }

  private clearDynamic(): void {
    if (this.dynamicGroup) {
      while (this.dynamicGroup.children.length > 0) {
        const ch = this.dynamicGroup.children.at(0);
        if (ch) this.dynamicGroup.remove(ch);
      }
    }
    this.hitMeshes = [];
    this.knightGroups.clear();
    for (const g of this.dynamicGeos) g.dispose();
    for (const m of this.dynamicMats) m.dispose();
    for (const t of this.dynamicTexs) t.dispose();
    this.dynamicGeos = [];
    this.dynamicMats = [];
    this.dynamicTexs = [];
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
    const camera = new kit.PerspectiveCamera(36, 1.35, 0.1, 60);

    const ambient = new kit.AmbientLight(0xf3e8ff, 0.95);
    const torchWarm = new kit.DirectionalLight(0xffe7b8, 1.8);
    torchWarm.position.set(6, 14, 7);
    const arcaneRim = new kit.PointLight(0x818cf8, 2.0, 26);
    arcaneRim.position.set(-7, 6, -6);

    const dynGroup = new kit.Group();
    scene.add(ambient, torchWarm, arcaneRim, dynGroup);

    this.scene = scene;
    this.camera = camera;
    this.dynamicGroup = dynGroup;

    this.buildStaticRoundTable(kit, scene);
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
    this.syncRoundTable(this.view(), this.selectedSeats(), this.questStates());
  }

  private buildStaticRoundTable(kit: ThreeKit, scene: Scene): void {
    // 1. Stone & Carved Oak Round Table
    const stoneFloor = new kit.Mesh(
      this.trackStaticGeo(new kit.CylinderGeometry(5.6, 5.8, 0.36, 48)),
      this.trackStaticMat(new kit.MeshStandardMaterial({ color: 0x131126, roughness: 0.72, metalness: 0.18 }))
    );
    stoneFloor.position.y = -0.34;

    const oakTable = new kit.Mesh(
      this.trackStaticGeo(new kit.CylinderGeometry(3.85, 4.05, 0.32, 48)),
      this.trackStaticMat(new kit.MeshStandardMaterial({ color: 0x2b1b14, roughness: 0.48, metalness: 0.22 }))
    );
    oakTable.position.y = -0.04;

    const velvetInlay = new kit.Mesh(
      this.trackStaticGeo(new kit.CylinderGeometry(3.25, 3.25, 0.06, 48)),
      this.trackStaticMat(new kit.MeshStandardMaterial({ color: 0x241338, roughness: 0.65, metalness: 0.08 }))
    );
    velvetInlay.position.y = 0.13;

    const goldMat = this.trackStaticMat(
      new kit.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.22, metalness: 0.88 })
    );
    const outerGoldRing = new kit.Mesh(
      this.trackStaticGeo(new kit.TorusGeometry(3.62, 0.065, 14, 60)),
      goldMat
    );
    outerGoldRing.rotation.x = Math.PI / 2;
    outerGoldRing.position.y = 0.15;

    // 2. Centerpiece: 3D Holy Grail & Excalibur
    const grailGroup = new kit.Group();
    const gBase = new kit.Mesh(this.trackStaticGeo(new kit.CylinderGeometry(0.32, 0.44, 0.16, 24)), goldMat);
    gBase.position.y = 0.24;
    const gStem = new kit.Mesh(this.trackStaticGeo(new kit.CylinderGeometry(0.11, 0.14, 0.62, 20)), goldMat);
    gStem.position.y = 0.62;
    const gCup = new kit.Mesh(this.trackStaticGeo(new kit.CylinderGeometry(0.5, 0.16, 0.54, 24)), goldMat);
    gCup.position.y = 1.14;
    const gAura = new kit.Mesh(
      this.trackStaticGeo(new kit.TorusGeometry(0.56, 0.04, 10, 32)),
      this.trackStaticMat(
        new kit.MeshStandardMaterial({ color: 0x60a5fa, emissive: 0x3b82f6, emissiveIntensity: 0.8 })
      )
    );
    gAura.rotation.x = Math.PI / 2;
    gAura.position.y = 0.22;
    grailGroup.add(gBase, gStem, gCup, gAura);
    this.grailGroup = grailGroup;

    // Excalibur resting horizontally beside the Grail
    const steelMat = this.trackStaticMat(
      new kit.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.92 })
    );
    const blade = new kit.Mesh(this.trackStaticGeo(new kit.BoxGeometry(2.4, 0.05, 0.16)), steelMat);
    blade.position.set(0, 0.2, 1.05);
    const guard = new kit.Mesh(this.trackStaticGeo(new kit.BoxGeometry(0.14, 0.09, 0.64)), goldMat);
    guard.position.set(-0.85, 0.21, 1.05);
    const hilt = new kit.Mesh(this.trackStaticGeo(new kit.BoxGeometry(0.52, 0.08, 0.1)), goldMat);
    hilt.position.set(-1.16, 0.21, 1.05);

    scene.add(stoneFloor, oakTable, velvetInlay, outerGoldRing, grailGroup, blade, guard, hilt);
  }

  private buildNameplateTexture(kit: ThreeKit, label: string, accentHex: string): Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 72;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = 'rgba(10, 15, 32, 0.92)';
    ctx.fillRect(4, 4, 248, 64);
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, 248, 64);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '800 28px "Inter", "Microsoft YaHei", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.slice(0, 14), 128, 36);

    const tex = new kit.CanvasTexture(canvas);
    tex.colorSpace = kit.SRGBColorSpace;
    this.dynamicTexs.push(tex);
    return tex;
  }

  private syncRoundTable(
    view: AvalonPlayerView,
    selectedSeats: readonly number[],
    questStates: readonly string[]
  ): void {
    const kit = this.kit;
    if (!kit || !this.dynamicGroup) return;

    this.clearDynamic();

    // 1. 5 Live 3D Quest Medallions Arranged Around the Holy Grail
    const medGeo = new kit.CylinderGeometry(0.38, 0.42, 0.14, 24);
    this.dynamicGeos.push(medGeo);

    for (let i = 0; i < 5; i++) {
      const st = questStates.at(i) ?? 'pending';
      const color =
        st === 'success' ? 0x3b82f6 : st === 'fail' ? 0xdc2626 : st === 'current' ? 0xfacc15 : 0x334155;
      const emissive =
        st === 'success' ? 0x2563eb : st === 'fail' ? 0x991b1b : st === 'current' ? 0xd97706 : 0x000000;
      const medMat = new kit.MeshStandardMaterial({
        color,
        emissive,
        emissiveIntensity: st === 'pending' ? 0 : 0.65,
        roughness: 0.28,
        metalness: 0.55,
      });
      this.dynamicMats.push(medMat);
      const ang = -Math.PI * 0.8 + (i / 4) * Math.PI * 0.6;
      const med = new kit.Mesh(medGeo, medMat);
      med.position.set(Math.cos(ang) * 2.05, 0.22, Math.sin(ang) * 2.05);
      this.dynamicGroup.add(med);
    }

    // 2. 5–10 Raycast-Clickable 3D Knight Pedestals Seated Around the Table
    const pedGeo = new kit.CylinderGeometry(0.56, 0.64, 0.22, 24);
    const torsoGeo = new kit.CylinderGeometry(0.24, 0.34, 0.64, 16);
    const headGeo = new kit.SphereGeometry(0.23, 18, 18);
    const crownGeo = new kit.TorusGeometry(0.22, 0.055, 10, 20);
    const haloGeo = new kit.RingGeometry(0.64, 0.78, 28);
    const hitGeo = new kit.CylinderGeometry(0.75, 0.75, 1.5, 16);
    this.dynamicGeos.push(pedGeo, torsoGeo, headGeo, crownGeo, haloGeo, hitGeo);

    const goldCrownMat = new kit.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xd97706,
      emissiveIntensity: 0.6,
      metalness: 0.88,
      roughness: 0.2,
    });
    const proposedHaloMat = new kit.MeshStandardMaterial({
      color: 0xfde047,
      emissive: 0xfacc15,
      emissiveIntensity: 0.9,
      roughness: 0.2,
    });
    const ladyHaloMat = new kit.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x06b6d4,
      emissiveIntensity: 0.85,
      roughness: 0.2,
    });
    const invisibleHitMat = new kit.MeshBasicMaterial({ transparent: true, opacity: 0 });
    this.dynamicMats.push(goldCrownMat, proposedHaloMat, ladyHaloMat, invisibleHitMat);

    const total = Math.max(1, view.players.length);
    const seatRadius = total >= 9 ? 4.15 : 3.9;

    view.players.forEach((pl, idx) => {
      const ang = Math.PI / 2 + (idx / total) * Math.PI * 2;
      const kx = Math.cos(ang) * seatRadius;
      const kz = Math.sin(ang) * seatRadius;

      const isSelected = pl.onProposedTeam || selectedSeats.includes(pl.seat);
      const isMe = pl.seat === view.viewerSeat;

      const armorColor = isMe ? 0x3b82f6 : pl.isBot ? 0x64748b : 0xe2e8f0;
      const armorMat = new kit.MeshStandardMaterial({
        color: armorColor,
        roughness: 0.28,
        metalness: 0.72,
      });
      const pedMat = new kit.MeshStandardMaterial({
        color: isSelected ? 0x854d0e : 0x1e293b,
        emissive: isSelected ? 0xca8a04 : isMe ? 0x1d4ed8 : 0x000000,
        emissiveIntensity: isSelected ? 0.55 : isMe ? 0.35 : 0,
        roughness: 0.36,
        metalness: 0.45,
      });
      this.dynamicMats.push(armorMat, pedMat);

      const grp = new kit.Group();
      grp.position.set(kx, 0.16, kz);

      const ped = new kit.Mesh(pedGeo, pedMat);
      ped.position.y = 0.08;
      const torso = new kit.Mesh(torsoGeo, armorMat);
      torso.position.y = 0.5;
      const head = new kit.Mesh(headGeo, armorMat);
      head.position.y = 1.02;
      grp.add(ped, torso, head);

      if (pl.isLeader) {
        const crown = new kit.Mesh(crownGeo, goldCrownMat);
        crown.rotation.x = Math.PI / 2;
        crown.position.y = 1.38;
        grp.add(crown);
      }

      if (isSelected) {
        const halo = new kit.Mesh(haloGeo, proposedHaloMat);
        halo.rotation.x = -Math.PI / 2;
        halo.position.y = 0.02;
        grp.add(halo);
      } else if (pl.hasLadyToken) {
        const ladyRing = new kit.Mesh(haloGeo, ladyHaloMat);
        ladyRing.rotation.x = -Math.PI / 2;
        ladyRing.position.y = 0.02;
        grp.add(ladyRing);
      }

      // Floating Nameplate Sprite
      const badgePrefix = pl.isLeader ? '👑 ' : isSelected ? '⚔️ ' : '';
      const accent = isSelected ? '#facc15' : isMe ? '#60a5fa' : '#94a3b8';
      const labelTex = this.buildNameplateTexture(kit, `${badgePrefix}${pl.name}`, accent);
      if (labelTex) {
        const spriteMat = new kit.SpriteMaterial({ map: labelTex, transparent: true });
        this.dynamicMats.push(spriteMat);
        const sprite = new kit.Sprite(spriteMat);
        sprite.scale.set(1.55, 0.44, 1);
        sprite.position.set(0, 1.72, 0);
        grp.add(sprite);
      }

      // Raycast hit cylinder
      const hitMesh = new kit.Mesh(hitGeo, invisibleHitMat);
      hitMesh.position.y = 0.72;
      hitMesh.userData = { seat: pl.seat };
      this.hitMeshes.push(hitMesh);
      grp.add(hitMesh);

      this.knightGroups.set(pl.seat, grp);
      this.dynamicGroup?.add(grp);
    });

    this.wake(28);
  }

  private syncViewport(): void {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.renderer || !this.camera) return;
    const w = Math.max(260, Math.round(vp.clientWidth || 560));
    const h = Math.max(260, Math.round(vp.clientHeight || 440));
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
    if (this.grailGroup) {
      this.grailGroup.rotation.y += 0.015;
    }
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
    const aspect = this.camera.aspect || 1.2;
    const radiusScale = aspect < 1.2 ? Math.min(1.42, 1.2 / Math.max(0.75, aspect)) : 1;
    const effRadius = this.camRadius * radiusScale;
    const horiz = Math.cos(this.camPitch) * effRadius;
    const camY = Math.sin(this.camPitch) * effRadius;
    this.camera.position.set(Math.sin(this.camYaw) * horiz, camY, Math.cos(this.camYaw) * horiz);
    this.camera.lookAt(0, 0.35, 0);
    this.renderer.render(this.scene, this.camera);
  }
}
