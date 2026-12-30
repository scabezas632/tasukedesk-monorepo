import { box, circle, filled, gear, lined, lines, shape } from './drawing.js';
import type { Drawing } from './drawing.js';

export const industry = {
  INDUSTRY_FACTORY: {
    family: 'terracotta',
    shapes: ({ main, soft, dark, accent }) => [
      filled(soft, circle(98, 28, 12), circle(116, 20, 15), circle(136, 28, 10)),
      filled(dark, shape([76, 46], [100, 46], [104, 120], [72, 120])),
      filled(accent, box(74, 56, 28, 10)),
      filled(main, shape([60, 180], [60, 104], [112, 104], [112, 76], [164, 104], [164, 76], [216, 104], [216, 76], [264, 104], [264, 180])),
      filled(dark, box(78, 122, 26, 18, 2), box(118, 122, 26, 18, 2), box(158, 122, 26, 18, 2)),
      filled(accent, box(202, 122, 42, 58, 2)),
      lined(dark, 3, lines([202, 136, 42], [202, 150, 42], [202, 164, 42])),
    ],
  },
  INDUSTRY_ROBOT_ARM: {
    family: 'sky',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(dark, box(70, 146, 86, 20, 5)),
      filled(soft, shape([92, 146], [134, 146], [126, 118], [100, 118])),
      lined(main, 21, 'M113 116L98 60'),
      lined(main, 16, 'M98 60L190 40'),
      filled(accent, circle(113, 116, 18), circle(98, 60, 17), circle(190, 40, 13)),
      filled(dark, circle(113, 116, 7), circle(98, 60, 6), circle(190, 40, 5)),
      lined(soft, 8, 'M194 54l6 18M186 92V78a8 8 0 0 1 8-8h14a8 8 0 0 1 8 8v14'),
      filled(pop, box(180, 100, 42, 36, 3)),
      filled(dark, box(166, 140, 92, 8, 3)),
    ],
  },
  INDUSTRY_CONVEYOR: {
    family: 'violet',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(accent, box(62, 62, 48, 44, 3)),
      filled(main, box(136, 50, 52, 56, 3)),
      filled(pop, box(214, 68, 42, 38, 3)),
      filled(dark, box(80, 62, 12, 18)),
      lined(detail, 5, lines([148, 88, 28], [148, 76, 16])),
      filled(dark, box(230, 68, 10, 16)),
      filled(dark, box(36, 110, 248, 34, 17)),
      filled(soft, ...[54, 96, 139, 181, 224, 266].map((x) => circle(x, 127, 9))),
      lined(soft, 8, 'M80 148v24M240 148v24'),
    ],
  },
  INDUSTRY_GAUGE: {
    family: 'green',
    shapes: ({ paper, line, frame, dark }) => [
      filled(frame, box(144, 146, 32, 34, 3)),
      filled(frame, circle(160, 88, 70)),
      filled(paper, circle(160, 88, 57)),
      lined(line, 6, 'M118 104a45 45 0 0 1 8-46M136 50a45 45 0 0 1 40-4'),
      lined('#f0643c', 9, 'M192 56a45 45 0 0 1 10 48'),
      lined(dark, 7, 'M160 90l24-26'),
      filled(dark, circle(160, 90, 10)),
      lined(line, 5, 'M146 122h28'),
    ],
  },
  INDUSTRY_PIPES: {
    family: 'teal',
    shapes: ({ main, soft, dark, accent }) => [
      filled(main, 'M20 88h94v36H20zM148 88h58a14 14 0 0 0 14-14V20h36v64a40 40 0 0 1-40 40h-68z'),
      filled(soft, box(20, 112, 94, 12), box(148, 112, 62, 12), box(72, 80, 13, 52, 3), box(214, 40, 48, 13, 3)),
      filled(dark, box(108, 78, 46, 56, 6)),
      lined(dark, 9, 'M131 78V54'),
      lined(accent, 11, 'M104 48h54'),
      filled(accent, 'M72 142c8 11 12 16 12 22a12 12 0 0 1-24 0c0-6 4-11 12-22z'),
      filled(accent, circle(131, 106, 9)),
    ],
  },
  INDUSTRY_WAREHOUSE: {
    family: 'navy',
    shapes: ({ main, soft, dark, accent, pop, detail }) => [
      filled(main, shape([160, 22], [276, 66], [276, 180], [44, 180], [44, 66])),
      filled(dark, box(84, 86, 152, 94, 3)),
      lined(soft, 4, lines([92, 96, 136], [92, 106, 136])),
      filled(accent, box(98, 140, 40, 40, 2), box(182, 140, 40, 40, 2)),
      filled(pop, box(140, 148, 38, 32, 2), box(118, 114, 36, 24, 2)),
      filled(detail, box(134, 50, 52, 14, 4)),
    ],
  },
  INDUSTRY_FORKLIFT: {
    family: 'ochre',
    shapes: ({ main, soft, dark, accent, pop }) => [
      lined(dark, 8, 'M182 26v122'),
      lined(soft, 6, 'M182 142h70'),
      filled(main, box(196, 92, 52, 46, 3)),
      filled(pop, box(214, 92, 16, 20)),
      lined(dark, 7, 'M98 88V40h52l16 48'),
      filled(accent, 'M74 84h64l10 20h26v36H74a10 10 0 0 1-10-10V94a10 10 0 0 1 10-10z'),
      filled(dark, box(104, 74, 28, 12, 4)),
      filled(dark, circle(92, 142, 19), circle(156, 144, 16)),
      filled(soft, circle(92, 142, 7), circle(156, 144, 6)),
    ],
  },
  INDUSTRY_PROTECTION: {
    family: 'slate',
    shapes: ({ main, soft, dark, accent }) => [
      lined(dark, 15, 'M36 72h248'),
      filled(accent, 'M82 44h156a20 20 0 0 1 20 20v30a38 38 0 0 1-38 38h-18a22 22 0 0 1-18-10l-10-14a17 17 0 0 0-28 0l-10 14a22 22 0 0 1-18 10h-18a38 38 0 0 1-38-38V64a20 20 0 0 1 20-20z'),
      filled(main, 'M90 58h140a14 14 0 0 1 14 14v20a26 26 0 0 1-26 26h-12a14 14 0 0 1-12-6l-10-14a29 29 0 0 0-48 0l-10 14a14 14 0 0 1-12 6h-12a26 26 0 0 1-26-26V72a14 14 0 0 1 14-14z'),
      lined(soft, 8, 'M96 88l16-16M106 98l22-22M196 88l16-16'),
    ],
  },
  INDUSTRY_BARRELS: {
    family: 'olive',
    shapes: ({ main, soft, dark, accent, detail }) => [
      filled(accent, box(116, 18, 72, 74, 7)),
      filled(main, box(72, 92, 76, 76, 7)),
      filled(soft, box(156, 92, 76, 76, 7)),
      lined(dark, 6, lines([116, 40, 72], [116, 68, 72], [156, 116, 76], [156, 144, 76])),
      lined(detail, 6, lines([72, 116, 76], [72, 144, 76])),
      lined(dark, 7, 'M52 170h200'),
    ],
  },
  INDUSTRY_POWER: {
    family: 'indigo',
    shapes: ({ main, soft, accent, dark }) => [
      lined(soft, 4, 'M0 74c40 0 70-8 100-22M320 74c-40 0-70-8-100-22M0 104c36 0 60-4 88-16M320 104c-36 0-60-4-88-16'),
      lined(main, 6, 'M118 172l34-150h16l34 150M100 52h120M88 88h144M141 70l38 34-46 34 60 34M179 70l-38 34 46 34-60 34'),
      filled(accent, circle(100, 58, 6), circle(220, 58, 6), circle(88, 94, 6), circle(232, 94, 6)),
      filled(accent, shape([262, 116], [238, 146], [254, 146], [246, 172], [274, 138], [257, 138])),
      filled(dark, box(106, 168, 108, 12, 3)),
    ],
  },
  INDUSTRY_QUALITY: {
    family: 'plum',
    shapes: ({ main, soft, detail, dark, accent, ground }) => [
      filled(soft, gear(128, 86, 66, 10, 13)),
      filled(ground, circle(128, 86, 38)),
      lined(dark, 16, 'M214 132l34 32'),
      filled(accent, circle(182, 100, 45)),
      filled(main, circle(182, 100, 34)),
      lined(detail, 9, 'M166 100l12 12 22-24'),
    ],
  },
  INDUSTRY_FASTENERS: {
    family: 'crimson',
    shapes: ({ main, soft, detail, dark, accent, ground }) => [
      filled(main, box(86, 26, 76, 30, 5)),
      filled(soft, box(104, 56, 40, 104, 4)),
      lined(dark, 5, 'M104 76l40-8M104 92l40-8M104 108l40-8M104 124l40-8M104 140l40-8'),
      lined(detail, 4, 'M112 26v30M136 26v30'),
      filled(accent, shape([214, 62], [250, 83], [250, 125], [214, 146], [178, 125], [178, 83])),
      filled(ground, circle(214, 104, 20)),
    ],
  },
} as const satisfies Readonly<Record<string, Drawing>>;
