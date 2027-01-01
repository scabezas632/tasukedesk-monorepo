import { describe, expect, it } from 'vitest';
import type { ReportCardPlace } from '@tasuke/sdk';
import { arranged, bottomOf, changedBy, freePlace, GRID_COLUMNS, gridStyle, heldBy, inReadingOrder, landing, leastSize, MAX_CARD_ROWS, MAX_GRID_ROWS, newSize, overlap, placeStyle } from '../report-layout';
import type { HeldEdge } from '../report-layout';

/** ADR-0192 §1: where the cards of a dashboard go on its grid while somebody arranges them. */
const at = (key: string, x: number, y: number, w = 6, h = 4) => ({ key, place: { x, y, w, h } });
const places = (cards: readonly { readonly key: string; readonly place: ReportCardPlace }[]) => Object.fromEntries(cards.map(({ key, place }) => [key, [place.x, place.y, place.w, place.h]]));
const LEAST = { w: 4, h: 4 };

describe('arranging the cards of a dashboard', () => {
  it('leaves a card where it was let go, and the gaps and the other cards where they were', () => {
    const cards = [at('a', 0, 0), at('b', 12, 0), at('c', 0, 20)];
    expect(places(arranged(cards, 'a', { x: 3, y: 9, w: 6, h: 4 }))).toEqual({ a: [3, 9, 6, 4], b: [12, 0, 6, 4], c: [0, 20, 6, 4] });
  });

  it('sends down what the card covers, and what that one covers in turn', () => {
    const cards = [at('a', 0, 0), at('b', 6, 0), at('c', 6, 4), at('d', 18, 0)];
    expect(places(arranged(cards, 'a', { x: 4, y: 0, w: 6, h: 4 }))).toEqual({ a: [4, 0, 6, 4], b: [6, 4, 6, 4], c: [6, 8, 6, 4], d: [18, 0, 6, 4] });
  });

  it('swaps with a card it covers by more than half, when that one fits where it came from', () => {
    const cards = [at('a', 0, 0), at('b', 12, 0), at('wide', 0, 4, 24, 4)];
    expect(places(arranged(cards, 'a', { x: 11, y: 0, w: 6, h: 4 }, { swap: true }))).toMatchObject({ a: [11, 0, 6, 4], b: [0, 0, 6, 4] });
    expect(places(arranged(cards, 'a', { x: 11, y: 0, w: 6, h: 4 }))).toMatchObject({ b: [12, 4, 6, 4], wide: [0, 8, 24, 4] });
    expect(places(arranged(cards, 'a', { x: 0, y: 4, w: 6, h: 4 }, { swap: true }))).toMatchObject({ a: [0, 4, 6, 4], wide: [0, 8, 24, 4] });
  });

  it('never leaves two cards on a cell, wherever one is let go', () => {
    const cards = [at('a', 0, 0), at('b', 6, 0, 10, 8), at('c', 16, 2, 8, 5), at('d', 0, 4, 5, 9), at('e', 5, 9, 19, 3)];
    for (const card of cards) {
      for (let x = 0; x <= GRID_COLUMNS - card.place.w; x += 1) {
        for (let y = 0; y < 16; y += 1) {
          const laid = arranged(cards, card.key, { ...card.place, x, y }, { swap: true });
          expect(laid.map(({ key }) => key)).toEqual(['a', 'b', 'c', 'd', 'e']);
          expect(laid.find(({ key }) => key === card.key)?.place).toEqual({ ...card.place, x, y });
          expect(laid.some((one, index) => laid.slice(index + 1).some((other) => overlap(one.place, other.place)))).toBe(false);
        }
      }
    }
  });

  it('does nothing that would push a card out of the grid', () => {
    const cards = [at('a', 0, 0), at('b', 0, MAX_GRID_ROWS - 4)];
    expect(arranged(cards, 'a', { x: 0, y: MAX_GRID_ROWS - 4, w: 6, h: 4 })).toBe(cards);
  });
});

describe('the cells a held card lands on', () => {
  const place = { x: 6, y: 10, w: 8, h: 6 };
  /** 50 px a column and 36 px a row. */
  const cell = { x: 50, y: 36 };

  it('are the nearest ones, and never out of the grid', () => {
    expect(landing(place, '', { x: 74, y: -19 }, cell, LEAST)).toEqual({ x: 7, y: 9, w: 8, h: 6 });
    expect(landing(place, '', { x: -9999, y: -9999 }, cell, LEAST)).toEqual({ ...place, x: 0, y: 0 });
    expect(landing(place, '', { x: 9999, y: 99999 }, cell, LEAST)).toEqual({ ...place, x: 16, y: MAX_GRID_ROWS - 6 });
  });

  it.each<[HeldEdge, ReportCardPlace]>([
    ['r', { x: 6, y: 10, w: 10, h: 6 }],
    ['l', { x: 8, y: 10, w: 6, h: 6 }],
    ['b', { x: 6, y: 10, w: 8, h: 7 }],
    ['t', { x: 6, y: 11, w: 8, h: 5 }],
    ['br', { x: 6, y: 10, w: 10, h: 7 }],
    ['bl', { x: 8, y: 10, w: 6, h: 7 }],
    ['tr', { x: 6, y: 11, w: 10, h: 5 }],
    ['tl', { x: 8, y: 11, w: 6, h: 5 }],
  ])('dragged by «%s», change only on that side', (edge, expected) => {
    expect(landing(place, edge, { x: 100, y: 36 }, cell, LEAST)).toEqual(expected);
  });

  it('stop at the smallest size, at the tallest one and at the edges of the grid, with the other side still', () => {
    expect(landing(place, 'br', { x: -9999, y: -9999 }, cell, LEAST)).toEqual({ x: 6, y: 10, w: 4, h: 4 });
    expect(landing(place, 'tl', { x: 9999, y: 9999 }, cell, LEAST)).toEqual({ x: 10, y: 12, w: 4, h: 4 });
    expect(landing(place, 'tl', { x: -9999, y: -9999 }, cell, LEAST)).toEqual({ x: 0, y: 0, w: 14, h: 16 });
    expect(landing(place, 'br', { x: 9999, y: 9999 }, cell, LEAST)).toEqual({ x: 6, y: 10, w: 18, h: MAX_CARD_ROWS });
    expect(landing({ x: 0, y: 40, w: 8, h: 6 }, 't', { x: 0, y: -9999 }, cell, LEAST)).toEqual({ x: 0, y: 46 - MAX_CARD_ROWS, w: 8, h: MAX_CARD_ROWS });
  });

  it('are under what is drawn while it is held, which follows the pointer inside the same bounds', () => {
    const size = { cell, gap: 12, least: LEAST };
    expect(heldBy(place, '', { x: 30, y: 5 }, size)).toEqual({ x: 330, y: 365, w: 388, h: 204 });
    expect(heldBy(place, '', { x: 9999, y: -9999 }, size)).toEqual({ x: 800, y: 0, w: 388, h: 204 });
    expect(heldBy(place, 'tl', { x: 30, y: 5 }, size)).toEqual({ x: 330, y: 365, w: 358, h: 199 });
    expect(heldBy(place, 'tl', { x: 9999, y: 9999 }, size)).toEqual({ x: 500, y: 432, w: 188, h: 132 });
    expect(heldBy(place, 'br', { x: 9999, y: 9999 }, size)).toEqual({ x: 300, y: 360, w: 888, h: MAX_CARD_ROWS * 36 - 12 });
  });
});

describe('a card by the keyboard, a cell at a time', () => {
  const place = { x: 0, y: 3, w: 6, h: 4 };
  it('moves or changes its size, and stops at the edges', () => {
    expect(changedBy(place, 'move', [1, 0], LEAST)).toEqual({ ...place, x: 1 });
    expect(changedBy(place, 'move', [-1, 0], LEAST)).toEqual(place);
    expect(changedBy(place, 'move', [0, -1], LEAST)).toEqual({ ...place, y: 2 });
    expect(changedBy(place, 'size', [1, 0], LEAST)).toEqual({ ...place, w: 7 });
    expect(changedBy(place, 'size', [0, -1], LEAST)).toEqual(place);
    expect(changedBy({ ...place, x: 18 }, 'size', [1, 0], LEAST)).toEqual({ ...place, x: 18 });
    expect(changedBy({ ...place, h: MAX_CARD_ROWS }, 'size', [0, 1], LEAST)).toEqual({ ...place, h: MAX_CARD_ROWS });
  });
});

describe('the sizes of a card', () => {
  it('go under every other one when it is new, or where there is room when the grid is full', () => {
    expect(freePlace([at('a', 0, 0), at('b', 12, 9)], { w: 6, h: 4 })).toEqual({ x: 0, y: 13, w: 6, h: 4 });
    expect(freePlace([], { w: 6, h: 4 })).toEqual({ x: 0, y: 0, w: 6, h: 4 });
    expect(freePlace([at('a', 0, 0), at('b', 12, MAX_GRID_ROWS - 4)], { w: 6, h: 4 })).toEqual({ x: 6, y: 0, w: 6, h: 4 });
  });

  it('are enough to read what it draws, and a new one is no smaller', () => {
    for (const shape of ['FIGURE', 'BARS', 'LINE', 'TABLE'] as const) {
      const [least, fresh] = [leastSize(shape), newSize(shape)];
      expect(fresh.w).toBeGreaterThanOrEqual(least.w);
      expect(fresh.h).toBeGreaterThanOrEqual(least.h);
      expect([least.w >= 4, least.h >= 3, fresh.w <= GRID_COLUMNS]).toEqual([true, true, true]);
    }
    expect(leastSize('FIGURE').w).toBeLessThan(leastSize('BARS').w);
  });
});

describe('the grid of a dashboard', () => {
  it('reads from the top, each row from its start, and ends under the last card', () => {
    const cards = [at('last', 0, 20), at('right', 12, 0), at('left', 0, 0)];
    expect(inReadingOrder(cards).map(({ key }) => key)).toEqual(['left', 'right', 'last']);
    expect([bottomOf(cards), bottomOf([])]).toEqual([24, 0]);
    expect([gridStyle(cards), gridStyle(cards, 3)]).toEqual([{ '--rows': 24 }, { '--rows': 27 }]);
    expect(placeStyle({ x: 1, y: 2, w: 3, h: 4 })).toEqual({ '--x': 1, '--y': 2, '--w': 3, '--h': 4 });
  });
});
