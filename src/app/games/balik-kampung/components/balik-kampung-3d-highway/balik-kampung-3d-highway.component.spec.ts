import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE_KIT from '../../../../shared/three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeLikeRenderer,
} from '../../../../shared/three/three-renderer.token';
import {
  ActiveRoadCard,
  BalikKampungPublicPlayer,
  ReachableMoveOption,
} from '../../models/balik-kampung.model';
import { BalikKampung3dHighwayComponent } from './balik-kampung-3d-highway.component';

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
    fillRect: () => undefined,
    strokeRect: () => undefined,
    fillText: () => undefined,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'center',
    textBaseline: 'middle',
    font: '',
  } as unknown as CanvasRenderingContext2D;
}

function buildSegments(): ActiveRoadCard[] {
  return [
    {
      trackOrder: 0,
      awasDisarmed: false,
      hasHazardCone: false,
      card: {
        cardId: 'start',
        kind: 'START',
        titleKey: 'BK.START',
        km: 300,
        hasInterchange: true,
        isDownhill: false,
        right: ['CLEAR', 'AWAS'],
        left: ['RNR', 'CLEAR'],
        trunk: ['WARUNG', 'OBSTACLE'],
      },
    },
    {
      trackOrder: 1,
      awasDisarmed: true,
      hasHazardCone: true,
      card: {
        cardId: 'std-1',
        kind: 'STANDARD',
        titleKey: 'BK.STD',
        km: 250,
        hasInterchange: false,
        isDownhill: true,
        right: ['TOLL', 'CLEAR'],
        left: ['CLEAR', 'SPEED_BUMP'],
        trunk: ['CLEAR', 'CLEAR'],
      },
    },
    {
      trackOrder: 2,
      awasDisarmed: false,
      hasHazardCone: false,
      card: {
        cardId: 'finish',
        kind: 'FINISH',
        titleKey: 'BK.FINISH',
        km: 0,
        hasInterchange: false,
        isDownhill: false,
        right: ['KAMPUNG', 'KAMPUNG'],
        left: ['KAMPUNG', 'KAMPUNG'],
        trunk: ['KAMPUNG', 'KAMPUNG'],
      },
    },
  ];
}

function buildPlayers(): BalikKampungPublicPlayer[] {
  return [
    {
      seat: 0,
      name: 'Ah Chong',
      isBot: false,
      persona: 'red',
      drivetrain: 'ICE',
      pos: { trackOrder: 0, lane: 'LEFT', slot: 0 },
      bladder: 1,
      stress: 1,
      scoutTokens: 1,
      hand: [2, 3, 4],
      discardPile: [],
      isSkipNext: false,
      skippedThisRound: false,
      fuelDumpUsed: false,
      evInstantTorqueReady: false,
      evInstantTorqueActiveThisRound: false,
      evFastChargeBonusReady: 0,
      evFastChargeBonusActiveThisRound: 0,
      mudTrapped: false,
      hasLockedPlan: false,
      myPlannedCard: null,
      myPlannedFuelDump: false,
      revealedCard: null,
      revealedFuelDump: false,
      finishedRank: null,
      finishedRound: null,
      finishedOvershoot: 0,
    },
    {
      seat: 1,
      name: 'Siti',
      isBot: true,
      persona: 'blue',
      drivetrain: 'EV',
      pos: { trackOrder: 1, lane: 'RIGHT', slot: 1 },
      bladder: 0,
      stress: 0,
      scoutTokens: 2,
      hand: [2, 3, 4],
      discardPile: [],
      isSkipNext: false,
      skippedThisRound: false,
      fuelDumpUsed: false,
      evInstantTorqueReady: true,
      evInstantTorqueActiveThisRound: false,
      evFastChargeBonusReady: 0,
      evFastChargeBonusActiveThisRound: 0,
      mudTrapped: false,
      hasLockedPlan: false,
      myPlannedCard: null,
      myPlannedFuelDump: false,
      revealedCard: null,
      revealedFuelDump: false,
      finishedRank: null,
      finishedRound: null,
      finishedOvershoot: 0,
    },
  ];
}

function buildOption(optionId: string, trackOrder: number): ReachableMoveOption {
  return {
    optionId,
    destination: { trackOrder, lane: 'LEFT', slot: 1 },
    isScoutFrontier: false,
    scoutStepsRemaining: 0,
    crossedAwasOrders: [],
    crossedDownhillOrders: [],
    passedTarget: false,
    slipstreamApplied: false,
    pitStopKind: 'NONE',
    enteringSimpangBranch: null,
    overshootSpaces: 0,
    totalEffectiveSpeed: 3,
  };
}

describe('BalikKampung3dHighwayComponent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits readyChange(false) when WebGL is unavailable', async () => {
    await TestBed.configureTestingModule({
      imports: [BalikKampung3dHighwayComponent],
      providers: [
        { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
        { provide: THREE_RENDERER_FACTORY, useValue: () => null },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(BalikKampung3dHighwayComponent);
    const states: boolean[] = [];
    fixture.componentInstance.readyChange.subscribe((r) => states.push(r));
    fixture.componentRef.setInput('segments', buildSegments());
    fixture.componentRef.setInput('players', buildPlayers());
    fixture.detectChanges();

    expect(fixture.componentInstance.webglReady()).toBe(false);
    expect(states).toEqual([false]);
    fixture.destroy();
  });

  it('builds 3D Malaysian PLUS highway with gantries, Rumah Kampung, 3D convoy cars, raycast destination pads, and disposes cleanly', async () => {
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
        imports: [BalikKampung3dHighwayComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => Promise.resolve(THREE_KIT) },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(BalikKampung3dHighwayComponent);
      const comp = fixture.componentInstance;
      const clickedOpts: string[] = [];
      const hoveredOpts: (string | null)[] = [];
      comp.optionClicked.subscribe((o) => clickedOpts.push(o.optionId));
      comp.optionHovered.subscribe((id) => hoveredOpts.push(id));

      const optReach = buildOption('opt-reach-1', 1);
      const optPreview = buildOption('opt-prev-1', 2);

      fixture.componentRef.setInput('segments', buildSegments());
      fixture.componentRef.setInput('players', buildPlayers());
      fixture.componentRef.setInput('mySeat', 0);
      fixture.componentRef.setInput('activeSeat', 0);
      fixture.componentRef.setInput('reachableOptions', [optReach]);
      fixture.componentRef.setInput('previewOptions', [optPreview]);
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

      // Presets & wheel
      comp.setPreset('top');
      expect(comp.camPreset()).toBe('top');
      comp.setPreset('highway');
      expect(comp.camPreset()).toBe('highway');
      const wheelEvt = { deltaY: 120, preventDefault: vi.fn() } as unknown as WheelEvent;
      comp.onWheel(wheelEvt);
      expect(wheelEvt.preventDefault).toHaveBeenCalledTimes(1);

      // Drag orbit + raycast destination pad hover/click
      const vp = (fixture.nativeElement as HTMLElement).querySelector('.bk-3d-viewport') as HTMLElement;
      vi.spyOn(vp, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 780,
        height: 320,
        right: 780,
        bottom: 320,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      comp.onPointerDown({ pointerId: 1, clientX: 100, clientY: 100 } as PointerEvent);
      comp.onPointerMove({ pointerId: 1, clientX: 160, clientY: 120 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1, clientX: 160, clientY: 120 } as PointerEvent);
      comp.onPointerDown({ pointerId: 1, clientX: 100, clientY: 120 } as PointerEvent);
      comp.onPointerDown({ pointerId: 2, clientX: 220, clientY: 120 } as PointerEvent);
      comp.onPointerMove({ pointerId: 2, clientX: 300, clientY: 120 } as PointerEvent);
      comp.onPointerUp({ pointerId: 2, clientX: 300, clientY: 120 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1, clientX: 100, clientY: 120 } as PointerEvent);
      expect(clickedOpts).toEqual([]);

      vi.spyOn(THREE_KIT.Raycaster.prototype, 'intersectObjects').mockReturnValue(
        [{ object: { userData: { optionId: 'opt-reach-1' } } }] as unknown as ReturnType<
          THREE_KIT.Raycaster['intersectObjects']
        >
      );
      comp.onPointerMove({ clientX: 390, clientY: 160 } as PointerEvent);
      expect(comp.hoveredLabel()).toBe('Move to LEFT #1.2');
      expect(hoveredOpts).toContain('opt-reach-1');

      comp.onPointerDown({ clientX: 390, clientY: 160 } as PointerEvent);
      comp.onPointerUp({ clientX: 391, clientY: 160 } as PointerEvent);
      expect(clickedOpts).toEqual(['opt-reach-1']);

      comp.onPointerLeave();
      expect(comp.hoveredLabel()).toBeNull();

      fixture.destroy();
      expect(stats.disposed).toBe(1);
    } finally {
      globalThis.ResizeObserver = origResizeObserver;
    }
  });

  it('honors prefers-reduced-motion without queueing continuous animation frames', async () => {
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
        imports: [BalikKampung3dHighwayComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(BalikKampung3dHighwayComponent);
      fixture.componentRef.setInput('segments', buildSegments());
      fixture.componentRef.setInput('players', buildPlayers());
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
