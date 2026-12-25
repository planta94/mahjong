import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE_KIT from '../../../../shared/three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeLikeRenderer,
} from '../../../../shared/three/three-renderer.token';
import { MALAYSIA_BOARD_DATA } from '../../data/monopoly-board.data';
import { MonopolyPlayerView } from '../../models/monopoly.model';
import { Monopoly3dBoardComponent } from './monopoly-3d-board.component';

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

function buildView(overrides: Partial<MonopolyPlayerView> = {}): MonopolyPlayerView {
  return {
    phase: 'roll',
    activeSeat: 0,
    currentRound: 1,
    maxRounds: 20,
    winCondition: 'roundLimit',
    auctionEnabled: true,
    jackpotPot: 250,
    lastDice: [3, 5],
    doublesStreak: 0,
    extraTurnAllowed: false,
    activeCard: null,
    activeAuction: null,
    pendingTrade: null,
    lastTradeOutcome: null,
    debtTarget: null,
    winnerSeat: null,
    gameOverReason: null,
    nasibDeckCount: 14,
    danaDeckCount: 14,
    logs: [],
    players: [
      {
        seat: 0,
        name: 'Alice',
        color: '#ef4444',
        cash: 1500,
        position: 1,
        inJail: false,
        jailTurns: 0,
        outOfJailCards: 0,
        bankrupt: false,
      },
      {
        seat: 1,
        name: 'Bob',
        color: '#3b82f6',
        cash: 1200,
        position: 1,
        inJail: false,
        jailTurns: 0,
        outOfJailCards: 0,
        bankrupt: false,
      },
      {
        seat: 2,
        name: 'Cathy',
        color: '#10b981',
        cash: 0,
        position: 5,
        inJail: false,
        jailTurns: 0,
        outOfJailCards: 0,
        bankrupt: true,
      },
    ],
    properties: [
      [1, { ownerSeat: 0, houses: 2, isMortgaged: false }],
      [3, { ownerSeat: 1, houses: 5, isMortgaged: false }],
      [6, { ownerSeat: 0, houses: 0, isMortgaged: true }],
    ],
    ...overrides,
  };
}

describe('Monopoly3dBoardComponent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits readyChange(false) when WebGL renderer creation returns null', async () => {
    await TestBed.configureTestingModule({
      imports: [Monopoly3dBoardComponent],
      providers: [
        { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
        { provide: THREE_RENDERER_FACTORY, useValue: () => null },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Monopoly3dBoardComponent);
    const readyStates: boolean[] = [];
    fixture.componentInstance.readyChange.subscribe((r) => readyStates.push(r));
    fixture.componentRef.setInput('view', buildView());
    fixture.componentRef.setInput('spaces', MALAYSIA_BOARD_DATA);
    fixture.detectChanges();

    expect(fixture.componentInstance.webglReady()).toBe(false);
    expect(readyStates).toEqual([false]);
    expect(fixture.componentInstance.groupHex('dark_blue')).toMatch(/^#[0-9a-fA-F]{6}$/);
    expect(fixture.componentInstance.groupHex(undefined)).toBe('#94a3b8');
    fixture.destroy();
  });

  it('builds the 40-space 3D board, renders houses/hotels/pawns/dice, supports orbit, camera presets, raycast click, and disposes cleanly', async () => {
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
        imports: [Monopoly3dBoardComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => Promise.resolve(THREE_KIT) },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Monopoly3dBoardComponent);
      const comp = fixture.componentInstance;
      const readyStates: boolean[] = [];
      const clickedSpaces: number[] = [];
      comp.readyChange.subscribe((r) => readyStates.push(r));
      comp.spaceClicked.subscribe((s) => clickedSpaces.push(s));

      fixture.componentRef.setInput('view', buildView());
      fixture.componentRef.setInput('spaces', MALAYSIA_BOARD_DATA);
      fixture.componentRef.setInput('rolling', true);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(comp.webglReady()).toBe(true);
      expect(readyStates).toEqual([true]);

      // Trigger resize and animation frames (dice tumble + pawn glide)
      if (triggerResize) (triggerResize as () => void)();
      for (let i = 0; i < 30; i++) {
        const cb = rafQueue.shift();
        if (cb) cb(i * 16);
      }
      expect(stats.renders).toBeGreaterThan(5);

      // Camera presets
      comp.setCameraPreset('follow');
      expect(comp.camPreset()).toBe('follow');
      comp.setCameraPreset('top');
      expect(comp.camPreset()).toBe('top');
      comp.setCameraPreset('iso');
      expect(comp.camPreset()).toBe('iso');

      // Update pawn position & reactive sync
      fixture.componentRef.setInput(
        'view',
        buildView({
          lastDice: [6, 6],
          players: buildView().players.map((p) => (p.seat === 0 ? { ...p, position: 15 } : p)),
        })
      );
      fixture.componentRef.setInput('rolling', false);
      fixture.detectChanges();
      const cbAfterSync = rafQueue.shift();
      if (cbAfterSync) cbAfterSync(400);

      // Pointer drag orbit & wheel zoom
      const vp = (fixture.nativeElement as HTMLElement).querySelector('.mono-3d-viewport') as HTMLElement;
      vi.spyOn(vp, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 600,
        height: 600,
        right: 600,
        bottom: 600,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });
      comp.onPointerDown({ pointerId: 1, clientX: 100, clientY: 100 } as PointerEvent);
      comp.onPointerMove({ pointerId: 1, clientX: 160, clientY: 130 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1, clientX: 160, clientY: 130 } as PointerEvent);
      expect(clickedSpaces).toEqual([]);

      // 2-finger mobile pinch-to-zoom
      comp.onPointerDown({ pointerId: 1, clientX: 100, clientY: 200 } as PointerEvent);
      comp.onPointerDown({ pointerId: 2, clientX: 200, clientY: 200 } as PointerEvent);
      comp.onPointerMove({ pointerId: 2, clientX: 280, clientY: 200 } as PointerEvent);
      comp.onPointerUp({ pointerId: 2, clientX: 280, clientY: 200 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1, clientX: 100, clientY: 200 } as PointerEvent);
      expect(clickedSpaces).toEqual([]);

      const wheelEvt = { deltaY: 120, preventDefault: vi.fn() } as unknown as WheelEvent;
      comp.onWheel(wheelEvt);
      expect(wheelEvt.preventDefault).toHaveBeenCalledTimes(1);

      // Raycast hover & click on space 3
      const fakeHit = { object: { userData: { spaceIndex: 3 } } };
      vi.spyOn(THREE_KIT.Raycaster.prototype, 'intersectObjects').mockReturnValue(
        [fakeHit] as unknown as ReturnType<THREE_KIT.Raycaster['intersectObjects']>
      );
      comp.onPointerMove({ clientX: 300, clientY: 300 } as PointerEvent);
      expect(comp.hoveredSpaceIndex()).toBe(3);
      expect(comp.hoveredSpace()?.index).toBe(3);

      comp.onPointerDown({ clientX: 300, clientY: 300 } as PointerEvent);
      comp.onPointerUp({ clientX: 301, clientY: 300 } as PointerEvent);
      expect(clickedSpaces).toEqual([3]);

      comp.onPointerLeave();
      expect(comp.hoveredSpaceIndex()).toBeNull();

      fixture.destroy();
      expect(stats.disposed).toBe(1);
    } finally {
      globalThis.ResizeObserver = origResizeObserver;
    }
  });

  it('renders static frame without rAF loop under prefers-reduced-motion', async () => {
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
        imports: [Monopoly3dBoardComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Monopoly3dBoardComponent);
      fixture.componentRef.setInput('view', buildView());
      fixture.componentRef.setInput('spaces', MALAYSIA_BOARD_DATA);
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
