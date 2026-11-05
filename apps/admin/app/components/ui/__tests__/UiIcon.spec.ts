// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiIcon from '../UiIcon.vue';
import type { IconName } from '../UiIcon.vue';

const drawing = (name: IconName): string | undefined => mount(UiIcon, { props: { name } }).get('path').attributes('d');

/** How many numbers each command of a path takes. */
const ARGUMENTS: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/**
 * Every point a path reaches or bends toward, in absolute coordinates: a curve stays inside its control points, and an arc inside its whole circle on either side of its chord (the icons draw circular arcs). Commands
 * in lower case are relative to the pen.
 */
function reach(path: string): Array<readonly [number, number]> {
  const tokens = path.match(/[a-zA-Z]|-?\d*\.?\d+/g) ?? [];
  const points: Array<readonly [number, number]> = [];
  let pen: readonly [number, number] = [0, 0];
  let start = pen;
  let at = 0;
  while (at < tokens.length) {
    const command = tokens[at++] ?? '';
    const upper = command.toUpperCase();
    const size = ARGUMENTS[upper];
    if (size === undefined) throw new Error(`the path has an unknown command: ${command}`);
    if (size === 0) pen = start;
    const origin = (): readonly [number, number] => (command === upper ? [0, 0] : pen);
    while (size > 0 && at < tokens.length && !/[a-zA-Z]/.test(tokens[at] ?? '')) {
      const numbers = tokens.slice(at, at + size).map(Number);
      at += size;
      const [x0, y0] = origin();
      if (upper === 'H') pen = [x0 + (numbers[0] ?? 0), pen[1]];
      else if (upper === 'V') pen = [pen[0], y0 + (numbers[0] ?? 0)];
      else {
        if (upper !== 'A') for (let index = 0; index < size - 2; index += 2) points.push([x0 + (numbers[index] ?? 0), y0 + (numbers[index + 1] ?? 0)]);
        const end: readonly [number, number] = [x0 + (numbers[size - 2] ?? 0), y0 + (numbers[size - 1] ?? 0)];
        if (upper === 'A') {
          const radius = numbers[0] ?? 0;
          const [dx, dy] = [end[0] - pen[0], end[1] - pen[1]];
          const chord = Math.hypot(dx, dy);
          const away = chord === 0 ? 0 : Math.sqrt(Math.max(radius ** 2 - (chord / 2) ** 2, 0)) / chord;
          for (const side of [1, -1]) {
            const [cx, cy] = [(pen[0] + end[0]) / 2 + side * away * dy, (pen[1] + end[1]) / 2 - side * away * dx];
            points.push([cx - radius, cy - radius], [cx + radius, cy + radius]);
          }
        }
        pen = end;
      }
      points.push(pen);
      if (upper === 'M') start = pen;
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
  ])('draws %s, unlike %s', (name, other) => {
    expect(drawing(name)).toBeTruthy();
    expect(drawing(name)).not.toBe(drawing(other));
  });

  it('follows the pen through every kind of command', () => {
    expect(reach('M2 3h4v5l1-1H1V2z')).toEqual([[2, 3], [6, 3], [6, 8], [7, 7], [1, 7], [1, 2]]);
    expect(reach('M10 10c1 1 2 2 3 3s1 1 2 2')).toEqual([[10, 10], [11, 11], [12, 12], [13, 13], [14, 14], [15, 15]]);
    expect(reach('M8 6a3 3 0 1 0 0 6').flat().reduce((largest, value) => Math.max(largest, value))).toBe(12);
    expect(reach('M4 4 6 6 8 8').at(-1)).toEqual([8, 8]);
  });

  it('keeps the whole drawing of the new icons on the 24 px grid', () => {
    for (const name of ['funnel', 'swap-user', 'triangle-alert', 'octagon-x'] as const) {
      const coordinates = reach(drawing(name)!).flat();
      expect(coordinates.length).toBeGreaterThan(0);
      for (const coordinate of coordinates) {
        expect(coordinate, name).toBeGreaterThanOrEqual(0);
        expect(coordinate, name).toBeLessThanOrEqual(24);
      }
    }
  });
});
