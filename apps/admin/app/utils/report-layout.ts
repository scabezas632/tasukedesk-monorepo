import type { ReportCardPlace } from '@tasuke/sdk';
import type { ReportShape } from './report-draft';

/**
 * ADR-0192 §1: the grid the cards of a dashboard stand on, and what happens on it while somebody arranges them. It has 24 columns on any screen and rows of 36 px (`assets/css/dashboard-grid.css` draws
 * the same one); a card takes whole cells and gaps are allowed, so nothing moves but what is moved and what is in its way. Nothing here knows of a pointer or of the page.
 */
export const GRID_COLUMNS = 24;
/** One row and the gap under it, and the gap alone, in rem. */
export const GRID_ROW = 2.25;
export const GRID_GAP = 0.75;
export const MAX_CARD_ROWS = 24;
export const MAX_GRID_ROWS = 600;

export type CardSize = Pick<ReportCardPlace, 'w' | 'h'>;
interface Placed {
  readonly key: string;
  readonly place: ReportCardPlace;
}
/** What a card is held by: an edge, a corner, or nothing in particular, which is the card itself. */
export type HeldEdge = '' | 'l' | 'r' | 't' | 'b' | 'tl' | 'tr' | 'bl' | 'br';
export const CARD_EDGES: readonly Exclude<HeldEdge, ''>[] = ['l', 'r', 't', 'b', 'tl', 'tr', 'bl', 'br'];
interface Point {
  readonly x: number;
  readonly y: number;
}

const SIZES: Readonly<Record<ReportShape, { readonly least: CardSize; readonly fresh: CardSize }>> = {
  FIGURE: { least: { w: 4, h: 4 }, fresh: { w: 6, h: 6 } },
  BARS: { least: { w: 6, h: 6 }, fresh: { w: 12, h: 9 } },
  LINE: { least: { w: 6, h: 6 }, fresh: { w: 12, h: 9 } },
  TABLE: { least: { w: 6, h: 6 }, fresh: { w: 12, h: 9 } },
};
/** The smallest size in which what it draws can still be read. */
export const leastSize = (shape: ReportShape): CardSize => SIZES[shape].least;
export const newSize = (shape: ReportShape): CardSize => SIZES[shape].fresh;

const clamp = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));
const shared = (one: ReportCardPlace, other: ReportCardPlace): number =>
  Math.max(0, Math.min(one.x + one.w, other.x + other.w) - Math.max(one.x, other.x)) * Math.max(0, Math.min(one.y + one.h, other.y + other.h) - Math.max(one.y, other.y));
export const overlap = (one: ReportCardPlace, other: ReportCardPlace): boolean => shared(one, other) > 0;
export const inReadingOrder = <T extends Placed>(cards: readonly T[]): T[] => [...cards].sort((a, b) => a.place.y - b.place.y || a.place.x - b.place.x);
/** The first row under every card. */
export const bottomOf = (cards: readonly Pick<Placed, 'place'>[]): number => Math.max(0, ...cards.map(({ place }) => place.y + place.h));

/** Where a new card goes: under every other one, or the first place with room for it when there is none left there. */
export function freePlace(cards: readonly Pick<Placed, 'place'>[], { w, h }: CardSize): ReportCardPlace {
  const end = bottomOf(cards);
  if (end + h <= MAX_GRID_ROWS) return { x: 0, y: end, w, h };
  for (let y = 0; y + h <= MAX_GRID_ROWS; y += 1) {
    for (let x = 0; x + w <= GRID_COLUMNS; x += 1) if (!cards.some(({ place }) => overlap(place, { x, y, w, h }))) return { x, y, w, h };
  }
  return { x: 0, y: end, w, h };
}
/** A card that now draws something that needs more room takes it, toward its start where there is none at its end. */
export const grownTo = (place: ReportCardPlace, least: CardSize): ReportCardPlace => {
  const [w, h] = [Math.max(place.w, least.w), Math.max(place.h, least.h)];
  return { x: Math.min(place.x, GRID_COLUMNS - w), y: Math.min(place.y, MAX_GRID_ROWS - h), w, h };
};

/**
 * The dashboard with one card at `place`. Whatever it covers goes down until it covers nothing; with `swap`, a card that is under it by more than half goes to the place that was left instead, when it
 * fits there. The others stay where they are, in the order they came. Where a card would be pushed out of the grid, nothing changes.
 */
export function arranged<T extends Placed>(cards: readonly T[], key: string, place: ReportCardPlace, { swap = false } = {}): readonly T[] {
  const from = cards.find((card) => card.key === key)?.place;
  if (from === undefined) return cards;
  const covered = ({ place: own }: T): number => shared(own, place) / (own.w * own.h);
  const others = cards.filter((card) => card.key !== key);
  const most = others.reduce<T | undefined>((best, card) => (covered(card) > (best === undefined ? 0.5 : covered(best)) ? card : best), undefined);
  const left = most === undefined ? undefined : { ...most.place, x: from.x, y: from.y };
  const swapped = swap && left !== undefined && left.w <= from.w && left.h <= from.h && !overlap(left, place) ? left : undefined;

  const laid = new Map<string, ReportCardPlace>([[key, place]]);
  for (const other of inReadingOrder(others.map((card) => (swapped !== undefined && card === most ? { ...card, place: swapped } : card)))) {
    let own = other.place;
    for (let hit = [...laid.values()].find((one) => overlap(one, own)); hit !== undefined; hit = [...laid.values()].find((one) => overlap(one, own))) own = { ...own, y: hit.y + hit.h };
    laid.set(other.key, own);
  }
  if ([...laid.values()].some(({ y, h }) => y + h > MAX_GRID_ROWS)) return cards;
  return cards.map((card) => ({ ...card, place: laid.get(card.key) ?? card.place }));
}

/** The cells a card takes when it is let go `moved` px from where it was taken: the nearest ones. The side that is not held never moves. */
export function landing(place: ReportCardPlace, edge: HeldEdge, moved: Point, cell: Point, least: CardSize): ReportCardPlace {
  const [across, down] = [moved.x / cell.x, moved.y / cell.y];
  if (edge === '') return { ...place, x: clamp(Math.round(place.x + across), 0, GRID_COLUMNS - place.w), y: clamp(Math.round(place.y + down), 0, MAX_GRID_ROWS - place.h) };
  let { x, y, w, h } = place;
  const [right, foot] = [x + w, y + h];
  if (edge.includes('r')) w = clamp(Math.round(w + across), least.w, GRID_COLUMNS - x);
  if (edge.includes('l')) [x, w] = ((start) => [start, right - start])(clamp(Math.round(x + across), 0, right - least.w));
  if (edge.includes('b')) h = clamp(Math.round(h + down), least.h, Math.min(MAX_CARD_ROWS, MAX_GRID_ROWS - y));
  if (edge.includes('t')) [y, h] = ((start) => [start, foot - start])(clamp(Math.round(y + down), Math.max(0, foot - MAX_CARD_ROWS), foot - least.h));
  return { x, y, w, h };
}

/** The same card while it is held, in px from the corner of the grid: it follows the pointer, inside the bounds of where it can land. */
export function heldBy(place: ReportCardPlace, edge: HeldEdge, moved: Point, { cell, gap, least }: { readonly cell: Point; readonly gap: number; readonly least: CardSize }): ReportCardPlace {
  const [x, y, w, h] = [place.x * cell.x, place.y * cell.y, place.w * cell.x - gap, place.h * cell.y - gap];
  const width = GRID_COLUMNS * cell.x - gap;
  if (edge === '') return { x: clamp(x + moved.x, 0, width - w), y: Math.max(0, y + moved.y), w, h };
  const [leastW, leastH, mostH] = [least.w * cell.x - gap, least.h * cell.y - gap, MAX_CARD_ROWS * cell.y - gap];
  const held = { x, y, w, h };
  if (edge.includes('r')) held.w = clamp(w + moved.x, leastW, width - x);
  if (edge.includes('l')) [held.x, held.w] = ((start) => [start, x + w - start])(clamp(x + moved.x, 0, x + w - leastW));
  if (edge.includes('b')) held.h = clamp(h + moved.y, leastH, mostH);
  if (edge.includes('t')) [held.y, held.h] = ((start) => [start, y + h - start])(clamp(y + moved.y, Math.max(0, y + h - mostH), y + h - leastH));
  return held;
}

/** One cell that way, without a pointer: the card moves, or its end does. */
export function changedBy(place: ReportCardPlace, what: 'move' | 'size', [across, down]: readonly [number, number], least: CardSize): ReportCardPlace {
  return landing(place, what === 'move' ? '' : 'br', { x: across, y: down }, { x: 1, y: 1 }, least);
}

/** What `dashboard-grid.css` draws a card and its grid with. `more` rows are left free under the last card. */
export const placeStyle = ({ x, y, w, h }: ReportCardPlace): Record<string, number> => ({ '--x': x, '--y': y, '--w': w, '--h': h });
export const gridStyle = (cards: readonly Pick<Placed, 'place'>[], more = 0): Record<string, number> => ({ '--rows': bottomOf(cards) + more });
