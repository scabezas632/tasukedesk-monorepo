import { board, box, circle, filled, lined, lines, shape } from './drawing.js';
import type { Drawing } from './drawing.js';

/** The sign of an amount, as most currencies of the customers write it, in the middle of a coin. */
const amount = (x: number, y: number, size: number): string => `M${x + size * 0.5} ${y - size * 0.5}c${-size * 0.2} ${-size * 0.4} ${-size} ${-size * 0.4} ${-size} ${size * 0.1}s${size} ${size * 0.3} ${size} ${size * 0.8}s${-size * 0.8} ${size * 0.5} ${-size} ${size * 0.1}M${x} ${y - size}v${size * 2}`;

export const finance = {
  FINANCE_COINS: {
    family: 'ochre',
    shapes: ({ main, soft, dark, accent }) => [
      filled(accent, box(62, 136, 60, 20, 6), box(62, 114, 60, 20, 6), box(130, 136, 60, 20, 6), box(130, 114, 60, 20, 6), box(130, 92, 60, 20, 6), box(130, 70, 60, 20, 6)),
      filled(soft, box(62, 92, 60, 20, 6), box(130, 48, 60, 20, 6)),
      lined(dark, 3, lines([74, 124, 36], [74, 146, 36], [142, 80, 36], [142, 102, 36], [142, 124, 36], [142, 146, 36])),
      filled(main, circle(232, 122, 34)),
      lined(accent, 6, amount(232, 122, 16)),
    ],
  },
  FINANCE_CARD: {
    family: 'indigo',
    shapes: ({ main, soft, detail, dark, accent }) => [
      filled(soft, board(84, 64, 260, 40, 96)),
      filled(main, box(60, 56, 176, 104, 10)),
      filled(dark, box(60, 74, 176, 20)),
      filled(accent, box(76, 106, 32, 24, 4)),
      lined(detail, 5, lines([76, 144, 64])),
      lined(accent, 5, 'M190 128a10 10 0 0 1 0 14M200 122a18 18 0 0 1 0 26M210 116a26 26 0 0 1 0 38'),
    ],
  },
  FINANCE_WALLET: {
    family: 'terracotta',
    shapes: ({ main, soft, dark, accent, pop }) => [
      filled(pop, board(102, 62, 206, 34, 40)),
      filled(accent, box(96, 40, 116, 50, 4)),
      filled(soft, 'M76 52h150a10 10 0 0 1 10 10v20H66V62a10 10 0 0 1 10-10z'),
      filled(main, box(66, 66, 180, 94, 10)),
      filled(dark, 'M204 94h50a6 6 0 0 1 6 6v26a6 6 0 0 1-6 6h-50a19 19 0 0 1 0-38z'),
      filled(accent, circle(208, 113, 8)),
    ],
  },
  FINANCE_SAFE: {
    family: 'slate',
    shapes: ({ main, soft, line, dark, accent }) => [
      filled(dark, box(98, 154, 24, 14, 2), box(198, 154, 24, 14, 2)),
      filled(main, box(80, 18, 160, 140, 10)),
      filled(soft, box(94, 32, 132, 112, 5)),
      filled(line, circle(160, 88, 38)),
      lined(accent, 8, 'M160 62v52M134 88h52'),
      filled(accent, circle(160, 88, 13)),
      filled(dark, box(74, 48, 12, 24, 3), box(74, 104, 12, 24, 3)),
    ],
  },
  FINANCE_BANK: {
    family: 'navy',
    shapes: ({ main, soft, dark, accent }) => [
      filled(main, shape([160, 16], [260, 62], [60, 62])),
      filled(accent, circle(160, 44, 10)),
      filled(soft, box(68, 66, 184, 12, 2)),
      filled(main, box(80, 82, 24, 56), box(126, 82, 24, 56), box(170, 82, 24, 56), box(216, 82, 24, 56)),
      filled(soft, box(68, 142, 184, 12, 2)),
      filled(dark, box(54, 156, 212, 12, 3)),
    ],
  },
  FINANCE_SAVINGS: {
    family: 'plum',
    shapes: ({ main, soft, dark, accent }) => [
      filled(accent, circle(154, 28, 18)),
      filled(main, 'M150 54c30 0 50 10 62 26l22 6a8 8 0 0 1 6 8v20a8 8 0 0 1-6 8l-16 4c-4 8-10 14-16 18v18a6 6 0 0 1-6 6h-16a6 6 0 0 1-6-6v-8h-40v8a6 6 0 0 1-6 6h-16a6 6 0 0 1-6-6v-20c-14-10-22-24-22-42 0-28 26-46 66-46z'),
      filled(main, shape([192, 70], [220, 46], [218, 84])),
      lined(soft, 7, 'M84 96c-14 2-20-6-18-16'),
      lined(dark, 7, 'M136 70h34'),
      filled(dark, circle(202, 94, 6)),
      filled(soft, box(230, 96, 14, 18, 4)),
    ],
  },
  FINANCE_GROWTH: {
    family: 'green',
    shapes: ({ main, soft, dark, accent }) => [
      filled(soft, box(66, 122, 34, 36, 3), box(112, 104, 34, 54, 3), box(158, 82, 34, 76, 3)),
      filled(main, box(204, 58, 34, 100, 3)),
      lined(accent, 10, 'M62 90l50-28 34 14 72-50M190 24h30v30'),
      lined(dark, 7, 'M50 162h204'),
    ],
  },
  FINANCE_BUDGET: {
    family: 'violet',
    shapes: ({ main, soft, accent, pop, dark }) => [
      filled(main, 'M136 94V34a60 60 0 1 0 60 60z'),
      filled(accent, 'M150 80V20a60 60 0 0 1 60 60z'),
      filled(soft, 'M136 94l-42 42a60 60 0 0 0 42 18z'),
      filled(pop, box(224, 98, 14, 14, 3), box(224, 146, 14, 14, 3)),
      filled(accent, box(224, 122, 14, 14, 3)),
      lined(dark, 5, lines([248, 105, 26], [248, 129, 18], [248, 153, 26])),
    ],
  },
  FINANCE_BILLS: {
    family: 'olive',
    shapes: ({ main, soft, detail, accent, dark }) => [
      filled(soft, board(66, 82, 238, 44, 82)),
      filled(main, box(56, 68, 192, 90, 6)),
      lined(detail, 4, 'M72 84h160v58H72z'),
      filled(accent, circle(152, 113, 25)),
      lined(dark, 5, amount(152, 113, 12)),
      filled(detail, circle(92, 113, 7), circle(212, 113, 7)),
    ],
  },
  FINANCE_CONTRACT: {
    family: 'sky',
    shapes: ({ paper, line, frame, dark, accent, pop }) => [
      filled(frame, box(92, 22, 118, 142, 6)),
      filled(paper, box(82, 14, 118, 142, 6)),
      lined(line, 5, lines([98, 38, 62], [98, 58, 86], [98, 74, 86], [98, 90, 56])),
      lined(pop, 5, 'M98 132c8-20 14-20 14-4s8 8 12-4 8-4 10 4 10 2 16 0'),
      filled(accent, board(250, 34, 188, 116, 16)),
      filled(dark, shape([181.6, 111.2], [194.4, 120.8], [176, 132]), board(256, 26, 247, 38, 17)),
    ],
  },
  FINANCE_EXCHANGE: {
    family: 'teal',
    shapes: ({ main, paper, dark, accent }) => [
      lined(main, 12, 'M82 74a82 82 0 0 1 146-20M238 106a82 82 0 0 1-146 20'),
      filled(main, shape([240, 24], [244, 72], [202, 58]), shape([80, 156], [76, 108], [118, 122])),
      filled(accent, circle(160, 90, 38)),
      filled(paper, circle(160, 90, 28)),
      lined(dark, 7, amount(160, 90, 17)),
    ],
  },
  FINANCE_BALANCE: {
    family: 'crimson',
    shapes: ({ main, soft, dark, accent }) => [
      lined(main, 8, 'M160 30v124M84 52h152'),
      filled(accent, circle(160, 28, 11)),
      lined(soft, 4, 'M84 52l-28 58M84 52l28 58M236 52l-28 58M236 52l28 58'),
      filled(accent, 'M48 108h72a36 26 0 0 1-72 0zM200 108h72a36 26 0 0 1-72 0z'),
      filled(dark, box(112, 152, 96, 14, 6)),
    ],
  },
} as const satisfies Readonly<Record<string, Drawing>>;
