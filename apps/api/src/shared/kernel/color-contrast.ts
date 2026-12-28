import type { Option } from './result.js';
import { None, Some } from './result.js';

declare const brand: unique symbol;

/** An opaque sRGB colour as `#rrggbb`, always lower case. Only `parseHexColor` makes one. */
export type HexColor = string & { readonly [brand]: 'HexColor' };

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Accepts `#rrggbb` only (no shorthand, alpha or named colours) and normalises it to lower case. */
export function parseHexColor(value: string): Option<HexColor> {
  return HEX_COLOR.test(value) ? Some(value.toLowerCase() as HexColor) : None;
}

type Channels = readonly [number, number, number];

function channelsOf(color: HexColor): Channels {
  const channel = (start: number): number => Number.parseInt(color.slice(start, start + 2), 16);
  return [channel(1), channel(3), channel(5)];
}

function hexOf(channels: Channels): HexColor {
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}` as HexColor;
}

function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

/** WCAG 2.x relative luminance, 0 (black) to 1 (white). */
export function relativeLuminance(color: HexColor): number {
  const [r, g, b] = channelsOf(color);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG 2.x contrast ratio, 1 to 21; symmetric in its arguments. */
export function contrastRatio(a: HexColor, b: HexColor): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * What CSS `color-mix(in srgb, a W%, b)` paints, with `weightOfA` as the fraction W/100: each gamma-encoded 0–255 channel interpolated and rounded.
 * A weight outside 0–1 is a programming error.
 */
export function mix(a: HexColor, b: HexColor, weightOfA: number): HexColor {
  if (!(weightOfA >= 0 && weightOfA <= 1)) throw new RangeError('The weight of a colour mix must be between 0 and 1');
  const [ar, ag, ab] = channelsOf(a);
  const [br, bg, bb] = channelsOf(b);
  const at = (x: number, y: number): number => Math.round(x * weightOfA + y * (1 - weightOfA));
  return hexOf([at(ar, br), at(ag, bg), at(ab, bb)]);
}

type Hsl = readonly [hue: number, saturation: number, lightness: number];

function hslOf(color: HexColor): Hsl {
  const [r, g, b] = channelsOf(color).map((channel) => channel / 255) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return [0, 0, lightness];
  const saturation = delta / (1 - Math.abs(2 * lightness - 1));
  const sector = max === r ? ((g - b) / delta + 6) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
  return [sector * 60, saturation, lightness];
}

function hexOfHsl([hue, saturation, lightness]: Hsl): HexColor {
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  const at = (n: number): number => {
    const k = (n + hue / 30) % 12;
    return Math.round((lightness - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255);
  };
  return hexOf([at(0), at(8), at(4)]);
}

/** Below this saturation a colour is read as a grey. */
const GREY = 0.1;

/** The degrees between the hues of two colours, 0 to 180: `undefined` when one of them is a grey, which has none. */
export function hueGap(a: HexColor, b: HexColor): number | undefined {
  const [[one, oneSaturation], [other, otherSaturation]] = [hslOf(a), hslOf(b)];
  if (Math.min(oneSaturation, otherSaturation) < GREY) return undefined;
  const degrees = Math.abs(one - other);
  return Math.min(degrees, 360 - degrees);
}

const LIGHTNESS_STEP = 1 / 1000;
const BLACK = '#000000' as HexColor;
const WHITE = '#ffffff' as HexColor;

/** The first colour of the same hue and saturation, stepping the lightness from `start` towards `end` (0 or 1), that reaches `required` on `background`. */
function firstPassing(hsl: Hsl, end: 0 | 1, background: HexColor, required: number): { color: HexColor; change: number } | undefined {
  const [hue, saturation, lightness] = hsl;
  const steps = Math.ceil(Math.abs(end - lightness) / LIGHTNESS_STEP);
  for (let step = 1; step <= steps; step++) {
    const next = step === steps ? end : lightness + Math.sign(end - lightness) * step * LIGHTNESS_STEP;
    const color = hexOfHsl([hue, saturation, next]);
    if (contrastRatio(color, background) >= required) return { color, change: Math.abs(next - lightness) };
  }
  return undefined;
}

/**
 * ADR-0107 §20: the closest `#rrggbb` to `foreground` that reaches `required` on `background`, keeping its hue and moving only its lightness, towards black or
 * white, whichever passes with the smaller change. A colour that already passes is its own answer; when no lightness can reach the ratio, black or white, whichever
 * contrasts more. The answer is rounded to whole channels and checked after rounding, so it always passes when any colour can.
 */
export function closestPassingColor(foreground: HexColor, background: HexColor, required: number): HexColor {
  if (contrastRatio(foreground, background) >= required) return foreground;
  const hsl = hslOf(foreground);
  const candidates = [firstPassing(hsl, 0, background, required), firstPassing(hsl, 1, background, required)].filter((candidate) => candidate !== undefined);
  const closest = candidates.sort((a, b) => a.change - b.change)[0];
  if (closest !== undefined) return closest.color;
  return contrastRatio(BLACK, background) >= contrastRatio(WHITE, background) ? BLACK : WHITE;
}
