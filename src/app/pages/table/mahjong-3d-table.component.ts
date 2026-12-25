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
import { PlayerPublicState } from '../../core/models/mahjong.model';
import { tileSpec } from '../../core/utils/tiles.util';
import type {
  BufferGeometry,
  Group,
  Material,
  Mesh,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Texture,
} from '../../shared/three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeKit,
  ThreeLikeRenderer,
} from '../../shared/three/three-renderer.token';

export type MahjongSeatDir = 'bottom' | 'right' | 'top' | 'left';

export interface Mahjong3dSeatData {
  readonly dir: MahjongSeatDir;
  readonly handCount: number;
  readonly revealedHand?: readonly string[];
  readonly discards: readonly string[];
  readonly meldTiles: readonly (readonly string[])[];
  readonly bonus: readonly string[];
}

const COMPASS_ANGLE_MAP: ReadonlyMap<MahjongSeatDir, number> = new Map([
  ['bottom', 0],
  ['right', Math.PI / 2],
  ['top', Math.PI],
  ['left', -Math.PI / 2],
]);

@Component({
  selector: 'app-mahjong-3d-table',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div
      #viewport
      class="mj-3d-viewport"
      [class.is-ready]="webglReady()"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)"
      (pointercancel)="onPointerUp()"
      (pointerleave)="onPointerUp()"
      (wheel)="onWheel($event)"
    >
      <canvas #glCanvas class="mj-3d-canvas"></canvas>

      <div class="cam-preset-bar" (pointerdown)="$event.stopPropagation()">
        <button type="button" class="cam-pill" [class.active]="camPreset() === 'seat'" (click)="setPreset('seat')">
          3D Table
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
      .mj-3d-viewport {
        position: relative;
        width: 100%;
        height: 100%;
        min-height: 200px;
        border-radius: 16px;
        overflow: hidden;
        background: radial-gradient(circle at 50% 45%, #0f4c38 0%, #051c14 88%);
        border: 1px solid rgba(212, 163, 115, 0.36);
        cursor: grab;
        touch-action: none;
      }
      .mj-3d-viewport:active {
        cursor: grabbing;
      }
      .mj-3d-canvas {
        display: block;
        width: 100%;
        height: 100%;
      }
      .cam-preset-bar {
        position: absolute;
        top: 10px;
        right: 10px;
        display: inline-flex;
        gap: 4px;
        padding: 3px;
        border-radius: 999px;
        background: rgba(5, 16, 12, 0.82);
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
        border-color: rgba(250, 204, 21, 0.52);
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
export class Mahjong3dTableComponent implements AfterViewInit, OnDestroy {
  private readonly loadThreeKit = inject(THREE_KIT_LOADER);
  private readonly createRenderer = inject(THREE_RENDERER_FACTORY);

  readonly activeDir = input<MahjongSeatDir>('bottom');
  readonly roundWindGlyph = input<string>('東');
  readonly wallCount = input<number>(72);
  readonly isThreePlayer = input<boolean>(false);
  readonly topPlayer = input<PlayerPublicState | null>(null);
  readonly leftPlayer = input<PlayerPublicState | null>(null);
  readonly rightPlayer = input<PlayerPublicState | null>(null);
  readonly selfPlayer = input<PlayerPublicState | null>(null);
  readonly discardPool = input<readonly string[]>([]);
  readonly lastDiscardId = input<string | null>(null);
  readonly readyChange = output<boolean>();

  @ViewChild('viewport') private viewportRef?: ElementRef<HTMLElement>;
  @ViewChild('glCanvas') private canvasRef?: ElementRef<HTMLCanvasElement>;

  readonly webglReady = signal<boolean>(false);
  readonly camPreset = signal<'seat' | 'top'>('seat');

  private kit: ThreeKit | null = null;
  private destroyed = false;
  private renderer: ThreeLikeRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private dynamicTilesGroup: Group | null = null;
  private compassRing: Group | null = null;
  private windBadgeMat: MeshStandardMaterial | null = null;

  private tileGeo: BufferGeometry | null = null;
  private ivorySideMat: Material | null = null;
  private emeraldBackMat: Material | null = null;
  private goldHighlightMat: Material | null = null;
  private faceMatCache = new Map<string, Material>();

  private geometries: BufferGeometry[] = [];
  private materials: Material[] = [];
  private textures: Texture[] = [];
  private lastWindKey = '';

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private burstFrames = 0;
  private lastViewportW = 0;
  private lastViewportH = 0;

  private camYaw = 0;
  private targetYaw = 0;
  private camPitch = 0.88;
  private targetPitch = 0.88;
  private camRadius = 13.6;
  private targetRadius = 13.6;
  private pointerDown = false;
  private lastX = 0;
  private lastY = 0;
  private readonly activePointers = new Map<number, { x: number; y: number }>();
  private lastPinchDist: number | null = null;

  constructor() {
    effect(() => {
      const dir = this.activeDir();
      const wind = this.roundWindGlyph();
      const wall = this.wallCount();
      const is3p = this.isThreePlayer();
      const topP = this.topPlayer();
      const leftP = this.leftPlayer();
      const rightP = this.rightPlayer();
      const selfP = this.selfPlayer();
      const pool = this.discardPool();
      const lastId = this.lastDiscardId();

      if (!this.webglReady() || !this.kit) return;
      this.syncTableState(dir, wind, wall, is3p, topP, leftP, rightP, selfP, pool, lastId);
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
    this.clearDynamicTiles();
    for (const g of this.geometries) g.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.dispose();
    this.faceMatCache.clear();
    this.renderer?.dispose();
    this.renderer = null;
  }

  setPreset(preset: 'seat' | 'top'): void {
    this.camPreset.set(preset);
    if (preset === 'seat') {
      this.targetYaw = 0;
      this.targetPitch = 0.88;
      this.targetRadius = 13.6;
    } else {
      this.targetYaw = 0;
      this.targetPitch = 1.44;
      this.targetRadius = 13.2;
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
      return;
    }
    this.pointerDown = true;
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
            8.2,
            Math.min(16.5, this.targetRadius - (dist - this.lastPinchDist) * 0.04)
          );
          this.wake(24);
        }
        this.lastPinchDist = dist;
      }
      return;
    }
    if (!this.pointerDown) return;
    const dx = event.clientX - this.lastX;
    const dy = event.clientY - this.lastY;
    this.lastX = event.clientX;
    this.lastY = event.clientY;
    this.targetYaw = Math.max(-0.9, Math.min(0.9, this.targetYaw - dx * 0.008));
    this.targetPitch = Math.max(0.54, Math.min(1.46, this.targetPitch + dy * 0.007));
    this.wake(28);
  }

  onPointerUp(event?: PointerEvent): void {
    if (event) {
      this.activePointers.delete(event.pointerId ?? 0);
    } else {
      this.activePointers.clear();
    }
    if (this.activePointers.size < 2) {
      this.lastPinchDist = null;
    }
    if (this.activePointers.size === 0) {
      this.pointerDown = false;
    }
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.targetRadius = Math.max(8.2, Math.min(14.8, this.targetRadius + (event.deltaY > 0 ? 0.7 : -0.7)));
    this.wake(20);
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
    const camera = new kit.PerspectiveCamera(36, 1.5, 0.1, 60);

    const ambient = new kit.AmbientLight(0xfffdf5, 1.05);
    const keyLight = new kit.DirectionalLight(0xfff8eb, 1.65);
    keyLight.position.set(4, 14, 7);
    const jadeRim = new kit.PointLight(0x34d399, 1.4, 24);
    jadeRim.position.set(-7, 6, -6);

    const dynamicGroup = new kit.Group();
    scene.add(ambient, keyLight, jadeRim, dynamicGroup);

    this.scene = scene;
    this.camera = camera;
    this.dynamicTilesGroup = dynamicGroup;

    // Reusable 3D tile geometry (width 0.44, thickness 0.24, height 0.62 when lying flat)
    this.tileGeo = this.trackGeo(new kit.BoxGeometry(0.44, 0.24, 0.6));
    this.ivorySideMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xf6eedb, roughness: 0.24, metalness: 0.04 })
    );
    this.emeraldBackMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0x059669, roughness: 0.28, metalness: 0.14 })
    );
    this.goldHighlightMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0xfacc15,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.68,
        roughness: 0.22,
      })
    );

    this.buildStaticTable(kit, scene);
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
    this.syncTableState(
      this.activeDir(),
      this.roundWindGlyph(),
      this.wallCount(),
      this.isThreePlayer(),
      this.topPlayer(),
      this.leftPlayer(),
      this.rightPlayer(),
      this.selfPlayer(),
      this.discardPool(),
      this.lastDiscardId()
    );
  }

  private buildStaticTable(kit: ThreeKit, scene: Scene): void {
    // 1. Emerald Jade Felt Surface
    const felt = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(10.8, 0.24, 10.8)),
      this.trackMat(new kit.MeshStandardMaterial({ color: 0x0b5d42, roughness: 0.72, metalness: 0.04 }))
    );
    felt.position.y = -0.12;

    // 2. Rosewood Outer Frame Rails + Gilded Brass Inner Trim
    const woodMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0x3b1d11, roughness: 0.42, metalness: 0.18 })
    );
    const brassMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.28, metalness: 0.76 })
    );

    const railConfigs: readonly [number, number, number, number][] = [
      [0, -5.65, 11.8, 0.56],
      [0, 5.65, 11.8, 0.56],
      [-5.65, 0, 0.56, 11.2],
      [5.65, 0, 0.56, 11.2],
    ];
    for (const [rx, rz, rw, rd] of railConfigs) {
      const rail = new kit.Mesh(this.trackGeo(new kit.BoxGeometry(rw, 0.54, rd)), woodMat);
      rail.position.set(rx, 0.12, rz);
      scene.add(rail);
    }

    const trimConfigs: readonly [number, number, number, number][] = [
      [0, -5.36, 10.76, 0.08],
      [0, 5.36, 10.76, 0.08],
      [-5.36, 0, 0.08, 10.76],
      [5.36, 0, 0.08, 10.76],
    ];
    for (const [tx, tz, tw, td] of trimConfigs) {
      const trim = new kit.Mesh(this.trackGeo(new kit.BoxGeometry(tw, 0.08, td)), brassMat);
      trim.position.set(tx, 0.02, tz);
      scene.add(trim);
    }

    // 3. Center Electronic Turntable Console
    const consoleBase = new kit.Mesh(
      this.trackGeo(new kit.CylinderGeometry(1.12, 1.24, 0.22, 8)),
      this.trackMat(new kit.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.32, metalness: 0.55 }))
    );
    consoleBase.position.y = 0.09;
    consoleBase.rotation.y = Math.PI / 8;

    const consoleRim = new kit.Mesh(
      this.trackGeo(new kit.TorusGeometry(1.06, 0.045, 12, 32)),
      brassMat
    );
    consoleRim.rotation.x = Math.PI / 2;
    consoleRim.position.y = 0.2;

    const windBadgeMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.15 })
    );
    this.windBadgeMat = windBadgeMat;
    const windDisk = new kit.Mesh(
      this.trackGeo(new kit.CylinderGeometry(0.76, 0.76, 0.06, 28)),
      windBadgeMat
    );
    windDisk.position.y = 0.22;

    // Rotating Active Turn Pointer Ring
    const compassRing = new kit.Group();
    const pointerLed = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(0.74, 0.08, 0.16)),
      this.trackMat(
        new kit.MeshStandardMaterial({
          color: 0xfacc15,
          emissive: 0xfacc15,
          emissiveIntensity: 0.9,
          roughness: 0.18,
        })
      )
    );
    pointerLed.position.set(0, 0.24, 0.96);
    compassRing.add(pointerLed);
    this.compassRing = compassRing;

    scene.add(felt, consoleBase, consoleRim, windDisk, compassRing);
  }

  private clearDynamicTiles(): void {
    if (!this.dynamicTilesGroup) return;
    while (this.dynamicTilesGroup.children.length > 0) {
      const ch = this.dynamicTilesGroup.children.at(0);
      if (ch) this.dynamicTilesGroup.remove(ch);
    }
  }

  private getTileFaceMaterial(kit: ThreeKit, tileCode: string): Material {
    const clean = tileCode.split('#').at(0) ?? tileCode;
    const cached = this.faceMatCache.get(clean);
    if (cached) return cached;

    if (typeof document === 'undefined') {
      return this.ivorySideMat ?? this.trackMat(new kit.MeshStandardMaterial({ color: 0xfefce8 }));
    }

    const spec = tileSpec(clean);
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 176;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createLinearGradient(0, 0, 0, 176);
      grad.addColorStop(0, '#fffef7');
      grad.addColorStop(1, '#ede4cb');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 176);
      ctx.strokeStyle = '#cbb997';
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, 122, 170);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      if (spec.kind === 'suit') {
        const suitColor = spec.suit === 'm' ? '#b91c1c' : spec.suit === 's' ? '#15803d' : '#1d4ed8';
        ctx.fillStyle = suitColor;
        ctx.font = '900 58px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
        ctx.fillText(spec.top ?? `${spec.num ?? ''}`, 64, 62);
        ctx.font = '900 44px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
        ctx.fillText(spec.bottom ?? '', 64, 124);
      } else if (spec.kind === 'joker') {
        ctx.fillStyle = '#b45309';
        ctx.font = '900 66px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
        ctx.fillText('飛', 64, 72);
        ctx.fillStyle = '#0f766e';
        ctx.font = '800 26px "Microsoft YaHei", sans-serif';
        ctx.fillText('FLY', 64, 134);
      } else if (spec.kind === 'honor') {
        const color =
          spec.color === 'red' ? '#dc2626' : spec.color === 'green' ? '#15803d' : '#1e3a8a';
        if (spec.color === 'white') {
          ctx.strokeStyle = '#1d4ed8';
          ctx.lineWidth = 8;
          ctx.strokeRect(22, 26, 84, 124);
        } else {
          ctx.fillStyle = color;
          ctx.font = '900 76px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
          ctx.fillText(spec.glyph ?? spec.name.slice(0, 1), 64, 90);
        }
      } else {
        ctx.fillStyle = '#9333ea';
        ctx.font = '900 48px "Microsoft YaHei", sans-serif';
        ctx.fillText(spec.glyph ?? spec.name.slice(0, 2), 64, 88);
      }
    }

    const tex = this.trackTex(new kit.CanvasTexture(canvas));
    tex.colorSpace = kit.SRGBColorSpace;
    const mat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xffffff, map: tex, roughness: 0.22, metalness: 0.04 })
    );
    this.faceMatCache.set(clean, mat);
    return mat;
  }

  private createTileMesh(kit: ThreeKit, code: string, faceUp: boolean): Mesh {
    const side = this.ivorySideMat!;
    const back = this.emeraldBackMat!;
    const face = code === 'back' ? back : this.getTileFaceMaterial(kit, code);
    const topMat = faceUp ? face : back;
    const bottomMat = faceUp ? back : face;
    return new kit.Mesh(this.tileGeo!, [side, side, topMat, bottomMat, side, side]);
  }

  private updateWindCenterTexture(kit: ThreeKit, wind: string, wall: number): void {
    const key = `${wind}|${wall}`;
    if (key === this.lastWindKey || !this.windBadgeMat || typeof document === 'undefined') return;
    this.lastWindKey = key;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const grad = ctx.createRadialGradient(128, 128, 18, 128, 128, 128);
    grad.addColorStop(0, '#1e293b');
    grad.addColorStop(1, '#020617');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = '#d4a373';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(128, 128, 118, 0, Math.PI * 2);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fef08a';
    ctx.font = '900 102px "STKaiti", "KaiTi", "Microsoft YaHei", serif';
    ctx.fillText(wind, 128, 102);

    ctx.fillStyle = '#34d399';
    ctx.font = '900 42px "Inter", sans-serif';
    ctx.fillText(`${wall}`, 128, 190);

    const tex = this.trackTex(new kit.CanvasTexture(canvas));
    tex.colorSpace = kit.SRGBColorSpace;
    this.windBadgeMat.map = tex;
    this.windBadgeMat.needsUpdate = true;
  }

  private syncTableState(
    activeDir: MahjongSeatDir,
    wind: string,
    wall: number,
    is3p: boolean,
    topP: PlayerPublicState | null,
    leftP: PlayerPublicState | null,
    rightP: PlayerPublicState | null,
    selfP: PlayerPublicState | null,
    pool: readonly string[],
    lastDiscardId: string | null
  ): void {
    const kit = this.kit;
    if (!kit || !this.dynamicTilesGroup) return;

    this.clearDynamicTiles();
    this.updateWindCenterTexture(kit, wind, wall);

    if (this.compassRing) {
      this.compassRing.rotation.y = COMPASS_ANGLE_MAP.get(activeDir) ?? 0;
    }

    // 1. Standing 3D Opponent Hand Walls & Exposed Melds
    if (!is3p && topP) {
      this.buildOpponentRack(kit, topP, 0, -4.45, Math.PI);
    }
    if (leftP) {
      this.buildOpponentRack(kit, leftP, -4.45, 0, -Math.PI / 2);
    }
    if (rightP) {
      this.buildOpponentRack(kit, rightP, 4.45, 0, Math.PI / 2);
    }
    if (selfP && (selfP.melds.length > 0 || selfP.bonus.length > 0)) {
      this.buildSelfExposed(kit, selfP);
    }

    // 2. Face-Up 3D Discard River Tiles Arranged in Clean 3D Grid Around Center Console
    const cols = 10;
    const tileStepX = 0.5;
    const tileStepZ = 0.68;
    pool.forEach((tileId, idx) => {
      const row = Math.floor(idx / cols);
      const col = idx % cols;
      const x = (col - (cols - 1) / 2) * tileStepX;
      // Place rows split cleanly below & above the center console so nothing overlaps the compass
      const z = row < 2 ? 1.75 + row * tileStepZ : -1.75 - (row - 2) * tileStepZ;
      const mesh = this.createTileMesh(kit, tileId, true);
      mesh.position.set(x, 0.12, z);
      this.dynamicTilesGroup?.add(mesh);

      if (lastDiscardId && tileId === lastDiscardId && idx === pool.length - 1) {
        const ring = new kit.Mesh(
          this.trackGeo(new kit.BoxGeometry(0.54, 0.05, 0.7)),
          this.goldHighlightMat!
        );
        ring.position.set(x, 0.03, z);
        this.dynamicTilesGroup?.add(ring);
      }
    });

    this.wake(24);
  }

  private buildOpponentRack(
    kit: ThreeKit,
    player: PlayerPublicState,
    x: number,
    z: number,
    rotY: number
  ): void {
    const rackGroup = new kit.Group();
    rackGroup.position.set(x, 0, z);
    rackGroup.rotation.y = rotY;

    const revealed = player.hand;
    const count = revealed ? revealed.length : Math.min(16, player.handCount);
    const step = 0.46;
    for (let i = 0; i < count; i++) {
      const code = revealed ? (revealed.at(i) ?? 'back') : 'back';
      const tile = this.createTileMesh(kit, code, Boolean(revealed));
      const offset = (i - (count - 1) / 2) * step;
      if (revealed) {
        tile.position.set(offset, 0.12, 0);
      } else {
        tile.position.set(offset, 0.3, 0);
        tile.rotation.x = Math.PI / 2;
      }
      rackGroup.add(tile);
    }

    // Exposed melds & bonus lying flat in front of opponent
    const exposedCodes: string[] = [];
    for (const m of player.melds) {
      for (const c of m.tileIds ?? m.codes) exposedCodes.push(c);
    }
    for (const b of player.bonus) exposedCodes.push(b);

    exposedCodes.slice(0, 14).forEach((code, idx) => {
      const tile = this.createTileMesh(kit, code, true);
      tile.scale.set(0.86, 0.86, 0.86);
      tile.position.set((idx - Math.min(exposedCodes.length, 14) / 2) * 0.41, 0.11, -0.78);
      rackGroup.add(tile);
    });

    this.dynamicTilesGroup?.add(rackGroup);
  }

  private buildSelfExposed(kit: ThreeKit, selfP: PlayerPublicState): void {
    const codes: string[] = [];
    for (const m of selfP.melds) {
      for (const c of m.tileIds ?? m.codes) codes.push(c);
    }
    for (const b of selfP.bonus) codes.push(b);

    codes.slice(0, 14).forEach((code, idx) => {
      const tile = this.createTileMesh(kit, code, true);
      tile.scale.set(0.88, 0.88, 0.88);
      tile.position.set(3.8 - idx * 0.42, 0.11, 4.35);
      this.dynamicTilesGroup?.add(tile);
    });
  }

  private syncViewport(): void {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.renderer || !this.camera) return;
    const w = Math.max(260, Math.round(vp.clientWidth || 640));
    const h = Math.max(190, Math.round(vp.clientHeight || 380));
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
    this.camYaw += (this.targetYaw - this.camYaw) * 0.16;
    this.camPitch += (this.targetPitch - this.camPitch) * 0.16;
    this.camRadius += (this.targetRadius - this.camRadius) * 0.16;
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
    const aspect = this.camera.aspect || 1.4;
    const radiusScale = aspect < 1.35 ? Math.min(1.45, 1.35 / Math.max(0.75, aspect)) : 1;
    const effRadius = this.camRadius * radiusScale;
    const horiz = Math.cos(this.camPitch) * effRadius;
    const camY = Math.sin(this.camPitch) * effRadius;
    this.camera.position.set(Math.sin(this.camYaw) * horiz, camY, Math.cos(this.camYaw) * horiz);
    this.camera.lookAt(0, 0, 0.35);
    this.renderer.render(this.scene, this.camera);
  }
}
