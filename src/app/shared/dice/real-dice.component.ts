import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  computed,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { TranslatePipe } from '../pipes/translate.pipe';
import type {
  BufferGeometry,
  Group,
  Material,
  Mesh,
  PerspectiveCamera,
  Scene,
  Texture,
} from '../three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeKit,
  ThreeLikeRenderer,
} from '../three/three-renderer.token';

const PIP_LAYOUT_MAP: ReadonlyMap<number, readonly number[]> = new Map<number, readonly number[]>([
  [1, [4]],
  [2, [2, 6]],
  [3, [2, 4, 6]],
  [4, [0, 2, 6, 8]],
  [5, [0, 2, 4, 6, 8]],
  [6, [0, 2, 3, 5, 6, 8]],
]);

const NINE_CELLS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8];

// Maps target top face (1..6) to [rx, rz] so face normal points to +Y under Euler 'YXZ'
const TOP_FACE_EULER_MAP: ReadonlyMap<number, readonly [number, number]> = new Map<
  number,
  readonly [number, number]
>([
  [1, [0, 0]],
  [2, [-Math.PI / 2, 0]],
  [3, [0, Math.PI / 2]],
  [4, [0, -Math.PI / 2]],
  [5, [Math.PI / 2, 0]],
  [6, [Math.PI, 0]],
]);

// BoxGeometry material slots: [+X, -X, +Y, -Y, +Z, -Z] -> opposite faces sum to 7
const BOX_FACE_ORDER: readonly number[] = [3, 4, 1, 6, 2, 5];

@Component({
  selector: 'app-real-dice',
  standalone: true,
  imports: [TranslatePipe],
  templateUrl: './real-dice.component.html',
  styleUrl: './real-dice.component.scss',
})
export class RealDiceComponent implements AfterViewInit, OnDestroy {
  private readonly loadThreeKit = inject(THREE_KIT_LOADER);
  private readonly createRenderer = inject(THREE_RENDERER_FACTORY);

  readonly values = input<readonly [number, number]>([1, 1]);
  readonly rolling = input<boolean>(false);
  readonly compact = input<boolean>(false);

  @ViewChild('diceCanvas') private canvasRef?: ElementRef<HTMLCanvasElement>;

  readonly cells = NINE_CELLS;
  readonly webglReady = signal<boolean>(false);

  readonly dieOne = computed<number>(() => this.clampFace(this.values().at(0) ?? 1));
  readonly dieTwo = computed<number>(() => this.clampFace(this.values().at(1) ?? 1));
  readonly diceSum = computed<number>(() => this.dieOne() + this.dieTwo());
  readonly isDoubles = computed<boolean>(() => this.dieOne() === this.dieTwo());

  private destroyed = false;
  private renderer: ThreeLikeRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private dieMeshOne: Mesh | null = null;
  private dieMeshTwo: Mesh | null = null;
  private stageGroup: Group | null = null;

  private geometries: BufferGeometry[] = [];
  private materials: Material[] = [];
  private textures: Texture[] = [];

  private rafId: number | null = null;
  private tumbleStep = 0;
  private totalTumbleSteps = 0;
  private hoverTiltX = 0;
  private hoverTiltZ = 0;
  private initializedFaces = false;

  constructor() {
    effect(() => {
      const f1 = this.dieOne();
      const f2 = this.dieTwo();
      const isRoll = this.rolling();
      if (this.webglReady()) {
        this.triggerDicePose(f1, f2, isRoll || this.initializedFaces);
        this.initializedFaces = true;
      }
    });
  }

  ngAfterViewInit(): void {
    const loaded = this.loadThreeKit();
    if (loaded && 'then' in loaded) {
      void loaded.then((kit) => {
        if (!this.destroyed && kit) {
          this.initWebGlDice(kit);
        }
      });
    } else if (loaded) {
      this.initWebGlDice(loaded);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    if (this.rafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    for (const geo of this.geometries) {
      geo.dispose();
    }
    for (const mat of this.materials) {
      mat.dispose();
    }
    for (const tex of this.textures) {
      tex.dispose();
    }
    this.geometries = [];
    this.materials = [];
    this.textures = [];
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
  }

  hasPip(face: number, cellIdx: number): boolean {
    const activeCells = PIP_LAYOUT_MAP.get(this.clampFace(face)) ?? [4];
    return activeCells.includes(cellIdx);
  }

  isRedFace(face: number): boolean {
    const clamped = this.clampFace(face);
    return clamped === 1 || clamped === 4;
  }

  onPointerMove(event: PointerEvent): void {
    if (!this.webglReady() || !this.stageGroup) return;
    const target = event.currentTarget as HTMLElement | null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    this.hoverTiltZ = -nx * 0.16;
    this.hoverTiltX = ny * 0.16;
    if (this.rafId === null) {
      this.stageGroup.rotation.x = this.hoverTiltX;
      this.stageGroup.rotation.z = this.hoverTiltZ;
      this.renderNow();
    }
  }

  onPointerLeave(): void {
    if (!this.webglReady() || !this.stageGroup) return;
    this.hoverTiltX = 0;
    this.hoverTiltZ = 0;
    if (this.rafId === null) {
      this.stageGroup.rotation.set(0, 0, 0);
      this.renderNow();
    }
  }

  private initWebGlDice(kit: ThreeKit): void {
    const canvas = this.canvasRef?.nativeElement;
    if (!canvas) return;
    const renderer = this.createRenderer(canvas, kit);
    if (!renderer) {
      this.webglReady.set(false);
      return;
    }

    this.renderer = renderer;
    const isCompact = this.compact();
    const width = isCompact ? 108 : 164;
    const height = isCompact ? 56 : 86;
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);

    const scene = new kit.Scene();
    const camera = new kit.PerspectiveCamera(34, width / height, 0.1, 25);
    camera.position.set(0, 4.15, 1.42);
    camera.lookAt(0, 0, 0);

    const ambient = new kit.AmbientLight(0xffffff, 1.05);
    const keyLight = new kit.DirectionalLight(0xfffbeb, 1.55);
    keyLight.position.set(2.4, 5.5, 2.8);

    const rimLight = new kit.PointLight(0xfde047, 1.15, 10);
    rimLight.position.set(-2.2, 2.5, -1.8);

    const faceMaterials = BOX_FACE_ORDER.map((faceNum) => {
      const tex = this.buildDieFaceTexture(kit, faceNum);
      const mat = new kit.MeshStandardMaterial({
        color: 0xffffff,
        map: tex,
        roughness: 0.2,
        metalness: 0.05,
      });
      this.materials.push(mat);
      return mat;
    });

    const boxGeo = new kit.BoxGeometry(1.12, 1.12, 1.12);
    this.geometries.push(boxGeo);

    const dieOneMesh = new kit.Mesh(boxGeo, faceMaterials);
    dieOneMesh.position.set(-0.78, 0, 0.02);

    const dieTwoMesh = new kit.Mesh(boxGeo, faceMaterials);
    dieTwoMesh.position.set(0.78, 0, -0.02);

    const stageGroup = new kit.Group();
    stageGroup.add(dieOneMesh, dieTwoMesh);
    scene.add(ambient, keyLight, rimLight, stageGroup);

    this.scene = scene;
    this.camera = camera;
    this.dieMeshOne = dieOneMesh;
    this.dieMeshTwo = dieTwoMesh;
    this.stageGroup = stageGroup;

    this.webglReady.set(true);
    this.triggerDicePose(this.dieOne(), this.dieTwo(), this.rolling());
  }

  private buildDieFaceTexture(kit: ThreeKit, face: number): Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 192;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const bg = ctx.createLinearGradient(0, 0, 192, 192);
    bg.addColorStop(0, '#fffef9');
    bg.addColorStop(0.65, '#f5ecd7');
    bg.addColorStop(1, '#dfd2b5');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 192, 192);

    ctx.strokeStyle = 'rgba(146, 116, 68, 0.55)';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 182, 182);

    const activePips = PIP_LAYOUT_MAP.get(face) ?? [4];
    const red = this.isRedFace(face);
    const radius = face === 1 ? 27 : 16.5;
    const coords = [44, 96, 148];

    for (const cell of activePips) {
      const col = cell % 3;
      const row = Math.floor(cell / 3);
      const cx = coords.at(col) ?? 96;
      const cy = coords.at(row) ?? 96;

      ctx.beginPath();
      ctx.arc(cx, cy + 1.5, radius, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = red ? '#dc2626' : '#0f172a';
      ctx.fill();
    }

    const tex = new kit.CanvasTexture(canvas);
    tex.colorSpace = kit.SRGBColorSpace;
    this.textures.push(tex);
    return tex;
  }

  private triggerDicePose(faceOne: number, faceTwo: number, animateTumble: boolean): void {
    if (!this.dieMeshOne || !this.dieMeshTwo) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (
      !animateTumble ||
      reducedMotion ||
      typeof window === 'undefined' ||
      typeof window.requestAnimationFrame !== 'function'
    ) {
      this.applyRestingRotation(this.dieMeshOne, faceOne, -0.14);
      this.applyRestingRotation(this.dieMeshTwo, faceTwo, 0.19);
      this.dieMeshOne.position.y = 0;
      this.dieMeshTwo.position.y = 0;
      this.renderNow();
      return;
    }

    this.tumbleStep = 0;
    this.totalTumbleSteps = 26;
    if (this.rafId === null) {
      this.rafId = window.requestAnimationFrame(() => this.stepTumbleAnimation());
    }
  }

  private applyRestingRotation(mesh: Mesh, face: number, tableYaw: number): void {
    const pair = TOP_FACE_EULER_MAP.get(face) ?? [0, 0];
    const rx = pair.at(0) ?? 0;
    const rz = pair.at(1) ?? 0;
    mesh.rotation.set(rx, tableYaw, rz, 'YXZ');
  }

  private stepTumbleAnimation(): void {
    this.rafId = null;
    if (!this.dieMeshOne || !this.dieMeshTwo || !this.stageGroup) return;

    this.tumbleStep += 1;
    const progress = Math.min(1, this.tumbleStep / Math.max(1, this.totalTumbleSteps));
    const easeOut = 1 - Math.pow(1 - progress, 3);
    const spinRemain = (1 - easeOut) * Math.PI * 2.5;
    const hop = Math.sin(progress * Math.PI) * 0.48;

    const p1 = TOP_FACE_EULER_MAP.get(this.dieOne()) ?? [0, 0];
    const p2 = TOP_FACE_EULER_MAP.get(this.dieTwo()) ?? [0, 0];

    this.dieMeshOne.rotation.set(
      (p1.at(0) ?? 0) + spinRemain,
      -0.14 + spinRemain * 0.4,
      (p1.at(1) ?? 0) - spinRemain * 0.5,
      'YXZ'
    );
    this.dieMeshTwo.rotation.set(
      (p2.at(0) ?? 0) - spinRemain,
      0.19 - spinRemain * 0.45,
      (p2.at(1) ?? 0) + spinRemain * 0.5,
      'YXZ'
    );

    this.dieMeshOne.position.y = hop;
    this.dieMeshTwo.position.y = hop * 0.92;
    this.stageGroup.rotation.set(this.hoverTiltX, 0, this.hoverTiltZ);

    this.renderNow();

    if (progress < 1 && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      this.rafId = window.requestAnimationFrame(() => this.stepTumbleAnimation());
    } else {
      this.applyRestingRotation(this.dieMeshOne, this.dieOne(), -0.14);
      this.applyRestingRotation(this.dieMeshTwo, this.dieTwo(), 0.19);
      this.dieMeshOne.position.y = 0;
      this.dieMeshTwo.position.y = 0;
      this.renderNow();
    }
  }

  private renderNow(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.renderer.render(this.scene, this.camera);
  }

  private clampFace(val: number): number {
    if (!Number.isFinite(val)) return 1;
    return Math.max(1, Math.min(6, Math.round(val)));
  }
}
