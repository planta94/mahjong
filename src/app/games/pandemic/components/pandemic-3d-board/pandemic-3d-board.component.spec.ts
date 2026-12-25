import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE_KIT from '../../../../shared/three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeLikeRenderer,
} from '../../../../shared/three/three-renderer.token';
import { PandemicPlayerView } from '../../models/pandemic.model';
import { Pandemic3dBoardComponent } from './pandemic-3d-board.component';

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

function buildPandemicView(): PandemicPlayerView {
  return {
    gameId: 'pandemic',
    phase: 'actions',
    difficulty: 'standard',
    activeSeat: 0,
    mySeat: 0,
    actionsRemaining: 4,
    outbreakCount: 1,
    infectionRateIndex: 0,
    oneQuietNightActive: false,
    playerDeckCount: 38,
    playerDiscard: [],
    infectionDeckCount: 40,
    infectionDiscard: [],
    pendingEpidemicCityId: null,
    cubesRemaining: new Map([
      ['blue', 22],
      ['yellow', 23],
      ['black', 24],
      ['red', 21],
    ]),
    cureStatus: new Map([
      ['blue', 'uncured'],
      ['yellow', 'uncured'],
      ['black', 'uncured'],
      ['red', 'uncured'],
    ]),
    researchStations: ['atlanta'],
    cityCubes: new Map([
      ['atlanta', { blue: 2, yellow: 0, black: 0, red: 0 }],
      ['tokyo', { blue: 0, yellow: 0, black: 0, red: 3 }],
      ['cairo', { blue: 0, yellow: 0, black: 1, red: 0 }],
      ['lima', { blue: 0, yellow: 1, black: 0, red: 0 }],
    ]),
    players: [
      {
        seat: 0,
        name: 'Dr. Lee',
        role: 'medic',
        cityId: 'atlanta',
        cards: [],
        operationsExpertFlightUsed: false,
        storedEventCard: null,
      },
      {
        seat: 1,
        name: 'Dr. Tan',
        role: 'scientist',
        cityId: 'atlanta',
        cards: [],
        operationsExpertFlightUsed: false,
        storedEventCard: null,
      },
    ],
    discardQueue: [],
    forecastCards: null,
    winner: null,
    winReason: null,
    lossReason: null,
    logs: [],
  };
}

describe('Pandemic3dBoardComponent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits readyChange(false) when WebGL is unavailable', async () => {
    await TestBed.configureTestingModule({
      imports: [Pandemic3dBoardComponent],
      providers: [
        { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
        { provide: THREE_RENDERER_FACTORY, useValue: () => null },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Pandemic3dBoardComponent);
    const states: boolean[] = [];
    fixture.componentInstance.readyChange.subscribe((r) => states.push(r));
    fixture.componentRef.setInput('view', buildPandemicView());
    fixture.detectChanges();

    expect(fixture.componentInstance.webglReady()).toBe(false);
    expect(states).toEqual([false]);
    fixture.destroy();
  });

  it('renders 3D extruded continents, 48 city beacons, disease cubes, stations, specialist pawns, raycast clicks, and disposes cleanly', async () => {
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
      const rafQueue: FrameRequestCallback[] = [];
      vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => {
        rafQueue.push(cb);
        return rafQueue.length;
      });
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

      await TestBed.configureTestingModule({
        imports: [Pandemic3dBoardComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => Promise.resolve(THREE_KIT) },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Pandemic3dBoardComponent);
      const comp = fixture.componentInstance;
      const clickedCities: string[] = [];
      comp.cityClicked.subscribe((id) => clickedCities.push(id));

      fixture.componentRef.setInput('view', buildPandemicView());
      fixture.componentRef.setInput('selectedCityId', 'atlanta');
      fixture.componentRef.setInput('selectedRegion', 'blue');
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(comp.webglReady()).toBe(true);
      if (triggerResize) (triggerResize as () => void)();
      for (let i = 0; i < 6; i++) {
        const cb = rafQueue.shift();
        if (cb) cb(i * 16);
      }
      expect(stats.renders).toBeGreaterThan(2);

      // Camera presets & wheel
      comp.setPreset('top');
      expect(comp.camPreset()).toBe('top');
      comp.setPreset('warroom');
      expect(comp.camPreset()).toBe('warroom');

      const wheelEvt = { deltaY: -120, preventDefault: vi.fn() } as unknown as WheelEvent;
      comp.onWheel(wheelEvt);
      expect(wheelEvt.preventDefault).toHaveBeenCalledTimes(1);

      // Drag & raycast hover/click on Tokyo (3 cubes) and London (clear)
      const vp = (fixture.nativeElement as HTMLElement).querySelector('.pan-3d-viewport') as HTMLElement;
      vi.spyOn(vp, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 720,
        height: 400,
        right: 720,
        bottom: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      comp.onPointerDown({ pointerId: 1, clientX: 80, clientY: 80 } as PointerEvent);
      comp.onPointerMove({ pointerId: 1, clientX: 150, clientY: 110 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1, clientX: 150, clientY: 110 } as PointerEvent);
      comp.onPointerDown({ pointerId: 1, clientX: 100, clientY: 150 } as PointerEvent);
      comp.onPointerDown({ pointerId: 2, clientX: 220, clientY: 150 } as PointerEvent);
      comp.onPointerMove({ pointerId: 2, clientX: 300, clientY: 150 } as PointerEvent);
      comp.onPointerUp({ pointerId: 2, clientX: 300, clientY: 150 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1, clientX: 100, clientY: 150 } as PointerEvent);
      expect(clickedCities).toEqual([]);

      const hitSpy = vi.spyOn(THREE_KIT.Raycaster.prototype, 'intersectObjects');
      hitSpy.mockReturnValue(
        [{ object: { userData: { cityId: 'tokyo' } } }] as unknown as ReturnType<
          THREE_KIT.Raycaster['intersectObjects']
        >
      );
      comp.onPointerMove({ clientX: 300, clientY: 200 } as PointerEvent);
      expect(comp.hoveredCity()?.id).toBe('tokyo');
      expect(comp.hoveredCubeSummary()).toBe('☣️ 3 cubes');

      comp.onPointerDown({ clientX: 300, clientY: 200 } as PointerEvent);
      comp.onPointerUp({ clientX: 301, clientY: 200 } as PointerEvent);
      expect(clickedCities).toEqual(['tokyo']);

      hitSpy.mockReturnValue(
        [{ object: { userData: { cityId: 'london' } } }] as unknown as ReturnType<
          THREE_KIT.Raycaster['intersectObjects']
        >
      );
      comp.onPointerMove({ clientX: 280, clientY: 180 } as PointerEvent);
      expect(comp.hoveredCubeSummary()).toBe('Clear');

      comp.onPointerLeave();
      expect(comp.hoveredCity()).toBeNull();

      fixture.destroy();
      expect(stats.disposed).toBe(1);
    } finally {
      globalThis.ResizeObserver = origResizeObserver;
    }
  });

  it('honors prefers-reduced-motion without scheduling rAF', async () => {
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
        imports: [Pandemic3dBoardComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Pandemic3dBoardComponent);
      fixture.componentRef.setInput('view', buildPandemicView());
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
