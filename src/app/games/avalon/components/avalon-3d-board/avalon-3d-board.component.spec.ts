import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE_KIT from '../../../../shared/three/three-kit';
import {
  THREE_KIT_LOADER,
  THREE_RENDERER_FACTORY,
  ThreeLikeRenderer,
} from '../../../../shared/three/three-renderer.token';
import { AvalonPlayerView } from '../../models/avalon.model';
import { Avalon3dBoardComponent } from './avalon-3d-board.component';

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

function buildAvalonView(): AvalonPlayerView {
  return {
    phase: 'team_proposal',
    numPlayers: 6,
    viewerSeat: 0,
    rules: {
      numPlayers: 6,
      roleConfig: { percival: true, morgana: true, mordred: false, oberon: false },
      enableLadyOfLake: true,
    },
    myRole: 'merlin',
    myLoyalty: 'good',
    currentQuest: 3,
    voteTrack: 2,
    currentLeader: 0,
    proposedTeam: [1],
    lastVoteReveal: null,
    lastQuestReveal: null,
    questHistory: [],
    proposalHistory: [],
    ladyHistory: [],
    nightVision: new Map([[0, 'self']]),
    privateLadyResult: null,
    winner: null,
    winReason: null,
    finalRoles: null,
    logs: [],
    legalActions: {
      canPropose: true,
      requiredTeamSize: 3,
      canVote: false,
      hasVoted: false,
      canSubmitQuestCard: false,
      hasSubmittedQuestCard: false,
      canOnlyPass: true,
      canUseLady: false,
      eligibleLadyTargets: [],
      canAssassinate: false,
      eligibleAssassinationTargets: [],
    },
    players: [
      { seat: 0, name: 'Arthur', isBot: false, connected: true, isLeader: true, onProposedTeam: false, hasLadyToken: false, hasUsedLady: false },
      { seat: 1, name: 'Lancelot', isBot: true, connected: true, isLeader: false, onProposedTeam: true, hasLadyToken: false, hasUsedLady: false },
      { seat: 2, name: 'Guinevere', isBot: true, connected: true, isLeader: false, onProposedTeam: false, hasLadyToken: true, hasUsedLady: false },
      { seat: 3, name: 'Gawain', isBot: true, connected: true, isLeader: false, onProposedTeam: false, hasLadyToken: false, hasUsedLady: false },
      { seat: 4, name: 'Percival', isBot: true, connected: true, isLeader: false, onProposedTeam: false, hasLadyToken: false, hasUsedLady: false },
      { seat: 5, name: 'Mordred', isBot: true, connected: true, isLeader: false, onProposedTeam: false, hasLadyToken: false, hasUsedLady: false },
    ],
  };
}

describe('Avalon3dBoardComponent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('emits readyChange(false) when WebGL is unavailable', async () => {
    await TestBed.configureTestingModule({
      imports: [Avalon3dBoardComponent],
      providers: [
        { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
        { provide: THREE_RENDERER_FACTORY, useValue: () => null },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(Avalon3dBoardComponent);
    const states: boolean[] = [];
    fixture.componentInstance.readyChange.subscribe((r) => states.push(r));
    fixture.componentRef.setInput('view', buildAvalonView());
    fixture.detectChanges();

    expect(fixture.componentInstance.webglReady()).toBe(false);
    expect(states).toEqual([false]);
    fixture.destroy();
  });

  it('builds 3D Round Table with Grail, Excalibur, Quest Medallions, raycast-clickable Knights, orbit, and disposes cleanly', async () => {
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
        imports: [Avalon3dBoardComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => Promise.resolve(THREE_KIT) },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Avalon3dBoardComponent);
      const comp = fixture.componentInstance;
      const clickedSeats: number[] = [];
      comp.seatClicked.subscribe((s) => clickedSeats.push(s));

      fixture.componentRef.setInput('view', buildAvalonView());
      fixture.componentRef.setInput('selectedSeats', [0, 2]);
      fixture.componentRef.setInput('questStates', ['success', 'fail', 'current', 'pending', 'pending']);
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
      comp.setPreset('sanctum');
      expect(comp.camPreset()).toBe('sanctum');
      const wheelEvt = { deltaY: 100, preventDefault: vi.fn() } as unknown as WheelEvent;
      comp.onWheel(wheelEvt);
      expect(wheelEvt.preventDefault).toHaveBeenCalledTimes(1);

      // Viewport rect + drag + raycast hover/click
      const vp = (fixture.nativeElement as HTMLElement).querySelector('.avalon-3d-viewport') as HTMLElement;
      vi.spyOn(vp, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 560,
        height: 440,
        right: 560,
        bottom: 440,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      });

      comp.onPointerDown({ pointerId: 1, clientX: 100, clientY: 100 } as PointerEvent);
      comp.onPointerMove({ pointerId: 1, clientX: 140, clientY: 120 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1, clientX: 140, clientY: 120 } as PointerEvent);
      comp.onPointerDown({ pointerId: 1, clientX: 100, clientY: 100 } as PointerEvent);
      comp.onPointerDown({ pointerId: 2, clientX: 220, clientY: 100 } as PointerEvent);
      comp.onPointerMove({ pointerId: 2, clientX: 290, clientY: 100 } as PointerEvent);
      comp.onPointerUp({ pointerId: 2, clientX: 290, clientY: 100 } as PointerEvent);
      comp.onPointerUp({ pointerId: 1, clientX: 100, clientY: 100 } as PointerEvent);
      expect(clickedSeats).toEqual([]);

      const fakeHit = { object: { userData: { seat: 2 } } };
      vi.spyOn(THREE_KIT.Raycaster.prototype, 'intersectObjects').mockReturnValue(
        [fakeHit] as unknown as ReturnType<THREE_KIT.Raycaster['intersectObjects']>
      );
      comp.onPointerMove({ clientX: 240, clientY: 200 } as PointerEvent);
      expect(comp.hoveredSeat()).toBe(2);
      expect(comp.hoveredSeatName()).toBe('#3 Guinevere');

      comp.onPointerDown({ clientX: 240, clientY: 200 } as PointerEvent);
      comp.onPointerUp({ clientX: 241, clientY: 200 } as PointerEvent);
      expect(clickedSeats).toEqual([2]);

      comp.onPointerLeave();
      expect(comp.hoveredSeat()).toBeNull();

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
        imports: [Avalon3dBoardComponent],
        providers: [
          { provide: THREE_KIT_LOADER, useValue: () => THREE_KIT },
          { provide: THREE_RENDERER_FACTORY, useValue: () => renderer },
        ],
      }).compileComponents();

      const fixture = TestBed.createComponent(Avalon3dBoardComponent);
      fixture.componentRef.setInput('view', buildAvalonView());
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
