import { css, html, nothing } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { theme } from '../theme/theme.js';
import { back, close, speech } from './icons.js';
import type { TicketSelectedDetail } from './my-tickets.js';
import type { TicketCreatedDetail } from './new-ticket.js';
import { TasukeElement } from './tasuke-element.js';
import './my-tickets.js';
import './new-ticket.js';
import './ticket-thread.js';

type View = { readonly kind: 'list' } | { readonly kind: 'new' } | { readonly kind: 'thread'; readonly ticketId: string };

/** Where focus goes after the view changes, so keyboard and screen reader users land where the new view starts. */
type FocusTarget = 'title' | 'back' | 'form' | undefined;

/**
 * The optional floating entry point: a button in the corner of the host page that opens «Soporte» as a modal panel of
 * about 380 px (full screen below 480 px) with the three views: «Mis consultas», a request, «Nueva consulta». It passes its
 * own connection (`api-url`, `product-key`, `getToken`, `lang`, `brand`, `theme`) to the views, and their `tasuke:*` events still
 * reach the host.
 *
 * Keyboard: the panel is a modal dialog (the page behind is inert, focus stays inside), Escape closes it and focus returns
 * to the button. Once opened, the views stay mounted while the panel is closed: reopening shows where the customer left off,
 * and a request still being sent when the panel closes completes and reaches the host (`tasuke:ticket-created`). Parts: `launcher-button`, `panel`, `panel-header`, `title`, `close`, `back`, `panel-body`, plus the parts
 * of the views (their own shadow roots: style them through the views' tags).
 */
export class TasukeLauncher extends TasukeElement {
  static override styles = [
    theme,
    css`
      :host {
        --_panel-width: 23.75rem;
        --_fab: 3.5rem;
        --_edge: 1.5rem;
      }
      .fab {
        position: fixed;
        right: var(--_edge);
        bottom: var(--_edge);
        z-index: 2147483000;
        display: grid;
        place-items: center;
        width: var(--_fab);
        height: var(--_fab);
        padding: 0;
        border: 0;
        border-radius: 50%;
        background: var(--_accent);
        color: var(--_accent-ink);
        box-shadow: var(--_shadow);
        cursor: pointer;
        transition: background-color 150ms var(--_ease);
      }
      .fab:hover {
        background: var(--_accent-hover);
      }
      .fab svg {
        width: 1.5rem;
        height: 1.5rem;
      }
      dialog {
        position: fixed;
        inset: auto var(--_edge) calc(var(--_edge) + var(--_fab) + 0.75rem) auto;
        width: min(var(--_panel-width), calc(100vw - 2 * var(--_edge)));
        height: min(40rem, calc(100dvh - var(--_fab) - 3 * var(--_edge)));
        max-width: none;
        max-height: none;
        margin: 0;
        padding: 0;
        overflow: hidden;
        border: 1px solid var(--_line);
        border-radius: var(--_radius);
        background: var(--_surface);
        color: var(--_ink);
        box-shadow: var(--_shadow);
      }
      dialog[open] {
        display: grid;
        grid-template-rows: auto auto minmax(0, 1fr);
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
      /* Phones: the panel is the whole screen. */
      @media (max-width: 479.98px) {
        dialog {
          inset: 0;
          width: 100%;
          height: 100%;
          border: 0;
          border-radius: 0;
        }
      }
      .bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--_space-2);
        padding: var(--_space-1) var(--_space-1) var(--_space-1) var(--_space-4);
        border-bottom: 1px solid var(--_line);
      }
      .bar h2 {
        font-size: 1rem;
      }
      .bar h2:focus {
        outline: none;
      }
      .icon-button {
        display: grid;
        place-items: center;
        width: var(--_tap);
        height: var(--_tap);
        padding: 0;
        border: 0;
        border-radius: var(--_radius-sm);
        background: none;
        color: var(--_muted);
        cursor: pointer;
      }
      .icon-button:hover {
        background: var(--_hover);
        color: var(--_ink);
      }
      .icon-button svg {
        width: 1.25rem;
        height: 1.25rem;
      }
      .nav {
        display: flex;
        min-height: 0;
        padding: 0 var(--_space-2);
        border-bottom: 1px solid var(--_line);
        background: var(--_sunken);
      }
      .nav:empty {
        display: none;
      }
      .back {
        min-height: 2.5rem;
        font-size: 0.875rem;
        text-decoration: none;
      }
      .back svg {
        width: 1rem;
        height: 1rem;
      }
      .body {
        overflow: auto;
        overscroll-behavior: contain;
      }
    `,
  ];

  static override properties = {
    open: { state: true },
    mounted: { state: true },
    view: { state: true },
  };

  declare private open: boolean;
  /** The views exist from the first opening on, so closing the panel never drops a request in flight. */
  declare private mounted: boolean;
  declare private view: View;
  private focusAfterUpdate: FocusTarget;

  constructor() {
    super();
    this.open = false;
    this.mounted = false;
    this.view = { kind: 'list' };
  }

  /**
   * Opens the panel where the customer left it («Mis consultas» the first time). Reopened on the list, the list is read again, so it shows the requests as they are now; a
   * request or a form left open is kept as it was, draft included.
   */
  show(): void {
    if (this.mounted && this.view.kind === 'list') void this.renderRoot.querySelector('tasuke-my-tickets')?.reload();
    this.mounted = true;
    this.open = true;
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

  private onClosed(): void {
    this.open = false;
    this.renderRoot.querySelector<HTMLElement>('[part~="launcher-button"]')?.focus();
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
        class="fab"
        part="launcher-button"
        aria-label=${this.open ? this.t('launcher.close') : this.t('launcher.open')}
        aria-haspopup="dialog"
        aria-expanded=${this.open ? 'true' : 'false'}
        aria-controls="panel"
        @click=${() => (this.open ? this.hide() : this.show())}
      >
        ${this.open ? close('') : speech('')}
      </button>
      <dialog id="panel" part="panel" aria-labelledby="launcher-title" @close=${() => this.onClosed()} @click=${(event: MouseEvent) => this.onDialogClick(event)}>
        ${this.mounted ? this.renderPanel() : nothing}
      </dialog>
    `;
  }

  private renderPanel(): TemplateResult {
    return html`
      <div class="bar" part="panel-header">
        <h2 id="launcher-title" part="title" tabindex="-1">${this.t('launcher.title')}</h2>
        <button type="button" class="icon-button" part="close" aria-label=${this.t('common.close')} autofocus @click=${() => this.hide()}>${close('')}</button>
      </div>
      <div class="nav">${this.view.kind === 'list' ? nothing : html`<button type="button" class="quiet back" part="back" @click=${() => this.go({ kind: 'list' }, 'title')}>${back('')}${this.t('launcher.back')}</button>`}</div>
      <div class="body" part="panel-body">${this.renderView()}</div>
    `;
  }

  private renderView(): TemplateResult {
    const connection = { apiUrl: this.apiUrl ?? nothing, productKey: this.productKey ?? nothing, lang: this.locale ?? nothing, brand: this.brand ?? nothing, theme: this.theme ?? nothing };
    switch (this.view.kind) {
      case 'list':
        return html`<tasuke-my-tickets
          api-url=${connection.apiUrl}
          product-key=${connection.productKey}
          lang=${connection.lang}
          brand=${connection.brand}
          theme=${connection.theme}
          .getToken=${this.getToken}
          @tasuke:ticket-selected=${(event: CustomEvent<TicketSelectedDetail>) => this.go({ kind: 'thread', ticketId: event.detail.ticketId }, 'back')}
          @tasuke:new-ticket-requested=${() => this.go({ kind: 'new' }, 'form')}
        ></tasuke-my-tickets>`;
      case 'new':
        return html`<tasuke-new-ticket
          api-url=${connection.apiUrl}
          product-key=${connection.productKey}
          lang=${connection.lang}
          brand=${connection.brand}
          theme=${connection.theme}
          .getToken=${this.getToken}
          @tasuke:ticket-created=${(event: CustomEvent<TicketCreatedDetail>) => this.go({ kind: 'thread', ticketId: event.detail.ticketId }, 'back')}
        ></tasuke-new-ticket>`;
      case 'thread':
        return html`<tasuke-ticket-thread
          api-url=${connection.apiUrl}
          product-key=${connection.productKey}
          lang=${connection.lang}
          brand=${connection.brand}
          theme=${connection.theme}
          ticket-id=${this.view.ticketId}
          .getToken=${this.getToken}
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
