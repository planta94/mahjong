import { CommonModule } from '@angular/common';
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
  output,
  signal,
} from '@angular/core';
import { GameId, ShellGameId } from '../../core/models/party.model';
import { TranslatePipe } from '../pipes/translate.pipe';
import type {
  BufferGeometry,
  Group,
  Material,
  PerspectiveCamera,
  PointLight,
  Scene,
  Texture,
} from './three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeKit,
  ThreeLikeRenderer,
} from './three-renderer.token';

export interface DioramaTabItem {
  readonly id: GameId;
  readonly labelKey: string;
}

const DIORAMA_TABS: readonly DioramaTabItem[] = [
  { id: 'mahjong', labelKey: 'HEADER.GAME_TITLE_MAHJONG' },
  { id: 'monopoly', labelKey: 'HEADER.GAME_TITLE_MONOPOLY' },
  { id: 'avalon', labelKey: 'HEADER.GAME_TITLE_AVALON' },
  { id: 'pandemic', labelKey: 'HEADER.GAME_TITLE_PANDEMIC' },
  { id: 'balik-kampung', labelKey: 'HEADER.GAME_TITLE_BALIK_KAMPUNG' },
];

const RIM_COLOR_MAP: ReadonlyMap<ShellGameId, number> = new Map<ShellGameId, number>([
  ['hub', 0x38bdf8],
  ['mahjong', 0x10b981],
  ['monopoly', 0xfacc15],
  ['avalon', 0xf43f5e],
  ['pandemic', 0x22d3ee],
  ['balik-kampung', 0xffd100],
]);

@Component({
  selector: 'app-pavilion-3d-showcase',
  standalone: true,
  imports: [CommonModule, TranslatePipe],
  templateUrl: './pavilion-3d-showcase.component.html',
  styleUrl: './pavilion-3d-showcase.component.scss',
})
export class Pavilion3dShowcaseComponent implements AfterViewInit, OnDestroy {
  private readonly loadThreeKit = inject(THREE_KIT_LOADER);
  private readonly createRenderer = inject(THREE_RENDERER_FACTORY);

  readonly sceneTheme = input<ShellGameId>('hub');
  readonly compact = input<boolean>(false);
  readonly showSwitcher = input<boolean>(true);
  readonly themeSelected = output<GameId>();

  @ViewChild('stageCanvas') private canvasRef?: ElementRef<HTMLCanvasElement>;
  @ViewChild('stageViewport') private viewportRef?: ElementRef<HTMLElement>;

  readonly dioramaTabs = DIORAMA_TABS;
  readonly webglReady = signal<boolean>(false);
  readonly manualTheme = signal<GameId | null>(null);

  readonly activeTheme = computed<ShellGameId>(() => {
    const incoming = this.sceneTheme();
    if (incoming !== 'hub') {
      return incoming;
    }
    return this.manualTheme() ?? 'hub';
  });

  private kit: ThreeKit | null = null;
  private destroyed = false;
  private renderer: ThreeLikeRenderer | null = null;
  private scene: Scene | null = null;
  private camera: PerspectiveCamera | null = null;
  private rootGroup: Group | null = null;
  private rimLight: PointLight | null = null;
  private disposableGeometries: BufferGeometry[] = [];
  private disposableMaterials: Material[] = [];
  private disposableTextures: Texture[] = [];

  private resizeObserver: ResizeObserver | null = null;
  private rafId: number | null = null;
  private remainingBurstFrames = 0;

  private currentYaw = 0.22;
  private targetYaw = 0.22;
  private currentPitch = 0.08;
  private targetPitch = 0.08;
  private floatPhase = 0;

  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private builtTheme: ShellGameId | null = null;

  private readonly onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.hidden) {
      this.stopLoop();
    } else {
      this.wakeRenderBurst(36);
    }
  };

  constructor() {
    effect(() => {
      const theme = this.activeTheme();
      if (this.webglReady() && this.builtTheme !== theme) {
        this.rebuildDiorama(theme);
      }
    });
  }

  ngAfterViewInit(): void {
    const loaded = this.loadThreeKit();
    if (loaded && 'then' in loaded) {
      void loaded.then((kit) => {
        if (!this.destroyed && kit) {
          this.initThreeStage(kit);
        }
      });
    } else if (loaded) {
      this.initThreeStage(loaded);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopLoop();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.clearDioramaResources();
    this.renderer?.dispose();
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.kit = null;
  }

  selectTab(game: GameId): void {
    this.manualTheme.set(game);
    this.targetYaw += 0.55;
    this.wakeRenderBurst(64);
    this.themeSelected.emit(game);
  }

  onPointerDown(event: PointerEvent): void {
    this.isDragging = true;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
  }

  onPointerMove(event: PointerEvent): void {
    const viewport = this.viewportRef?.nativeElement;
    if (!viewport) return;

    if (this.isDragging) {
      const dx = event.clientX - this.lastPointerX;
      const dy = event.clientY - this.lastPointerY;
      this.lastPointerX = event.clientX;
      this.lastPointerY = event.clientY;
      this.targetYaw += dx * 0.012;
      this.targetPitch = Math.max(-0.28, Math.min(0.38, this.targetPitch + dy * 0.006));
      this.wakeRenderBurst(42);
      return;
    }

    const rect = viewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((event.clientX - rect.left) / rect.width - 0.5) * 2;
    const ny = ((event.clientY - rect.top) / rect.height - 0.5) * 2;
    this.targetYaw = nx * 0.42;
    this.targetPitch = Math.max(-0.22, Math.min(0.32, 0.08 + ny * 0.16));
    this.wakeRenderBurst(30);
  }

  onPointerUp(): void {
    this.isDragging = false;
  }

  onPointerLeave(): void {
    this.isDragging = false;
    this.targetPitch = 0.08;
    this.wakeRenderBurst(32);
  }

  onStageTap(): void {
    this.targetYaw += 0.78;
    this.wakeRenderBurst(56);
  }

  private initThreeStage(kit: ThreeKit): void {
    const canvas = this.canvasRef?.nativeElement;
    const viewport = this.viewportRef?.nativeElement;
    if (!canvas || !viewport) return;

    const renderer = this.createRenderer(canvas, kit);
    if (!renderer) {
      this.webglReady.set(false);
      return;
    }

    this.kit = kit;
    this.renderer = renderer;
    const scene = new kit.Scene();
    const camera = new kit.PerspectiveCamera(36, 1.6, 0.1, 40);
    camera.position.set(0, 2.35, 6.1);
    camera.lookAt(0, 0.25, 0);

    const ambient = new kit.AmbientLight(0xffffff, 0.92);
    const keyLight = new kit.DirectionalLight(0xfff7ed, 1.65);
    keyLight.position.set(3.5, 6.2, 4.8);

    const fillLight = new kit.DirectionalLight(0x93c5fd, 0.65);
    fillLight.position.set(-4.2, 2.6, -2.5);

    const rimLight = new kit.PointLight(0x38bdf8, 2.2, 14);
    rimLight.position.set(0, 2.4, -2.8);

    const rootGroup = new kit.Group();
    scene.add(ambient, keyLight, fillLight, rimLight, rootGroup);

    this.scene = scene;
    this.camera = camera;
    this.rimLight = rimLight;
    this.rootGroup = rootGroup;

    this.syncViewportSize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.syncViewportSize();
        this.renderSingleFrame();
      });
      this.resizeObserver.observe(viewport);
    }

    this.webglReady.set(true);
    this.rebuildDiorama(this.activeTheme());
  }

  private syncViewportSize(): void {
    const viewport = this.viewportRef?.nativeElement;
    if (!viewport || !this.renderer || !this.camera) return;

    const width = Math.max(220, viewport.clientWidth || 420);
    const height = Math.max(120, viewport.clientHeight || (this.compact() ? 148 : 258));
    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private rebuildDiorama(theme: ShellGameId): void {
    if (!this.rootGroup || !this.kit) return;
    this.clearDioramaResources();
    this.builtTheme = theme;

    if (this.rimLight) {
      this.rimLight.color.setHex(RIM_COLOR_MAP.get(theme) ?? 0x38bdf8);
    }

    switch (theme) {
      case 'monopoly':
        this.buildMonopolyDiorama(this.rootGroup, this.kit);
        break;
      case 'avalon':
        this.buildAvalonDiorama(this.rootGroup, this.kit);
        break;
      case 'pandemic':
        this.buildPandemicDiorama(this.rootGroup, this.kit);
        break;
      case 'balik-kampung':
        this.buildBalikKampungDiorama(this.rootGroup, this.kit);
        break;
      case 'mahjong':
        this.buildMahjongDiorama(this.rootGroup, this.kit, false);
        break;
      default:
        this.buildMahjongDiorama(this.rootGroup, this.kit, true);
        break;
    }

    this.currentYaw = -0.28;
    this.targetYaw = 0.18;
    this.renderSingleFrame();
    this.wakeRenderBurst(72);
  }

  private trackGeo<T extends BufferGeometry>(geo: T): T {
    this.disposableGeometries.push(geo);
    return geo;
  }

  private trackMat<T extends Material>(mat: T): T {
    this.disposableMaterials.push(mat);
    return mat;
  }

  private trackTex<T extends Texture>(tex: T): T {
    this.disposableTextures.push(tex);
    return tex;
  }

  private clearDioramaResources(): void {
    if (this.rootGroup) {
      while (this.rootGroup.children.length > 0) {
        const child = this.rootGroup.children.at(0);
        if (child) {
          this.rootGroup.remove(child);
        }
      }
    }
    for (const geo of this.disposableGeometries) {
      geo.dispose();
    }
    for (const mat of this.disposableMaterials) {
      mat.dispose();
    }
    for (const tex of this.disposableTextures) {
      tex.dispose();
    }
    this.disposableGeometries = [];
    this.disposableMaterials = [];
    this.disposableTextures = [];
  }

  private buildTileFaceTexture(
    kit: ThreeKit,
    glyph: string,
    subGlyph: string,
    glyphColor: string,
    warmGoldBg: boolean
  ): Texture | null {
    if (typeof document === 'undefined') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 352;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const grad = ctx.createLinearGradient(0, 0, 0, 352);
    if (warmGoldBg) {
      grad.addColorStop(0, '#fffbeb');
      grad.addColorStop(1, '#fde68a');
    } else {
      grad.addColorStop(0, '#fffef9');
      grad.addColorStop(1, '#ece3ce');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 352);

    ctx.strokeStyle = warmGoldBg ? '#d97706' : '#cbd5e1';
    ctx.lineWidth = 10;
    ctx.strokeRect(14, 14, 228, 324);

    ctx.fillStyle = glyphColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '900 142px "Microsoft YaHei", "PingFang SC", serif';
    ctx.fillText(glyph, 128, subGlyph ? 152 : 178);

    if (subGlyph) {
      ctx.fillStyle = '#92400e';
      ctx.font = '800 42px "Microsoft YaHei", "PingFang SC", sans-serif';
      ctx.fillText(subGlyph, 128, 272);
    }

    const tex = new kit.CanvasTexture(canvas);
    tex.colorSpace = kit.SRGBColorSpace;
    return this.trackTex(tex);
  }

  private createMahjongTileMesh(
    kit: ThreeKit,
    glyph: string,
    subGlyph: string,
    color: string,
    isJoker: boolean
  ): Group {
    const tileGroup = new kit.Group();

    const backGeo = this.trackGeo(new kit.BoxGeometry(0.96, 1.34, 0.2));
    const backMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: isJoker ? 0xb45309 : 0x059669,
        roughness: 0.24,
        metalness: 0.12,
      })
    );
    const backMesh = new kit.Mesh(backGeo, backMat);
    backMesh.position.z = -0.17;

    const ivoryGeo = this.trackGeo(new kit.BoxGeometry(0.96, 1.34, 0.34));
    const ivorySideMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: isJoker ? 0xfef3c7 : 0xfdfaf0,
        roughness: 0.22,
        metalness: 0.04,
      })
    );

    const faceTex = this.buildTileFaceTexture(kit, glyph, subGlyph, color, isJoker);
    const faceMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0xffffff,
        map: faceTex,
        roughness: 0.18,
        metalness: 0.05,
      })
    );

    const materials: Material[] = [
      ivorySideMat,
      ivorySideMat,
      ivorySideMat,
      ivorySideMat,
      faceMat,
      ivorySideMat,
    ];
    const frontMesh = new kit.Mesh(ivoryGeo, materials);
    frontMesh.position.z = 0.08;

    tileGroup.add(backMesh, frontMesh);
    return tileGroup;
  }

  private buildMahjongDiorama(group: Group, kit: ThreeKit, includePavilionGems: boolean): void {
    const plinthGeo = this.trackGeo(new kit.CylinderGeometry(2.15, 2.32, 0.22, 8));
    const plinthMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0x073628,
        roughness: 0.42,
        metalness: 0.22,
      })
    );
    const plinth = new kit.Mesh(plinthGeo, plinthMat);
    plinth.position.y = -0.78;

    const ringGeo = this.trackGeo(new kit.TorusGeometry(2.16, 0.05, 12, 48));
    const brassMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0xeab308,
        roughness: 0.25,
        metalness: 0.78,
      })
    );
    const ring = new kit.Mesh(ringGeo, brassMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -0.67;

    const leftTile = this.createMahjongTileMesh(kit, '中', '', '#dc2626', false);
    leftTile.position.set(-1.12, 0.08, -0.12);
    leftTile.rotation.set(-0.08, 0.28, 0.1);

    const centerTile = this.createMahjongTileMesh(kit, '發', '', '#15803d', false);
    centerTile.position.set(0, 0.2, 0.14);
    centerTile.rotation.set(-0.06, 0, 0);

    const rightTile = this.createMahjongTileMesh(kit, '飛', '百搭', '#dc2626', true);
    rightTile.position.set(1.12, 0.08, -0.12);
    rightTile.rotation.set(-0.08, -0.28, -0.1);

    const dieGeo = this.trackGeo(new kit.BoxGeometry(0.32, 0.32, 0.32));
    const dieMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xfffef9, roughness: 0.2, metalness: 0.05 })
    );
    const die1 = new kit.Mesh(dieGeo, dieMat);
    die1.position.set(-0.34, -0.5, 1.05);
    die1.rotation.set(0.1, 0.35, 0);

    const die2 = new kit.Mesh(dieGeo, dieMat);
    die2.position.set(0.24, -0.5, 1.18);
    die2.rotation.set(0.25, -0.45, 0.15);

    group.add(plinth, ring, leftTile, centerTile, rightTile, die1, die2);

    if (includePavilionGems) {
      const gemColors = [0x38bdf8, 0xfacc15, 0xf43f5e, 0x22d3ee];
      const gemGeo = this.trackGeo(new kit.OctahedronGeometry(0.16, 0));
      gemColors.forEach((hex, idx) => {
        const angle = (idx / gemColors.length) * Math.PI * 2 + 0.4;
        const gemMat = this.trackMat(
          new kit.MeshStandardMaterial({
            color: hex,
            emissive: hex,
            emissiveIntensity: 0.35,
            roughness: 0.2,
            metalness: 0.6,
          })
        );
        const gem = new kit.Mesh(gemGeo, gemMat);
        gem.position.set(Math.cos(angle) * 2.05, 0.62 + (idx % 2) * 0.22, Math.sin(angle) * 1.45);
        group.add(gem);
      });
    }
  }

  private buildMonopolyDiorama(group: Group, kit: ThreeKit): void {
    const baseGeo = this.trackGeo(new kit.BoxGeometry(3.1, 0.2, 3.1));
    const baseMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0x0f4c3a, roughness: 0.45, metalness: 0.18 })
    );
    const board = new kit.Mesh(baseGeo, baseMat);
    board.position.y = -0.72;

    const rimGeo = this.trackGeo(new kit.BoxGeometry(3.26, 0.14, 3.26));
    const rimMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xd4a373, roughness: 0.32, metalness: 0.65 })
    );
    const rim = new kit.Mesh(rimGeo, rimMat);
    rim.position.y = -0.76;

    const hotelBodyGeo = this.trackGeo(new kit.BoxGeometry(0.92, 1.02, 0.78));
    const hotelMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.28, metalness: 0.18 })
    );
    const hotel = new kit.Mesh(hotelBodyGeo, hotelMat);
    hotel.position.set(-0.25, -0.1, -0.15);

    const roofGeo = this.trackGeo(new kit.ConeGeometry(0.72, 0.46, 4));
    const goldMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.24, metalness: 0.82 })
    );
    const hotelRoof = new kit.Mesh(roofGeo, goldMat);
    hotelRoof.position.set(-0.25, 0.64, -0.15);
    hotelRoof.rotation.y = Math.PI / 4;

    const houseGeo = this.trackGeo(new kit.BoxGeometry(0.48, 0.46, 0.48));
    const houseMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0x10b981, roughness: 0.3, metalness: 0.15 })
    );
    const house1 = new kit.Mesh(houseGeo, houseMat);
    house1.position.set(0.78, -0.38, 0.42);

    const house2 = new kit.Mesh(houseGeo, houseMat);
    house2.position.set(-0.98, -0.38, 0.62);

    const tokenBrim = new kit.Mesh(
      this.trackGeo(new kit.CylinderGeometry(0.36, 0.36, 0.08, 24)),
      goldMat
    );
    tokenBrim.position.set(0.75, -0.56, -0.55);

    const tokenTop = new kit.Mesh(
      this.trackGeo(new kit.CylinderGeometry(0.22, 0.24, 0.42, 24)),
      goldMat
    );
    tokenTop.position.set(0.75, -0.32, -0.55);

    group.add(rim, board, hotel, hotelRoof, house1, house2, tokenBrim, tokenTop);
  }

  private buildAvalonDiorama(group: Group, kit: ThreeKit): void {
    const tableGeo = this.trackGeo(new kit.CylinderGeometry(2.15, 2.28, 0.2, 32));
    const tableMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0x1e1b4b, roughness: 0.38, metalness: 0.35 })
    );
    const table = new kit.Mesh(tableGeo, tableMat);
    table.position.y = -0.74;

    const goldMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.22, metalness: 0.85 })
    );
    const silverMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.18, metalness: 0.9 })
    );

    const grailBase = new kit.Mesh(
      this.trackGeo(new kit.CylinderGeometry(0.42, 0.54, 0.16, 24)),
      goldMat
    );
    grailBase.position.y = -0.55;

    const grailStem = new kit.Mesh(
      this.trackGeo(new kit.CylinderGeometry(0.12, 0.16, 0.56, 20)),
      goldMat
    );
    grailStem.position.y = -0.2;

    const grailCup = new kit.Mesh(
      this.trackGeo(new kit.CylinderGeometry(0.56, 0.22, 0.68, 24)),
      goldMat
    );
    grailCup.position.y = 0.38;

    const blade = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(0.12, 1.85, 0.04)),
      silverMat
    );
    blade.position.set(0.88, 0.22, 0.18);
    blade.rotation.z = -0.22;

    const crossGuard = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(0.56, 0.1, 0.1)),
      goldMat
    );
    crossGuard.position.set(0.75, 0.8, 0.18);
    crossGuard.rotation.z = -0.22;

    const coinGeo = this.trackGeo(new kit.CylinderGeometry(0.26, 0.26, 0.08, 20));
    const questColors = [0x3b82f6, 0x3b82f6, 0xdc2626, 0x3b82f6, 0xfacc15];
    questColors.forEach((hex, idx) => {
      const angle = (idx / questColors.length) * Math.PI * 2;
      const coinMat = this.trackMat(
        new kit.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.22,
          roughness: 0.28,
          metalness: 0.55,
        })
      );
      const coin = new kit.Mesh(coinGeo, coinMat);
      coin.position.set(Math.cos(angle) * 1.48, -0.59, Math.sin(angle) * 1.48);
      group.add(coin);
    });

    group.add(table, grailBase, grailStem, grailCup, blade, crossGuard);
  }

  private buildPandemicDiorama(group: Group, kit: ThreeKit): void {
    const coreGeo = this.trackGeo(new kit.SphereGeometry(1.18, 28, 20));
    const coreMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0x082f49,
        roughness: 0.35,
        metalness: 0.25,
      })
    );
    const globe = new kit.Mesh(coreGeo, coreMat);
    globe.position.y = 0.05;

    const wireGeo = this.trackGeo(new kit.IcosahedronGeometry(1.24, 2));
    const wireMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.45,
        wireframe: true,
      })
    );
    const wireGlobe = new kit.Mesh(wireGeo, wireMat);
    wireGlobe.position.y = 0.05;

    const orbitGeo = this.trackGeo(new kit.TorusGeometry(1.72, 0.03, 12, 64));
    const orbitMat1 = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: 0x06b6d4,
        emissiveIntensity: 0.4,
        roughness: 0.2,
        metalness: 0.7,
      })
    );
    const orbit1 = new kit.Mesh(orbitGeo, orbitMat1);
    orbit1.rotation.set(1.12, 0.28, 0);

    const orbit2 = new kit.Mesh(
      orbitGeo,
      this.trackMat(
        new kit.MeshStandardMaterial({
          color: 0x10b981,
          emissive: 0x059669,
          emissiveIntensity: 0.35,
          roughness: 0.2,
          metalness: 0.7,
        })
      )
    );
    orbit2.rotation.set(1.9, -0.45, 0.3);

    const nodeGeo = this.trackGeo(new kit.SphereGeometry(0.11, 14, 14));
    const hotspots: ReadonlyArray<readonly [number, number, number, number]> = [
      [0.85, 0.55, 0.65, 0x38bdf8],
      [-0.78, -0.25, 0.9, 0xfacc15],
      [0.25, 0.38, -1.12, 0xef4444],
      [-0.95, 0.62, -0.42, 0xe2e8f0],
    ];
    for (const [hx, hy, hz, hex] of hotspots) {
      const nodeMat = this.trackMat(
        new kit.MeshStandardMaterial({
          color: hex,
          emissive: hex,
          emissiveIntensity: 0.65,
        })
      );
      const node = new kit.Mesh(nodeGeo, nodeMat);
      node.position.set(hx, hy, hz);
      group.add(node);
    }

    group.add(globe, wireGlobe, orbit1, orbit2);
  }

  private buildBalikKampungDiorama(group: Group, kit: ThreeKit): void {
    const roadGeo = this.trackGeo(new kit.BoxGeometry(3.6, 0.18, 2.05));
    const roadMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65, metalness: 0.1 })
    );
    const road = new kit.Mesh(roadGeo, roadMat);
    road.position.y = -0.68;

    const dashGeo = this.trackGeo(new kit.BoxGeometry(0.42, 0.02, 0.08));
    const dashMat = this.trackMat(new kit.MeshStandardMaterial({ color: 0xf8fafc }));
    [-1.2, -0.4, 0.4, 1.2].forEach((dx) => {
      const dash = new kit.Mesh(dashGeo, dashMat);
      dash.position.set(dx, -0.58, 0);
      group.add(dash);
    });

    const pillarGeo = this.trackGeo(new kit.CylinderGeometry(0.06, 0.06, 1.55, 12));
    const steelMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.3, metalness: 0.8 })
    );
    const leftPillar = new kit.Mesh(pillarGeo, steelMat);
    leftPillar.position.set(-0.2, 0.1, -0.95);
    const rightPillar = new kit.Mesh(pillarGeo, steelMat);
    rightPillar.position.set(-0.2, 0.1, 0.95);

    const signGeo = this.trackGeo(new kit.BoxGeometry(0.16, 0.56, 2.05));
    const signMat = this.trackMat(
      new kit.MeshStandardMaterial({ color: 0x00663d, roughness: 0.32, metalness: 0.2 })
    );
    const gantrySign = new kit.Mesh(signGeo, signMat);
    gantrySign.position.set(-0.2, 0.72, 0);

    const signBorder = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(0.18, 0.08, 2.08)),
      this.trackMat(new kit.MeshStandardMaterial({ color: 0xffd100, roughness: 0.3 }))
    );
    signBorder.position.set(-0.2, 0.44, 0);

    const redCar = this.createMiniCarMesh(kit, 0xef4444);
    redCar.position.set(0.65, -0.42, -0.45);

    const cyanCar = this.createMiniCarMesh(kit, 0x06b6d4);
    cyanCar.position.set(-0.85, -0.42, 0.48);

    group.add(road, leftPillar, rightPillar, gantrySign, signBorder, redCar, cyanCar);
  }

  private createMiniCarMesh(kit: ThreeKit, bodyHex: number): Group {
    const car = new kit.Group();
    const chassis = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(0.92, 0.24, 0.48)),
      this.trackMat(
        new kit.MeshStandardMaterial({ color: bodyHex, roughness: 0.24, metalness: 0.35 })
      )
    );
    const cabin = new kit.Mesh(
      this.trackGeo(new kit.BoxGeometry(0.48, 0.2, 0.4)),
      this.trackMat(
        new kit.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.15, metalness: 0.5 })
      )
    );
    cabin.position.set(-0.05, 0.2, 0);

    const lampGeo = this.trackGeo(new kit.SphereGeometry(0.055, 10, 10));
    const lampMat = this.trackMat(
      new kit.MeshStandardMaterial({
        color: 0xfef08a,
        emissive: 0xfacc15,
        emissiveIntensity: 0.9,
      })
    );
    const lampL = new kit.Mesh(lampGeo, lampMat);
    lampL.position.set(0.46, 0.02, -0.15);
    const lampR = new kit.Mesh(lampGeo, lampMat);
    lampR.position.set(0.46, 0.02, 0.15);

    car.add(chassis, cabin, lampL, lampR);
    return car;
  }

  private prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  private wakeRenderBurst(frames: number): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    if (this.prefersReducedMotion()) {
      this.currentYaw = this.targetYaw;
      this.currentPitch = this.targetPitch;
      this.renderSingleFrame();
      return;
    }
    this.remainingBurstFrames = Math.max(this.remainingBurstFrames, frames);
    if (
      this.rafId === null &&
      typeof window !== 'undefined' &&
      typeof window.requestAnimationFrame === 'function'
    ) {
      this.rafId = window.requestAnimationFrame(() => this.stepAnimation());
    }
  }

  private stopLoop(): void {
    if (
      this.rafId !== null &&
      typeof window !== 'undefined' &&
      typeof window.cancelAnimationFrame === 'function'
    ) {
      window.cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
    this.remainingBurstFrames = 0;
  }

  private stepAnimation(): void {
    this.rafId = null;
    if (!this.renderer || !this.scene || !this.camera || !this.rootGroup) return;

    this.currentYaw += (this.targetYaw - this.currentYaw) * 0.12;
    this.currentPitch += (this.targetPitch - this.currentPitch) * 0.12;
    this.floatPhase += 0.045;

    this.rootGroup.rotation.y = this.currentYaw;
    this.rootGroup.rotation.x = this.currentPitch;
    this.rootGroup.position.y = Math.sin(this.floatPhase) * 0.045;

    this.renderer.render(this.scene, this.camera);
    this.remainingBurstFrames -= 1;

    const settled =
      Math.abs(this.targetYaw - this.currentYaw) < 0.002 &&
      Math.abs(this.targetPitch - this.currentPitch) < 0.002;

    if (this.remainingBurstFrames > 0 || !settled) {
      if (this.remainingBurstFrames <= -120) {
        this.currentYaw = this.targetYaw;
        this.currentPitch = this.targetPitch;
        return;
      }
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        this.rafId = window.requestAnimationFrame(() => this.stepAnimation());
      }
    }
  }

  private renderSingleFrame(): void {
    if (!this.renderer || !this.scene || !this.camera || !this.rootGroup) return;
    this.rootGroup.rotation.y = this.currentYaw;
    this.rootGroup.rotation.x = this.currentPitch;
    this.renderer.render(this.scene, this.camera);
  }
}
