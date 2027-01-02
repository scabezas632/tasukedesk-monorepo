import { css, html, nothing } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { theme } from '../theme/theme.js';
import { hostValuesAttribute, hostValuesOf } from './host-values.js';
import type { HostValues } from './host-values.js';
import { bulletinStatus as translateBulletinStatus } from './bulletin-view.js';
import { back, close, speech } from './icons.js';
import type { NewTicketRequestedDetail, TicketSelectedDetail } from './my-tickets.js';
import { ownStyles } from './own-styles.js';
import { clampPanelSize, clearPanelSize, draggedSize, keyboardResize, panelLimits, panelSizeKey, readPanelSize, writePanelSize } from './panel-size.js';
import type { DragStart, PanelSize } from './panel-size.js';
import { SCREEN_CAPTURE_EVENT, SCREEN_CAPTURE_MAX_MS } from './screen-capture.js';
import type { ScreenCaptureDetail } from './screen-capture.js';
import { TasukeElement } from './tasuke-element.js';
import { renderTextSize, textSizeStyles } from './text-size-control.js';
import type { TasukeNewTicket } from './new-ticket.js';
import type { ReplySentDetail, TasukeTicketThread } from './ticket-thread.js';
import './my-tickets.js';
import './new-ticket.js';
import './ticket-thread.js';

/** The entry views: the home and the full list. A request or a new request goes back to the one it was opened from. */
type Entry = 'home' | 'list';
type View =
  /** `bulletin` while the home shows an incident's detail (ADR-0173 §4): the header names it and Back returns to the home. */
  | { readonly kind: Entry; readonly bulletin?: boolean }
  /** `sent` while the form shows the confirmation of the request it sent; `reading` while an article is open over it (ADR-0170 §4): the header keeps naming the request. */
  | { readonly kind: 'new'; readonly from: Entry; readonly bulletinId: string | undefined; readonly sent: boolean; readonly reading: boolean }
  /** `replying` while the request shows its reply view (ADR-0107 point 5). */
  | { readonly kind: 'thread'; readonly ticketId: string; readonly from: Entry; readonly replying: boolean };

/** Where focus goes after the view changes, so keyboard and screen reader users land where the new view starts. */
type FocusTarget = 'title' | 'back' | 'form' | undefined;

/**
 * The optional floating entry point: a pill «Ayuda» in the corner of the host page, with the count of the requests waiting for the customer (ADR-0107 point 8),
 * that opens «Soporte» as a modal panel (full screen below 480 px). The panel has a header filled with `--tasuke-header-bg` (the accent by default)
 * with the brand mark, and on the home a greeting (ADR-0107 point 2); then the views: the home, all the requests, a request, «Nueva consulta» (the header then says
 * «Nueva consulta»). A sent request stays on its confirmation, which opens the request or goes back to the home (ADR-0107 point 9); the header then says «Consulta
 * enviada». A request's reply view names the header «Responder», and Back returns from it to the request (ADR-0107 point 5). It passes its own
 * connection (`api-url`, `product-key` or `group-key`, `getToken`, `lang`, `brand`, `tasu`, `seal`, `variant`, `font`, `theme`) to the views, and their `tasuke:*` events
 * still reach the host. The header's mark is the product's logo of the current theme when the appearance has one (ADR-0107 point 21; `brand="off"` keeps it,
 * `::part(logo)` hides it; its text is the product's name when the API sends one), else the Tasuke mark with the brand layer on, else the product's name as
 * text (`product-name`), else nothing.
 *
 * Size (ADR-0117): the panel opens at `--tasuke-panel-width` × `--tasuke-panel-height` (23.75rem × 40rem by default), cut to the window as always. The customer
 * resizes it by dragging the handle at its top-left corner (part `resize-handle`; the panel is anchored bottom-right, so it grows up and to the left), from
 * 20rem × 24rem to the window less its edges and the space above the pill. The product cannot hide the handle; below 480 px there is none, and the panel is the
 * whole screen. The browser keeps the size per `product-key` or `group-key` in `localStorage` (`tasuke.widget.panel-size:<key>`), fits it to the window on
 * opening and whenever the window changes without forgetting it, and opens at the initial size when it cannot keep it.
 *
 * Text (ADR-0175): «Aa» in the header opens the steps that make the text of the panel larger or smaller (`text-size-control.ts`).
 *
 * Screenshots (ADR-0122 §3): while a view's «Capturar pantalla» takes its frame (an internal event the launcher stops, from `start` to `end`), the pill and the panel turn
 * transparent, so the capture shows the page and not the panel; the dialog stays open and focus stays where it was.
 *
 * The count is read from the first page of the customer's requests when the launcher is configured and again whenever the panel closes; when it cannot be read,
 * the pill shows none.
 *
 * Keyboard: the panel is a modal dialog (the page behind is inert, focus stays inside), Escape closes it and focus returns
 * to the button. On the resize handle, the up and left arrows grow the panel by 1rem and the down and right arrows shrink it (4rem with Shift), and Home, like
 * a double click, goes back to the initial size, forgetting the kept one. Once opened, the views stay mounted while the panel is closed: reopening shows where the customer left off,
 * and a request still being sent when the panel closes completes, reaches the host (`tasuke:ticket-created`) and shows its confirmation on reopening. Parts: `launcher-button`, `launcher-count`,
 * `panel`, `panel-header`, `brand` (with `logo` when it is the product's, `product-name` when it is its name), `title`, `greeting`, `expectation`, `close`, `back`, `text-size-button`, those of `renderTextSize`, `panel-body`, `resize-handle`, plus the parts of the views (their own shadow roots: style
 * them through the views' tags).
 */
export class TasukeLauncher extends TasukeElement {
  static override styles = [
    theme,
    textSizeStyles,
    css`
      :host {
        /* ADR-0117 §1: the initial size, the host's to set; the customer's own size is written on the dialog. */
        --_panel-width: var(--tasuke-panel-width, 23.75rem);
        --_panel-height: var(--tasuke-panel-height, 40rem);
        --_fab: 3rem;
        --_edge: 1.5rem;
        /* How far the home's card climbs over the header (ADR-0107: a raised card overlapping it). */
        --_overlap: 2.5rem;
      }
      .fab {
        position: fixed;
        right: var(--_edge);
        /* It rises over the bar an article of the academy keeps at the foot of the page. */
        bottom: calc(var(--_edge) + var(--_tasuke-bottom-bar, 0px));
        z-index: 2147483000;
        display: inline-flex;
        align-items: center;
        gap: var(--_space-2);
        min-width: var(--_tap);
        height: var(--_fab);
        padding: 0 var(--_space-4) 0 var(--_space-3);
        border: 0;
        border-radius: 999px;
        background: var(--_accent);
        color: var(--_accent-ink);
        font-weight: 700;
        box-shadow: var(--_shadow);
        cursor: pointer;
        transition: background-color 150ms var(--_ease);
      }
      .fab:hover {
        background: var(--_accent-hover);
      }
      .fab svg {
        flex: none;
        width: 1.25rem;
        height: 1.25rem;
      }
      .count {
        display: grid;
        place-items: center;
        min-width: 1.5rem;
        height: 1.5rem;
        padding: 0 var(--_space-1);
        border-radius: 999px;
        background: var(--_accent-ink);
        color: var(--_accent);
        font-size: 0.8125rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
      }
      dialog {
        position: fixed;
        inset: auto var(--_edge) calc(var(--_edge) + var(--_tasuke-bottom-bar, 0px) + var(--_fab) + 0.75rem) auto;
        width: min(var(--_panel-width), calc(100vw - 2 * var(--_edge)));
        height: min(var(--_panel-height), calc(100dvh - var(--_tasuke-bottom-bar, 0px) - var(--_fab) - 3 * var(--_edge)));
        max-width: none;
        max-height: none;
        margin: 0;
        padding: 0;
        overflow: hidden; /* for the browsers without the next one */
        overflow: clip; /* only its body scrolls: hidden lets the focus scroll the panel too, and its header out of sight */
        border: 1px solid var(--_line);
        border-radius: var(--_radius-card);
        background: var(--_surface);
        color: var(--_ink);
        box-shadow: var(--_shadow);
      }
      dialog[open] {
        display: grid;
        grid-template-rows: auto minmax(0, 1fr);
        animation: panel-in 200ms var(--_ease);
      }
      dialog::backdrop {
        background: transparent;
      }
      @keyframes panel-in {
        from {
          opacity: 0;
          transform: translateY(0.5rem);
        }
      }
      /* ADR-0122 §3: out of the screenshot while its frame is taken. Opacity, not visibility or display, so the dialog stays open and focus stays put. */
      .fab.capturing,
      dialog.capturing {
        opacity: 0;
        animation: none;
        transition: none;
      }
      /* Phones: the panel is the whole screen. */
      @media (max-width: 479.98px) {
        dialog {
          inset: 0;
          width: 100%;
          height: 100%;
          border: 0;
          border-radius: 0;
        }
        .resize {
          display: none;
        }
      }
      /*
       * ADR-0117 §2: the handle at the panel's top-left corner, on the header's fill; a corner mark drawn in the header's ink. It is as wide as the header's
       * left padding (--_space-3), so it never covers the Back button.
       */
      .resize {
        position: absolute;
        top: 0;
        left: 0;
        z-index: 1;
        width: var(--_space-3);
        height: var(--_space-3);
        padding: 0;
        border: 0;
        border-top-left-radius: var(--_radius-card);
        background: none;
        color: var(--_header-ink);
        cursor: nwse-resize;
        touch-action: none;
      }
      .resize::before {
        content: '';
        position: absolute;
        top: 0.125rem;
        left: 0.125rem;
        width: 0.5rem;
        height: 0.5rem;
        border-top: 2px solid currentColor;
        border-left: 2px solid currentColor;
        border-top-left-radius: 0.25rem;
        opacity: 0.7;
      }
      .resize:hover::before {
        opacity: 1;
      }
      .resize:focus-visible {
        outline-color: var(--_header-ink);
        outline-offset: -3px;
      }
      /* ADR-0107 point 2: the header is filled (the accent and its ink unless the host says otherwise) and carries the only brand mark of the panel. */
      .bar {
        container: bar / inline-size;
        display: grid;
        gap: var(--_space-1);
        padding: var(--_space-1) var(--_space-1) var(--_space-2) var(--_space-3);
        background: var(--_header-bg);
        color: var(--_header-ink);
      }
      .bar.home {
        padding-bottom: calc(var(--_space-4) + var(--_overlap));
      }
      .bar :focus-visible {
        outline-color: var(--_header-ink);
      }
      .bar-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--_space-2);
      }
      .bar-row .icon-button + .icon-button {
        margin-inline-start: calc(-1 * var(--_space-2));
      }
      /* The mark gives way to the title, which breaks between its words and never inside one. */
      .named {
        display: flex;
        flex: 1;
        align-items: center;
        gap: var(--_space-2);
      }
      .bar h2 {
        flex: 1;
        font-size: 1rem;
      }
      .bar h2:focus {
        outline: none;
      }
      .brand {
        display: grid;
        place-items: center;
        flex: none;
        width: 2rem;
        height: 2rem;
        border-radius: var(--_radius-control);
        background: var(--_header-hover);
      }
      .brand svg {
        width: 1.125rem;
        height: 1.125rem;
      }
      /* ADR-0107 point 21: the product's logo on the header's fill, at most 32 px tall and 160 px wide, never cropped or stretched. Beside a long title it shrinks whole. */
      .logo {
        display: flex;
        align-items: center;
        min-width: 2rem;
        max-width: 10rem;
        height: 2rem;
      }
      .logo img {
        width: auto;
        height: auto;
        max-width: min(10rem, 100%);
        max-height: 2rem;
        object-fit: contain;
      }
      .logo .logo-light {
        display: var(--_logo-light);
      }
      .logo .logo-dark {
        display: var(--_logo-dark);
      }
      /* The product's name in place of a logo: one line on the header's fill, cut with an ellipsis rather than pushing the title away. */
      .product-name {
        min-width: 2rem;
        max-width: 10rem;
        overflow: hidden;
        font-family: var(--_font-heading);
        font-weight: 800;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .greeting {
        padding-inline-end: var(--_space-3);
        font-family: var(--_font-heading);
        font-size: 1.375rem;
        font-weight: 800;
        line-height: 1.25;
        text-wrap: balance;
      }
      .expectation {
        padding-inline-end: var(--_space-3);
        font-size: 0.875rem;
      }
      .icon-button {
        display: grid;
        place-items: center;
        width: var(--_tap);
        height: var(--_tap);
        padding: 0;
        border: 0;
        border-radius: var(--_radius-control);
        background: none;
        color: var(--_header-ink);
        cursor: pointer;
      }
      .icon-button:hover {
        background: var(--_header-hover);
      }
      .text-size-button {
        font-weight: 700;
      }
      .text-size-button[aria-expanded='true'] {
        background: var(--_header-hover);
      }
      /*
       * ADR-0175 §4: beside «Volver», large text or a narrow panel leave no room for the mark, which stays on the home; with both, the arrow stands for «Volver»,
       * which is still its name. In em, which here is the text of the header: the size the customer chose counts, and so does that of the browser.
       */
      @container bar (width < 23.5em) {
        .bar:not(.home) [part~='brand'] {
          display: none;
        }
      }
      @container bar (width < 16em) {
        .back-label {
          position: absolute;
          width: 1px;
          height: 1px;
          overflow: hidden;
          clip-path: inset(50%);
          white-space: nowrap;
        }
        .back {
          min-width: var(--_tap);
        }
      }
      .icon-button svg {
        width: 1.25rem;
        height: 1.25rem;
      }
      .back {
        display: inline-flex;
        align-items: center;
        gap: var(--_space-1);
        min-height: var(--_tap);
        padding: 0 var(--_space-2) 0 var(--_space-1);
        border: 0;
        border-radius: var(--_radius-control);
        background: none;
        color: var(--_header-ink);
        font-size: 0.875rem;
        font-weight: 700;
        cursor: pointer;
      }
      .back:hover {
        background: var(--_header-hover);
      }
      .back svg {
        width: 1rem;
        height: 1rem;
      }
      .body {
        overflow: auto;
        overscroll-behavior: contain;
        background: var(--_ground);
      }
      /* The home's card climbs over the header: the body starts inside it, and paints the header's fill behind its first stretch (it scrolls with the content). */
      .body.home {
        margin-top: calc(-1 * var(--_overlap));
        background: linear-gradient(var(--_header-bg) var(--_overlap), transparent var(--_overlap)) local, var(--_ground);
      }
    `,
  ];

  static override properties = {
    open: { state: true },
    mounted: { state: true },
    view: { state: true },
    waiting: { state: true },
    size: { state: true },
    textSizeOpen: { state: true },
    capturing: { state: true },
    sourcePage: { attribute: 'source-page' },
    fieldValues: { attribute: 'field-values', converter: hostValuesAttribute },
    context: { converter: hostValuesAttribute },
  };

  /** The page a new request says it comes from (ADR-0118 §8, attribute `source-page`), passed to the form; see `TasukeNewTicket.sourcePage`. */
  declare sourcePage: string | undefined;
  /** Values the host suggests for the form (ADR-0118 §7, attribute `field-values` or `setFieldValues`), passed to it; see `TasukeNewTicket.fieldValues`. */
  declare fieldValues: HostValues | undefined;
  /** The product's context the page gives (ADR-0118 §8, attribute `context` or `setContext`), passed to the form; see `TasukeNewTicket.context`. */
  declare context: HostValues | undefined;

  /** ADR-0118 §7: replaces the suggested values the form preselects; anything but a plain object clears them. */
  setFieldValues(values: Readonly<Record<string, unknown>>): void {
    this.fieldValues = hostValuesOf(values);
  }

  /** ADR-0118 §8: replaces the page's context the form sends; anything but a plain object clears it. */
  setContext(values: Readonly<Record<string, unknown>>): void {
    this.context = hostValuesOf(values);
  }

  declare private open: boolean;
  /** The views exist from the first opening on, so closing the panel never drops a request in flight. */
  declare private mounted: boolean;
  declare private view: View;
  /** How many of the customer's requests wait for their reply, for the pill. */
  declare private waiting: number;
  /** A view's picker takes a screenshot (ADR-0122 §3): the pill and the panel are out of it. */
  declare private capturing: boolean;
  /** The size the customer chose (ADR-0117), as kept; drawn fitted to the window. `undefined` is the initial size. */
  declare private size: PanelSize | undefined;
  /** The header shows the steps that make the text smaller or larger (ADR-0175 §1). */
  declare private textSizeOpen: boolean;
  /** The storage key the size was read for; `null` until it is first read. */
  private sizeKey: string | undefined | null = null;
  /**
   * The drag in progress: where it started, the size kept before it (a cancelled gesture goes back to it), and whether the pointer left the point it was pressed
   * at (a click, the clicks of a double click, or a move event in place keep nothing).
   */
  private drag: { readonly pointerId: number; readonly start: DragStart; readonly before: PanelSize | undefined; moved: boolean } | undefined;
  private readonly onWindowResize = (): void => {
    if (this.size !== undefined) this.requestUpdate(); // the kept size is fitted again to the new window, and kept as it was
  };
  private focusAfterUpdate: FocusTarget;
  /** The latest screenshot announced (ADR-0122 §3), and its safety timer. */
  private captureCount = 0;
  private captureTimer: ReturnType<typeof setTimeout> | undefined;
  private countRequest = 0;

  constructor() {
    super();
    this.open = false;
    this.mounted = false;
    this.view = { kind: 'home' };
    this.waiting = 0;
    this.size = undefined;
    this.capturing = false;
    this.textSizeOpen = false;
    this.addEventListener(SCREEN_CAPTURE_EVENT, (event) => {
      event.stopPropagation(); // internal: the host page never hears it
      this.onScreenCapture((event as CustomEvent<ScreenCaptureDetail>).detail);
    });
  }

  /**
   * ADR-0122 §3: hidden from `start` until `end`, or until the capture's `settled` (its `end` may fire from a picker no longer on the page), or at most
   * `SCREEN_CAPTURE_MAX_MS`. Only the latest capture shows the panel again: a late settling of an earlier one does not cut the next one short.
   */
  private onScreenCapture(detail: ScreenCaptureDetail): void {
    clearTimeout(this.captureTimer);
    const capture = (this.captureCount += 1);
    const reveal = (): void => {
      if (capture !== this.captureCount) return;
      clearTimeout(this.captureTimer);
      this.capturing = false;
    };
    if (detail.phase === 'end') {
      reveal();
      return;
    }
    this.capturing = true;
    this.captureTimer = setTimeout(reveal, SCREEN_CAPTURE_MAX_MS);
    void detail.settled.then(reveal, reveal);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener('resize', this.onWindowResize);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('resize', this.onWindowResize);
    clearTimeout(this.captureTimer);
    this.capturing = false;
  }

  /**
   * Opens the panel where the customer left it (the home the first time). Reopened on the home or the list, the requests are read again, so they show as they are
   * now; a request or a form left open is kept as it was, draft included.
   */
  show(): void {
    if (this.mounted && (this.view.kind === 'home' || this.view.kind === 'list')) void this.renderRoot.querySelector('tasuke-my-tickets')?.reload();
    if (this.mounted && this.view.kind === 'new') void this.renderRoot.querySelector('tasuke-new-ticket')?.refreshBulletins();
    this.mounted = true;
    this.open = true;
    this.readSize();
  }

  /** The kept size, read once per key: a size the browser could not keep stays for the visit. */
  private readSize(): void {
    const key = panelSizeKey(this.productKey, this.groupKey);
    if (key === this.sizeKey) return;
    this.sizeKey = key;
    this.size = key === undefined ? undefined : readPanelSize(key);
  }

  private rem(): number {
    const size = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    return Number.isFinite(size) && size > 0 ? size : 16;
  }

  private fitted(size: PanelSize): PanelSize {
    return clampPanelSize(size, panelLimits({ width: window.innerWidth, height: window.innerHeight }, this.rem()));
  }

  /** The size the panel is drawn at now: the customer's, fitted, or the one the CSS gives it. */
  private drawnSize(): PanelSize {
    if (this.size !== undefined) return this.fitted(this.size);
    const box = this.dialog?.getBoundingClientRect();
    return { width: box?.width ?? 0, height: box?.height ?? 0 };
  }

  private keepSize(size: PanelSize): void {
    this.size = size;
    const key = panelSizeKey(this.productKey, this.groupKey);
    if (key !== undefined) writePanelSize(key, size);
  }

  private resetSize(): void {
    this.size = undefined;
    const key = panelSizeKey(this.productKey, this.groupKey);
    if (key !== undefined) clearPanelSize(key);
  }

  private onHandleDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.drag = { pointerId: event.pointerId, start: { size: this.drawnSize(), x: event.clientX, y: event.clientY }, before: this.size, moved: false };
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); // the drag follows the pointer out of the panel
    } catch {
      // a pointer the browser no longer knows: the drag still follows it while it is over the handle
    }
    event.preventDefault(); // no text selection while dragging
  }

  private onHandleMove(event: PointerEvent): void {
    const drag = this.drag;
    if (drag === undefined || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && event.clientX === drag.start.x && event.clientY === drag.start.y) return; // a move event in place is not a drag yet
    drag.moved = true;
    this.size = this.fitted(draggedSize(drag.start, event.clientX, event.clientY));
  }

  private onHandleUp(event: PointerEvent): void {
    const drag = this.drag;
    if (drag === undefined || drag.pointerId !== event.pointerId) return;
    this.drag = undefined;
    if (drag.moved) this.keepSize(this.fitted(draggedSize(drag.start, event.clientX, event.clientY)));
  }

  /** The browser took the gesture over (a scroll, a system gesture, a lost pointer): the panel goes back to its size from before the drag, and nothing is kept. */
  private onHandleCancel(event: PointerEvent): void {
    const drag = this.drag;
    if (drag === undefined || drag.pointerId !== event.pointerId) return;
    this.drag = undefined;
    this.size = drag.before;
  }

  private onHandleKey(event: KeyboardEvent): void {
    const result = keyboardResize(this.drawnSize(), event, this.rem());
    if (result === undefined) return;
    event.preventDefault(); // the arrows and Home do not scroll the page behind
    if (result.kind === 'reset') this.resetSize();
    else this.keepSize(this.fitted(result.size));
  }
  /** Closes the panel; focus returns to the launcher button. */
  hide(): void {
    this.dialog?.close();
  }

  private get dialog(): HTMLDialogElement | null {
    return this.renderRoot.querySelector('dialog');
  }

  protected override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    const dialog = this.dialog;
    if (dialog !== null && this.open && !dialog.open) dialog.showModal();
    const target = this.focusAfterUpdate;
    this.focusAfterUpdate = undefined;
    if (target === 'title') this.renderRoot.querySelector<HTMLElement>('#launcher-title')?.focus();
    if (target === 'back') this.renderRoot.querySelector<HTMLElement>('[part~="back"]')?.focus();
    if (target === 'form') void this.focusForm();
  }

  private async focusForm(): Promise<void> {
    const form = this.renderRoot.querySelector('tasuke-new-ticket');
    await form?.updateComplete;
    form?.focus();
  }

  private go(view: View, focus: FocusTarget): void {
    this.view = view;
    this.focusAfterUpdate = this.open ? focus : undefined; // a view that changes while the panel is closed takes no focus
  }

  protected override configured(): void {
    void this.readCount();
  }

  /** ADR-0107 point 8: the requests in WAITING_CUSTOMER, from the first page of the list the API already exposes. A failure keeps the pill as it was. */
  private async readCount(): Promise<void> {
    const api = this.api;
    if (api === undefined) return;
    const request = ++this.countRequest;
    try {
      const page = await api.listMyTickets();
      if (request === this.countRequest) this.waiting = page.items.filter((item) => item.statusCategory === 'WAITING_CUSTOMER').length;
    } catch {
      // the pill keeps the count it had: a count is a hint, and the panel shows the requests as they are
    }
  }

  private onClosed(): void {
    this.open = false;
    this.renderRoot.querySelector<TasukeTicketThread>('tasuke-ticket-thread')?.closeQuestion();
    this.renderRoot.querySelector<HTMLElement>('[part~="launcher-button"]')?.focus();
    void this.readCount(); // the customer may have answered what was waiting
  }

  private pillLabel(): string {
    if (this.open) return this.t('launcher.close');
    if (this.waiting === 0) return this.t('launcher.open');
    return this.waiting === 1 ? this.t('launcher.openWaitingOne') : this.t('launcher.openWaitingMany', { count: String(this.waiting) });
  }

  /** A click on the backdrop (outside the panel's box) closes it, like the button under it would. */
  private onDialogClick(event: MouseEvent): void {
    const dialog = this.dialog;
    if (dialog === null || event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
    if (!inside) dialog.close();
  }

  override render(): TemplateResult {
    return html`
      <button
        type="button"
        class="fab ${this.capturing ? 'capturing' : ''}"
        part="launcher-button"
        aria-label=${this.pillLabel()}
        aria-haspopup="dialog"
        aria-expanded=${this.open ? 'true' : 'false'}
        aria-controls="panel"
        @click=${() => (this.open ? this.hide() : this.show())}
      >
        ${this.open ? close('') : speech('')}<span>${this.open ? this.t('common.close') : this.t('launcher.pill')}</span>${!this.open && this.waiting > 0
          ? html`<span class="count" part="launcher-count" aria-hidden="true">${this.waiting}</span>`
          : nothing}
      </button>
      <dialog
        id="panel"
        part="panel"
        class=${this.capturing ? 'capturing' : ''}
        aria-labelledby="launcher-title"
        ${ownStyles(this.panelStyle())}
        @close=${() => this.onClosed()}
        @click=${(event: MouseEvent) => this.onDialogClick(event)}
      >
        ${this.mounted ? this.renderPanel() : nothing}
      </dialog>
    `;
  }

  /** The customer's size, fitted to the window, on the dialog (through the CSSOM, so a page's CSP allows it); none leaves the initial size of §1. */
  private panelStyle(): Record<string, string> {
    if (this.size === undefined) return {};
    const size = this.fitted(this.size);
    return { '--_panel-width': `${size.width}px`, '--_panel-height': `${size.height}px` };
  }

  private back(): void {
    const view = this.view;
    if (view.kind === 'thread' && view.replying) {
      // Back from the reply view returns to the request, which moves focus to its «Responder» and tells the launcher (`tasuke:reply-closed`).
      this.renderRoot.querySelector<TasukeTicketThread>('tasuke-ticket-thread')?.closeReply();
      return;
    }
    if (view.kind === 'new' && view.reading) {
      // Back from an article returns to the form as it was, which moves focus to the article pressed and tells the launcher (`tasuke:article-closed`).
      void this.renderRoot.querySelector<TasukeNewTicket>('tasuke-new-ticket')?.closeArticle();
      return;
    }
    if (view.kind === 'home' && view.bulletin === true) {
      // Back from an incident returns to the home as it was, which moves focus to what was pressed and tells the launcher (`tasuke:bulletin-closed`).
      void this.renderRoot.querySelector('tasuke-my-tickets')?.closeBulletin();
      return;
    }
    this.go({ kind: view.kind === 'new' || view.kind === 'thread' ? view.from : 'home' }, 'title');
  }

  private titleOf(view: View): string {
    switch (view.kind) {
      case 'new':
        return view.sent ? this.t('launcher.sentTitle') : this.t('newTicket.title');
      case 'thread':
        return view.replying ? this.t('thread.reply') : this.t('launcher.title');
      case 'home':
        return view.bulletin === true ? translateBulletinStatus(this.language) : this.t('launcher.title');
      default:
        return this.t('launcher.title');
    }
  }

  /** A reply to a closed request opened a follow-up, which the request now shows: the launcher follows it, so its reply view keeps naming the header. */
  private followed(detail: ReplySentDetail): void {
    const view = this.view;
    if (detail.followUp && view.kind === 'thread' && view.ticketId !== detail.ticketId) this.view = { ...view, ticketId: detail.ticketId };
  }

  /**
   * The mark of the header (ADR-0107 point 21): the product's logo, named by the product's name when the API sends it (else decorative beside the title); else
   * the Tasuke mark with the brand layer on; else the product's name as text; else nothing.
   */
  private renderMark(): TemplateResult | typeof nothing {
    const logo = this.logo;
    const name = this.productName;
    if (logo !== undefined) {
      const alt = name ?? '';
      const pictures =
        logo.light === logo.dark
          ? html`<img src=${logo.light} alt=${alt} decoding="async" />`
          : html`<img class="logo-light" src=${logo.light} alt=${alt} decoding="async" /><img class="logo-dark" src=${logo.dark} alt=${alt} decoding="async" />`;
      return html`<span class="logo" part="brand logo" aria-hidden=${name === undefined ? 'true' : nothing}>${pictures}</span>`;
    }
    if (this.brandOn) return html`<span class="brand" part="brand" aria-hidden="true">${speech('')}</span>`;
    return name === undefined ? nothing : html`<span class="product-name" part="brand product-name">${name}</span>`;
  }

  /** The reply view of the request shown opened or closed: only the header follows, focus is the request's. */
  private replying(ticketId: string, replying: boolean): void {
    const view = this.view;
    if (view.kind === 'thread' && view.ticketId === ticketId) this.view = { ...view, replying };
  }

  private renderPanel(): TemplateResult {
    const home = this.view.kind === 'home' && this.view.bulletin !== true;
    return html`
      <div class="bar ${home ? 'home' : ''}" part="panel-header">
        <div class="bar-row">
          ${home ? nothing : html`<button type="button" class="back" part="back" @click=${() => this.back()}>${back('')}<span class="back-label">${this.t('launcher.back')}</span></button>`}
          <div class="named">
            ${this.renderMark()}
            <h2 id="launcher-title" part="title" tabindex="-1">${this.titleOf(this.view)}</h2>
          </div>
          <button
            type="button"
            class="icon-button text-size-button"
            part="text-size-button"
            aria-label=${this.t('textSize.name')}
            aria-expanded=${this.textSizeOpen ? 'true' : 'false'}
            aria-controls=${this.textSizeOpen ? 'launcher-text-size' : nothing}
            @click=${() => (this.textSizeOpen = !this.textSizeOpen)}
          >
            <span aria-hidden="true">Aa</span>
          </button>
          <button type="button" class="icon-button" part="close" aria-label=${this.t('common.close')} autofocus @click=${() => this.hide()}>${close('')}</button>
        </div>
        ${this.textSizeOpen ? html`<div id="launcher-text-size">${renderTextSize(this)}</div>` : nothing}
        ${home
          ? html`<p class="greeting" part="greeting">${this.t('launcher.greeting')}</p>
              <p class="expectation" part="expectation">${this.t('launcher.expectation')}</p>`
          : nothing}
      </div>
      <div class="body ${home ? 'home' : ''}" part="panel-body">${this.renderView()}</div>
      ${this.renderResizeHandle()}
    `;
  }

  /**
   * ADR-0117 §2. A button, not a focusable `role="separator"`: the window-splitter pattern resizes along one axis and announces one value (`aria-valuenow`),
   * while this handle changes the width and the height at once. A named, natively focusable button carries the name and the arrow keys without a value that
   * would describe only half of what it does. It comes last in the panel, so the keyboard reaches the header and the view first.
   */
  private renderResizeHandle(): TemplateResult {
    return html`<button
      type="button"
      class="resize"
      part="resize-handle"
      aria-label=${this.t('launcher.resize')}
      @pointerdown=${(event: PointerEvent) => this.onHandleDown(event)}
      @pointermove=${(event: PointerEvent) => this.onHandleMove(event)}
      @pointerup=${(event: PointerEvent) => this.onHandleUp(event)}
      @pointercancel=${(event: PointerEvent) => this.onHandleCancel(event)}
      @dblclick=${() => this.resetSize()}
      @keydown=${(event: KeyboardEvent) => this.onHandleKey(event)}
    ></button>`;
  }

  private renderView(): TemplateResult {
    const connection = {
      apiUrl: this.apiUrl ?? nothing,
      productKey: this.productKey ?? nothing,
      groupKey: this.groupKey ?? nothing,
      lang: this.locale ?? nothing,
      brand: this.brand ?? nothing,
      tasu: this.tasu ?? nothing,
      seal: this.seal ?? nothing,
      variant: this.variant ?? nothing,
      font: this.font ?? nothing,
      theme: this.theme ?? nothing,
    };
    const view = this.view;
    switch (view.kind) {
      case 'home':
      case 'list': {
        const from = view.kind;
        return html`<tasuke-my-tickets
          api-url=${connection.apiUrl}
          product-key=${connection.productKey}
          group-key=${connection.groupKey}
          lang=${connection.lang}
          brand=${connection.brand}
          tasu=${connection.tasu}
          seal=${connection.seal}
          variant=${connection.variant}
          font=${connection.font}
          theme=${connection.theme}
          layout=${from === 'home' ? 'home' : nothing}
          .headed=${true}
          .getToken=${this.getToken}
          @tasuke:ticket-selected=${(event: CustomEvent<TicketSelectedDetail>) => this.go({ kind: 'thread', ticketId: event.detail.ticketId, from, replying: false }, 'back')}
          @tasuke:new-ticket-requested=${(event: CustomEvent<NewTicketRequestedDetail>) =>
            this.go({ kind: 'new', from, bulletinId: event.detail.bulletinId, sent: false, reading: false }, 'form')}
          @tasuke:all-tickets-requested=${() => this.go({ kind: 'list' }, 'back')}
          @tasuke:bulletin-opened=${() => (this.view = { kind: from, bulletin: true })}
          @tasuke:bulletin-closed=${() => (this.view = { kind: from })}
        ></tasuke-my-tickets>`;
      }
      case 'new':
        return html`<tasuke-new-ticket
          api-url=${connection.apiUrl}
          product-key=${connection.productKey}
          group-key=${connection.groupKey}
          lang=${connection.lang}
          brand=${connection.brand}
          tasu=${connection.tasu}
          seal=${connection.seal}
          variant=${connection.variant}
          font=${connection.font}
          theme=${connection.theme}
          layout="panel"
          source-page=${this.sourcePage ?? nothing}
          bulletin-id=${view.bulletinId ?? nothing}
          .fieldValues=${this.fieldValues}
          .context=${this.context}
          .getToken=${this.getToken}
          @tasuke:ticket-created=${() => (this.view = { ...view, sent: true })}
          @tasuke:article-opened=${() => (this.view = { ...view, reading: true })}
          @tasuke:article-closed=${() => (this.view = { ...view, reading: false })}
          @tasuke:ticket-selected=${(event: CustomEvent<TicketSelectedDetail>) => this.go({ kind: 'thread', ticketId: event.detail.ticketId, from: view.from, replying: false }, 'back')}
          @tasuke:home-requested=${() => this.go({ kind: 'home' }, 'title')}
        ></tasuke-new-ticket>`;
      case 'thread':
        return html`<tasuke-ticket-thread
          api-url=${connection.apiUrl}
          product-key=${connection.productKey}
          group-key=${connection.groupKey}
          lang=${connection.lang}
          brand=${connection.brand}
          tasu=${connection.tasu}
          seal=${connection.seal}
          variant=${connection.variant}
          font=${connection.font}
          theme=${connection.theme}
          ticket-id=${view.ticketId}
          layout="panel"
          .getToken=${this.getToken}
          @tasuke:reply-sent=${(event: CustomEvent<ReplySentDetail>) => this.followed(event.detail)}
          @tasuke:reply-opened=${(event: CustomEvent<{ ticketId: string }>) => this.replying(event.detail.ticketId, true)}
          @tasuke:reply-closed=${(event: CustomEvent<{ ticketId: string }>) => this.replying(event.detail.ticketId, false)}
        ></tasuke-ticket-thread>`;
    }
  }
}

customElements.define('tasuke-launcher', TasukeLauncher);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-launcher': TasukeLauncher;
  }
}
