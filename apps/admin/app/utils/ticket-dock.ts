/**
 * The way of the status seal and the ticket number from the header of a ticket to its pinned bar, as numbers: where each one is at a given scroll. The vertical part is the browser's (each one is
 * sticky and stops in the middle of the bar by itself), so what is said here is where it stops, how far it moves sideways and how small it is. Nothing here reads the page (`TicketDock` does).
 */

/** From where to where a part of the header goes, in px down. */
export interface Extent {
  readonly top: number;
  readonly bottom: number;
}

/** Where things are, in px from the top left corner of the ticket's pane, with the ticket at the top of its scroll. */
export interface DockPlaces {
  /** The pinned bar: its height, the middle of its first row, and the free room at its start, before the actions. */
  readonly bar: { readonly height: number; readonly middle: number; readonly left: number; readonly right: number };
  /** The large seal of the header: its centre and its diameter. */
  readonly seal: { readonly x: number; readonly y: number; readonly size: number };
  /** The number in the header: its start, its middle and its size. */
  readonly number: { readonly left: number; readonly y: number; readonly width: number; readonly height: number };
  readonly title: Extent;
}

/** `seal`: the bar has no room for the number, which stays in the header. */
export type DockRiding = 'none' | 'seal' | 'both';

export interface DockFrame {
  /** What is on its way or in the bar in the place of the header's own. Never under reduced motion, where the header keeps its own. */
  readonly riding: DockRiding;
  /** The seal has reached the bar. */
  readonly docked: boolean;
  /** How much of the change is done, 0 in the header and 1 in the bar: the ring and the tilt follow it. */
  readonly settled: number;
  readonly seal: { readonly shown: boolean; readonly stop: number; readonly shift: number; readonly scale: number };
  /** `edge` is how far down its carrier the bar ends: above it, what reaches the actions of the bar goes behind them. */
  readonly number: { readonly shown: boolean; readonly stop: number; readonly shift: number; readonly scale: number; readonly edge: number };
  readonly subject: { readonly shown: boolean; readonly opacity: number; readonly left: number; readonly width: number };
}

/** The seal of a row (28 px of the header's 72) and a number of 15 px (of the header's 24), or of 13, the smallest text of the panel, where there is less room. */
const DOCKED_SEAL = 28 / 72;
const DOCKED_NUMBER = 15 / 24;
const SMALLEST_NUMBER = 13 / 24;
/** Between the free room of the bar and the seal, and between the seal and the number. */
const GAP = 8;
const SUBJECT_GAP = 12;
/** Between the number and the first action, over the gap of the bar itself. */
const ACTIONS_GAP = 4;
/** Less than this holds a few letters and an ellipsis: the bar then has the seal and the number only. */
const SUBJECT_MIN = 96;

const clamp = (value: number): number => Math.min(1, Math.max(0, value));
const between = (from: number, to: number, part: number): number => from + (to - from) * part;
const eased = (part: number): number => (part < 0.5 ? 2 * part * part : 1 - (2 - 2 * part) ** 2 / 2);
/** How much of a part of the header has gone under an edge, 0 to 1; under reduced motion (`still`), all of it or nothing. */
const goneUnder = (edge: number, part: Extent, still: boolean): number => {
  const gone = clamp((edge - part.top) / Math.max(1, part.bottom - part.top));
  return still ? Math.floor(gone) : gone;
};

/** Where the seal, the number and the short subject are when the ticket is `scrolled` px. `still` is reduced motion: nothing travels, each one is in the bar once the header's own is under it. */
export function dockFrame({ bar, seal, number, title }: DockPlaces, scrolled: number, still: boolean): DockFrame {
  const travel = Math.max(1, seal.y - bar.middle);
  const part = clamp(scrolled / travel);
  const settled = still ? 1 : eased(part);
  const moving = !still && scrolled > 0;

  const smallSeal = seal.size * DOCKED_SEAL;
  const numberStart = bar.left + GAP + smallSeal + GAP;
  const sealShift = between(0, bar.left + GAP + smallSeal / 2 - seal.x, settled);
  const numberShift = between(0, numberStart - number.left, settled);
  const dockedNumber = Math.min(DOCKED_NUMBER, (bar.right - ACTIONS_GAP - numberStart) / Math.max(1, number.width));
  const numberFits = dockedNumber >= SMALLEST_NUMBER;
  const numberScale = between(1, dockedNumber, settled);

  const opacity = goneUnder(scrolled + bar.height, title, still);
  const roomInBar = bar.right - (numberStart + number.width * dockedNumber + SUBJECT_GAP);
  /** At rest under reduced motion: its own is under the bar, and the place it takes is in the middle of it. */
  const arrived = (middle: number, half: number): boolean => scrolled >= Math.max(middle - bar.middle, middle + half - bar.height);
  const left = number.left + numberShift + number.width * numberScale + SUBJECT_GAP;

  return {
    riding: !moving ? 'none' : numberFits ? 'both' : 'seal',
    docked: part === 1,
    settled,
    seal: { shown: still ? arrived(seal.y, seal.size / 2) : moving, stop: bar.middle - (seal.y - bar.height), shift: sealShift, scale: between(1, DOCKED_SEAL, settled) },
    number: { shown: numberFits && (still ? arrived(number.y, number.height / 2) : moving), stop: bar.middle - (number.y - bar.height), shift: numberShift, scale: numberScale, edge: Math.min(scrolled, number.y - bar.middle) },
    subject: { shown: opacity > 0 && roomInBar >= SUBJECT_MIN, opacity, left, width: Math.max(0, bar.right - left) },
  };
}

/** The header of a widened ticket, in its side column: `edge` is the top of the column, where its own scroll cuts it. */
export interface WideDockPlaces {
  readonly edge: number;
  readonly seal: Extent;
  readonly title: Extent;
}

/** How much of the seal (with the number, which leaves before it) and of the subject is in the bar, 0 to 1. */
export interface WideDockFrame {
  readonly seal: number;
  readonly subject: number;
}

/**
 * What the bar of a widened ticket holds of its header. The bar starts at the other end of the screen, so nothing travels to it: each one comes up in its place as its own leaves the column. The
 * subject is never there before the seal and the number it follows, even where a short header has it beside the seal.
 */
export function wideDockFrame({ edge, seal, title }: WideDockPlaces, still: boolean): WideDockFrame {
  const sealGone = goneUnder(edge, seal, still);
  return { seal: sealGone, subject: Math.min(sealGone, goneUnder(edge, title, still)) };
}
