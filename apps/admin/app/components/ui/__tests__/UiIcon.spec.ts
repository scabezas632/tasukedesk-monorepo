// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiIcon from '../UiIcon.vue';
import type { IconName } from '../UiIcon.vue';

const drawing = (name: IconName): string | undefined => mount(UiIcon, { props: { name } }).get('path').attributes('d');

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

  it('keeps every coordinate of the new icons on the 24 px grid', () => {
    for (const name of ['funnel', 'swap-user', 'triangle-alert', 'octagon-x'] as const) {
      const absolute = [...drawing(name)!.matchAll(/[ML]\s*(-?\d*\.?\d+)[ ,]+(-?\d*\.?\d+)/g)].flatMap((point) => [Number(point[1]), Number(point[2])]);
      expect(absolute.length).toBeGreaterThan(0);
      for (const coordinate of absolute) {
        expect(coordinate).toBeGreaterThanOrEqual(0);
        expect(coordinate).toBeLessThanOrEqual(24);
      }
    }
  });
});
