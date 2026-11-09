// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiIcon from '../UiIcon.vue';
import type { IconName } from '../UiIcon.vue';

/** The pictures of the rich-text editor's bar. */
const EDITOR_TOOLS = [
  'bold',
  'italic',
  'underline',
  'strike',
  'bullet-list',
  'ordered-list',
  'heading',
  'quote',
  'code',
  'code-block',
  'link',
  'smile',
  'image',
  'paperclip',
  'image-text',
  'more',
] as const satisfies readonly IconName[];

const drawing = (name: IconName): string | undefined => mount(UiIcon, { props: { name } }).get('path').attributes('d');

/** How many numbers each command of a path takes. */
const ARGUMENTS: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

type Point = readonly [number, number];

/**
 * Every point a path reaches or bends toward, in absolute coordinates: a curve stays inside its control points, including those S and T imply by mirroring the last one, and an arc inside its whole circle on either
 * side of its chord (an elliptical arc is refused: no icon draws one). Commands in lower case are relative to the pen; the pairs after the first of a moveto are lines.
 */
function reach(path: string): Point[] {
  const tokens = path.match(/[a-zA-Z]|-?\d*\.?\d+/g) ?? [];
  const points: Point[] = [];
  let pen: Point = [0, 0];
  let start = pen;
  let bend: { readonly kind: 'cubic' | 'quadratic'; readonly at: Point } | undefined;
  /** The control point a smooth curve implies: the last one mirrored over the pen, if it was of its kind. */
  const mirrored = (kind: 'cubic' | 'quadratic'): Point | undefined => (bend?.kind === kind ? [2 * pen[0] - bend.at[0], 2 * pen[1] - bend.at[1]] : undefined);
  let at = 0;
  while (at < tokens.length) {
    const command = tokens[at++] ?? '';
    const upper = command.toUpperCase();
    const size = ARGUMENTS[upper];
    if (size === undefined) throw new Error(`the path has an unknown command: ${command}`);
    if (size === 0) {
      pen = start;
      bend = undefined;
    }
    let first = true;
    while (size > 0 && at < tokens.length && !/[a-zA-Z]/.test(tokens[at] ?? '')) {
      const numbers = tokens.slice(at, at + size).map(Number);
      at += size;
      const origin: Point = command === upper ? [0, 0] : pen;
      const point = (index: number): Point => [origin[0] + (numbers[index] ?? 0), origin[1] + (numbers[index + 1] ?? 0)];
      const end = upper === 'H' ? ([origin[0] + (numbers[0] ?? 0), pen[1]] as const) : upper === 'V' ? ([pen[0], origin[1] + (numbers[0] ?? 0)] as const) : point(size - 2);
      let next: typeof bend;
      if (upper === 'C') {
        next = { kind: 'cubic', at: point(2) };
        points.push(point(0), next.at);
      } else if (upper === 'S') {
        const implied = mirrored('cubic');
        if (implied !== undefined) points.push(implied);
        next = { kind: 'cubic', at: point(0) };
        points.push(next.at);
      } else if (upper === 'Q') {
        next = { kind: 'quadratic', at: point(0) };
        points.push(next.at);
      } else if (upper === 'T') {
        next = { kind: 'quadratic', at: mirrored('quadratic') ?? pen };
        points.push(next.at);
      } else if (upper === 'A') {
        if (numbers[0] !== numbers[1]) throw new Error('the path draws an elliptical arc');
        const [dx, dy] = [end[0] - pen[0], end[1] - pen[1]];
        const chord = Math.hypot(dx, dy);
        const radius = Math.max(numbers[0] ?? 0, chord / 2);
        const away = chord === 0 ? 0 : Math.sqrt(radius ** 2 - (chord / 2) ** 2) / chord;
        for (const side of [1, -1]) {
          const [cx, cy] = [(pen[0] + end[0]) / 2 + side * away * dy, (pen[1] + end[1]) / 2 - side * away * dx];
          points.push([cx - radius, cy - radius], [cx + radius, cy + radius]);
        }
      }
      bend = next;
      pen = end;
      points.push(pen);
      if (upper === 'M' && first) start = pen;
      first = false;
    }
  }
  return points;
}

describe('the icons of the rail', () => {
  it.each<[IconName, IconName]>([
    ['funnel', 'inbox'],
    ['swap-user', 'swap'],
    ['swap-user', 'user'],
    ['triangle-alert', 'info'],
    ['octagon-x', 'info'],
    ['octagon-x', 'triangle-alert'],
    ['message', 'note'],
    ['sparkle', 'plus'],
    ['plug', 'box'],
  ])('draws %s, unlike %s', (name, other) => {
    expect(drawing(name)).toBeTruthy();
    expect(drawing(name)).not.toBe(drawing(other));
  });

  it('follows the pen through every kind of command', () => {
    expect(reach('M2 3h4v5l1-1H1V2z')).toEqual([[2, 3], [6, 3], [6, 8], [7, 7], [1, 7], [1, 2]]);
    expect(reach('M10 10c1 1 2 2 3 3s1 1 2 2')).toEqual([[10, 10], [11, 11], [12, 12], [13, 13], [14, 14], [14, 14], [15, 15]]);
    expect(reach('M4 4 6 6 8 8').at(-1)).toEqual([8, 8]);
  });

  it('counts the bulge of an arc that goes past both of its ends', () => {
    const ys = reach('M10 10a5 5 0 0 1 10 0').map(([, y]) => y);
    expect(Math.min(...ys)).toBe(5);
    expect(Math.max(...ys)).toBe(15);
    expect(() => reach('M10 10a5 3 0 0 1 10 0'), 'an ellipse is not what it can bound').toThrow();
  });

  it('closes a moveto of several pairs at its first pair, and goes on from there', () => {
    expect(reach('M2 2 6 6 9 3zl1 1')).toEqual([[2, 2], [6, 6], [9, 3], [3, 3]]);
    expect(reach('m2 2 4 4zh1')).toEqual([[2, 2], [6, 6], [3, 2]]);
  });

  it('counts the control points that S and T imply by mirroring the last one', () => {
    expect(reach('M2 2C2 8 8 9 8 2S14 3 14 2')).toContainEqual([8, -5]);
    expect(reach('M2 2c0 6 6 7 6 0s6 1 6 0')).toContainEqual([8, -5]);
    expect(reach('M2 2Q4 8 6 2T10 2T14 2')).toEqual(expect.arrayContaining([[8, -4], [12, 8]]));
    expect(reach('M2 2l2 2S6 6 8 8').flat().every((value) => value >= 2)).toBe(true);
  });

  it('draws the tools of the rich-text editor, each one its own picture', () => {
    const drawings = EDITOR_TOOLS.map(drawing);
    for (const [index, name] of EDITOR_TOOLS.entries()) expect(drawings[index], name).toBeTruthy();
    expect(new Set(drawings).size).toBe(EDITOR_TOOLS.length);
  });

  it('keeps the whole drawing of the new icons on the 24 px grid', () => {
    // `strike` is left out: `reach` bounds an arc by its whole circle, and the two short arcs of its S reach past the grid only in that bound.
    for (const name of ['funnel', 'swap-user', 'triangle-alert', 'octagon-x', 'message', 'sparkle', 'plug', ...EDITOR_TOOLS.filter((tool) => tool !== 'strike')] as const) {
      const coordinates = reach(drawing(name)!).flat();
      expect(coordinates.length).toBeGreaterThan(0);
      for (const coordinate of coordinates) {
        expect(coordinate, name).toBeGreaterThanOrEqual(0);
        expect(coordinate, name).toBeLessThanOrEqual(24);
      }
    }
  });
});
