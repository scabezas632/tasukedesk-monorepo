import { describe, expect, it } from 'vitest';
import { dockFrame, wideDockFrame } from '../ticket-dock';
import type { DockPlaces, WideDockPlaces } from '../ticket-dock';

/** The header of a ticket in its 460 px pane, as the browser lays it out: px from the top left corner of the pane, at the top of the scroll. */
const places: DockPlaces = {
  bar: { height: 53, middle: 26, left: 8, right: 212 },
  seal: { x: 60, y: 101, size: 72 },
  number: { left: 120, y: 79, width: 104, height: 26 },
  title: { top: 98, bottom: 126 },
};
const TRAVEL = 75; // what the seal's centre rises from the header to the middle of the bar
const steps = Array.from({ length: 151 }, (_, scrolled) => scrolled);

describe('the seal and the number on their way to the bar', () => {
  it('leaves the header alone at the top of the scroll, and when the bar is not pinned', () => {
    expect(dockFrame(places, 0, false)).toMatchObject({ riding: 'none', seal: { shown: false }, number: { shown: false }, subject: { shown: false } });
  });

  it('starts exactly on the seal and the number of the header, so nothing jumps', () => {
    const first = dockFrame(places, 0.001, false);
    expect(first.riding).toBe('both');
    expect(first.seal).toMatchObject({ shown: true });
    expect(first.seal.shift).toBeCloseTo(0, 3);
    expect(first.seal.scale).toBeCloseTo(1, 3);
    expect(first.number.shift).toBeCloseTo(0, 3);
    expect(first.number.scale).toBeCloseTo(1, 3);
  });

  it('ends as the small seal at the start of the bar, with the number right after it, and stays so', () => {
    for (const scrolled of [TRAVEL, TRAVEL + 1, 4000]) {
      const last = dockFrame(places, scrolled, false);
      expect(last.docked).toBe(true);
      expect(last.settled).toBe(1);
      expect(places.seal.size * last.seal.scale).toBeCloseTo(28);
      expect(places.seal.x + last.seal.shift).toBeCloseTo(8 + 8 + 14); // the inset of the bar, its own, half of the seal
      expect(places.number.left + last.number.shift).toBeCloseTo(8 + 8 + 28 + 8);
      expect(last.number.scale).toBeCloseTo(0.625); // 24 px to 15 px
    }
    expect(dockFrame(places, TRAVEL - 1, false).docked).toBe(false);
  });

  it('stops each one in the middle of the first row of the bar, whatever is under that row', () => {
    const { seal, number } = dockFrame(places, 10, false);
    expect(places.seal.y - places.bar.height + seal.stop).toBe(26);
    expect(places.number.y - places.bar.height + number.stop).toBe(26);
  });

  it('never lets the seal touch the number, at any step of the scroll', () => {
    for (const scrolled of steps) {
      const { seal, number } = dockFrame(places, scrolled, false);
      const sealEnd = places.seal.x + seal.shift + (places.seal.size * seal.scale) / 2;
      expect(places.number.left + number.shift - sealEnd, `at scroll ${scrolled}`).toBeGreaterThanOrEqual(7.99);
    }
  });
});

describe('the number beside the actions of the bar', () => {
  it('knows where the bar ends under it, so that what reaches the actions goes behind them', () => {
    const edgeAt = (scrolled: number): number => dockFrame(places, scrolled, false).number.edge;
    expect(edgeAt(10)).toBe(10); // on its way: the bar ends as many px down as the ticket has moved
    expect(edgeAt(TRAVEL)).toBe(places.number.y - places.bar.middle); // stopped: it no longer changes
    expect(edgeAt(4000)).toBe(places.number.y - places.bar.middle);
  });
});

describe('a bar with little room before its actions', () => {
  const withRoom = (right: number): DockPlaces => ({ ...places, bar: { ...places.bar, right } });
  const numberEnd = (narrow: DockPlaces): number => {
    const { number } = dockFrame(narrow, 4000, false);
    return places.number.left + number.shift + places.number.width * number.scale;
  };

  it('makes the number a little smaller, down to 13 px, so that it ends before them', () => {
    const narrow = withRoom(52 + 60 + 4); // 60 px and a gap, for a number that takes 65 at 15 px
    expect(dockFrame(narrow, 4000, false).number.scale).toBeCloseTo(60 / 104);
    expect(numberEnd(narrow)).toBeLessThanOrEqual(narrow.bar.right - 4);
  });

  it('takes the seal alone where not even that fits, and the number stays in the header', () => {
    const narrow = withRoom(52 + 50);
    for (const scrolled of [10, 40, TRAVEL, 4000]) {
      expect(dockFrame(narrow, scrolled, false)).toMatchObject({ riding: 'seal', seal: { shown: true }, number: { shown: false } });
      expect(dockFrame(narrow, scrolled, true).number.shown).toBe(false);
    }
  });
});

describe('the subject in the bar', () => {
  const wide: DockPlaces = { ...places, bar: { ...places.bar, right: 420 } };

  it('comes in only as the one of the header goes under the bar', () => {
    expect(dockFrame(wide, 45, false).subject).toMatchObject({ shown: false });
    const half = dockFrame(wide, 59, false).subject;
    expect(half.shown).toBe(true);
    expect(half.opacity).toBeCloseTo(0.5);
    expect(dockFrame(wide, 73, false).subject.opacity).toBe(1);
  });

  it('starts after the number wherever the number is, and ends before the actions', () => {
    for (const scrolled of steps) {
      const { number, subject } = dockFrame(wide, scrolled, false);
      if (!subject.shown) continue;
      expect(subject.left).toBeGreaterThanOrEqual(places.number.left + number.shift + places.number.width * number.scale + 8);
      expect(subject.left + subject.width).toBeLessThanOrEqual(wide.bar.right);
    }
  });

  it('is left out where only a few letters of it would fit', () => {
    for (const scrolled of steps) expect(dockFrame(places, scrolled, false).subject.shown).toBe(false);
  });
});

describe('under reduced motion', () => {
  it('never travels: the header keeps its own, and each one is in the bar once its own is under it', () => {
    for (const scrolled of steps) {
      const { riding, seal, number } = dockFrame(places, scrolled, true);
      expect(riding).toBe('none');
      expect(seal.shown).toBe(scrolled >= 101 + 36 - 53);
      expect(number.shown).toBe(scrolled >= 79 - 26); // its own is under the bar before that, but it would not be in the middle of it yet
      expect(seal.scale).toBeCloseTo(28 / 72);
      expect(number.scale).toBeCloseTo(0.625);
    }
  });

  it('shows the subject whole or not at all', () => {
    const wide: DockPlaces = { ...places, bar: { ...places.bar, right: 420 } };
    expect(dockFrame(wide, 72, true).subject.shown).toBe(false);
    expect(dockFrame(wide, 73, true).subject).toMatchObject({ shown: true, opacity: 1 });
  });
});

/** The header at the top of the side column of a widened ticket, whose own scroll takes it under the edge of the column. */
describe('the seal, the number and the subject of a widened ticket', () => {
  const EDGE = 66;
  const at = (scrolled: number): WideDockPlaces => ({ edge: EDGE, seal: { top: 78 - scrolled, bottom: 150 - scrolled }, title: { top: 166 - scrolled, bottom: 216 - scrolled } });

  it('leaves the bar alone while the header is whole in the column', () => {
    for (const scrolled of [0, 12]) expect(wideDockFrame(at(scrolled), false)).toEqual({ seal: 0, subject: 0 });
  });

  it('brings the seal and the number in as the seal goes under the edge of the column', () => {
    expect(wideDockFrame(at(12 + 18), false)).toEqual({ seal: 0.25, subject: 0 });
    expect(wideDockFrame(at(12 + 72), false)).toEqual({ seal: 1, subject: 0 });
  });

  it('brings the subject in as its own goes, and keeps all of it from there on', () => {
    expect(wideDockFrame(at(100 + 25), false)).toEqual({ seal: 1, subject: 0.5 });
    for (const scrolled of [150, 4000]) expect(wideDockFrame(at(scrolled), false)).toEqual({ seal: 1, subject: 1 });
  });

  it('never has the subject before the seal and the number, where a short header puts it beside the seal', () => {
    const beside = (scrolled: number): WideDockPlaces => ({ edge: EDGE, seal: { top: 78 - scrolled, bottom: 150 - scrolled }, title: { top: 110 - scrolled, bottom: 138 - scrolled } });
    for (const still of [false, true]) {
      for (const scrolled of steps) {
        const { seal, subject } = wideDockFrame(beside(scrolled), still);
        expect(subject, `at scroll ${scrolled}`).toBeLessThanOrEqual(seal);
      }
    }
  });

  it('shows each one whole or not at all under reduced motion', () => {
    expect(wideDockFrame(at(83), true)).toEqual({ seal: 0, subject: 0 });
    expect(wideDockFrame(at(84), true)).toEqual({ seal: 1, subject: 0 });
    expect(wideDockFrame(at(149), true)).toEqual({ seal: 1, subject: 0 });
    expect(wideDockFrame(at(150), true)).toEqual({ seal: 1, subject: 1 });
  });
});
