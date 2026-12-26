import type { ArticleLanguage } from '@tasuke/sdk';
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import type { WidgetApi } from '../api/widget-api.js';

export interface OverlayHost extends ReactiveControllerHost, HTMLElement {
  readonly api: WidgetApi | undefined;
  readonly readingLanguage: ArticleLanguage;
}

/** Something of the academy that opens in place of what it was opened from: an exam, a certificate. */
export abstract class Overlay<T> implements ReactiveController {
  open: T | undefined;

  protected readonly host: OverlayHost;
  /** What takes the focus once it is drawn. */
  private target: string | undefined;

  constructor(host: OverlayHost) {
    this.host = host;
    host.addController(this);
  }

  hostUpdated(): void {
    const { target } = this;
    this.target = undefined;
    if (target !== undefined) this.host.shadowRoot?.querySelector<HTMLElement>(target)?.focus();
  }

  protected show(open: T | undefined): void {
    this.open = open;
    this.host.requestUpdate();
  }

  protected focusOn(target: string): void {
    this.target = target;
  }

  /** What they pressed goes with what they sent: the focus goes to what comes in its place, unless they went on with the page. */
  protected moveTo(target: string): void {
    if (this.host.shadowRoot?.activeElement != null || document.activeElement === document.body) this.focusOn(target);
  }
}
