import { box, circle, filled, lined, lines, shape } from './drawing.js';
import type { Drawing } from './drawing.js';

export const transport = {
  TRANSPORT_TRUCK: {
    family: 'slate',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(soft, box(102, 18, 116, 60, 6)),
      filled(dark, box(108, 138, 26, 34, 5), box(186, 138, 26, 34, 5)),
      filled(accent, 'M116 44h88a10 10 0 0 1 10 8l8 48v46H98v-46l8-48a10 10 0 0 1 10-8z'),
      filled(detail, 'M120 56h80l6 38h-92z'),
      filled(dark, box(130, 106, 60, 26, 4)),
      lined(soft, 4, lines([138, 114, 44], [138, 124, 44])),
      filled(main, circle(112, 118, 8), circle(208, 118, 8), box(90, 138, 140, 13, 4)),
      lined(main, 6, 'M92 62v28M228 62v28'),
    ],
  },
  TRANSPORT_BUS: {
    family: 'ochre',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(accent, box(48, 36, 224, 104, 14)),
      filled(main, box(48, 98, 224, 12)),
      filled(detail, box(62, 52, 38, 34, 4), box(108, 52, 38, 34, 4), box(154, 52, 38, 34, 4)),
      filled(pop, box(202, 52, 30, 88, 3)),
      lined(dark, 3, 'M217 52v88'),
      filled(detail, 'M242 52h24a6 6 0 0 1 6 6v28h-30z'),
      filled(dark, circle(98, 142, 19), circle(178, 142, 19)),
      filled(soft, circle(98, 142, 7), circle(178, 142, 7)),
    ],
  },
  TRANSPORT_TRAIN: {
    family: 'green',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      lined(soft, 6, 'M128 146l-34 34M192 146l34 34M104 170h112'),
      filled(main, 'M124 18h72a22 22 0 0 1 22 22v82a26 26 0 0 1-26 26h-64a26 26 0 0 1-26-26V40a22 22 0 0 1 22-22z'),
      filled(detail, box(116, 44, 88, 42, 8)),
      filled(pop, box(102, 96, 116, 10)),
      filled(accent, circle(126, 124, 9), circle(194, 124, 9)),
      filled(dark, box(140, 26, 40, 10, 4), box(146, 118, 28, 12, 4)),
      lined(main, 4, 'M160 44v42'),
    ],
  },
  TRANSPORT_AIRPLANE: {
    family: 'sky',
    shapes: ({ main, soft, detail, accent }) => [
      filled(soft, 'M40 146a14 14 0 0 1 4-27 20 20 0 0 1 38-4 16 16 0 0 1 12 31zM236 60a12 12 0 0 1 3-23 17 17 0 0 1 32-3 13 13 0 0 1 10 26z'),
      filled(main, 'M160 12c9 0 13 16 13 32v24l80 46v17l-80-24v34l22 17v12l-35-11-35 11v-12l22-17v-34l-80 24v-17l80-46V44c0-16 4-32 13-32z'),
      filled(accent, shape([98, 100], [116, 90], [116, 114], [98, 119]), shape([222, 100], [204, 90], [204, 114], [222, 119])),
      lined(detail, 5, 'M154 36c3-4 9-4 12 0'),
    ],
  },
  TRANSPORT_SHIP: {
    family: 'navy',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(accent, box(84, 66, 36, 32, 2)),
      filled(pop, box(122, 66, 36, 32, 2), box(84, 32, 36, 32, 2)),
      filled(soft, box(122, 32, 36, 32, 2)),
      lined(dark, 3, 'M96 32v32M108 32v32M134 32v32M146 32v32M96 66v32M108 66v32M134 66v32M146 66v32'),
      filled(main, box(188, 40, 48, 60, 4)),
      filled(detail, box(196, 50, 32, 13, 2)),
      filled(dark, box(204, 20, 18, 22, 2)),
      filled(main, 'M48 100h226l-26 42H78z'),
      filled(accent, circle(92, 118, 6)),
      lined(soft, 7, 'M24 154c16 0 16 10 34 10s18-10 34-10 16 10 34 10 18-10 34-10 16 10 34 10 18-10 34-10 16 10 34 10 18-10 34-10'),
    ],
  },
  TRANSPORT_CAR: {
    family: 'crimson',
    shapes: ({ main, soft, detail, dark, accent }) => [
      lined(soft, 6, 'M30 156h260'),
      filled(main, 'M112 48h74a14 14 0 0 1 11 5l33 39 32 8a14 14 0 0 1 10 13v21a6 6 0 0 1-6 6H54a6 6 0 0 1-6-6v-24a14 14 0 0 1 12-14l24-4 17-36a14 14 0 0 1 11-8z'),
      filled(detail, 'M116 60h32v32h-46l12-30zM158 60h24l26 32h-50z'),
      filled(accent, box(48, 106, 18, 10, 3), box(256, 108, 16, 10, 3)),
      filled(dark, circle(104, 140, 21), circle(218, 140, 21)),
      filled(soft, circle(104, 140, 9), circle(218, 140, 9)),
    ],
  },
  TRANSPORT_BICYCLE: {
    family: 'olive',
    shapes: ({ main, soft, dark, accent }) => [
      lined(main, 7, 'M56 122a36 36 0 1 1 72 0a36 36 0 1 1-72 0zM192 122a36 36 0 1 1 72 0a36 36 0 1 1-72 0z'),
      lined(accent, 8, 'M92 122l32-60h68l-36 60zM156 122l-38-70M228 122l-42-82'),
      lined(dark, 8, 'M104 50h28M186 40h22'),
      filled(soft, circle(156, 122, 10), circle(92, 122, 6), circle(228, 122, 6)),
    ],
  },
  TRANSPORT_TRAFFIC_LIGHT: {
    family: 'violet',
    shapes: ({ main, soft, dark }) => [
      filled(soft, box(152, 146, 16, 34)),
      filled(main, shape([108, 34], [132, 34], [132, 60]), shape([108, 74], [132, 74], [132, 100]), shape([108, 114], [132, 114], [132, 140]), shape([212, 34], [188, 34], [188, 60]), shape([212, 74], [188, 74], [188, 100]), shape([212, 114], [188, 114], [188, 140])),
      filled(dark, box(126, 14, 68, 138, 16)),
      filled('#ef5350', circle(160, 42, 16)),
      filled('#ffc53d', circle(160, 83, 16)),
      filled('#4fc18a', circle(160, 124, 16)),
    ],
  },
  TRANSPORT_ROUTE: {
    family: 'teal',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(soft, shape([48, 56], [122, 36], [122, 142], [48, 162]), shape([198, 56], [272, 36], [272, 142], [198, 162])),
      filled(main, shape([122, 36], [198, 56], [198, 162], [122, 142])),
      lined(dark, 6, 'M72 130h10M96 118l8-6M120 100h12M150 104l10 6'),
      filled(accent, 'M200 20a34 34 0 0 1 34 34c0 24-22 42-34 66-12-24-34-42-34-66a34 34 0 0 1 34-34z'),
      filled(dark, circle(200, 54, 13)),
      lined(detail, 4, 'M138 58l18 5'),
    ],
  },
  TRANSPORT_CONTAINERS: {
    family: 'terracotta',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(pop, box(48, 114, 110, 46, 3)),
      filled(main, box(162, 114, 110, 46, 3)),
      filled(accent, box(104, 64, 110, 46, 3)),
      lined(dark, 4, ...[66, 84, 102, 120, 138, 180, 198, 216, 234, 252].map((x) => `M${x} 124v26`), ...[122, 140, 158, 176, 194].map((x) => `M${x} 74v26`)),
      lined(soft, 5, 'M159 14v18M112 62l47-30 47 30'),
      filled(soft, box(144, 10, 30, 12, 3)),
    ],
  },
  TRANSPORT_ROAD: {
    family: 'indigo',
    shapes: ({ paper, soft, dark, accent, ground }) => [
      filled(accent, circle(214, 52, 24)),
      filled(soft, 'M0 96l62-46 50 38 40-28 62 40 40-24 66 38v66H0z'),
      filled(dark, shape([142, 86], [178, 86], [262, 180], [58, 180])),
      filled(ground, 'M0 180v-54l126-24-68 78zM320 180v-54l-126-24 68 78z'),
      filled(paper, shape([157, 94], [163, 94], [164, 108], [156, 108]), shape([155, 116], [165, 116], [167, 136], [153, 136]), shape([152, 146], [168, 146], [171, 174], [149, 174])),
    ],
  },
  TRANSPORT_FUEL: {
    family: 'plum',
    shapes: ({ main, soft, detail, dark, accent }) => [
      lined(soft, 8, 'M196 96h12a10 10 0 0 1 10 10v26a13 13 0 0 0 26 0V74l-24-26'),
      filled(accent, box(98, 22, 98, 138, 10)),
      filled(main, box(112, 38, 70, 44, 5)),
      lined(detail, 6, lines([122, 54, 34], [122, 68, 50])),
      filled(dark, 'M147 96c11 15 16 22 16 30a16 16 0 0 1-32 0c0-8 5-15 16-30z', box(86, 156, 122, 12, 4)),
      filled(dark, box(234, 70, 20, 24, 4)),
    ],
  },
} as const satisfies Readonly<Record<string, Drawing>>;
