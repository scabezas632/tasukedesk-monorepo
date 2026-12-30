import { box, circle, filled, lined, lines, shape } from './drawing.js';
import type { Drawing } from './drawing.js';

const cylinder = (x: number, y: number, rx: number, ry: number, height: number): string => `M${x - rx} ${y}a${rx} ${ry} 0 0 1 ${2 * rx} 0v${height}a${rx} ${ry} 0 0 1 ${-2 * rx} 0z`;
const disc = (x: number, y: number, rx: number, ry: number): string => `M${x - rx} ${y}a${rx} ${ry} 0 1 1 ${2 * rx} 0a${rx} ${ry} 0 1 1 ${-2 * rx} 0z`;

export const technology = {
  TECHNOLOGY_LAPTOP: {
    family: 'indigo',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(main, box(80, 28, 160, 106, 10)),
      filled(dark, box(90, 38, 140, 84, 3)),
      filled(accent, box(102, 52, 46, 32, 3)),
      lined(soft, 5, lines([160, 56, 56], [160, 70, 38], [104, 98, 78])),
      filled(pop, circle(208, 98, 8)),
      filled(soft, 'M52 138h216v6a14 14 0 0 1-14 14H66a14 14 0 0 1-14-14z'),
      filled(dark, box(138, 138, 44, 7, 3)),
    ],
  },
  TECHNOLOGY_SERVER: {
    family: 'slate',
    shapes: ({ main, soft, detail, accent, pop }) => [
      lined(soft, 6, 'M160 150v18M104 168h112'),
      filled(main, box(84, 18, 152, 40, 6), box(84, 64, 152, 40, 6), box(84, 110, 152, 40, 6)),
      lined(detail, 6, lines([102, 38, 58], [102, 84, 58], [102, 130, 58])),
      filled(accent, circle(196, 38, 6), circle(196, 84, 6), circle(196, 130, 6)),
      filled(pop, circle(216, 38, 6), circle(216, 130, 6)),
      filled(soft, circle(216, 84, 6)),
    ],
  },
  TECHNOLOGY_CLOUD: {
    family: 'sky',
    shapes: ({ main, soft, accent, dark }) => [
      filled(soft, 'M206 88a26 26 0 0 1 8-51 34 34 0 0 1 64 6 23 23 0 0 1 2 45z'),
      filled(main, 'M94 138a34 34 0 0 1-4-68 52 52 0 0 1 100-10 40 40 0 0 1 14 78z'),
      filled(accent, circle(148, 112, 32)),
      lined(dark, 8, 'M148 128V98M134 110l14-14 14 14'),
    ],
  },
  TECHNOLOGY_CODE: {
    family: 'plum',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(dark, box(60, 26, 200, 130, 10)),
      filled(main, 'M70 26h180a10 10 0 0 1 10 10v14H60V36a10 10 0 0 1 10-10z'),
      filled(accent, circle(76, 38, 4.5), circle(92, 38, 4.5)),
      filled(pop, circle(108, 38, 4.5)),
      lined(accent, 9, 'M128 76l-28 26 28 26M192 76l28 26-28 26'),
      lined(soft, 9, 'M170 72l-20 60'),
    ],
  },
  TECHNOLOGY_CHIP: {
    family: 'green',
    shapes: ({ main, soft, detail, dark, accent }) => [
      lined(soft, 7, ...[132, 160, 188].map((x) => `M${x} 18v144`), ...[62, 90, 118].map((y) => `M88 ${y}h144`)),
      lined(soft, 4, 'M88 62H56V38M88 118H48v24M232 62h34V40M232 118h30v26'),
      filled(accent, circle(56, 36, 6), circle(48, 144, 6), circle(266, 38, 6), circle(262, 146, 6)),
      filled(main, box(108, 38, 104, 104, 10)),
      filled(dark, box(128, 58, 64, 64, 5)),
      lined(accent, 6, 'M144 90h32M160 74v32'),
      filled(detail, circle(119, 49, 4)),
    ],
  },
  TECHNOLOGY_NETWORK: {
    family: 'navy',
    shapes: ({ main, soft, dark, accent, pop }) => [
      lined(soft, 6, 'M160 90L84 46M160 90l78-48M160 90l-70 48M160 90l74 46M84 46l6 92M238 42l-4 94'),
      filled(main, circle(84, 46, 20), circle(234, 136, 20)),
      filled(pop, circle(238, 42, 16)),
      filled(soft, circle(90, 138, 16)),
      filled(accent, circle(160, 90, 31)),
      lined(dark, 6, 'M144 86a24 24 0 0 1 32 0M151 96a13 13 0 0 1 18 0'),
      filled(dark, circle(160, 106, 4)),
    ],
  },
  TECHNOLOGY_DATABASE: {
    family: 'teal',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(main, cylinder(148, 40, 60, 18, 100)),
      filled(soft, disc(148, 40, 60, 18)),
      lined(detail, 6, 'M88 74c0 24 120 24 120 0M88 108c0 24 120 24 120 0'),
      filled(accent, circle(220, 128, 30)),
      lined(dark, 7, 'M208 128h24M220 116v24'),
    ],
  },
  TECHNOLOGY_ROBOT: {
    family: 'violet',
    shapes: ({ main, soft, dark, accent, pop }) => [
      lined(soft, 6, 'M160 40V22'),
      filled(accent, circle(160, 18, 8)),
      filled(soft, box(76, 72, 18, 38, 7), box(226, 72, 18, 38, 7)),
      filled(main, box(96, 40, 128, 98, 20)),
      filled(dark, box(110, 60, 100, 42, 18)),
      filled(accent, circle(136, 81, 10), circle(184, 81, 10)),
      lined(pop, 6, 'M144 120h32'),
      filled(soft, 'M106 180v-16a16 16 0 0 1 16-16h76a16 16 0 0 1 16 16v16z'),
    ],
  },
  TECHNOLOGY_PASSWORD: {
    family: 'crimson',
    shapes: ({ main, detail, accent, ground }) => [
      lined(accent, 13, 'M130 60h110M206 60v22M232 60v18'),
      filled(accent, circle(102, 60, 34)),
      filled(ground, circle(102, 60, 14)),
      filled(main, box(60, 110, 200, 44, 10)),
      filled(detail, circle(90, 132, 8), circle(118, 132, 8), circle(146, 132, 8), circle(174, 132, 8)),
      lined(detail, 5, 'M202 120v24'),
    ],
  },
  TECHNOLOGY_PRINTER: {
    family: 'ochre',
    shapes: ({ paper, main, line, frame, dark, accent, pop }) => [
      filled(paper, box(108, 20, 104, 56, 3)),
      filled(main, box(66, 62, 188, 74, 10)),
      filled(accent, box(66, 62, 188, 16, 6)),
      filled(dark, box(94, 104, 132, 12, 4)),
      filled(pop, circle(234, 94, 6)),
      filled(paper, box(104, 110, 112, 56, 3)),
      lined(line, 5, lines([120, 128, 80], [120, 144, 52])),
      lined(frame, 4, lines([126, 34, 68], [126, 48, 44])),
    ],
  },
  TECHNOLOGY_APPS: {
    family: 'olive',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(dark, box(112, 12, 96, 180, 14)),
      filled(main, box(120, 26, 80, 160, 5)),
      filled(accent, box(130, 38, 27, 27, 6), box(163, 104, 27, 27, 6)),
      filled(pop, box(163, 38, 27, 27, 6), box(130, 104, 27, 27, 6)),
      filled(detail, box(130, 71, 27, 27, 6), box(163, 71, 27, 27, 6)),
      filled(soft, box(130, 144, 60, 30, 8)),
      filled(soft, circle(74, 60, 12), circle(248, 112, 12)),
      filled(accent, circle(62, 112, 8), circle(256, 60, 8)),
    ],
  },
  TECHNOLOGY_CAMERA: {
    family: 'terracotta',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(soft, circle(104, 44, 25), circle(164, 44, 25)),
      filled(dark, circle(104, 44, 9), circle(164, 44, 9)),
      filled(main, box(72, 68, 128, 84, 10)),
      filled(accent, shape([206, 96], [252, 72], [252, 148], [206, 124])),
      filled(detail, circle(136, 110, 25)),
      filled(pop, shape([129, 97], [129, 123], [150, 110])),
    ],
  },
} as const satisfies Readonly<Record<string, Drawing>>;
