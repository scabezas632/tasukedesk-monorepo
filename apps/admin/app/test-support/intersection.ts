/**
 * The DOM of the specs lays nothing out, so nothing is ever in sight by itself: this `IntersectionObserver` answers only what the test says with `reach`. As in a browser, an observer that was
 * disconnected answers nothing.
 */
export class FakeIntersectionObserver {
  static readonly live = new Set<FakeIntersectionObserver>();
  readonly targets = new Set<Element>();

  constructor(
    private readonly callback: IntersectionObserverCallback,
    readonly options: IntersectionObserverInit = {},
  ) {
    FakeIntersectionObserver.live.add(this);
  }

  observe(target: Element): void {
    this.targets.add(target);
  }

  unobserve(target: Element): void {
    this.targets.delete(target);
  }

  disconnect(): void {
    this.targets.clear();
    FakeIntersectionObserver.live.delete(this);
  }

  answer(target: Element, isIntersecting: boolean): void {
    this.callback([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

/** The observer that watches this element now, if any. */
export const observerOf = (target: Element): FakeIntersectionObserver | undefined => [...FakeIntersectionObserver.live].find((observer) => observer.targets.has(target));

/** The agent scrolls until this element is in sight (or, with `false`, away from it). Says whether anything was watching it. */
export function reach(target: Element, isIntersecting = true): boolean {
  const observer = observerOf(target);
  observer?.answer(target, isIntersecting);
  return observer !== undefined;
}
