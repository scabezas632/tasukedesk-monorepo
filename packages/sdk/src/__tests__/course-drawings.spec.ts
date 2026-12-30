import { describe, expect, it } from 'vitest';
import type { CourseImage } from '../generated/models.js';
import { CourseDrawing, CourseDrawingVariant } from '../generated/models.js';
import { COURSE_DRAWINGS, COURSE_DRAWING_VARIANTS, COURSE_GALLERY, COURSE_PICTURE_SIZE, automaticDrawing, drawingOfCourse, pictureOfCourse, pictureOfDrawing } from '../index.js';
import type { CoursePicture } from '../index.js';

const idOf = (index: number): string => `0198f0c1-7b2e-7c3a-9d41-${index.toString(16).padStart(12, '0')}`;

const FIRST_TWELVE = ['TEAM', 'DOCUMENT', 'CALCULATION', 'CALENDAR', 'PHONE', 'CHART', 'PURCHASE', 'INVOICE', 'DELIVERY', 'SECURITY', 'SETTINGS', 'CONVERSATION'];
/** How light a colour is, from 0 to 1 (WCAG 2). */
const luminance = (color: string): number => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16) / 255).map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

describe('the drawings of the courses (ADR-0182 §3, ADR-0184)', () => {
  it('are twelve in each of nine categories, and each says its own in its name', () => {
    expect(COURSE_GALLERY.map(({ category }) => category)).toEqual(['GENERAL', 'CONSTRUCTION', 'HEALTH', 'EDUCATION', 'TRANSPORT', 'COMMERCE', 'INDUSTRY', 'TECHNOLOGY', 'FINANCE']);
    expect(COURSE_GALLERY[0]?.drawings).toEqual(FIRST_TWELVE);
    for (const { category, drawings } of COURSE_GALLERY) {
      expect(drawings).toHaveLength(12);
      if (category !== 'GENERAL') for (const drawing of drawings) expect(drawing).toMatch(new RegExp(`^${category}_[A-Z_]+$`));
    }
    expect(COURSE_PICTURE_SIZE.width / COURSE_PICTURE_SIZE.height).toBeCloseTo(16 / 9);
  });

  it('are the ones the API takes, no more and no less, in the variants it takes', () => {
    expect([...COURSE_DRAWINGS].sort()).toEqual(Object.values(CourseDrawing).sort());
    expect(COURSE_DRAWING_VARIANTS).toEqual(Object.values(CourseDrawingVariant));
  });

  it.each(COURSE_GALLERY)('$category has no two drawings on the same ground', ({ drawings }) => {
    for (const variant of COURSE_DRAWING_VARIANTS) expect(new Set(drawings.map((drawing) => pictureOfDrawing(drawing, variant).ground)).size).toBe(12);
  });

  it.each(COURSE_DRAWINGS)('%s is the same drawing on a deep ground and on a light one, with only colours of its own', (drawing) => {
    const [first, second] = COURSE_DRAWING_VARIANTS.map((variant) => pictureOfDrawing(drawing, variant)) as [CoursePicture, CoursePicture];
    expect(second.shapes.map(({ d, width }) => [d, width])).toEqual(first.shapes.map(({ d, width }) => [d, width]));
    expect([first, second].map(({ ground }) => luminance(ground) > 0.35).sort()).toEqual([false, true]);
    for (const { ground, shapes } of [first, second]) {
      for (const color of [ground, ...shapes.flatMap(({ fill, stroke }) => [fill, stroke].filter((one) => one !== undefined))]) expect(color).toMatch(/^#[0-9a-f]{6}$/);
      for (const { d, fill, stroke, width } of shapes) {
        expect(d).toMatch(/^M[\d\s.a-zA-Z-]+$/);
        expect(d).not.toMatch(/NaN|undefined|Infinity/);
        expect([fill !== undefined, stroke !== undefined && width !== undefined].filter(Boolean)).toHaveLength(1);
      }
    }
  });
});

describe('the picture of a course', () => {
  const id = idOf(1);

  it('is what was chosen: the drawing, in its variant', () => {
    const other = COURSE_DRAWINGS.find((drawing) => drawing !== automaticDrawing(id)) ?? 'TEAM';
    expect(drawingOfCourse({ id, image: { kind: 'DRAWING', drawing: other } })).toBe(other);
    expect(pictureOfCourse({ id, image: { kind: 'DRAWING', drawing: other } })).toEqual(pictureOfDrawing(other, 'FIRST'));
    for (const variant of COURSE_DRAWING_VARIANTS) expect(pictureOfCourse({ id, image: { kind: 'DRAWING', drawing: other, variant } })).toEqual(pictureOfDrawing(other, variant));
  });

  it('is the automatic one, in its first variant, when there is nothing chosen that can be drawn', () => {
    const later = { kind: 'DRAWING', drawing: 'WHALE', variant: 'SECOND' } as unknown as CourseImage;
    // An uploaded one that does not load, nobody's choice, an API that does not say it yet, and a drawing of a later version.
    for (const image of [{ kind: 'UPLOADED', imageId: id } as const, null, undefined, later]) {
      expect(drawingOfCourse({ id, image })).toBe(automaticDrawing(id));
      expect(pictureOfCourse({ id, image })).toEqual(pictureOfDrawing(automaticDrawing(id)));
    }
  });

  it('is in the first variant when it is one of a later version', () => {
    expect(pictureOfCourse({ id, image: { kind: 'DRAWING', drawing: 'TEAM', variant: 'NINTH' } as unknown as CourseImage })).toEqual(pictureOfDrawing('TEAM', 'FIRST'));
  });
});

describe('the drawing of a course that nobody chose one for (ADR-0182 §2)', () => {
  it('is that of its id, whatever its letters look like, and never changes with a version', () => {
    const [first, second, third] = [1, 2, 3].map((index) => automaticDrawing(idOf(index)));
    expect([first, second, third]).toEqual(['CALCULATION', 'CALENDAR', 'PHONE']);
    expect(automaticDrawing(idOf(1).toUpperCase())).toBe(first);
  });

  it('is any of the first twelve and no later one, about as often', () => {
    const times = new Map<string, number>();
    for (let index = 0; index < 1200; index += 1) times.set(automaticDrawing(idOf(index)), (times.get(automaticDrawing(idOf(index))) ?? 0) + 1);
    expect([...times.keys()].sort()).toEqual([...FIRST_TWELVE].sort());
    for (const count of times.values()) expect(count).toBeGreaterThan(50);
  });
});
