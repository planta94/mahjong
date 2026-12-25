import { InjectionToken } from '@angular/core';
import type {
  Camera,
  Scene,
  ToneMapping,
  WebGLRendererParameters,
} from './three-kit';

export type ThreeKit = typeof import('./three-kit');

export interface ThreeLikeRenderer {
  setSize(width: number, height: number, updateStyle?: boolean): void;
  setPixelRatio(value: number): void;
  render(scene: Scene, camera: Camera): void;
  dispose(): void;
  outputColorSpace?: string;
  toneMapping?: ToneMapping;
  toneMappingExposure?: number;
}

export type ThreeRendererConstructor = new (
  parameters?: WebGLRendererParameters
) => ThreeLikeRenderer;

export type ThreeRendererFactory = (
  canvas: HTMLCanvasElement,
  kit: ThreeKit
) => ThreeLikeRenderer | null;

export type ThreeKitLoader = () => Promise<ThreeKit | null> | ThreeKit | null;

export function createBrowserWebGlRenderer(
  canvas: HTMLCanvasElement,
  kit: ThreeKit,
  RendererCtor: ThreeRendererConstructor = kit.WebGLRenderer
): ThreeLikeRenderer | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  if (ua.includes('jsdom') && RendererCtor === kit.WebGLRenderer) {
    return null;
  }
  try {
    const renderer = new RendererCtor({
      canvas,
      alpha: true,
      antialias: true,
      powerPreference: 'low-power',
    });
    renderer.outputColorSpace = kit.SRGBColorSpace;
    renderer.toneMapping = kit.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    return renderer;
  } catch {
    return null;
  }
}

export function defaultThreeKitLoader(): Promise<ThreeKit | null> | null {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  if (ua.includes('jsdom')) {
    return null;
  }
  return import('./three-kit');
}

export const THREE_KIT_LOADER = new InjectionToken<ThreeKitLoader>('THREE_KIT_LOADER', {
  providedIn: 'root',
  factory: () => defaultThreeKitLoader,
});

export const THREE_RENDERER_FACTORY = new InjectionToken<ThreeRendererFactory>(
  'THREE_RENDERER_FACTORY',
  {
    providedIn: 'root',
    factory: () => (canvas: HTMLCanvasElement, kit: ThreeKit) =>
      createBrowserWebGlRenderer(canvas, kit),
  }
);
