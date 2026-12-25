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
} from '../../../../shared/three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeKit,
  ThreeLikeRenderer,
} from '../../../../shared/three/three-renderer.token';
import {
  PANDEMIC_CITIES,
  PandemicCityNode,
} from '../../data/pandemic-cities.data';
import { ROLE_SPEC_MAP } from '../../data/pandemic-roles-events.data';
import {
  DiseaseColor,
  PandemicPlayerState,
  PandemicPlayerView,
} from '../../models/pandemic.model';

const DISEASE_HEX_MAP: ReadonlyMap<DiseaseColor, number> = new Map([
  ['blue', 0x38bdf8],
  ['yellow', 0xfacc15],
  ['black', 0x94a3b8],
  ['red', 0xf87171],
]);

const CONTINENT_POLYGONS: readonly (readonly (readonly [number, number])[])[] = [
  // North America
  [[42, 135], [78, 102], [145, 96], [215, 104], [288, 92], [332, 118], [308, 164], [274, 188], [252, 226], [218, 242], [186, 278], [156, 286], [132, 252], [96, 226], [68, 188], [48, 162]],
  // South America
  [[188, 302], [234, 294], [282, 318], [326, 356], [322, 404], [292, 456], [254, 498], [226, 504], [212, 464], [198, 408], [178, 354]],
  // Europe
  [[402, 172], [396, 142], [428, 112], [476, 96], [538, 98], [592, 114], [598, 168], [568, 202], [528, 224], [482, 222], [438, 214], [412, 198]],
  // Africa
  [[418, 246], [474, 238], [536, 246], [584, 268], [606, 318], [588, 378], [556, 442], [518, 486], [482, 478], [462, 426], [444, 366], [408, 318], [406, 276]],
  // Asia
  [[602, 116], [678, 98], [776, 96], [874, 106], [946, 128], [956, 178], [926, 232], [892, 288], [844, 342], [782, 356], [732, 332], [692, 348], [652, 296], [612, 254], [598, 196]],
  // Australia / Oceania
  [[796, 416], [854, 398], [918, 404], [956, 436], [948, 486], [898, 506], [832, 498], [792, 462]],
];

function mapToWorld(svgX: number, svgY: number): { x: number; z: number } {
  return {
    x: (svgX / 1000 - 0.5) * 15.2,
    z: (svgY / 520 - 0.5) * 8.1,
  };
}

@Component({
  selector: 'app-pandemic-3d-board',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div
      #viewport
      class="pan-3d-viewport"
      [class.is-ready]="webglReady()"
      (pointerdown)="onPointerDown($event)"
      (pointermove)="onPointerMove($event)"
      (pointerup)="onPointerUp($event)"
      (pointercancel)="onPointerLeave()"
      (pointerleave)="onPointerLeave()"
      (wheel)="onWheel($event)"
    >
      <canvas #glCanvas class="pan-3d-canvas"></canvas>

      @if (hoveredCity(); as city) {
        <div class="city-3d-tooltip">
          <span class="city-dot" [ngClass]="'dot-' + city.color"></span>
          <strong>{{ city.name }}</strong>
          <span class="city-cubes-tag">{{ hoveredCubeSummary() }}</span>
        </div>
      }

      <div class="cam-preset-bar" (pointerdown)="$event.stopPropagation()">
        <button type="button" class="cam-pill" [class.active]="camPreset() === 'warroom'" (click)="setPreset('warroom')">
          3D War-Room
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
      .pan-3d-viewport {
        position: relative;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: radial-gradient(circle at 50% 42%, #091d36 0%, #030812 88%);
        cursor: grab;
        touch-action: none;
      }
      .pan-3d-viewport:active {
        cursor: grabbing;
      }
      .pan-3d-canvas {
        display: block;
        width: 100%;
        height: 100%;
      }
      .city-3d-tooltip {
        position: absolute;
        top: 12px;
        left: 12px;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        padding: 5px 12px;
        border-radius: 999px;
        background: rgba(5, 13, 25, 0.9);
        border: 1px solid rgba(56, 189, 248, 0.45);
        color: #f8fafc;
        font-size: 12px;
        pointer-events: none;
        z-index: 4;
      }
      .city-dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
      }
      .dot-blue { background: #38bdf8; }
      .dot-yellow { background: #facc15; }
      .dot-black { background: #94a3b8; }
      .dot-red { background: #f87171; }
      .city-cubes-tag {
        color: #7dd3fc;
        font-weight: 800;
      }
      .cam-preset-bar {
        position: absolute;
        top: 10px;
        right: 10px;
        display: inline-flex;
        gap: 4px;
        padding: 3px;
        border-radius: 999px;
        background: rgba(5, 14, 28, 0.85);
        border: 1px solid rgba(56, 189, 248, 0.28);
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
        background: rgba(14, 165, 233, 0.25);
        border-color: rgba(56, 189, 248, 0.55);
        color: #7dd3fc;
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
export class Pandemic3dBoardComponent implements AfterViewInit, OnDestroy {
  private readonly loadThreeKit = inject(THREE_KIT_LOADER);
  private readonly createRenderer = inject(THREE_RENDERER_FACTORY);

  readonly view = input.required<PandemicPlayerView>();
  readonly selectedCityId = input<string | null>(null);
  readonly selectedRegion = input<'all' | DiseaseColor>('all');
  readonly cityClicked = output<string>();
  readonly readyChange = output<boolean>();

  @ViewChild('viewport') private viewportRef?: ElementRef<HTMLElement>;
  @ViewChild('glCanvas') private canvasRef?: ElementRef<HTMLCanvasElement>;

  readonly webglReady = signal<boolean>(false);
  readonly hoveredCity = signal<PandemicCityNode | null>(null);
  readonly hoveredCubeSummary = signal<string>('');
  readonly camPreset = signal<'warroom' | 'top'>('warroom');

  private kit: ThreeKit | null = null;
  private destroyed = false;
  private renderer: ThreeLikeRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private dynamicGroup: Group | null = null;

  private cityHitMeshes: Mesh[] = [];
  private staticGeos: BufferGeometry[] = [];
  private staticMats: Material[] = [];
  private dynamicGeos: BufferGeometry[] = [];
  private dynamicMats: Material[] = [];

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private burstFrames = 0;
  private lastViewportW = 0;
  private lastViewportH = 0;

  private camYaw = 0;
  private targetYaw = 0;
  private camPitch = 0.88;
  private targetPitch = 0.88;
  private camRadius = 15.2;
  private targetRadius = 15.2;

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
      const selCity = this.selectedCityId();
      const reg = this.selectedRegion();
      if (!this.webglReady() || !this.kit) return;
      this.syncWarRoom(v, selCity, reg);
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

  setPreset(preset: 'warroom' | 'top'): void {
    this.camPreset.set(preset);
    if (preset === 'warroom') {
      this.targetYaw = 0;
      this.targetPitch = 0.88;
      this.targetRadius = 15.2;
    } else {
      this.targetYaw = 0;
      this.targetPitch = 1.48;
      this.targetRadius = 14.5;
    }
    this.wake(36);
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
            Math.min(22.5, this.targetRadius - (dist - this.lastPinchDist) * 0.045)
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
      this.targetYaw = Math.max(-0.85, Math.min(0.85, this.targetYaw - dx * 0.007));
      this.targetPitch = Math.max(0.48, Math.min(1.5, this.targetPitch + dy * 0.0065));
      this.wake(24);
      return;
    }

    const hitId = this.raycastCity(event);
    const cur = this.hoveredCity();
    if ((hitId ?? null) !== (cur?.id ?? null)) {
      const found = hitId ? (PANDEMIC_CITIES.find((c) => c.id === hitId) ?? null) : null;
      this.hoveredCity.set(found);
      if (found) {
        const cubesEntry = this.view().cityCubes.get(found.id);
        const total =
          (cubesEntry?.blue ?? 0) +
          (cubesEntry?.yellow ?? 0) +
          (cubesEntry?.black ?? 0) +
          (cubesEntry?.red ?? 0);
        this.hoveredCubeSummary.set(total > 0 ? `☣️ ${total} cubes` : 'Clear');
      } else {
        this.hoveredCubeSummary.set('');
      }
    }
  }

  onPointerUp(event: PointerEvent): void {
    this.activePointers.delete(event.pointerId ?? 0);
    if (this.activePointers.size < 2) this.lastPinchDist = null;
    const wasClick = this.pointerDown && !this.dragMoved && this.activePointers.size === 0;
    if (this.activePointers.size === 0) this.pointerDown = false;
    if (wasClick) {
      const hitId = this.raycastCity(event);
      if (hitId) {
        this.cityClicked.emit(hitId);
      }
    }
  }

  onPointerLeave(): void {
    this.pointerDown = false;
    this.activePointers.clear();
    this.lastPinchDist = null;
    this.hoveredCity.set(null);
    this.hoveredCubeSummary.set('');
  }

  onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.targetRadius = Math.max(8.5, Math.min(20.5, this.targetRadius + (event.deltaY > 0 ? 1.0 : -1.0)));
    this.wake(22);
  }

  private raycastCity(event: PointerEvent): string | null {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.kit || !this.camera || this.cityHitMeshes.length === 0) return null;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    const ndc = new this.kit.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    const raycaster = new this.kit.Raycaster();
    raycaster.setFromCamera(ndc, this.camera);
    const hits = raycaster.intersectObjects(this.cityHitMeshes as unknown as Object3D[], false);
    const first = hits.at(0);
    if (!first) return null;
    const id = (first.object.userData as { cityId?: string }).cityId;
    return typeof id === 'string' ? id : null;
  }

  private trackStaticGeo<T extends BufferGeometry>(g: T): T {
    this.staticGeos.push(g);
    return g;
  }

  private trackStaticMat<T extends Material>(m: T): T {
    this.staticMats.push(m);
    return m;
  }

  private parseHex(css: string, fallback: number): number {
    const clean = css.trim().replace(/^#/, '');
    return /^[0-9a-fA-F]{6}$/.test(clean) ? Number.parseInt(clean, 16) : fallback;
  }

  private clearDynamic(): void {
    if (this.dynamicGroup) {
      while (this.dynamicGroup.children.length > 0) {
        const ch = this.dynamicGroup.children.at(0);
        if (ch) this.dynamicGroup.remove(ch);
      }
    }
    this.cityHitMeshes = [];
    for (const g of this.dynamicGeos) g.dispose();
    for (const m of this.dynamicMats) m.dispose();
    this.dynamicGeos = [];
    this.dynamicMats = [];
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
    const camera = new kit.PerspectiveCamera(36, 1.85, 0.1, 70);

    const ambient = new kit.AmbientLight(0xdbeafe, 0.95);
    const keyLight = new kit.DirectionalLight(0xe0f2fe, 1.7);
    keyLight.position.set(4, 15, 7);
    const cyanGlow = new kit.PointLight(0x38bdf8, 1.8, 32);
    cyanGlow.position.set(-8, 7, -6);

    const dynGroup = new kit.Group();
    scene.add(ambient, keyLight, cyanGlow, dynGroup);

    this.scene = scene;
    this.camera = camera;
    this.dynamicGroup = dynGroup;

    this.buildStaticMapTable(kit, scene);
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
    this.syncWarRoom(this.view(), this.selectedCityId(), this.selectedRegion());
  }

  private buildStaticMapTable(kit: ThreeKit, scene: Scene): void {
    // 1. Dark Bio-Defense Ocean Slab & Illuminated Cyan Bezel
    const oceanSlab = new kit.Mesh(
      this.trackStaticGeo(new kit.BoxGeometry(16.2, 0.34, 9.1)),
      this.trackStaticMat(new kit.MeshStandardMaterial({ color: 0x051326, roughness: 0.62, metalness: 0.25 }))
    );
    oceanSlab.position.y = -0.17;

    const frameBezel = new kit.Mesh(
      this.trackStaticGeo(new kit.BoxGeometry(16.5, 0.24, 9.4)),
      this.trackStaticMat(
        new kit.MeshStandardMaterial({
          color: 0x0c4a6e,
          emissive: 0x0284c7,
          emissiveIntensity: 0.28,
          roughness: 0.3,
          metalness: 0.72,
        })
      )
    );
    frameBezel.position.y = -0.22;

    scene.add(frameBezel, oceanSlab);

    // 2. 6 Extruded 3D Continents Rising Off the Ocean
    const landMat = this.trackStaticMat(
      new kit.MeshStandardMaterial({
        color: 0x102a49,
        emissive: 0x0c4a6e,
        emissiveIntensity: 0.16,
        roughness: 0.52,
        metalness: 0.22,
      })
    );

    for (const poly of CONTINENT_POLYGONS) {
      const shape = new kit.Shape();
      poly.forEach((pt, idx) => {
        const w = mapToWorld(pt.at(0) ?? 0, pt.at(1) ?? 0);
        if (idx === 0) shape.moveTo(w.x, -w.z);
        else shape.lineTo(w.x, -w.z);
      });
      shape.closePath();

      const landGeo = this.trackStaticGeo(
        new kit.ExtrudeGeometry(shape, { depth: 0.16, bevelEnabled: false })
      );
      const landMesh = new kit.Mesh(landGeo, landMat);
      landMesh.rotation.x = -Math.PI / 2;
      landMesh.position.y = 0.01;
      scene.add(landMesh);
    }

    // 3. 3D Glowing Flight Route Network
    const positions: number[] = [];
    const seen = new Set<string>();
    const cityLookup = new Map<string, PandemicCityNode>(PANDEMIC_CITIES.map((c) => [c.id, c]));

    for (const c of PANDEMIC_CITIES) {
      const fromW = mapToWorld(c.x, c.y);
      for (const nId of c.neighbors) {
        const pair = c.id < nId ? `${c.id}|${nId}` : `${nId}|${c.id}`;
        if (seen.has(pair)) continue;
        seen.add(pair);
        const nb = cityLookup.get(nId);
        if (!nb) continue;
        // Skip Pacific wraparound cross-map lines
        if (Math.abs(c.x - nb.x) > 550) continue;
        const toW = mapToWorld(nb.x, nb.y);
        positions.push(fromW.x, 0.2, fromW.z, toW.x, 0.2, toW.z);
      }
    }

    const lineGeo = this.trackStaticGeo(new kit.BufferGeometry());
    lineGeo.setAttribute('position', new kit.Float32BufferAttribute(positions, 3));
    const lineMat = this.trackStaticMat(
      new kit.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.36 })
    );
    scene.add(new kit.LineSegments(lineGeo, lineMat));
  }

  private syncWarRoom(
    view: PandemicPlayerView,
    selectedCityId: string | null,
    region: 'all' | DiseaseColor
  ): void {
    const kit = this.kit;
    if (!kit || !this.dynamicGroup) return;

    this.clearDynamic();

    const nodeGeo = new kit.CylinderGeometry(0.19, 0.22, 0.12, 16);
    const cubeGeo = new kit.BoxGeometry(0.15, 0.15, 0.15);
    const stationGeo = new kit.CylinderGeometry(0.24, 0.28, 0.26, 6);
    const pawnGeo = new kit.ConeGeometry(0.16, 0.56, 12);
    const selectRingGeo = new kit.RingGeometry(0.28, 0.38, 24);
    const hitGeo = new kit.CylinderGeometry(0.36, 0.36, 0.65, 12);
    this.dynamicGeos.push(nodeGeo, cubeGeo, stationGeo, pawnGeo, selectRingGeo, hitGeo);

    const stationMat = new kit.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.45,
      roughness: 0.22,
    });
    const selectRingMat = new kit.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xfacc15,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });
    const hitMat = new kit.MeshBasicMaterial({ transparent: true, opacity: 0 });
    this.dynamicMats.push(stationMat, selectRingMat, hitMat);

    const cubeMats = new Map<DiseaseColor, Material>();
    for (const [col, hex] of DISEASE_HEX_MAP.entries()) {
      const m = new kit.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 0.55,
        roughness: 0.2,
      });
      this.dynamicMats.push(m);
      cubeMats.set(col, m);
    }

    const cubesMap = view.cityCubes;
    const stationsSet = new Set(view.researchStations);

    for (const city of PANDEMIC_CITIES) {
      const pos = mapToWorld(city.x, city.y);
      const dimmed = region !== 'all' && city.color !== region;
      const baseHex = DISEASE_HEX_MAP.get(city.color) ?? 0x38bdf8;
      const nodeMat = new kit.MeshStandardMaterial({
        color: baseHex,
        emissive: baseHex,
        emissiveIntensity: dimmed ? 0.05 : 0.42,
        transparent: dimmed,
        opacity: dimmed ? 0.3 : 1,
        roughness: 0.3,
      });
      this.dynamicMats.push(nodeMat);

      const node = new kit.Mesh(nodeGeo, nodeMat);
      node.position.set(pos.x, 0.21, pos.z);
      this.dynamicGroup.add(node);

      // Raycast hit pillar
      const hit = new kit.Mesh(hitGeo, hitMat);
      hit.position.set(pos.x, 0.35, pos.z);
      hit.userData = { cityId: city.id };
      this.cityHitMeshes.push(hit);
      this.dynamicGroup.add(hit);

      if (city.id === selectedCityId) {
        const ring = new kit.Mesh(selectRingGeo, selectRingMat);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, 0.22, pos.z);
        this.dynamicGroup.add(ring);
      }

      if (stationsSet.has(city.id)) {
        const stMesh = new kit.Mesh(stationGeo, stationMat);
        stMesh.position.set(pos.x - 0.26, 0.32, pos.z - 0.16);
        this.dynamicGroup.add(stMesh);
      }

      // 3D Disease Cubes Clustered on City
      const cityCubes = cubesMap.get(city.id);
      if (cityCubes) {
        const colors: readonly DiseaseColor[] = ['blue', 'yellow', 'black', 'red'];
        let cubeIdx = 0;
        for (const col of colors) {
          const count =
            col === 'blue'
              ? cityCubes.blue
              : col === 'yellow'
                ? cityCubes.yellow
                : col === 'black'
                  ? cityCubes.black
                  : cityCubes.red;
          const mat = cubeMats.get(col);
          if (!mat) continue;
          for (let k = 0; k < count; k++) {
            const cMesh = new kit.Mesh(cubeGeo, mat);
            const colOffset = (cubeIdx % 3 - 1) * 0.18;
            const tierY = 0.34 + Math.floor(cubeIdx / 3) * 0.17;
            cMesh.position.set(pos.x + colOffset, tierY, pos.z + 0.25);
            this.dynamicGroup.add(cMesh);
            cubeIdx += 1;
          }
        }
      }
    }

    // 3D Specialist Pawns Grouped by City
    const playersByCity = new Map<string, PandemicPlayerState[]>();
    for (const p of view.players) {
      const list = playersByCity.get(p.cityId) ?? [];
      list.push(p);
      playersByCity.set(p.cityId, list);
    }

    const cityLookup = new Map<string, PandemicCityNode>(PANDEMIC_CITIES.map((c) => [c.id, c]));
    for (const [cityId, list] of playersByCity.entries()) {
      const node = cityLookup.get(cityId);
      if (!node) continue;
      const pos = mapToWorld(node.x, node.y);
      list.forEach((p, idx) => {
        const specColor = ROLE_SPEC_MAP.get(p.role)?.badgeColor ?? '#38bdf8';
        const pMat = new kit.MeshStandardMaterial({
          color: this.parseHex(specColor, 0x38bdf8),
          emissive: p.seat === view.activeSeat ? 0xfacc15 : 0x000000,
          emissiveIntensity: p.seat === view.activeSeat ? 0.45 : 0,
          roughness: 0.25,
          metalness: 0.45,
        });
        this.dynamicMats.push(pMat);
        const pawn = new kit.Mesh(pawnGeo, pMat);
        const spreadX = (idx - (list.length - 1) / 2) * 0.24;
        pawn.position.set(pos.x + spreadX, 0.56, pos.z - 0.12);
        this.dynamicGroup?.add(pawn);
      });
    }

    this.wake(24);
  }

  private syncViewport(): void {
    const vp = this.viewportRef?.nativeElement;
    if (!vp || !this.renderer || !this.camera) return;
    const w = Math.max(260, Math.round(vp.clientWidth || 720));
    const h = Math.max(210, Math.round(vp.clientHeight || 400));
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
    const aspect = this.camera.aspect || 1.6;
    const radiusScale = aspect < 1.65 ? Math.min(1.55, 1.65 / Math.max(0.95, aspect)) : 1;
    const effRadius = this.camRadius * radiusScale;
    const horiz = Math.cos(this.camPitch) * effRadius;
    const camY = Math.sin(this.camPitch) * effRadius;
    this.camera.position.set(Math.sin(this.camYaw) * horiz, camY, Math.cos(this.camYaw) * horiz);
    this.camera.lookAt(0, 0.1, 0);
    this.renderer.render(this.scene, this.camera);
  }
}
