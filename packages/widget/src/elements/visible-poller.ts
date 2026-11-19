import type { ReactiveController, ReactiveControllerHost } from 'lit';

/**
 * Calls `callback` every `intervalMs` while its host is on the page and the page is visible. Hidden, it stops; shown again, it catches up at once if a whole
 * interval went by, then goes on. A tick that comes while the last call is still on its way is skipped, so two calls never overlap. It stops for good when the
 * host leaves the page, and starts again when it comes back.
 */
export class VisiblePoller implements ReactiveController {
  private timer: ReturnType<typeof setInterval> | undefined;
  private last = 0;
  private running = false;
  private readonly onVisibility = (): void => {
    this.halt();
    if (document.visibilityState === 'hidden') return;
    if (Date.now() - this.last >= this.intervalMs) this.tick();
    this.run();
  };

  constructor(
    host: ReactiveControllerHost,
    private readonly callback: () => Promise<unknown> | void,
    private readonly intervalMs: number,
  ) {
    host.addController(this);
  }

  hostConnected(): void {
    this.last = Date.now();
    document.addEventListener('visibilitychange', this.onVisibility);
    if (document.visibilityState !== 'hidden') this.run();
  }

  hostDisconnected(): void {
    this.halt();
    document.removeEventListener('visibilitychange', this.onVisibility);
  }

  private readonly tick = (): void => {
    this.last = Date.now();
    if (this.running) return;
    this.running = true;
    let call: Promise<unknown> | void;
    try {
      call = this.callback();
    } catch {
      call = undefined; // the next tick tries again
    }
    void Promise.resolve(call)
      .catch(() => undefined) // the next tick tries again
      .finally(() => {
        this.running = false;
      });
  };

  private run(): void {
    this.timer ??= setInterval(this.tick, this.intervalMs);
  }

  private halt(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }
}
