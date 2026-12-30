import { board, box, circle, filled, lined, lines } from './drawing.js';
import type { Drawing } from './drawing.js';

/** A cross, which is never red on white: that emblem is protected, and only a few may use it. */
const cross = (x: number, y: number, arm: number, width: number): string => box(x - width / 2, y - arm, width, 2 * arm, 2) + box(x - arm, y - width / 2, 2 * arm, width, 2);

export const health = {
  HEALTH_HEART: {
    family: 'crimson',
    shapes: ({ main, detail, soft }) => [
      lined(soft, 6, 'M34 92h44M242 92h44'),
      filled(main, 'M160 158C100 120 80 94 80 66a40 40 0 0 1 80-12a40 40 0 0 1 80 12c0 28-20 54-80 92z'),
      lined(detail, 7, 'M80 92h42l14-28 22 56 16-40 8 12h58'),
    ],
  },
  HEALTH_FIRST_AID: {
    family: 'green',
    shapes: ({ main, soft, detail, dark }) => [
      lined(dark, 10, 'M130 50V36a10 10 0 0 1 10-10h40a10 10 0 0 1 10 10v14'),
      filled(main, box(70, 48, 180, 110, 12)),
      filled(soft, 'M70 60a12 12 0 0 1 12-12h12v110H82a12 12 0 0 1-12-12zM238 48a12 12 0 0 1 12 12v86a12 12 0 0 1-12 12h-12V48z'),
      filled(detail, circle(160, 103, 38)),
      filled(main, cross(160, 103, 24, 16)),
    ],
  },
  HEALTH_STETHOSCOPE: {
    family: 'teal',
    shapes: ({ main, soft, dark, accent }) => [
      lined(main, 9, 'M96 34H84v36a38 38 0 0 0 76 0V34h-12M122 108v14a34 34 0 0 0 68 0v-18a24 24 0 0 1 24-24'),
      filled(dark, box(90, 26, 14, 16, 4), box(140, 26, 14, 16, 4)),
      filled(accent, circle(224, 76, 24)),
      filled(soft, circle(224, 76, 11)),
    ],
  },
  HEALTH_MEDICINE: {
    family: 'indigo',
    shapes: ({ main, soft, detail, accent, pop }) => [
      filled(accent, box(86, 24, 76, 24, 5)),
      filled(main, box(78, 52, 92, 106, 12)),
      filled(soft, box(78, 82, 92, 48)),
      lined(detail, 6, lines([94, 98, 60], [94, 114, 38])),
      lined(pop, 30, 'M204 74l32 32'),
      lined(main, 30, 'M204 74l14 14'),
      filled(accent, circle(214, 144, 17)),
      lined(detail, 4, 'M203 144h22'),
    ],
  },
  HEALTH_VACCINE: {
    family: 'terracotta',
    shapes: ({ main, soft, detail, dark, accent }) => [
      lined(main, 5, 'M214 64l46-26'),
      filled(soft, board(96, 131, 60, 151.4, 10), board(66, 134, 78, 155, 9)),
      filled(main, board(104, 126.4, 206, 68.6, 42)),
      filled(accent, board(136, 108.3, 202, 71, 28)),
      filled(dark, board(98, 105, 122, 147.5, 10)),
      lined(detail, 4, 'M144 86l7 12M162 76l7 12M180 66l7 12'),
      filled(accent, 'M262 58c10 14 14 20 14 27a14 14 0 0 1-28 0c0-7 4-13 14-27z'),
    ],
  },
  HEALTH_TOOTH: {
    family: 'slate',
    shapes: ({ paper, main, line, accent }) => [
      lined(main, 8, 'M112 34c18-12 32 2 48 2s30-14 48-2c24 18 14 54 4 76-6 14-6 48-22 48s-12-42-30-42-14 42-30 42-16-34-22-48c-10-22-20-58 4-76z'),
      filled(paper, 'M112 34c18-12 32 2 48 2s30-14 48-2c24 18 14 54 4 76-6 14-6 48-22 48s-12-42-30-42-14 42-30 42-16-34-22-48c-10-22-20-58 4-76z'),
      lined(line, 6, 'M112 58c-6 12-4 26 0 38'),
      filled(accent, 'M236 28c3 14 6 17 20 20-14 3-17 6-20 20-3-14-6-17-20-20 14-3 17-6 20-20zM78 108c2 10 5 13 15 15-10 2-13 5-15 15-2-10-5-13-15-15 10-2 13-5 15-15z'),
    ],
  },
  HEALTH_HOSPITAL: {
    family: 'navy',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(soft, box(50, 84, 220, 96, 4)),
      filled(main, box(106, 36, 108, 144, 4)),
      filled(detail, cross(160, 70, 20, 13)),
      filled(detail, ...[106, 132].flatMap((y) => [122, 180].map((x) => box(x, y, 18, 14, 2)))),
      filled(dark, ...[104, 134].flatMap((y) => [64, 84, 224, 244].map((x) => box(x, y, 12, 16, 2)))),
      filled(accent, box(146, 128, 28, 52, 2)),
      lined(main, 3, 'M160 128v52'),
    ],
  },
  HEALTH_AMBULANCE: {
    family: 'sky',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(pop, box(128, 36, 30, 16, 5)),
      filled(main, 'M62 50h134a8 8 0 0 1 7 4l22 34 26 8a8 8 0 0 1 5 8v34H62a8 8 0 0 1-8-8V58a8 8 0 0 1 8-8z'),
      filled(detail, 'M172 64h20l16 26h-36z'),
      filled(accent, box(54, 112, 202, 10)),
      filled(detail, cross(112, 82, 20, 13)),
      filled(dark, circle(98, 142, 19), circle(214, 142, 19)),
      filled(soft, circle(98, 142, 7), circle(214, 142, 7)),
    ],
  },
  HEALTH_MICROSCOPE: {
    family: 'violet',
    shapes: ({ main, soft, dark, accent }) => [
      lined(soft, 12, 'M176 62a46 46 0 0 1-6 88'),
      filled(main, board(122, 38, 166, 92, 28)),
      filled(accent, board(112, 26, 122, 38, 34)),
      filled(dark, board(166, 92, 175, 103, 18)),
      filled(soft, box(118, 114, 78, 9, 3)),
      filled(dark, box(98, 146, 126, 16, 6)),
      filled(accent, circle(178, 66, 10)),
    ],
  },
  HEALTH_THERMOMETER: {
    family: 'ochre',
    shapes: ({ main, soft, detail, accent, pop }) => [
      filled(main, 'M118 38a24 24 0 0 1 48 0v64a34 34 0 1 1-48 0z'),
      filled(detail, circle(142, 127, 22), box(135, 56, 14, 60)),
      filled(accent, circle(142, 127, 14), box(138, 70, 8, 50)),
      lined(soft, 6, lines([182, 44, 22], [182, 66, 14], [182, 88, 22])),
      filled(pop, 'M232 96c12 17 17 25 17 34a17 17 0 0 1-34 0c0-9 5-17 17-34z'),
    ],
  },
  HEALTH_RECORD: {
    family: 'plum',
    shapes: ({ paper, line, frame, dark, accent, pop }) => [
      filled(frame, box(90, 28, 140, 136, 10)),
      filled(paper, box(102, 42, 116, 112, 4)),
      filled(dark, 'M132 22h56a6 6 0 0 1 6 6v18h-68V28a6 6 0 0 1 6-6z'),
      filled(pop, cross(130, 80, 14, 10)),
      lined(line, 6, lines([158, 74, 44], [158, 90, 30], [120, 114, 80], [120, 132, 52])),
      filled(accent, circle(160, 32, 5)),
    ],
  },
  HEALTH_NUTRITION: {
    family: 'olive',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(pop, 'M160 60c-16-14-62-12-62 36 0 36 24 66 44 66 8 0 10-4 18-4s10 4 18 4c20 0 44-30 44-66 0-48-46-50-62-36z'),
      lined(main, 7, 'M118 82c-4 8-4 20 0 32'),
      lined(dark, 7, 'M160 60c0-14 2-24 8-34'),
      filled(soft, 'M170 44c4-20 22-28 44-26-2 20-20 32-44 26z'),
      filled(accent, circle(196, 82, 5), circle(204, 98, 4)),
    ],
  },
} as const satisfies Readonly<Record<string, Drawing>>;
