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
