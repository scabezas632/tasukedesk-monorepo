import { board, box, circle, filled, lined, lines, shape, star } from './drawing.js';
import type { Drawing } from './drawing.js';

/** An awning of `count` stripes, `width` each, with its scallops. */
const awning = (x: number, y: number, width: number, height: number, stripes: readonly number[]): string => stripes.map((at) => `M${x + at * width} ${y}h${width}v${height}a${width / 2} ${width / 2} 0 0 1 ${-width} 0z`).join('');

export const commerce = {
  COMMERCE_SHOP: {
    family: 'teal',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(main, box(76, 70, 168, 110, 2)),
      filled(detail, box(90, 98, 72, 50, 3)),
      filled(soft, box(98, 130, 56, 18)),
      filled(dark, box(178, 98, 48, 82, 3)),
      filled(accent, circle(188, 140, 4)),
      filled(accent, awning(64, 34, 32, 34, [0, 2, 4])),
      filled(pop, awning(64, 34, 32, 34, [1, 3, 5])),
      filled(dark, box(64, 24, 192, 14, 4)),
    ],
  },
  COMMERCE_BAG: {
    family: 'crimson',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(soft, shape([204, 66], [246, 76], [234, 160], [190, 160])),
      filled(main, 'M98 56h104l12 98a8 8 0 0 1-8 9H94a8 8 0 0 1-8-9z'),
      lined(dark, 7, 'M124 72V46a26 26 0 0 1 52 0v26'),
      filled(accent, star(150, 116, 26)),
      filled(detail, circle(124, 74, 5), circle(176, 74, 5)),
    ],
  },
  COMMERCE_PRICE_TAG: {
    family: 'green',
    shapes: ({ main, detail, soft, accent, ground }) => [
      lined(soft, 5, 'M112 58c-26-10-40-34-28-44'),
      filled(main, 'M98 46a8 8 0 0 1 8-8h62a10 10 0 0 1 7 3l66 66a10 10 0 0 1 0 14l-48 48a10 10 0 0 1-14 0l-66-66a10 10 0 0 1-3-7z'),
      filled(ground, circle(120, 60, 9)),
      lined(detail, 7, 'M196 96l-38 38'),
      filled(accent, circle(158, 102, 11), circle(196, 128, 11)),
    ],
  },
  COMMERCE_CASH_REGISTER: {
    family: 'slate',
    shapes: ({ main, soft, detail, dark, accent, pop }) => [
      filled(soft, box(176, 34, 10, 34)),
      filled(accent, box(148, 16, 66, 28, 5)),
      filled(main, 'M100 62h120l22 62H78z'),
      filled(detail, ...[74, 90, 106].flatMap((y, row) => [0, 1, 2, 3].map((key) => box(154 + key * 17 - row * 2, y, 11, 10, 2)))),
      filled(pop, box(106, 74, 34, 34, 3)),
      filled(soft, box(66, 124, 188, 40, 5)),
      filled(dark, box(140, 138, 40, 9, 4)),
    ],
  },
  COMMERCE_GIFT: {
    family: 'violet',
    shapes: ({ main, soft, accent }) => [
      lined(accent, 9, 'M160 58c-12-34-48-40-48-18 0 14 24 18 48 18zM160 58c12-34 48-40 48-18 0 14-24 18-48 18z'),
      filled(soft, box(88, 90, 144, 74, 4)),
      filled(main, box(76, 60, 168, 34, 5)),
      filled(accent, box(148, 60, 24, 104)),
    ],
  },
  COMMERCE_BARCODE: {
    family: 'ochre',
    shapes: ({ paper, dark, frame, accent }) => [
      filled(frame, box(64, 30, 192, 124, 10)),
      filled(paper, box(74, 40, 172, 104, 4)),
      filled(dark, ...([[90, 6], [102, 3], [110, 9], [125, 4], [134, 6], [146, 3], [154, 10], [170, 4], [179, 3], [187, 8], [201, 4], [210, 6], [222, 8]] as const).map(([x, width]) => box(x, 54, width, 60))),
      lined(dark, 5, lines([94, 129, 34], [142, 129, 34], [190, 129, 34])),
      lined(accent, 6, 'M44 84h232'),
    ],
  },
  COMMERCE_SHELF: {
    family: 'olive',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(accent, box(80, 42, 24, 36, 3), box(180, 106, 40, 36, 3)),
      filled(pop, box(110, 32, 20, 46, 3), box(96, 112, 30, 30, 3)),
      filled(soft, box(150, 52, 40, 26, 3), circle(148, 128, 14)),
      filled(main, box(200, 30, 26, 48, 8)),
      filled(dark, box(200, 48, 26, 12)),
      filled(main, box(56, 78, 208, 10, 3), box(56, 142, 208, 10, 3)),
      lined(dark, 8, 'M66 20v152M254 20v152'),
    ],
  },
  COMMERCE_MEGAPHONE: {
    family: 'terracotta',
    shapes: ({ main, soft, dark, accent, pop }) => [
      lined(soft, 8, 'M246 60l22-14M250 88h26M246 116l22 14'),
      filled(dark, 'M112 108h32l10 46a6 6 0 0 1-6 7h-18a6 6 0 0 1-6-5z'),
      filled(accent, 'M84 62h48v54H84a27 27 0 0 1 0-54z'),
      filled(main, shape([132, 62], [214, 26], [214, 152], [132, 116])),
      filled(pop, box(210, 22, 18, 134, 8)),
    ],
  },
  COMMERCE_PARCEL: {
    family: 'sky',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(accent, shape([160, 18], [248, 52], [160, 88], [72, 52])),
      filled(main, shape([72, 52], [160, 88], [160, 170], [72, 134])),
      filled(soft, shape([248, 52], [160, 88], [160, 170], [248, 134])),
      filled(dark, shape([116, 35], [138, 26.5], [226, 61], [204, 70]), shape([204, 70], [226, 61], [226, 84], [215, 80], [204, 92])),
      lined(detail, 5, 'M88 108l28 11M88 122l18 7'),
    ],
  },
  COMMERCE_SUPPORT: {
    family: 'indigo',
    shapes: ({ main, soft, detail, dark, accent }) => [
      lined(main, 12, 'M94 100V88a66 66 0 0 1 132 0v12'),
      filled(accent, box(78, 88, 34, 54, 12), box(208, 88, 34, 54, 12)),
      lined(soft, 6, 'M226 142v4a18 18 0 0 1-18 18h-34'),
      filled(dark, box(150, 154, 32, 18, 9)),
      filled(main, 'M138 74h44a10 10 0 0 1 10 10v24a10 10 0 0 1-10 10h-14l-12 14v-14h-18a10 10 0 0 1-10-10V84a10 10 0 0 1 10-10z'),
      filled(detail, circle(145, 96, 4), circle(160, 96, 4), circle(175, 96, 4)),
    ],
  },
  COMMERCE_RATING: {
    family: 'navy',
    shapes: ({ main, detail, accent }) => [
      filled(main, 'M66 26h188a12 12 0 0 1 12 12v82a12 12 0 0 1-12 12H136l-30 30v-30H66a12 12 0 0 1-12-12V38a12 12 0 0 1 12-12z'),
      filled(accent, star(96, 72, 18), star(139, 72, 18), star(182, 72, 18)),
      filled('#8fb8ea', star(225, 72, 18)),
      lined(detail, 6, lines([84, 108, 104])),
    ],
  },
  COMMERCE_ONLINE_STORE: {
    family: 'plum',
    shapes: ({ paper, soft, dark, accent, pop }) => [
      filled(paper, box(60, 26, 200, 130, 10)),
      filled(dark, 'M70 26h180a10 10 0 0 1 10 10v12H60V36a10 10 0 0 1 10-10z'),
      filled(soft, circle(74, 37, 4), circle(88, 37, 4), circle(102, 37, 4)),
      filled(accent, awning(100, 60, 20, 18, [0, 2, 4])),
      filled(pop, awning(100, 60, 20, 18, [1, 3, 5])),
      lined(dark, 5, 'M110 100v38h100v-38'),
      filled(accent, box(128, 108, 40, 30, 2)),
      filled(dark, 'M196 104l44 18-18 7-8 19z', board(222, 129, 236, 146, 9)),
    ],
  },
} as const satisfies Readonly<Record<string, Drawing>>;
