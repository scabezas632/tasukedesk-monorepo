import type { ReactiveController, ReactiveControllerHost } from 'lit';

/** What the launcher adds to how far it is from the foot of the window: the one thing of the page the academy writes. */
export const BOTTOM_BAR_PROPERTY = '--_tasuke-bottom-bar';
/** How tall the foot of an article is, wherever the page is: what its video leaves free under it. Of the page of the article, and of nothing else. */
export const FOOT_PROPERTY = '--_foot';
/** What the launcher takes of the foot of the window, its button and the space under it: a bar nearer than this is under it. */
const REACH_PX = 72;

/**
 * Tells what floats at the foot of the page, the «Ayuda» button of the launcher, how much of it the bar of an article, that of an exam or the pages of a portal take while it is on screen, so that neither covers the
 * other. It does not matter whether the page has the launcher or the academy first: it is a custom property of the root element, which both read through their shadow roots.
 */
export class BarLift implements ReactiveController {
  private readonly host: ReactiveControllerHost & HTMLElement;
  private bar: HTMLElement | undefined;
  private observer: ResizeObserver | undefined;
  private told = false;
  private readonly measure = (): void => {
    const bar = this.host.shadowRoot?.querySelector<HTMLElement>('.read-foot, .exam-moves, .page-tabs') ?? undefined;
    if (bar === undefined || !this.host.isConnected) return this.release();
    if (bar !== this.bar) this.watch(bar);
    // Where the academy is narrow the foot has no box of its own: only its button sticks.
    let box = bar.getBoundingClientRect();
    if (box.height === 0) box = bar.querySelector('.read-actions')?.getBoundingClientRect() ?? box;
    if (box.height > 0) bar.closest<HTMLElement>('.reading-page')?.style.setProperty(FOOT_PROPERTY, `${Math.ceil(box.height)}px`);
    // Where the academy is wide the buttons of an exam are in the card of the question, wherever that is.
    const sticks = !bar.matches('.exam-moves') || getComputedStyle(bar).position === 'sticky';
    const under = window.innerHeight - box.bottom;
    const lift = sticks && box.height > 0 && box.top < window.innerHeight && under < REACH_PX ? Math.round(window.innerHeight - box.top) : 0;
    if (lift > 0) document.documentElement.style.setProperty(BOTTOM_BAR_PROPERTY, `${lift}px`);
    else if (this.told) document.documentElement.style.removeProperty(BOTTOM_BAR_PROPERTY);
    this.told = lift > 0;
  };

  constructor(host: ReactiveControllerHost & HTMLElement) {
    this.host = host;
    host.addController(this);
  }

  hostConnected(): void {
    void this.host.updateComplete.then(this.measure);
  }

  hostUpdated(): void {
    this.measure();
  }

  hostDisconnected(): void {
    this.release();
  }

  /** The bar moves with whatever scrolls, and its height and place with what is in the academy. */
  private watch(bar: HTMLElement): void {
    this.release();
    this.bar = bar;
    window.addEventListener('scroll', this.measure, { capture: true, passive: true });
    window.addEventListener('resize', this.measure);
    this.observer = new ResizeObserver(this.measure);
    this.observer.observe(this.host);
    this.observer.observe(bar);
  }

  private release(): void {
    window.removeEventListener('scroll', this.measure, { capture: true });
    window.removeEventListener('resize', this.measure);
    this.observer?.disconnect();
    this.observer = undefined;
    this.bar = undefined;
    if (this.told) document.documentElement.style.removeProperty(BOTTOM_BAR_PROPERTY);
    this.told = false;
  }
}
