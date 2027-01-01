import { onBeforeUnmount, ref, shallowRef } from 'vue';
import type { Ref } from 'vue';
import type { ReportCardPlace } from '@tasuke/sdk';
import { edgeScrollSpeed } from '../utils/edge-scroll';
import type { DraftCard } from '../utils/report-draft';
import { arranged, GRID_COLUMNS, GRID_GAP, GRID_ROW, heldBy, landing, leastSize } from '../utils/report-layout';
import type { HeldEdge } from '../utils/report-layout';

/** The others make room once the held card has stayed over some cells, so that they do not dance on its way (ms). */
const SETTLES = 60;
/** How long a finger stays on a card before the card follows it; until then the page scrolls (ms). */
const HOLDS = 300;
/** A press that moves less than this is a press (px). */
const SLACK = 4;
const SCROLL = { zone: 48, maxSpeed: 14 };

export interface HeldCard {
  readonly key: string;
  /** Where it is drawn, in px from the corner of the grid: with the pointer. */
  readonly drawn: ReportCardPlace;
  /** The cells it will have when it is let go. */
  readonly spot: ReportCardPlace;
}
export interface CardArrangingOptions {
  readonly grid: Readonly<Ref<HTMLElement | null>>;
  readonly cards: () => readonly DraftCard[];
  /** How far from the top of the window the cards are covered by what stays there (px). */
  readonly covered: () => number;
  readonly done: (cards: readonly DraftCard[], key: string, edge: HeldEdge) => void;
}

/**
 * A card of a dashboard held by a pointer (ADR-0192 §1): by the card itself it moves, by an edge or a corner it changes its size. While it is held, `held` says where it is and where it would land, and
 * `shown` is the dashboard as it would be left; nothing changes until it is let go, and Escape leaves everything as it was. Taken to the top or the bottom of the window, the page scrolls as far as the
 * grid goes. What the cells are is decided in `report-layout.ts`. WCAG 2.5.7: the canvas also has the same by the keyboard and by buttons.
 */
export function useCardArranging({ grid, cards, covered, done }: CardArrangingOptions) {
  const held = shallowRef<HeldCard>();
  const shown = ref<readonly DraftCard[]>();
  let release: (() => void) | undefined;
  onBeforeUnmount(() => release?.());

  function press(card: DraftCard, edge: HeldEdge, event: PointerEvent): void {
    const element = grid.value;
    const pressed = event.target;
    if (element === null || release !== undefined || event.button !== 0 || !event.isPrimary || !(pressed instanceof Element)) return;
    const before = cards();
    const { key, place } = card;
    const finger = event.pointerType === 'touch';
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const gap = GRID_GAP * rem;
    const cell = { x: (element.clientWidth + gap) / GRID_COLUMNS, y: GRID_ROW * rem };
    const usual = leastSize(card.shape);
    const least = { w: Math.min(usual.w, place.w), h: Math.min(usual.h, place.h) };
    const bounds = (): DOMRect => element.getBoundingClientRect();
    const topOf = (): number => bounds().top;
    const start = { x: event.clientX, y: event.clientY, top: topOf() };
    let at = { x: start.x, y: start.y };
    let settling: ReturnType<typeof setTimeout> | undefined;
    let holding: ReturnType<typeof setTimeout> | undefined;
    let frame: number | undefined;

    /** With the page, so that the card stays under the pointer while it scrolls. */
    const moved = (): { x: number; y: number } => ({ x: at.x - start.x, y: at.y - start.y + start.top - topOf() });
    function follow(): void {
      const by = moved();
      const spot = landing(place, edge, by, cell, least);
      const last = held.value?.spot;
      held.value = { key, drawn: heldBy(place, edge, by, { cell, gap, least }), spot };
      if (last !== undefined && last.x === spot.x && last.y === spot.y && last.w === spot.w && last.h === spot.h) return;
      clearTimeout(settling);
      settling = setTimeout(() => (shown.value = arranged(before, key, spot, { swap: edge === '' })), SETTLES);
    }
    function roll(): void {
      const speed = edgeScrollSpeed(at.y, { left: covered(), right: window.innerHeight }, SCROLL);
      // A card taken near an edge is not on its way there, and past the end of the grid there is nowhere to go.
      const goes = speed !== 0 && Math.sign(speed) === Math.sign(at.y - start.y) && (speed < 0 || bounds().bottom > window.innerHeight);
      if (goes) {
        const from = window.scrollY;
        window.scrollBy(0, speed);
        if (window.scrollY !== from) follow();
      }
      frame = requestAnimationFrame(roll);
    }
    function begin(): void {
      shown.value = before;
      follow();
      frame = requestAnimationFrame(roll);
    }
    function end(kept: boolean): void {
      release?.();
      if (held.value === undefined) return;
      const spot = landing(place, edge, moved(), cell, least);
      held.value = undefined;
      shown.value = undefined;
      if (kept) done(arranged(before, key, spot, { swap: edge === '' }), key, edge);
    }

    const onMove = (next: PointerEvent): void => {
      if (next.pointerId !== event.pointerId) return;
      at = { x: next.clientX, y: next.clientY };
      if (held.value === undefined) {
        if (Math.hypot(at.x - start.x, at.y - start.y) < SLACK) return;
        // A finger that moves at once scrolls the page; on an edge it can only be to change the size.
        if (finger && edge === '') return end(false);
        begin();
      } else follow();
    };
    const onUp = (next: PointerEvent): void => {
      if (next.pointerId === event.pointerId) end(true);
    };
    const onCancel = (): void => end(false);
    const onKey = (next: KeyboardEvent): void => {
      if (next.key !== 'Escape' || held.value === undefined) return;
      next.preventDefault();
      next.stopPropagation();
      end(false);
    };
    const onTouch = (next: TouchEvent): void => {
      if (held.value !== undefined && next.cancelable) next.preventDefault();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
    // On what was pressed, which hears the whole touch even when the card is drawn again.
    pressed.addEventListener('touchmove', onTouch as EventListener, { passive: false });
    if (finger && edge === '') holding = setTimeout(begin, HOLDS);
    release = () => {
      release = undefined;
      clearTimeout(settling);
      clearTimeout(holding);
      if (frame !== undefined) cancelAnimationFrame(frame);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('keydown', onKey, true);
      pressed.removeEventListener('touchmove', onTouch as EventListener);
    };
  }
  /** A long press on a card is to take it, not to ask for the menu of the browser. */
  const isPressed = (): boolean => release !== undefined;
  return { held, shown, press, isPressed };
}
