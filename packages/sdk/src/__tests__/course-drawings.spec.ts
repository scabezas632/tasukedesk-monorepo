import { describe, expect, it } from 'vitest';
import type { CourseImage } from '../generated/models.js';
import { CourseDrawing } from '../generated/models.js';
import { COURSE_DRAWINGS, COURSE_PICTURE_SIZE, automaticDrawing, drawingOfCourse, pictureOfDrawing } from '../index.js';

const idOf = (index: number): string => `0198f0c1-7b2e-7c3a-9d41-${index.toString(16).padStart(12, '0')}`;

describe('the drawings of the courses (ADR-0182 §3)', () => {
  it('are twelve, each on a ground of its own', () => {
    expect(COURSE_DRAWINGS).toEqual(['TEAM', 'DOCUMENT', 'CALCULATION', 'CALENDAR', 'PHONE', 'CHART', 'PURCHASE', 'INVOICE', 'DELIVERY', 'SECURITY', 'SETTINGS', 'CONVERSATION']);
    expect(new Set(COURSE_DRAWINGS.map((drawing) => pictureOfDrawing(drawing).ground)).size).toBe(12);
    expect(COURSE_PICTURE_SIZE.width / COURSE_PICTURE_SIZE.height).toBeCloseTo(16 / 9);
  });

  it('are the ones the API takes, no more and no less', () => {
    expect([...COURSE_DRAWINGS].sort()).toEqual(Object.values(CourseDrawing).sort());
  });

  it('are what a course shows: the one that was chosen, or the automatic one', () => {
    const id = idOf(1);
    const other = COURSE_DRAWINGS.find((drawing) => drawing !== automaticDrawing(id)) ?? 'TEAM';
    expect(drawingOfCourse({ id, image: { kind: 'DRAWING', drawing: other } })).toBe(other);
    const later = { kind: 'DRAWING', drawing: 'WHALE' } as unknown as CourseImage;
    // An uploaded one that does not load, nobody's choice, an API that does not say it yet, and a drawing of a later version.
    for (const image of [{ kind: 'UPLOADED', imageId: id } as const, null, undefined, later]) expect(drawingOfCourse({ id, image })).toBe(automaticDrawing(id));
  });

  it.each(COURSE_DRAWINGS)('%s has only colours of its own, in shapes that are filled or drawn', (drawing) => {
    const { ground, shapes } = pictureOfDrawing(drawing);
    const colors = [ground, ...shapes.flatMap(({ fill, stroke }) => [fill, stroke].filter((color) => color !== undefined))];
    for (const color of colors) expect(color).toMatch(/^#[0-9a-f]{6}$/);
    for (const { d, fill, stroke, width } of shapes) {
      expect(d).toMatch(/^M[\d\s.a-zA-Z-]+$/);
      expect([fill !== undefined, stroke !== undefined && width !== undefined].filter(Boolean)).toHaveLength(1);
    }
  });
});

describe('the drawing of a course that nobody chose one for (ADR-0182 §2)', () => {
  it('is that of its id, whatever its letters look like, and never changes with a version', () => {
    const [first, second, third] = [1, 2, 3].map((index) => automaticDrawing(idOf(index)));
    expect([first, second, third]).toEqual(['CALCULATION', 'CALENDAR', 'PHONE']);
    expect(automaticDrawing(idOf(1).toUpperCase())).toBe(first);
  });

  it('is any of the twelve, about as often', () => {
    const times = new Map<string, number>();
    for (let index = 0; index < 1200; index += 1) times.set(automaticDrawing(idOf(index)), (times.get(automaticDrawing(idOf(index))) ?? 0) + 1);
    expect([...times.keys()].sort()).toEqual([...COURSE_DRAWINGS].sort());
    for (const count of times.values()) expect(count).toBeGreaterThan(50);
  });
});
