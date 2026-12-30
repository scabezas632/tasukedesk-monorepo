import type { CourseDrawing, CourseImage } from './generated/models.js';

/**
 * ADR-0182 §2, §3: the drawings of the courses of an academy, which the portal shows and Dojo offers. They are Tasuke's own, 16:9, each with its colours in every theme. They are data and not
 * markup, so whoever draws them writes no HTML; and functions, so a bundle that draws none (the help button's) carries none.
 */

/** One stroke of a drawing: a path of an SVG, filled, or drawn with a line of `width` and round ends. */
export interface DrawnShape {
  readonly d: string;
  readonly fill?: string;
  readonly stroke?: string;
  readonly width?: number;
}

export interface CoursePicture {
  readonly ground: string;
  readonly shapes: readonly DrawnShape[];
}

/** The box they are drawn in. */
export const COURSE_PICTURE_SIZE = { width: 320, height: 180 } as const;

/** The first twelve, and the only ones a course may get by itself: one added later is only chosen by hand, so no course changes its drawing with a new version. */
const AUTOMATIC = ['TEAM', 'DOCUMENT', 'CALCULATION', 'CALENDAR', 'PHONE', 'CHART', 'PURCHASE', 'INVOICE', 'DELIVERY', 'SECURITY', 'SETTINGS', 'CONVERSATION'] as const;
/** Those of the gallery, in the order they are offered: what the API takes, which a test ties to this list. */
export const COURSE_DRAWINGS: readonly CourseDrawing[] = AUTOMATIC;

const INK = '#111827';
const WHITE = '#ffffff';
const AMBER = '#ffc53d';

const round = (value: number): number => Math.round(value * 10) / 10;
const circle = (x: number, y: number, r: number): string => `M${round(x - r)} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const box = (x: number, y: number, width: number, height: number, r = 0): string =>
  r === 0 ? `M${x} ${y}h${width}v${height}h${-width}z` : `M${x + r} ${y}h${width - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${height - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - width}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - height}a${r} ${r} 0 0 1 ${r} ${-r}z`;
const lines = (...all: ReadonlyArray<readonly [x: number, y: number, width: number]>): string => all.map(([x, y, width]) => `M${x} ${y}h${width}`).join('');
/** A wheel with `teeth` teeth, from the tip of them inwards. */
const gear = (x: number, y: number, r: number, teeth: number, depth: number): string => {
  const at = (radius: number, turn: number): string => `${round(x + radius * Math.sin(turn * 2 * Math.PI))} ${round(y - radius * Math.cos(turn * 2 * Math.PI))}`;
  const points = Array.from({ length: teeth }, (_, tooth) => [[r - depth, -0.32], [r, -0.19], [r, 0.19], [r - depth, 0.32]].map(([radius = 0, turn = 0]) => at(radius, (tooth + turn) / teeth))).flat();
  return `M${points.join('L')}z`;
};
/** Somebody from the shoulders up, standing on the lower edge. */
const person = (x: number, head: number, r: number): string => `${circle(x, head, r)}M${x - 2 * r} 180v${round(head + 3.7 * r - 180)}a${2 * r} ${2 * r} 0 0 1 ${4 * r} 0V180z`;

const PICTURES: Readonly<Record<CourseDrawing, () => CoursePicture>> = {
  TEAM: () => ({
    ground: '#cf4f35',
    shapes: [
      { d: person(98, 90, 19) + person(222, 90, 19), fill: '#7a2314' },
      { d: person(160, 70, 25), fill: WHITE },
    ],
  }),
  DOCUMENT: () => ({
    ground: '#1f4f8f',
    shapes: [
      { d: box(148, 26, 96, 128, 6), fill: '#8fb8ea' },
      { d: 'M88 40a6 6 0 0 1 6-6h62l32 32v88a6 6 0 0 1-6 6H94a6 6 0 0 1-6-6z', fill: WHITE },
      { d: 'M156 34l32 32h-26a6 6 0 0 1-6-6z', fill: AMBER },
      { d: lines([104, 62, 32], [104, 86, 66], [104, 106, 66], [104, 126, 44]), stroke: '#1f4f8f', width: 6 },
    ],
  }),
  CALCULATION: () => ({
    ground: '#17684a',
    shapes: [
      { d: box(66, 28, 112, 152, 6), fill: WHITE },
      { d: lines([84, 54, 42], [84, 80, 62], [84, 102, 62], [84, 124, 62], [84, 146, 44]), stroke: '#17684a', width: 5 },
      { d: box(162, 54, 92, 112, 10), fill: '#0b2f22' },
      { d: box(174, 66, 68, 26, 4), fill: AMBER },
      { d: [104, 124, 144].flatMap((y) => [174, 200, 226].map((x) => box(x, y, 16, 12, 5))).join(''), fill: '#8fd3b6' },
    ],
  }),
  CALENDAR: () => ({
    ground: '#0f6a72',
    shapes: [
      { d: box(86, 36, 148, 124, 10), fill: WHITE },
      { d: 'M86 46a10 10 0 0 1 10-10h128a10 10 0 0 1 10 10v20H86z', fill: '#f0643c' },
      { d: 'M120 24v22M200 24v22', stroke: INK, width: 8 },
      { d: [84, 108, 132].flatMap((y) => [102, 128, 154, 180, 206].map((x) => box(x, y, 14, 14, 3))).join(''), fill: '#b6d6d8' },
      { d: circle(187, 115, 18), fill: AMBER },
      { d: 'M179 115l6 6 11-12', stroke: INK, width: 5 },
    ],
  }),
  PHONE: () => ({
    ground: '#f0a92e',
    shapes: [
      { d: 'M62 90a58 58 0 0 1 24-47M84 90a36 36 0 0 1 15-29M258 90a58 58 0 0 0-24-47M236 90a36 36 0 0 0-15-29', stroke: '#8a4a12', width: 8 },
      { d: box(116, 18, 88, 180, 14), fill: INK },
      { d: box(124, 32, 72, 160, 4), fill: WHITE },
      { d: lines([136, 54, 46], [136, 72, 34]), stroke: '#f0a92e', width: 7 },
      { d: box(134, 90, 52, 40, 5), fill: '#fbdfa8' },
      { d: box(134, 142, 52, 18, 6), fill: '#8a4a12' },
    ],
  }),
  CHART: () => ({
    ground: '#e6d3b1',
    shapes: [
      { d: box(66, 110, 34, 46) + box(116, 88, 34, 68) + box(166, 100, 34, 56), fill: '#a07c45' },
      { d: box(216, 58, 34, 98), fill: '#cf4f35' },
      { d: 'M48 156h224M72 82l60-28 50 14 56-42', stroke: INK, width: 6 },
      { d: circle(238, 26, 8), fill: INK },
    ],
  }),
  PURCHASE: () => ({
    ground: '#443f9c',
    shapes: [
      { d: box(126, 36, 44, 46, 4), fill: AMBER },
      { d: box(176, 50, 38, 32, 4), fill: '#f0643c' },
      { d: 'M106 76h132l-15 52H119z', fill: WHITE },
      { d: 'M66 46h26l27 94h102', stroke: WHITE, width: 8 },
      { d: 'M144 90l4 24M172 90v24M200 90l-4 24', stroke: '#443f9c', width: 5 },
      { d: circle(136, 158, 10) + circle(206, 158, 10), fill: '#b9b5f2' },
    ],
  }),
  INVOICE: () => ({
    ground: '#7a2e55',
    shapes: [
      { d: 'M98 20h112v132l-14-10-14 10-14-10-14 10-14-10-14 10-14-10-14 10z', fill: WHITE },
      { d: lines([116, 48, 46], [116, 72, 76], [116, 92, 76], [116, 112, 48]), stroke: '#7a2e55', width: 5 },
      { d: circle(218, 112, 28), fill: AMBER },
      { d: 'M206 113l9 9 16-18', stroke: INK, width: 7 },
    ],
  }),
  DELIVERY: () => ({
    ground: '#a5cdea',
    shapes: [
      { d: 'M0 148h320v32H0z', fill: '#4d7fa6' },
      { d: box(62, 52, 120, 90, 6), fill: WHITE },
      { d: 'M188 76h38a8 8 0 0 1 7 4l21 34v28h-66z', fill: '#cf4f35' },
      { d: 'M202 88h22l14 24h-36z', fill: '#dcedf8' },
      { d: box(106, 52, 32, 30), fill: AMBER },
      { d: circle(100, 146, 17) + circle(220, 146, 17), fill: INK },
      { d: circle(100, 146, 6) + circle(220, 146, 6), fill: WHITE },
      { d: lines([24, 74, 24], [14, 96, 34], [28, 118, 20]), stroke: WHITE, width: 6 },
    ],
  }),
  SECURITY: () => ({
    ground: '#27324a',
    shapes: [
      { d: 'M160 18l62 22v46c0 38-26 64-62 78-36-14-62-40-62-78V40z', fill: '#4fb59a' },
      { d: 'M160 18l62 22v46c0 38-26 64-62 78z', fill: '#2f8f78' },
      { d: 'M143 84V72a17 17 0 0 1 34 0v12', stroke: WHITE, width: 8 },
      { d: box(130, 82, 60, 46, 7), fill: AMBER },
      { d: 'M160 100v10', stroke: INK, width: 9 },
    ],
  }),
  SETTINGS: () => ({
    ground: '#a9d6bd',
    shapes: [
      { d: gear(134, 100, 58, 8, 14), fill: '#14503c' },
      { d: circle(134, 100, 20), fill: '#a9d6bd' },
      { d: gear(222, 58, 38, 8, 10), fill: WHITE },
      { d: circle(222, 58, 13), fill: '#f0643c' },
    ],
  }),
  CONVERSATION: () => ({
    ground: '#cbbcf0',
    shapes: [
      { d: 'M70 34h112a12 12 0 0 1 12 12v52a12 12 0 0 1-12 12h-74l-24 24v-24H70a12 12 0 0 1-12-12V46a12 12 0 0 1 12-12z', fill: '#4a2f86' },
      { d: lines([80, 60, 88], [80, 82, 56]), stroke: '#cbbcf0', width: 6 },
      { d: 'M158 76h92a12 12 0 0 1 12 12v46a12 12 0 0 1-12 12h-8v22l-24-22h-60a12 12 0 0 1-12-12V88a12 12 0 0 1 12-12z', fill: WHITE },
      { d: circle(180, 111, 7) + circle(204, 111, 7) + circle(228, 111, 7), fill: '#f0643c' },
    ],
  }),
};

export const pictureOfDrawing = (drawing: CourseDrawing): CoursePicture => PICTURES[drawing]();

/** The drawing of a course that nobody chose one for. It depends on the course alone, so it is the same everywhere and whatever is done to it or to the others: FNV-1a over its id. */
export function automaticDrawing(courseId: string): CourseDrawing {
  let hash = 0x811c9dc5;
  for (const character of courseId.toLowerCase()) hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0;
  return AUTOMATIC[hash % AUTOMATIC.length] ?? AUTOMATIC[0];
}

/** What is drawn of a course: the drawing that was chosen for it, or the automatic one. That is also what a course has while its uploaded image cannot be shown, or when it has a drawing this version does not know. */
export const drawingOfCourse = ({ id, image }: { readonly id: string; readonly image?: CourseImage | null | undefined }): CourseDrawing =>
  image?.kind === 'DRAWING' && COURSE_DRAWINGS.includes(image.drawing) ? image.drawing : automaticDrawing(id);
