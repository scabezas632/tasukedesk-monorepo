import { board, box, circle, filled, lined, lines, shape } from './drawing.js';
import type { Drawing } from './drawing.js';

export const construction = {
  CONSTRUCTION_CRANE: {
    family: 'navy',
    shapes: ({ main, soft, detail, dark, accent }) => [
      lined(soft, 4, 'M120 18L66 44M120 18L250 44'),
      filled(main, box(112, 16, 18, 144), box(54, 42, 212, 13)),
      lined(detail, 3, 'M115 66l12 14-12 14 12 14-12 14 12 14-12 14'),
      filled(accent, box(58, 55, 32, 26, 3)),
      lined(main, 4, 'M228 55v42'),
      filled(accent, box(198, 97, 60, 32, 3)),
      lined(dark, 4, 'M218 97v32M238 97v32'),
      filled(dark, box(84, 156, 74, 24, 4)),
    ],
  },
  CONSTRUCTION_HARD_HAT: {
    family: 'ochre',
    shapes: ({ main, soft, dark, accent }) => [
      filled(dark, 'M84 134h152v8a16 16 0 0 1-16 16H100a16 16 0 0 1-16-16z'),
      filled(accent, 'M90 118a70 70 0 0 1 140 0z'),
      filled(main, 'M144 118V52a16 16 0 0 1 32 0v66z'),
      lined(soft, 6, 'M112 104a50 50 0 0 1 18-34M208 104a50 50 0 0 0-18-34'),
      filled(main, box(66, 116, 188, 20, 10)),
    ],
  },
  CONSTRUCTION_BRICKS: {
    family: 'terracotta',
    shapes: ({ main, soft, dark, accent }) => [
      filled(soft, ...[[50, 152], [106, 152], [162, 152], [218, 152], [78, 124], [134, 124], [190, 124], [50, 96], [106, 96], [78, 68]].map(([x = 0, y = 0]) => box(x, y, 52, 24, 3))),
      filled(main, box(162, 96, 52, 24, 3), box(50, 124, 24, 24, 3), box(246, 124, 24, 24, 3)),
      filled(accent, shape([176, 60], [246, 30], [232, 84])),
      lined(dark, 11, 'M252 42l18-22'),
      lined(main, 5, 'M238 56l14-14'),
    ],
  },
  CONSTRUCTION_BLUEPRINT: {
    family: 'sky',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(soft, 'M58 34h16v124H58a10 10 0 0 1-10-10V44a10 10 0 0 1 10-10z'),
      filled(main, box(66, 34, 190, 116, 3)),
      lined(detail, 5, 'M86 54h96v36M86 54v76h112M182 112v18M86 96h40M150 54v22'),
      lined(detail, 3, 'M182 90a22 22 0 0 1-22 22'),
      filled(accent, board(270, 60, 214, 142, 16)),
      filled(dark, shape([207, 137.5], [221, 146.5], [204, 156])),
    ],
  },
  CONSTRUCTION_EXCAVATOR: {
    family: 'olive',
    shapes: ({ main, soft, detail, dark, accent }) => [
      lined(accent, 13, 'M150 96L96 44 58 96'),
      filled(accent, 'M40 92h40l-4 34a22 22 0 0 1-36-6z'),
      filled(main, box(136, 88, 116, 38, 6), 'M156 42h48a8 8 0 0 1 8 8v44h-56z'),
      filled(detail, 'M166 52h32a4 4 0 0 1 4 4v26h-36z'),
      lined(soft, 5, lines([222, 100, 18], [222, 112, 18])),
      filled(dark, box(128, 130, 132, 30, 15)),
      filled(soft, circle(144, 145, 7), circle(177, 145, 7), circle(211, 145, 7), circle(244, 145, 7)),
    ],
  },
  CONSTRUCTION_MIXER: {
    family: 'teal',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(accent, shape([70, 72], [96, 44], [164, 40], [182, 68], [174, 108], [92, 116])),
      lined(pop, 9, 'M104 48l22 62M138 46l20 58'),
      filled(soft, box(52, 114, 144, 14, 4), shape([52, 78], [70, 72], [78, 100], [60, 114])),
      filled(main, 'M196 62h32a10 10 0 0 1 9 5l21 35v34h-62z'),
      filled(detail, 'M208 74h18l16 28h-34z'),
      filled(dark, circle(88, 140, 18), circle(130, 140, 18), circle(226, 140, 18)),
      filled(main, circle(88, 140, 6), circle(130, 140, 6)),
      filled(soft, circle(226, 140, 6)),
    ],
  },
  CONSTRUCTION_TOOLS: {
    family: 'slate',
    shapes: ({ ground, main, soft, accent, pop }) => [
      lined(soft, 15, 'M206 144L128 62'),
      filled(soft, circle(118, 52, 27)),
      filled(ground, board(118, 52, 88, 20, 19)),
      filled(soft, circle(208, 146, 14)),
      filled(ground, circle(208, 146, 5)),
      lined(accent, 14, 'M110 148L186 68'),
      lined(pop, 14, 'M110 148l20-21'),
      filled(main, board(162, 40, 220, 95, 26), board(220, 95, 230, 104.5, 34)),
    ],
  },
  CONSTRUCTION_BUILDING: {
    family: 'indigo',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(soft, box(178, 66, 70, 114, 3)),
      filled(main, box(84, 24, 104, 156, 4)),
      filled(detail, ...[40, 66, 92, 118].flatMap((y) => [98, 126, 154].map((x) => box(x, y, 18, 16, 2)))),
      filled(accent, box(126, 66, 18, 16, 2), box(154, 118, 18, 16, 2)),
      filled(dark, box(122, 146, 28, 34, 2), ...[84, 108, 132].flatMap((y) => [200, 222].map((x) => box(x, y, 12, 14, 2)))),
    ],
  },
  CONSTRUCTION_SCAFFOLD: {
    family: 'violet',
    shapes: ({ main, soft, dark, accent }) => [
      filled(soft, box(96, 26, 128, 154, 3)),
      filled(dark, ...[42, 90].flatMap((y) => [116, 148, 180].map((x) => box(x, y, 22, 28, 2)))),
      lined(main, 6, 'M74 16v164M246 16v164M160 16v164'),
      lined(accent, 9, lines([64, 80, 192], [64, 130, 192])),
      lined(main, 4, 'M74 130l86 50M246 130l-86 50M74 56h172'),
    ],
  },
  CONSTRUCTION_CONE: {
    family: 'crimson',
    shapes: ({ main, soft, dark, accent }) => [
      lined(soft, 8, 'M40 158h240'),
      filled(accent, shape([148, 24], [172, 24], [210, 144], [110, 144])),
      filled(main, shape([139.1, 52], [180.9, 52], [191, 84], [129, 84]), shape([121.4, 108], [198.6, 108], [205, 128], [115, 128])),
      filled(dark, box(88, 142, 144, 18, 5)),
    ],
  },
  CONSTRUCTION_TAPE: {
    family: 'green',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(main, box(180, 128, 96, 20)),
      lined(detail, 4, 'M196 130v10M212 130v7M228 130v10M244 130v7M260 130v10'),
      filled(dark, box(274, 122, 8, 34, 2)),
      filled(accent, 'M88 30h78a34 34 0 0 1 34 34v78a8 8 0 0 1-8 8H72a16 16 0 0 1-16-16V62a32 32 0 0 1 32-32z'),
      filled(main, circle(126, 88, 38)),
      filled(soft, circle(126, 88, 24)),
      filled(dark, circle(126, 88, 8)),
    ],
  },
  CONSTRUCTION_PAINT: {
    family: 'plum',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(accent, 'M62 62h132v66a11 11 0 0 1-22 0v-14a11 11 0 0 0-22 0v36a11 11 0 0 1-22 0v-30a11 11 0 0 0-22 0v8a11 11 0 0 1-22 0V96a11 11 0 0 0-22 0z'),
      filled(main, box(54, 28, 150, 42, 8)),
      lined(soft, 8, 'M204 49h38a8 8 0 0 1 8 8v24a8 8 0 0 1-8 8h-20v20'),
      filled(pop, box(211, 106, 22, 56, 8)),
      filled(dark, box(211, 106, 22, 12, 4)),
    ],
  },
} as const satisfies Readonly<Record<string, Drawing>>;
