import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayerPublicState } from '../../core/models/mahjong.model';
import * as THREE_KIT from '../../shared/three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeLikeRenderer,
} from '../../shared/three/three-renderer.token';
import { Mahjong3dTableComponent } from './mahjong-3d-table.component';

function createMockRenderer(): {
  renderer: ThreeLikeRenderer;
  stats: { renders: number; disposed: number };
} {
  const stats = { renders: 0, disposed: 0 };
  const renderer: ThreeLikeRenderer = {
    setSize(): void {},
    setPixelRatio(): void {},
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
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    fillRect: () => undefined,
    strokeRect: () => undefined,
    fillText: () => undefined,
    beginPath: () => undefined,
    arc: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'center',
    textBaseline: 'middle',
    font: '',
  } as unknown as CanvasRenderingContext2D;
}

function makePlayer(overrides: Partial<PlayerPublicState> = {}): PlayerPublicState {
  return {
    seat: 1,
    seatWind: 1,
    handCount: 13,
    hand: null,
    discards: ['m1#0'],
    melds: [{ type: 'pong', codes: ['p5', 'p5', 'p5'], tileIds: ['p5#0', 'p5#1', 'p5#2'], concealed: false }],
    bonus: ['f1#0'],
    lastDrawnId: null,
    ...overrides,
  };
}

describe('Mahjong3dTableComponent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits readyChange(false) when WebGL is unavailable', async () => {
    await TestBed.configureTestingModule({
      imports: [Mahjong3dTableComponent],
      providers: [
        { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
        { provide: THREE_RENDERER_FACTORY, useValue: () => null },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Mahjong3dTableComponent);
    const states: boolean[] = [];
    fixture.componentInstance.readyChange.subscribe((r) => states.push(r));
    fixture.detectChanges();

    expect(fixture.componentInstance.webglReady()).toBe(false);
    expect(states).toEqual([false]);
    fixture.destroy();
  });

  it('renders 3D Mahjong table, opponent walls, exposed melds, painted discard river tiles, camera orbit & disposal', async () => {
    const { renderer, stats } = createMockRenderer();
    const origResizeObserver = globalThis.ResizeObserver;
    let triggerResize: (() => void) | null = null;
    class MockRO {
      constructor(cb: ResizeObserverCallback) {
        triggerResize = () => cb([], this as unknown as ResizeObserver);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
    globalThis.ResizeObserver = MockRO as unknown as typeof ResizeObserver;

    try {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((id: string) =>
        id === '2d' ? createMock2dContext() : null) as typeof HTMLCanvasElement.prototype.getContext);

      const rafQueue: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

      await TestBed.configureTestingModule({
        imports: [Mahjong3dTableComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => Promise.resolve(THREE_KIT) },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Mahjong3dTableComponent);
      const comp = fixture.componentInstance;
      const ready: boolean[] = [];
      comp.readyChange.subscribe((r) => ready.push(r));

      fixture.componentRef.setInput('activeDir', 'right');
      fixture.componentRef.setInput('roundWindGlyph', '東');
      fixture.componentRef.setInput('wallCount', 58);
      fixture.componentRef.setInput('isThreePlayer', false);
      fixture.componentRef.setInput('topPlayer', makePlayer({ seat: 2, hand: ['m1#0', 's3#0', 'jk#0'] }));
      fixture.componentRef.setInput('leftPlayer', makePlayer({ seat: 3 }));
      fixture.componentRef.setInput('rightPlayer', makePlayer({ seat: 1 }));
      fixture.componentRef.setInput('selfPlayer', makePlayer({ seat: 0 }));
      fixture.componentRef.setInput('discardPool', [
        'm1#0',
        'p2#0',
        's3#0',
        'we#0',
        'dr#0',
        'dg#0',
        'dw#0',
        'jk#0',
        'an1#0',
      ]);
      fixture.componentRef.setInput('lastDiscardId', 'an1#0');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(comp.webglReady()).toBe(true);
      expect(ready).toEqual([true]);

      if (triggerResize) (triggerResize as () => void)();
      for (let i = 0; i < 6; i++) {
        const cb = rafQueue.shift();
        if (cb) cb(i * 16);
      }
      expect(stats.renders).toBeGreaterThan(2);

      // Camera presets, drag orbit & wheel zoom
      comp.setPreset('top');
      expect(comp.camPreset()).toBe('top');
      comp.setPreset('seat');
      expect(comp.camPreset()).toBe('seat');

      comp.onPointerDown({ pointerId: 1, clientX: 80, clientY: 80 } as PointerEvent);
      comp.onPointerMove({ pointerId: 1, clientX: 120, clientY: 100 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1 } as PointerEvent);
      // 2-finger mobile pinch-to-zoom
      comp.onPointerDown({ pointerId: 1, clientX: 80, clientY: 100 } as PointerEvent);
      comp.onPointerDown({ pointerId: 2, clientX: 180, clientY: 100 } as PointerEvent);
      comp.onPointerMove({ pointerId: 2, clientX: 240, clientY: 100 } as PointerEvent);
      comp.onPointerUp();
      const wheelEvt = { deltaY: -100, preventDefault: vi.fn() } as unknown as WheelEvent;
      comp.onWheel(wheelEvt);
      expect(wheelEvt.preventDefault).toHaveBeenCalledTimes(1);

      // Switch to 3P mode
      fixture.componentRef.setInput('isThreePlayer', true);
      fixture.componentRef.setInput('activeDir', 'left');
      fixture.componentRef.setInput('wallCount', 42);
      fixture.detectChanges();

      fixture.destroy();
      expect(stats.disposed).toBe(1);
    } finally {
      globalThis.ResizeObserver = origResizeObserver;
    }
  });

  it('renders synchronously under prefers-reduced-motion without queueing rAF', async () => {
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
        imports: [Mahjong3dTableComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Mahjong3dTableComponent);
      fixture.detectChanges();
      rafSpy.mockClear();
      const before = stats.renders;
      fixture.componentInstance.onWheel({ deltaY: 100, preventDefault: vi.fn() } as unknown as WheelEvent);
      expect(stats.renders).toBe(before + 1);
      expect(rafSpy).toHaveBeenCalledTimes(0);

      fixture.destroy();
    } finally {
      Object.defineProperty(window, 'matchMedia', {
        configurable: true,
        writable: true,
        value: origMatchMedia,
      });
    }
  });
});
