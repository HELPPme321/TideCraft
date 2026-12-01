import { DisasterPalette } from '../types';

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (c: number) => clamp(Math.round(c), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function lerpColor(hexA: string, hexB: string, t: number): string {
  const k = clamp(t, 0, 1);
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  return rgbToHex(lerp(r1, r2, k), lerp(g1, g2, k), lerp(b1, b2, k));
}

export function rgbaStr(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${clamp(alpha, 0, 1).toFixed(3)})`;
}

export function lerpPalette(a: DisasterPalette, b: DisasterPalette, t: number): DisasterPalette {
  const k = clamp(t, 0, 1);
  return {
    skyTop: lerpColor(a.skyTop, b.skyTop, k),
    skyMid: lerpColor(a.skyMid, b.skyMid, k),
    skyHorizon: lerpColor(a.skyHorizon, b.skyHorizon, k),
    cloudColor: lerpColor(a.cloudColor, b.cloudColor, k),
    cloudHighlight: lerpColor(a.cloudHighlight, b.cloudHighlight, k),
    waterSurface: lerpColor(a.waterSurface, b.waterSurface, k),
    waterMid: lerpColor(a.waterMid, b.waterMid, k),
    waterDeep: lerpColor(a.waterDeep, b.waterDeep, k),
    foamColor: lerpColor(a.foamColor, b.foamColor, k),
    fogColor: lerpColor(a.fogColor, b.fogColor, k),
    fogAlpha: lerp(a.fogAlpha, b.fogAlpha, k),
    sunOrMoonColor: lerpColor(a.sunOrMoonColor, b.sunOrMoonColor, k),
    accentGlow: lerpColor(a.accentGlow, b.accentGlow, k),
    ambientLight: lerp(a.ambientLight, b.ambientLight, k),
    starsAlpha: lerp(a.starsAlpha, b.starsAlpha, k),
    auroraAlpha: lerp(a.auroraAlpha, b.auroraAlpha, k),
  };
}

export function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}
