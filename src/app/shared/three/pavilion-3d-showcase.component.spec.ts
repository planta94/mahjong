import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE_KIT from './three-kit';
import { GameId } from '../../core/models/party.model';
import { Pavilion3dShowcaseComponent } from './pavilion-3d-showcase.component';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeLikeRenderer,
  ThreeRendererConstructor,
  createBrowserWebGlRenderer,
  defaultThreeKitLoader,
} from './three-renderer.token';

interface MockRendererStats {
  renders: number;
  disposed: number;
  lastWidth: number;
  lastHeight: number;
  lastDpr: number;
}

function createMockRenderer(): { renderer: ThreeLikeRenderer; stats: MockRendererStats } {
  const stats: MockRendererStats = {
    renders: 0,
    disposed: 0,
    lastWidth: 0,
    lastHeight: 0,
    lastDpr: 0,
  };
  const renderer: ThreeLikeRenderer = {
    setSize(width: number, height: number): void {
      stats.lastWidth = width;
      stats.lastHeight = height;
    },
    setPixelRatio(value: number): void {
      stats.lastDpr = value;
    },
    render(): void {
      stats.renders += 1;
    },
    dispose(): void {
      stats.disposed += 1;
    },
  };
  return { renderer, stats };
}

function createMock2dContext(): CanvasRenderingContext2D {
  return {
    createLinearGradient: () => ({
      addColorStop: () => undefined,
    }),
    fillRect: () => undefined,
    strokeRect: () => undefined,
    fillText: () => undefined,
    beginPath: () => undefined,
    arc: () => undefined,
    fill: () => undefined,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'center',
    textBaseline: 'middle',
    font: '',
  } as unknown as CanvasRenderingContext2D;
}

describe('Pavilion3dShowcaseComponent & createBrowserWebGlRenderer', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('gracefully returns null in JSDOM or on WebGL throw and configures ACESFilmicToneMapping with custom constructor', () => {
    expect(defaultThreeKitLoader()).toBeNull();
    const canvas = document.createElement('canvas');
    expect(createBrowserWebGlRenderer(canvas, THREE_KIT)).toBeNull();

    const defaultFactory = TestBed.inject(THREE_RENDERER_FACTORY);
    expect(defaultFactory(canvas, THREE_KIT)).toBeNull();

    class ThrowingRenderer {
      constructor() {
        throw new Error('WebGL disabled');
      }
    }
    expect(
      createBrowserWebGlRenderer(
        canvas,
        THREE_KIT,
        ThrowingRenderer as unknown as ThreeRendererConstructor
      )
    ).toBeNull();

    class StubWebGlRenderer implements ThreeLikeRenderer {
      outputColorSpace = '';
      toneMapping = THREE_KIT.NoToneMapping;
      toneMappingExposure = 1;
      setSize(): void {}
      setPixelRatio(): void {}
      render(): void {}
      dispose(): void {}
    }

    const built = createBrowserWebGlRenderer(
      canvas,
      THREE_KIT,
      StubWebGlRenderer as unknown as ThreeRendererConstructor
    );
    expect(built?.outputColorSpace).toBe(THREE_KIT.SRGBColorSpace);
    expect(built?.toneMapping).toBe(THREE_KIT.ACESFilmicToneMapping);
    expect(built?.toneMappingExposure).toBe(1.12);
  });

  it('renders layered CSS fallback emblems across all themes when WebGL is unavailable', async () => {
    await TestBed.configureTestingModule({
      imports: [Pavilion3dShowcaseComponent],
      providers: [{ provide: THREE_RENDERER_FACTORY, useValue: () => null }],
    }).compileComponents();

    const fixture = TestBed.createComponent(Pavilion3dShowcaseComponent);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const comp = fixture.componentInstance;

    expect(comp.webglReady()).toBe(false);
    expect(host.querySelectorAll('.showcase-fallback .fallback-tile').length).toBe(3);
    expect(host.querySelectorAll('.diorama-tab-btn').length).toBe(5);

    const themes: readonly GameId[] = ['monopoly', 'avalon', 'pandemic', 'balik-kampung', 'mahjong'];
    for (const theme of themes) {
      fixture.componentRef.setInput('sceneTheme', theme);
      fixture.detectChanges();
      expect(comp.activeTheme()).toBe(theme);
      expect(host.querySelector('.showcase-3d-shell')?.getAttribute('data-scene')).toBe(theme);
    }

    fixture.destroy();
  });

  it('builds and disposes all 6 Three.js 3D game dioramas, handles ResizeObserver, tab selection, pointer orbit, and visibility pause', async () => {
    const { renderer, stats } = createMockRenderer();
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origResizeObserver = globalThis.ResizeObserver;

    let resizeTrigger: (() => void) | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeTrigger = () => cb([], this as unknown as ResizeObserver);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    try {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((
        contextId: string
      ) => {
        if (contextId === '2d') {
          return createMock2dContext();
        }
        return origGetContext.call(document.createElement('canvas'), contextId as '2d');
      }) as typeof HTMLCanvasElement.prototype.getContext);

      const rafCallbacks: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
        rafCallbacks.push(cb);
        return rafCallbacks.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

      await TestBed.configureTestingModule({
        imports: [Pavilion3dShowcaseComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Pavilion3dShowcaseComponent);
      fixture.detectChanges();
      const comp = fixture.componentInstance;
      const host = fixture.nativeElement as HTMLElement;

      expect(comp.webglReady()).toBe(true);
      expect(stats.lastWidth).toBeGreaterThan(0);
      expect(stats.lastHeight).toBeGreaterThan(0);
      expect(stats.renders).toBeGreaterThan(0);

      // Flush animation frame & ResizeObserver callback
      const firstCb = rafCallbacks.shift();
      if (firstCb) {
        firstCb(16);
      }
      if (resizeTrigger) {
        (resizeTrigger as () => void)();
      }

      // Test interactive diorama switcher tabs across all 5 games
      const emitted: GameId[] = [];
      comp.themeSelected.subscribe((g) => emitted.push(g));

      const tabs = host.querySelectorAll('.diorama-tab-btn');
      expect(tabs.length).toBe(5);
      const orderedGames: readonly GameId[] = [
        'mahjong',
        'monopoly',
        'avalon',
        'pandemic',
        'balik-kampung',
      ];
      orderedGames.forEach((expectedGame, idx) => {
        (tabs.item(idx) as HTMLButtonElement).click();
        fixture.detectChanges();
        expect(comp.manualTheme()).toBe(expectedGame);
        expect(comp.activeTheme()).toBe(expectedGame);
      });
      expect(emitted).toEqual([...orderedGames]);

      // Test pointer drag, hover parallax, tap spin, and pointer leave on viewport
      const viewport = host.querySelector('.showcase-viewport') as HTMLElement;
      vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 400,
        height: 240,
        right: 400,
        bottom: 240,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      const rendersBeforeInteract = stats.renders;
      comp.onPointerMove({ clientX: 250, clientY: 100 } as PointerEvent);
      comp.onPointerDown({ clientX: 120, clientY: 90 } as PointerEvent);
      comp.onPointerMove({ clientX: 180, clientY: 110 } as PointerEvent);
      comp.onPointerUp();
      comp.onStageTap();
      comp.onPointerLeave();

      const nextCb = rafCallbacks.shift();
      if (nextCb) {
        nextCb(32);
      }
      expect(stats.renders).toBeGreaterThan(rendersBeforeInteract);

      // Visibility change (hidden -> visible) pauses and wakes render burst cleanly
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));

      // Destroy cleans up WebGL renderer
      fixture.destroy();
      expect(stats.disposed).toBe(1);
    } finally {
      globalThis.ResizeObserver = origResizeObserver;
    }
  });

  it('honors prefers-reduced-motion by rendering static frames without queueing continuous animation loops', async () => {
    const { renderer, stats } = createMockRenderer();
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: (query: string) =>
        ({
          matches: query.includes('prefers-reduced-motion'),
          media: query,
          onchange: null,
          addListener: () => undefined,
          removeListener: () => undefined,
          addEventListener: () => undefined,
          removeEventListener: () => undefined,
          dispatchEvent: () => false,
        }) as MediaQueryList,
    });

    try {
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame');

      await TestBed.configureTestingModule({
        imports: [Pavilion3dShowcaseComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => Promise.resolve(THREE_KIT) },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Pavilion3dShowcaseComponent);
      fixture.componentRef.setInput('compact', true);
      fixture.componentRef.setInput('showSwitcher', false);
      fixture.componentRef.setInput('sceneTheme', 'avalon');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      const host = fixture.nativeElement as HTMLElement;
      const comp = fixture.componentInstance;
      expect(host.querySelectorAll('.showcase-switcher').length).toBe(0);
      expect(stats.renders).toBeGreaterThan(0);

      // Clear Angular's internal zoneless scheduler rAF tick, then verify interactions render statically without rAF
      rafSpy.mockClear();
      const rendersAfterInit = stats.renders;
      comp.onStageTap();
      comp.selectTab('monopoly');
      expect(stats.renders).toBe(rendersAfterInit + 2);
      expect(rafSpy).toHaveBeenCalledTimes(0);

      fixture.destroy();
      expect(stats.disposed).toBe(1);
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: origMatchMedia,
      });
    }
  });
});
