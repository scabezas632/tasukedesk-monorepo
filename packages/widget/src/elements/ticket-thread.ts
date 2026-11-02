import { css, html, nothing } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { Attachment, CustomerTicketView, CustomerTicketViewMessagesItem } from '@tasuke/sdk';
import { errorKeyOf } from '../api/error-copy.js';
import { formatBytes } from '../format/bytes.js';
import { formatDay, formatDayTime } from '../format/dates.js';
import type { MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';
import { inlineIdsOf, inlineImageIdsOf, markdownOf, renderMarkdown } from './message-body.js';
import { renderSeal } from './seal.js';
import { renderState } from './state-view.js';
import { renderStatus } from './status-label.js';
import { TasukeElement } from './tasuke-element.js';

/** Detail of `tasuke:reply-sent`. `followUp` is true when the request was closed and the reply opened a new one (ADR-0035). */
export interface ReplySentDetail {
  readonly ticketId: string;
  readonly followUp: boolean;
}

type ThreadState = { readonly kind: 'idle' } | { readonly kind: 'loading' } | { readonly kind: 'error'; readonly key: MessageKey } | { readonly kind: 'ready'; readonly ticket: CustomerTicketView };

type Notice = { readonly kind: 'sent' } | { readonly kind: 'follow-up'; readonly number: string };

const MAX_REPLY = 20_000;

/**
 * One request as correspondence: the header (number, opening day), the letters in order, each headed «Tú» or «Soporte» with a
 * quiet date, and the reply box. Only what the API returns for the customer is shown (PUBLIC messages, never agent names).
 *
 * Attribute `ticket-id` names the request; after a reply that opened a follow-up it changes to the follow-up. Event:
 * `tasuke:reply-sent` ({ ticketId, followUp }). Parts: `header`, `ticket-number`, `notice`, `letters`, `letter`,
 * `letter-customer`, `letter-support`, `letter-body`, `letter-files`, `letter-file`, `file-download`, `file-size`, `file-expired`, `file-error`,
 * `link`, `inline-image`, `inline-image-label`, `inline-file`, `reply`, `reply-input`, `send`, `state`, `tasu`.
 *
 * Each letter lists its files (ADR-0049 §4), downloaded through the API with the customer's token. An agent's MARKDOWN reply (ADR-0087 §8, Phase 8d) is
 * drawn from the subset with Lit templates only; its inline images are loaded the same way, as object URLs let go when the request changes or the element
 * leaves the page. The files a reply shows inline are not listed again (as in the panel).
 */
export class TasukeTicketThread extends TasukeElement {
  static override styles = [
    theme,
    css`
      .head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: var(--_space-3);
        padding: var(--_space-4);
        border-bottom: 1px solid var(--_line);
      }
      .head-text {
        display: grid;
        gap: var(--_space-1);
        min-width: 0;
      }
      .head-line {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--_space-2);
      }
      .head-line .number {
        font-family: var(--_font-heading);
        font-weight: 700;
        font-size: 0.875rem;
        font-variant-numeric: tabular-nums lining-nums;
        color: var(--_muted);
      }
      .head h2 {
        font-size: 1.125rem;
        overflow-wrap: anywhere;
      }
      .opened {
        color: var(--_muted);
        font-size: 0.8125rem;
      }
      .notice {
        margin: var(--_space-3) var(--_space-4) 0;
        padding: var(--_space-2) var(--_space-3);
        border: 1px solid var(--_line);
        border-radius: var(--_radius-sm);
        background: var(--_sunken);
        font-size: 0.875rem;
      }
      .notice:empty {
        display: none;
      }
      .letters {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
      }
      .letter {
        display: grid;
        gap: var(--_space-2);
        padding: var(--_space-4);
        border-bottom: 1px solid var(--_line);
      }
      /* Support's letters carry a thin rule in the host's accent: the one voice that answers. */
      .letter.support {
        box-shadow: inset 2px 0 0 var(--_accent);
      }
      /* Name and date share a line while they fit; at 320 px with large text the date goes under the name. */
      .letter-head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        column-gap: var(--_space-3);
      }
      .letter-head h3 {
        font-family: var(--_font);
        font-size: 0.875rem;
        font-weight: 700;
      }
      .letter-head time {
        color: var(--_muted);
        font-size: 0.8125rem;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .letter-body {
        white-space: pre-wrap;
        overflow-wrap: anywhere;
        max-width: 70ch;
      }
      /* A reply drawn from the markdown subset: its blocks at the letter's measure, headings a step above the text, never wider than the letter. */
      .letter-body.markdown {
        display: grid;
        gap: var(--_space-2);
        white-space: normal;
      }
      .markdown p,
      .markdown li,
      .markdown h4,
      .markdown h5,
      .markdown h6 {
        margin: 0;
        white-space: pre-wrap;
      }
      .markdown h4,
      .markdown h5,
      .markdown h6 {
        font-family: var(--_font-heading);
        font-size: 1rem;
        font-weight: 700;
        line-height: 1.3;
      }
      .markdown ul,
      .markdown ol {
        margin: 0;
        padding-inline-start: var(--_space-5);
      }
      .markdown blockquote {
        display: grid;
        gap: var(--_space-2);
        margin: 0;
        padding-inline-start: var(--_space-3);
        border-inline-start: 3px solid var(--_line);
        color: var(--_muted);
      }
      .markdown code,
      .markdown pre {
        font-family: monospace;
        font-size: 0.875em;
        background: var(--_sunken);
        border-radius: var(--_radius-sm);
      }
      .markdown code {
        padding: 0 var(--_space-1);
      }
      .markdown pre {
        margin: 0;
        padding: var(--_space-2) var(--_space-3);
        overflow-x: auto;
        white-space: pre;
      }
      .markdown pre code {
        padding: 0;
        background: none;
      }
      .markdown a {
        color: var(--_accent);
        text-underline-offset: 2px;
      }
      /* An image in the flow of the words: no wider than the letter. */
      .inline-image {
        display: inline-block;
        max-inline-size: 100%;
        height: auto;
        vertical-align: middle;
        border-radius: var(--_radius-sm);
      }
      .image-label,
      .inline-file.absent {
        color: var(--_muted);
      }
      /* A file is pressed like a link: the accent, underlined, in the line of the words. */
      .inline-file,
      .file-download {
        padding: 0;
        border: 0;
        background: none;
        color: var(--_accent);
        font: inherit;
        text-decoration: underline;
        text-underline-offset: 2px;
        cursor: pointer;
        overflow-wrap: anywhere;
        text-align: start;
      }
      .inline-file.absent {
        text-decoration: none;
        cursor: auto;
      }
      .files {
        display: grid;
        gap: var(--_space-1);
        margin: 0;
        padding: 0;
        list-style: none;
        font-size: 0.875rem;
      }
      .files li {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        column-gap: var(--_space-2);
      }
      .file-size,
      .file-expired {
        color: var(--_muted);
        font-size: 0.8125rem;
      }
      .no-letters {
        padding: var(--_space-4);
        color: var(--_muted);
      }
      /* The reply box stays at the foot of the panel while the letters scroll under it: a long correspondence never hides where to answer. */
      .reply {
        position: sticky;
        bottom: 0;
        z-index: 1;
        display: grid;
        gap: var(--_space-2);
        padding: var(--_space-3) var(--_space-4);
        border-top: 1px solid var(--_line);
        background: var(--_surface);
      }
      /* Two lines to start with; it grows with the text (see fit()) up to about eight, then scrolls. */
      .reply textarea {
        min-height: var(--_tap);
        max-height: 12rem;
        resize: none;
        overflow-y: auto;
      }
      .reply-foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--_space-3);
        flex-wrap: wrap;
      }
      /* The action stays at the end of its line, also when the hint wraps above it in a narrow panel. */
      .reply-foot .action {
        margin-inline-start: auto;
      }
      .reply [role='status'] {
        color: var(--_muted);
        font-size: 0.8125rem;
      }
      .reply [role='status']:empty,
      .reply [role='alert']:empty {
        display: none;
      }
    `,
  ];

  static override properties = {
    ticketId: { attribute: 'ticket-id', reflect: true },
    state: { state: true },
    draft: { state: true },
    sending: { state: true },
    replyError: { state: true },
    notice: { state: true },
    images: { state: true },
    failures: { state: true },
  };

  /** The request shown (attribute `ticket-id`). */
  declare ticketId: string | undefined;
  declare private state: ThreadState;
  declare private draft: string;
  declare private sending: boolean;
  declare private replyError: { readonly key: MessageKey; readonly field: boolean } | undefined;
  declare private notice: Notice | undefined;
  /** The object URLs of the inline images already loaded, by file id, all of the request shown. */
  declare private images: ReadonlyMap<string, string>;
  /** The copy of a download that failed, by file id; cleared when it is tried again. */
  declare private failures: ReadonlyMap<string, MessageKey>;
  /** The request the loaded images belong to, and the images still on their way (each asked once). */
  private imagesFor: string | undefined;
  private loadingImages = new Set<string>();
  private request = 0;
  private loadedFor: unknown;
  /** The follow-up a reply just opened: its load shows the notice. Forgotten once any load ends or another request is opened. */
  private pendingFollowUp: string | undefined;
  /** A request that waits for the customer opens on its last letter: what they are asked is there. */
  private revealLast = false;

  constructor() {
    super();
    this.state = { kind: 'idle' };
    this.draft = '';
    this.sending = false;
    this.images = new Map();
    this.failures = new Map();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.state.kind === 'ready') this.loadImages(this.state.ticket); // back on the page: the images it let go are loaded again
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.releaseImages();
  }

  /** Lets go of every inline image's object URL; an image still on its way is dropped when it arrives. */
  private releaseImages(): void {
    for (const url of this.images.values()) URL.revokeObjectURL(url);
    this.images = new Map();
    this.imagesFor = undefined;
    this.loadingImages = new Set();
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    super.willUpdate(changed);
    if (!changed.has('ticketId')) return;
    if (!this.ticketId?.trim()) this.reset();
    else if (this.api !== undefined) void this.load();
  }

  /** No request named: nothing to show and nothing to reply to. An answer still on its way is ignored. */
  private reset(): void {
    this.request += 1;
    this.loadedFor = undefined;
    this.pendingFollowUp = undefined;
    this.state = { kind: 'idle' };
    this.notice = undefined;
    this.replyError = undefined;
    this.draft = '';
    this.failures = new Map();
    this.releaseImages();
  }

  protected override configured(): void {
    void this.load();
  }

  private async load(force = false): Promise<void> {
    const api = this.api;
    const ticketId = this.ticketId?.trim();
    if (api === undefined || !ticketId) return;
    const key = [api, ticketId];
    if (!force && Array.isArray(this.loadedFor) && this.loadedFor[0] === api && this.loadedFor[1] === ticketId) return;
    this.loadedFor = key;
    const request = ++this.request;
    if (this.pendingFollowUp !== ticketId) this.pendingFollowUp = undefined; // another request was opened meanwhile
    if (!force) {
      this.state = { kind: 'loading' };
      this.replyError = undefined;
      if (this.pendingFollowUp === undefined) this.notice = undefined;
    }
    try {
      const ticket = await api.getTicket(ticketId);
      if (request !== this.request) return;
      if (this.imagesFor !== ticket.id) {
        this.releaseImages(); // another request: none of its images belong here
        this.failures = new Map();
      }
      this.state = { kind: 'ready', ticket };
      this.loadImages(ticket);
      this.revealLast = !force && ticket.statusCategory === 'WAITING_CUSTOMER';
      if (this.pendingFollowUp === ticket.id) this.notice = { kind: 'follow-up', number: ticket.number };
    } catch (error) {
      if (request === this.request) this.state = { kind: 'error', key: errorKeyOf(error) };
    } finally {
      if (request === this.request) this.pendingFollowUp = undefined;
    }
  }

  /**
   * Loads the inline images of the request's MARKDOWN replies that are files of their own message the customer may download, each once, as object URLs. One
   * that fails keeps its words; one that arrives after the request changed, or after the element left the page, is never turned into an address.
   */
  private loadImages(ticket: CustomerTicketView): void {
    const api = this.api;
    if (api === undefined || !this.isConnected) return;
    this.imagesFor = ticket.id;
    const loading = this.loadingImages;
    for (const message of ticket.messages) {
      const document = markdownOf(message);
      if (document === undefined) continue;
      for (const attachmentId of inlineImageIdsOf(document)) {
        if (this.images.has(attachmentId) || loading.has(attachmentId) || downloadable(message, attachmentId) === undefined) continue;
        loading.add(attachmentId);
        void api
          .downloadAttachment(ticket.id, attachmentId)
          .then((blob) => {
            if (this.loadingImages !== loading || this.imagesFor !== ticket.id) return; // released meanwhile
            this.images = new Map([...this.images, [attachmentId, URL.createObjectURL(blob)]]);
          })
          .catch(() => undefined) // the image keeps its words
          .finally(() => loading.delete(attachmentId));
      }
    }
  }

  /** Saves a file of the request under its name, through the API; a refusal is said next to the file. */
  private async download(ticketId: string, file: Attachment & { readonly filename: string }): Promise<void> {
    const api = this.api;
    if (api === undefined) return;
    this.failures = new Map([...this.failures].filter(([id]) => id !== file.id));
    try {
      saveFile(await api.downloadAttachment(ticketId, file.id), file.filename, this.renderRoot);
    } catch (error) {
      this.failures = new Map([...this.failures, [file.id, errorKeyOf(error)]]);
    }
  }

  protected override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    const box = this.renderRoot.querySelector<HTMLTextAreaElement>('textarea');
    if (box !== null) fit(box);
    if (!this.revealLast) return;
    this.revealLast = false;
    // Scrolling, not focus: focus stays where the launcher put it (its back button), so a keyboard or screen reader user is not moved.
    [...this.renderRoot.querySelectorAll<HTMLElement>('.letter')].at(-1)?.scrollIntoView({ block: 'start' });
  }

  private async send(event: Event): Promise<void> {
    event.preventDefault();
    const api = this.api;
    const state = this.state;
    if (api === undefined || state.kind !== 'ready' || this.sending) return;
    const body = this.draft.trim();
    if (body === '') {
      this.replyError = { key: 'thread.emptyReply', field: true };
      this.renderRoot.querySelector('textarea')?.focus();
      return;
    }
    this.sending = true;
    this.replyError = undefined;
    this.notice = undefined;
    try {
      const created = await api.reply(state.ticket.id, body);
      this.draft = '';
      const followUp = created.ticketId !== state.ticket.id;
      if (followUp) {
        this.pendingFollowUp = created.ticketId;
        this.ticketId = created.ticketId; // the reply opened a follow-up: the conversation continues there
        await this.updateComplete;
      } else {
        this.notice = { kind: 'sent' };
        await this.load(true);
      }
      this.emit<ReplySentDetail>('tasuke:reply-sent', { ticketId: created.ticketId, followUp });
    } catch (error) {
      this.replyError = { key: errorKeyOf(error), field: false }; // the text stays in the box: nothing the customer wrote is lost
    } finally {
      this.sending = false;
    }
  }

  override render(): TemplateResult {
    if (this.api === undefined) return renderState(this, { kind: 'error', textKey: 'errors.CONFIG' });
    const state = this.state;
    switch (state.kind) {
      case 'idle':
        return html``;
      case 'loading':
        return renderState(this, { kind: 'loading' });
      case 'error':
        return renderState(this, { kind: 'error', textKey: state.key, ...(state.key === 'errors.TICKET_NOT_FOUND' ? {} : { retry: () => void this.load(true) }) });
      case 'ready':
        return this.renderTicket(state.ticket);
    }
  }

  private renderTicket(ticket: CustomerTicketView): TemplateResult {
    // ADR-0043: the number and the label of the status category, the customer's own subject as the title, the day it was opened; the seal when it is solved (brand layer).
    const solved = ticket.statusCategory === 'SOLVED' && this.brandOn;
    return html`
      <header class="head" part="header">
        <div class="head-text">
          <p class="head-line"><span class="number" part="ticket-number">${ticket.number}</span>${renderStatus(this, ticket.statusCategory)}</p>
          <h2>${ticket.subject.trim() === '' ? ticket.number : ticket.subject}</h2>
          <p class="opened">${this.t('thread.openedOn', { date: formatDay(ticket.createdAt, this.language) })}</p>
        </div>
        ${solved ? renderSeal() : nothing}
      </header>
      <p class="notice" part="notice" role="status">${this.notice?.kind === 'follow-up' ? this.t('thread.followUp', { number: this.notice.number }) : nothing}</p>
      <section class="letters" part="letters" aria-label=${this.t('thread.letters')}>
        ${ticket.messages.length === 0 ? html`<p class="no-letters">${this.t('thread.noLetters')}</p>` : ticket.messages.map((message) => this.renderLetter(ticket.id, message))}
      </section>
      ${this.renderReply()}
    `;
  }

  private renderLetter(ticketId: string, message: CustomerTicketViewMessagesItem): TemplateResult {
    const support = message.author === 'SUPPORT';
    const headingId = `letter-${message.id}`;
    const document = markdownOf(message);
    const inline = inlineIdsOf(document);
    const listed = (message.attachments ?? []).filter((file) => !inline.has(file.id));
    const failure = (attachmentId: string): string | undefined => {
      const key = this.failures.get(attachmentId);
      return key === undefined ? undefined : this.t(key);
    };
    const body =
      document === undefined
        ? html`<p class="letter-body" part="letter-body">${message.body}</p>`
        : html`<div class="letter-body markdown" part="letter-body">${renderMarkdown(document, {
            imageSource: (attachmentId) => this.images.get(attachmentId),
            canDownload: (attachmentId) => downloadable(message, attachmentId) !== undefined,
            download: (attachmentId) => {
              const file = downloadable(message, attachmentId);
              if (file !== undefined) void this.download(ticketId, file);
            },
            failure,
            imageLabel: (alt) => this.t('thread.image', { alt }),
          })}</div>`;
    return html`<article class="letter ${support ? 'support' : 'customer'}" part="letter ${support ? 'letter-support' : 'letter-customer'}" aria-labelledby=${headingId}>
      <div class="letter-head">
        <h3 id=${headingId}>${support ? this.t('thread.support') : this.t('thread.you')}</h3>
        <time datetime=${message.createdAt}>${formatDayTime(message.createdAt, this.language)}</time>
      </div>
      ${body}${listed.length === 0 ? nothing : this.renderFiles(ticketId, listed, failure)}
    </article>`;
  }

  /** The files of a letter: name (a download) and size; a file whose retention ran out has no name left and is never offered, only its type and size (ADR-0072 §8). */
  private renderFiles(ticketId: string, files: readonly Attachment[], failure: (attachmentId: string) => string | undefined): TemplateResult {
    return html`<ul class="files" part="letter-files" aria-label=${this.t('thread.files')}>
      ${files.map((file) => {
        const available = withName(file);
        if (available === undefined) {
          return html`<li part="letter-file">
            <span class="file-expired" part="file-expired">${this.t('thread.fileExpired')}</span>
            <span class="file-size" part="file-size">${file.contentType} · ${formatBytes(file.size, this.language)}</span>
          </li>`;
        }
        const error = failure(file.id);
        return html`<li part="letter-file">
          <button type="button" class="file-download" part="file-download" @click=${() => void this.download(ticketId, available)}>${available.filename}</button>
          <span class="file-size" part="file-size">${formatBytes(file.size, this.language)}</span>
          ${error === undefined ? nothing : html`<span class="field-error" part="file-error" role="alert">${error}</span>`}
        </li>`;
      })}
    </ul>`;
  }

  private renderReply(): TemplateResult {
    const fieldError = this.replyError?.field === true ? this.replyError.key : undefined;
    const formError = this.replyError?.field === false ? this.replyError.key : undefined;
    return html`<form class="reply" part="reply" novalidate @submit=${(event: Event) => void this.send(event)}>
      <div class="field">
        <label for="reply">${this.t('thread.replyLabel')}</label>
        <textarea
          id="reply"
          part="reply-input"
          rows="2"
          maxlength=${MAX_REPLY}
          aria-describedby="reply-hint reply-error"
          aria-invalid=${fieldError === undefined ? 'false' : 'true'}
          .value=${live(this.draft)}
          @input=${(event: Event) => {
            this.draft = (event.target as HTMLTextAreaElement).value;
            fit(event.target as HTMLTextAreaElement);
          }}
        ></textarea>
        <p class="field-error" id="reply-error">${fieldError === undefined ? nothing : this.t(fieldError)}</p>
      </div>
      <div class="reply-foot">
        <p class="hint" id="reply-hint">${this.t('thread.replyHint')}</p>
        <button type="submit" class="action" part="send" aria-disabled=${this.sending ? 'true' : 'false'}>${this.sending ? this.t('thread.sending') : this.t('thread.send')}</button>
      </div>
      <p role="status">${this.notice?.kind === 'sent' ? this.t('thread.sent') : nothing}</p>
      <p class="field-error" role="alert">${formError === undefined ? nothing : this.t(formError)}</p>
    </form>`;
  }
}

/** A file that still has its name: one whose retention ran out has none and no bytes (ADR-0072 §8). */
function withName(file: Attachment): (Attachment & { readonly filename: string }) | undefined {
  const { filename } = file;
  return file.expiredAt === null && filename !== null ? { ...file, filename } : undefined;
}

/** The file `attachmentId` of this message, if the customer may download it; a reference to any other file is only words. */
function downloadable(message: CustomerTicketViewMessagesItem, attachmentId: string): (Attachment & { readonly filename: string }) | undefined {
  const file = message.attachments?.find((candidate) => candidate.id === attachmentId);
  return file === undefined ? undefined : withName(file);
}

/** Hands the browser a file it already holds, under its name: a link to an object URL inside the shadow root, let go right after the click. */
function saveFile(blob: Blob, filename: string, root: HTMLElement | DocumentFragment): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.hidden = true;
  root.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Sizes the reply box to its text, between its two rows and its CSS `max-height`. Without layout (a test DOM) there is nothing to measure. */
function fit(box: HTMLTextAreaElement): void {
  box.style.height = '';
  if (box.scrollHeight === 0) return;
  const style = getComputedStyle(box);
  box.style.height = `${box.scrollHeight + parseFloat(style.borderTopWidth) + parseFloat(style.borderBottomWidth)}px`;
}

customElements.define('tasuke-ticket-thread', TasukeTicketThread);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-ticket-thread': TasukeTicketThread;
  }
}
