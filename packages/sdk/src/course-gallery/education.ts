import { board, box, circle, filled, lined, lines, shape } from './drawing.js';
import type { Drawing } from './drawing.js';

export const education = {
  EDUCATION_GRADUATION: {
    family: 'indigo',
    shapes: ({ main, soft, dark, accent }) => [
      filled(soft, 'M104 90h112v36c0 20-24 30-56 30s-56-10-56-30z'),
      filled(dark, 'M104 90h112v14l-56 24-56-24z'),
      filled(main, shape([160, 30], [270, 74], [160, 118], [50, 74])),
      lined(accent, 6, 'M160 74l76 14v38'),
      filled(accent, circle(160, 74, 6), 'M229 124h14l5 28h-24z'),
    ],
  },
  EDUCATION_BOOKS: {
    family: 'terracotta',
    shapes: ({ paper, soft, dark, accent, pop }) => [
      filled(accent, box(66, 126, 184, 34, 6)),
      filled(paper, box(96, 133, 154, 20)),
      filled(pop, box(84, 90, 164, 34, 6)),
      filled(paper, box(84, 97, 134, 20)),
      filled(dark, box(74, 54, 160, 34, 6)),
      filled(paper, box(100, 61, 134, 20)),
      filled(soft, box(74, 54, 12, 34, 5)),
      lined(dark, 3, lines([112, 71, 122], [96, 107, 122], [108, 143, 142])),
      filled(pop, 'M130 24h26v30l-13-9-13 9z'),
    ],
  },
  EDUCATION_BLACKBOARD: {
    family: 'green',
    shapes: ({ main, soft, dark, accent }) => [
      lined(soft, 8, 'M112 132l-18 36M208 132l18 36'),
      filled(accent, box(54, 22, 212, 118, 6)),
      filled(dark, box(64, 32, 192, 98, 2)),
      lined('#ffffff', 5, 'M84 108l30-54 30 54z', 'M168 58h26M181 45v26', lines([168, 92, 66], [168, 110, 42])),
      filled(main, box(204, 140, 36, 8, 3)),
    ],
  },
  EDUCATION_PENCIL: {
    family: 'sky',
    shapes: ({ main, detail, soft, dark, accent, pop }) => [
      filled(main, board(104, 160, 188, 30, 44)),
      lined(detail, 4, 'M100 124l16 10M108 111l10 6M117 97l16 10M125 84l10 6M134 70l16 10M142 57l10 6M151 43l16 10'),
      filled(pop, board(243, 24, 236, 36, 26)),
      filled(soft, board(236, 36, 231, 45, 26)),
      filled(accent, board(231, 45, 183, 128, 26)),
      filled(soft, shape([171.7, 121.5], [194.3, 134.5], [168, 154])),
      filled(dark, shape([169.4, 142], [177.6, 146.8], [168, 154])),
    ],
  },
  EDUCATION_BACKPACK: {
    family: 'crimson',
    shapes: ({ main, soft, dark, accent, pop }) => [
      lined(dark, 9, 'M140 38V28a10 10 0 0 1 10-10h20a10 10 0 0 1 10 10v10'),
      filled(soft, box(82, 88, 30, 62, 12), box(208, 88, 30, 62, 12)),
      filled(accent, 'M160 32c38 0 58 22 58 56v62a14 14 0 0 1-14 14h-88a14 14 0 0 1-14-14V88c0-34 20-56 58-56z'),
      filled(main, box(118, 104, 84, 46, 8)),
      lined(dark, 5, lines([118, 118, 84], [136, 70, 48])),
      filled(pop, box(150, 112, 20, 18, 4)),
    ],
  },
  EDUCATION_GLOBE: {
    family: 'navy',
    shapes: ({ main, soft, dark, accent }) => [
      lined(main, 8, 'M208 34a68 68 0 0 1-96 96'),
      filled(soft, circle(150, 78, 54)),
      filled(accent, 'M126 40c14-8 30-8 38-2 2 10-10 12-12 20s10 8 8 18-16 8-22 20-10 4-14-6 4-16-4-24-4-20 6-26zM184 66c10 0 16 6 18 16-2 16-10 28-20 32-6-8 4-14 0-24s-6-20 2-24z'),
      lined(main, 8, 'M160 146v14'),
      filled(dark, box(118, 156, 84, 12, 6)),
    ],
  },
  EDUCATION_IDEA: {
    family: 'slate',
    shapes: ({ main, soft, dark }) => [
      lined(soft, 7, 'M160 12v8M96 38l7 7M224 38l-7 7M68 96h10M252 96h-10'),
      lined(main, 6, 'M160 34a48 48 0 0 1 30 86c-6 5-8 10-8 16h-44c0-6-2-11-8-16a48 48 0 0 1 30-86z'),
      filled('#ffc53d', 'M160 34a48 48 0 0 1 30 86c-6 5-8 10-8 16h-44c0-6-2-11-8-16a48 48 0 0 1 30-86z'),
      lined(dark, 5, 'M150 134v-30l-12-14M170 134v-30l12-14M150 104h20'),
      filled(main, box(138, 138, 44, 11, 4), box(142, 152, 36, 11, 4)),
    ],
  },
  EDUCATION_SCIENCE: {
    family: 'teal',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(main, 'M136 26h48v52l46 68a12 12 0 0 1-10 18H100a12 12 0 0 1-10-18l46-68z'),
      filled(accent, 'M118 116h84l18 34a6 6 0 0 1-6 6H106a6 6 0 0 1-6-6z'),
      filled(dark, box(126, 18, 68, 13, 5)),
      filled(pop, circle(140, 136, 8), circle(170, 128, 6), circle(184, 144, 5)),
      filled(soft, circle(214, 62, 9), circle(236, 40, 6), circle(210, 34, 5)),
    ],
  },
  EDUCATION_DIPLOMA: {
    family: 'plum',
    shapes: ({ paper, line, frame, accent, pop }) => [
      filled(frame, box(58, 26, 204, 122, 6)),
      filled(paper, box(68, 36, 184, 102, 2)),
      lined(line, 7, 'M116 58h88'),
      lined(line, 4, lines([92, 78, 136], [92, 94, 88], [92, 116, 56])),
      filled(pop, shape([198, 116], [220, 116], [226, 166], [209, 154], [192, 166])),
      filled(accent, circle(209, 110, 23)),
      filled(paper, circle(209, 110, 11)),
    ],
  },
  EDUCATION_NOTEBOOK: {
    family: 'olive',
    shapes: ({ paper, line, frame, dark, accent, pop }) => [
      filled(frame, box(84, 22, 126, 140, 8)),
      filled(paper, box(100, 22, 110, 134, 5)),
      lined(line, 4, lines([118, 54, 74], [118, 74, 74], [118, 94, 74], [118, 114, 44])),
      lined(dark, 6, lines(...[38, 60, 82, 104, 126, 146].map((y) => [76, y, 20] as const))),
      filled(accent, board(246, 34, 246, 126, 18)),
      filled(pop, box(237, 26, 18, 14, 4)),
      filled(dark, shape([237, 126], [255, 126], [246, 148])),
    ],
  },
  EDUCATION_SCHOOL: {
    family: 'ochre',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      lined(main, 5, 'M160 16v30'),
      filled(pop, shape([162, 16], [192, 24], [162, 34])),
      filled(soft, box(48, 92, 224, 88, 3)),
      filled(main, shape([160, 42], [220, 84], [220, 180], [100, 180], [100, 84])),
      filled(accent, circle(160, 86, 16)),
      lined(dark, 4, 'M160 77v9l7 5'),
      filled(dark, box(144, 128, 32, 52, 3), ...[62, 236].flatMap((x) => [108, 142].map((y) => box(x, y, 22, 20, 2)))),
      filled(detail, box(114, 118, 18, 22, 2), box(188, 118, 18, 22, 2)),
    ],
  },
  EDUCATION_ART: {
    family: 'violet',
    shapes: ({ main, dark, accent, pop, ground }) => [
      filled(main, 'M146 28c52 0 88 28 88 62 0 26-22 34-44 32-16-2-22 6-18 16 6 14-4 24-26 24-52 0-86-28-86-66s34-68 86-68z'),
      filled(accent, circle(118, 66, 13)),
      filled(pop, circle(158, 52, 13)),
      filled('#4fb59a', circle(98, 104, 13)),
      filled('#4d9fe0', circle(196, 74, 13)),
      filled(ground, circle(134, 132, 12)),
      filled(accent, board(276, 26, 236, 90, 11)),
      filled(dark, board(238, 87, 230, 100, 14), shape([223, 97], [236, 105], [220, 124])),
    ],
  },
} as const satisfies Readonly<Record<string, Drawing>>;
