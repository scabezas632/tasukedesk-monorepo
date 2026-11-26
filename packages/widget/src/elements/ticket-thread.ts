import { css, html, nothing } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { Attachment, CustomerTicketView, CustomerTicketViewMessagesItem } from '@tasuke/sdk';
import { errorKeyOf } from '../api/error-copy.js';
import { formatBytes } from '../format/bytes.js';
import { formatDay, formatDayTime, formatShortDay, formatTime } from '../format/dates.js';
import { es } from '../i18n/messages.js';
import type { MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';
import { AttachmentDraft, attachmentStyles, renderAttachmentPicker } from './attachment-draft.js';
import { VisiblePoller } from './visible-poller.js';
import { send as sendIcon } from './icons.js';
import { inlineIdsOf, inlineImageIdsOf, markdownOf, renderMarkdown } from './message-body.js';
import { renderSeal } from './seal.js';
import { renderState } from './state-view.js';
import { renderSolvedOn, renderStatus } from './status-label.js';
import { TasukeElement } from './tasuke-element.js';
import { TicketFields, ticketFieldsStyles } from './ticket-fields.js';

/** Detail of `tasuke:reply-sent`. `followUp` is true when the request was closed and the reply opened a new one (ADR-0035). */
export interface ReplySentDetail {
  readonly ticketId: string;
  readonly followUp: boolean;
}

type ThreadState = { readonly kind: 'idle' } | { readonly kind: 'loading' } | { readonly kind: 'error'; readonly key: MessageKey } | { readonly kind: 'ready'; readonly ticket: CustomerTicketView };

type Notice = { readonly kind: 'sent' } | { readonly kind: 'follow-up'; readonly number: string };

const MAX_REPLY = 20_000;
/** How often the open request is read again while the page is visible, so a reply from Support shows up without a reload. */
export const THREAD_REFRESH_INTERVAL_MS = 10_000;

/**
 * One request as a case (ADR-0107 points 3 to 5): a raised case card (number, opening day, the customer's subject as the title and a status block that says what
 * happens and what is expected of the customer, with the hanko on a solved one), the history as full-width message cards headed «Tú escribiste» or «Soporte
 * respondió» with the full date, and at the foot «Responder», which opens the reply view: Support's last question quoted as context, a labelled box and «Cancelar»
 * / «Enviar respuesta». A solved or closed request offers «Volver a escribir sobre esto»; for a closed one the copy says a follow-up will be opened (ADR-0035).
 * Only what the API returns for the customer is shown (PUBLIC messages, never agent names).
 *
 * Attribute `ticket-id` names the request; after a reply that opened a follow-up it changes to the follow-up. `layout="panel"` is the launcher's: the foot is
 * docked, the case card climbs over the panel header, and the reply view's heading is the header's («Responder»). `closeReply()` leaves the reply view, draft kept.
 * Events: `tasuke:reply-sent` ({ ticketId, followUp }), `tasuke:reply-opened` and `tasuke:reply-closed` ({ ticketId }). Parts: `header` (also `case-card`),
 * `case-meta`, `ticket-number`, `case-status`, `case-status-text`, `seal`, `letters`, `letter`, `letter-customer`, `letter-support`, `letter-body`, `letter-files`,
 * `letter-file`, `file-download`, `file-size`, `file-expired`, `file-error`, `file-play` («Reproducir video», a webm or mp4 loaded only
 * when pressed), `file-video` (its `<video controls>`, from an object URL let go with the request), `file-video-error`, `link`, `inline-image`, `inline-image-label`, `inline-file`, `thread-foot`, `notice`,
 * `reply-button`, `reply`, `reply-head`, `reply-context`, `reply-quote`, `reply-quote-head`, `reply-quote-body`, `reply-input`, `reply-actions`, `cancel`, `send`,
 * `state`, `tasu`.
 *
 * Under the case card, «Datos de tu consulta» (ADR-0118 §10) lists the custom fields the customer may edit and edits them in place, in both variants (see
 * `TicketFields`). Its parts: `ticket-fields`, `ticket-fields-list`, `ticket-field`, `ticket-field-<key>`, `ticket-fields-edit`, `ticket-fields-form`,
 * `ticket-fields-cancel`, `ticket-fields-save`, and those of each control (`custom-field`, `custom-field-<key>`, `custom-field-input`).
 *
 * `variant="chat"` (ADR-0107 point 16; the attribute, then the product, then `case`) changes only the messages and the reply: the messages are bubbles, the
 * customer's on the right in the accent and Support's on the left on the surface, each with its time under it and a pill for each day; no mark or person sits
 * beside Support's bubbles (the product's mark lives in the header only). The reply is a composer always open at the foot: a labelled box and one send button
 * named «Enviar respuesta» (no attachments there: ADR-0111 §6 names the reply view only). Everything else is as in `case`.
 * Chat parts: `bubble-row`, `bubble`, `bubble-customer`, `bubble-support`, `bubble-body`, `bubble-time`, `day`, `composer`, `composer-input`, and `notice` and
 * `send` as in `case`.
 *
 * Each letter lists its files (ADR-0049 §4), downloaded through the API with the customer's token. An agent's MARKDOWN reply (ADR-0087 §8, Phase 8d) is
 * drawn from the subset with Lit templates only; its inline images are loaded the same way, as object URLs let go when the request changes or the element
 * leaves the page. The files a reply shows inline are not listed again (as in the panel). In the reply view the customer attaches files (ADR-0111 §6) or a screenshot (ADR-0122), with the
 * parts of `renderAttachmentPicker`: each uploads on its own with its progress, «Enviar respuesta» waits while one uploads or a refused one is listed, and a reply
 * may carry files only. The files stay with the draft when the view is left, and go with the request named.
 */
export class TasukeTicketThread extends TasukeElement {
  static override styles = [
    theme,
    attachmentStyles,
    ...ticketFieldsStyles,
    css`
      :host {
        /* How far the panel header's fill reaches behind the case card, in the launcher (ADR-0107: a raised card overlapping the header). */
        --_band: 2.25rem;
      }
      :host([layout='panel']) {
        min-height: 100%;
        display: flex;
        flex-direction: column;
      }
      .case-view,
      .reply-view {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: var(--_space-4);
        padding: var(--_space-4);
      }
      .case-view[hidden],
      .reply-view[hidden] {
        display: none;
      }
      .case-view > *,
      .reply-view > * {
        min-width: 0;
      }
      :host([layout='panel']) .case-view {
        padding-top: 0;
        background: linear-gradient(var(--_header-bg) var(--_band), transparent var(--_band));
      }
      h2[tabindex='-1']:focus {
        outline: none;
      }
      /* The case card (ADR-0107 point 3): number and day, the subject, then the status block. */
      .case {
        display: grid;
        gap: var(--_space-3);
        padding: var(--_space-4);
      }
      .case-top {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: var(--_space-3);
      }
      .case-head {
        display: grid;
        gap: var(--_space-1);
        min-width: 0;
      }
      .case-meta {
        color: var(--_muted);
        font-size: 0.8125rem;
        font-weight: 600;
      }
      .case-meta .number {
        font-variant-numeric: tabular-nums lining-nums;
      }
      .case h2 {
        font-size: 1.1875rem;
        overflow-wrap: anywhere;
      }
      .case-status {
        display: grid;
        justify-items: start;
        gap: var(--_space-1);
        padding: var(--_space-3);
        border-radius: var(--_radius-control);
        background: var(--_sunken);
      }
      /* The one status that asks something of the customer: the accent's tint, with the clock and the words of its label (never colour alone). */
      .case-status[data-category='WAITING_CUSTOMER'] {
        background: var(--_status-tint);
      }
      .case-status p {
        font-size: 0.875rem;
      }
      /* ADR-0107 point 15: «Resuelta el 24 oct», under the label of a solved request. */
      .case-status .solved-on {
        font-size: 0.875rem;
        font-weight: 700;
      }
      .section-title {
        font-size: 0.875rem;
        font-weight: 800;
      }
      .history {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--_space-3);
      }
      /* ADR-0107 point 4: full-width message cards, no bubbles and no avatars. The customer's is tinted with the accent; Support's is raised, its name in the accent. */
      .letter {
        display: grid;
        gap: var(--_space-2);
        padding: var(--_space-3) var(--_space-4) var(--_space-4);
      }
      .letter.customer {
        --_muted: var(--_customer-muted);
        background: var(--_customer-tint);
        box-shadow: none;
      }
      .letter.support h4 {
        color: var(--_accent);
      }
      /* Name and date share a line while they fit; at 320 px with large text the date goes under the name. */
      .letter-head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        justify-content: space-between;
        column-gap: var(--_space-3);
      }
      .letter-head h4 {
        margin: 0;
        font-family: var(--_font);
        font-size: 0.875rem;
        font-weight: 700;
      }
      /* The date may wrap too: at 320 px with text at 200% it is wider than the card. */
      .letter-head time,
      .quote time {
        color: var(--_muted);
        font-size: 0.8125rem;
        font-variant-numeric: tabular-nums;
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
      /* ADR-0123 §5: «Reproducir video» reads like the other actions of a file; the player takes the whole line, no wider than the letter. */
      .file-play {
        padding: 0;
        border: 0;
        background: none;
        color: var(--_accent);
        font: inherit;
        font-weight: 600;
        cursor: pointer;
      }
      .file-video {
        flex-basis: 100%;
        width: 100%;
        max-height: 20rem;
        margin-top: var(--_space-1);
        border-radius: var(--_radius-sm);
        background: var(--_sunken);
      }
      .no-letters {
        color: var(--_muted);
      }
      /* The foot: «Responder» and where the answer will be. Docked in the launcher: it stays on screen while a long history scrolls under it. */
      .foot {
        display: grid;
        justify-items: center;
        gap: var(--_space-2);
        margin-top: auto;
        text-align: center;
      }
      :host([layout='panel']) .foot {
        position: sticky;
        bottom: 0;
        z-index: 1;
        margin: auto calc(-1 * var(--_space-4)) calc(-1 * var(--_space-4));
        padding: var(--_space-3) var(--_space-4) var(--_space-4);
        background: var(--_ground);
        box-shadow: 0 -1px 0 var(--_line);
      }
      .wide {
        width: 100%;
      }
      .notice {
        font-size: 0.875rem;
        font-weight: 600;
      }
      .notice:empty {
        display: none;
      }
      /* The reply view (ADR-0107 point 5). In the launcher its context line continues the header, which says «Responder». */
      .reply-head {
        display: grid;
        gap: var(--_space-1);
      }
      .reply-head h2 {
        font-size: 1.25rem;
      }
      .reply-head p {
        color: var(--_muted);
        font-size: 0.875rem;
        overflow-wrap: anywhere;
      }
      :host([layout='panel']) .reply-head {
        margin: calc(-1 * var(--_space-4)) calc(-1 * var(--_space-4)) 0;
        padding: 0 var(--_space-4) var(--_space-3);
        background: var(--_header-bg);
      }
      :host([layout='panel']) .reply-head p {
        color: var(--_header-ink);
      }
      .quote {
        display: grid;
        gap: var(--_space-2);
        margin: 0;
        padding: var(--_space-3) var(--_space-4);
      }
      .quote figcaption {
        font-size: 0.8125rem;
        font-weight: 700;
      }
      .quote blockquote {
        margin: 0;
        padding-inline-start: var(--_space-3);
        border-inline-start: 3px solid var(--_line);
        max-height: 12rem;
        overflow-y: auto;
      }
      .reply-card {
        display: grid;
        gap: var(--_space-4);
        padding: var(--_space-4);
      }
      /* ADR-0107 point 13: the box writes at 16 px, so iOS does not zoom into it; it grows with the text (see fit()) up to its max-height, then scrolls. */
      .reply-card textarea {
        font-size: 1rem;
        min-height: 9rem;
        max-height: 20rem;
        resize: none;
        overflow-y: auto;
      }
      .reply-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: var(--_space-2);
        margin-top: auto;
      }
      .reply-actions button {
        flex: 1 1 auto;
      }
      /* The two words of the send button share one cell, so it keeps its width while it sends; only the word that applies is shown and heard. */
      .stable {
        display: grid;
      }
      .stable > span {
        grid-area: 1 / 1;
      }
      .stable > [aria-hidden='true'] {
        visibility: hidden;
      }
      [role='alert']:empty {
        display: none;
      }
      /* ADR-0107 point 16, the chat variant: bubbles, the customer's on the right in the accent and Support's on the left on the surface. */
      /* Positioned, so the hidden headings of the bubbles stay inside the scrolled body instead of overflowing the panel. */
      .history.chat {
        position: relative;
        gap: var(--_space-2);
      }
      .day {
        justify-self: center;
        margin-block: var(--_space-2) var(--_space-1);
        padding: var(--_space-1) var(--_space-3);
        border-radius: 999px;
        background: var(--_card);
        box-shadow: var(--_elevation-flat);
        color: var(--_muted);
        font-size: 0.75rem;
        font-weight: 700;
      }
      .bubble-row {
        display: flex;
        align-items: flex-end;
        gap: var(--_space-2);
        min-width: 0;
      }
      .bubble-row.customer {
        justify-content: flex-end;
      }
      .bubble-stack {
        display: grid;
        justify-items: start;
        gap: var(--_space-1);
        min-width: 0;
        max-width: min(85%, 34rem);
      }
      .bubble-row.customer .bubble-stack {
        justify-items: end;
      }
      /* The product's radius at its default makes the 16 px of the board; the tail corner is 4 px, or square on a square product. */
      .bubble {
        --_bubble-radius: min(16px, var(--_radius-card));
        --_bubble-tail: min(4px, var(--_bubble-radius));
        display: grid;
        gap: var(--_space-2);
        min-width: 0;
        max-width: 100%;
        padding: var(--_space-2) var(--_space-3);
        overflow-wrap: anywhere;
      }
      .bubble.customer {
        border-radius: var(--_bubble-radius) var(--_bubble-radius) var(--_bubble-tail) var(--_bubble-radius);
        background: var(--_accent);
        color: var(--_accent-ink);
      }
      .bubble.support {
        border-radius: var(--_bubble-radius) var(--_bubble-radius) var(--_bubble-radius) var(--_bubble-tail);
        background: var(--_card);
        color: var(--_ink);
        box-shadow: var(--_elevation-flat);
      }
      .bubble .letter-body {
        max-width: none;
      }
      /* On the accent, the files and links take the bubble's ink. */
      .bubble.customer .file-download,
      .bubble.customer .file-size,
      .bubble.customer .file-expired,
      .bubble.customer .inline-file,
      .bubble.customer a {
        color: inherit;
      }
      .bubble-time {
        padding-inline: var(--_space-1);
        color: var(--_muted);
        font-size: 0.75rem;
        font-variant-numeric: tabular-nums;
      }
      /* The composer, always open at the foot; docked in the launcher, as the foot of a case is. */
      .composer {
        display: grid;
        gap: var(--_space-2);
        margin-top: auto;
      }
      :host([layout='panel']) .composer {
        position: sticky;
        bottom: 0;
        z-index: 1;
        margin: auto calc(-1 * var(--_space-4)) calc(-1 * var(--_space-4));
        padding: var(--_space-3) var(--_space-4) var(--_space-4);
        background: var(--_ground);
        box-shadow: 0 -1px 0 var(--_line);
      }
      .composer-row {
        display: flex;
        align-items: flex-end;
        gap: var(--_space-2);
      }
      /* ADR-0107 point 13: 16 px, so iOS does not zoom; one line that grows with the text (see fit()) up to its max-height, then scrolls. */
      .field .composer-row textarea {
        flex: 1;
        min-width: 0;
        min-height: var(--_tap);
        max-height: 10rem;
        padding: var(--_space-2) var(--_space-4);
        border-radius: calc(var(--_tap) / 2);
        font-size: 1rem;
        line-height: 1.5;
        resize: none;
        overflow-y: auto;
      }
      .composer .send {
        flex: none;
        width: var(--_tap);
        min-width: var(--_tap);
        padding: 0;
        border-radius: 50%;
      }
      .composer .send svg {
        width: 1.25rem;
        height: 1.25rem;
      }
    `,
  ];

  static override properties = {
    ticketId: { attribute: 'ticket-id', reflect: true },
    layout: {},
    state: { state: true },
    replying: { state: true },
    draft: { state: true },
    sending: { state: true },
    replyError: { state: true },
    notice: { state: true },
    images: { state: true },
    videos: { state: true },
    failures: { state: true },
  };

  /** The request shown (attribute `ticket-id`). */
  declare ticketId: string | undefined;
  /** `panel` inside the launcher; anything else, or nothing, is a request on the host's page. */
  declare layout: string | undefined;
  declare private state: ThreadState;
  /** The reply view shows in place of the request (ADR-0107 point 5). */
  declare private replying: boolean;
  declare private draft: string;
  declare private sending: boolean;
  declare private replyError: { readonly key: MessageKey; readonly field: boolean } | undefined;
  declare private notice: Notice | undefined;
  /** The object URLs of the inline images already loaded, by file id, all of the request shown. */
  declare private images: ReadonlyMap<string, string>;
  /** The videos the customer asked to play (ADR-0123 §5), by file id: on their way, loaded as an object URL, or failed. */
  declare private videos: ReadonlyMap<string, VideoState>;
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
  /** Where focus goes once the view shows it: the reply box of a reply view just opened, or «Responder» after leaving one (kept until a load shows it). */
  private focusAfterUpdate: 'box' | 'reply-button' | undefined;
  /** The files of the reply being written (ADR-0111 §6), kept with the draft. */
  private readonly files = new AttachmentDraft(this);
  /** «Datos de tu consulta» (ADR-0118 §10): the custom fields the customer may edit. */
  private readonly fields = new TicketFields(this);
  /** A load of the request on its way: a quiet re-read waits for the next tick instead of asking for the same request twice. */
  private reading = false;

  constructor() {
    super();
    this.state = { kind: 'idle' };
    this.draft = '';
    this.sending = false;
    this.replying = false;
    this.images = new Map();
    this.videos = new Map();
    this.failures = new Map();
    new VisiblePoller(this, () => this.refresh(), THREAD_REFRESH_INTERVAL_MS); // Support's replies show up without a reload
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.state.kind === 'ready') this.loadImages(this.state.ticket); // back on the page: the images it let go are loaded again
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.releaseImages();
  }

  /** Lets go of every inline image's and video's object URL; one still on its way is dropped when it arrives. */
  private releaseImages(): void {
    for (const url of this.images.values()) URL.revokeObjectURL(url);
    for (const video of this.videos.values()) if (video.kind === 'ready') URL.revokeObjectURL(video.url);
    this.images = new Map();
    this.videos = new Map();
    this.imagesFor = undefined;
    this.loadingImages = new Set();
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    super.willUpdate(changed);
    if (this.replying && this.chat) this.leaveReply(); // the chat has no reply view: its composer is always open (ADR-0107 point 16)
    if (!changed.has('ticketId')) return;
    this.leaveReply(); // another request (or none): its reply view is not this one's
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
    this.files.clear();
    this.focusAfterUpdate = undefined;
    this.failures = new Map();
    this.releaseImages();
  }

  /** The chat variant (ADR-0107 point 16): bubbles and an open composer in place of the cards and the reply view. */
  private get chat(): boolean {
    return this.variantOf === 'chat';
  }

  private get inPanel(): boolean {
    return this.layout?.trim().toLowerCase() === 'panel';
  }

  /** «Responder»: the reply view, with focus in its box. */
  private openReply(): void {
    const state = this.state;
    if (state.kind !== 'ready' || this.replying || this.chat) return;
    this.replying = true;
    this.focusAfterUpdate = 'box';
    this.emit<{ ticketId: string }>('tasuke:reply-opened', { ticketId: state.ticket.id });
  }

  /** Leaves the reply view for the request, draft kept, with focus on «Responder» (the launcher's Back calls this too). A reply being sent goes on. */
  closeReply(): void {
    if (!this.replying) return;
    this.leaveReply();
    this.focusAfterUpdate = 'reply-button';
  }

  private leaveReply(): void {
    if (!this.replying) return;
    this.replying = false;
    this.replyError = undefined;
    const state = this.state;
    const ticketId = state.kind === 'ready' ? state.ticket.id : this.ticketId?.trim();
    if (ticketId) this.emit<{ ticketId: string }>('tasuke:reply-closed', { ticketId });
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
    this.reading = true;
    try {
      const ticket = await api.getTicket(ticketId);
      if (request !== this.request) return;
      if (this.imagesFor !== ticket.id) {
        this.releaseImages(); // another request: none of its images belong here
        this.failures = new Map();
      }
      this.state = { kind: 'ready', ticket };
      this.loadImages(ticket);
      // A reload keeps what the reply asked for; a follow-up a chat reply opened shows the bubble just sent, whatever the follow-up waits for.
      if (!force) this.revealLast = ticket.statusCategory === 'WAITING_CUSTOMER' || (this.chat && this.pendingFollowUp === ticket.id);
      if (this.pendingFollowUp === ticket.id) this.notice = { kind: 'follow-up', number: ticket.number };
    } catch (error) {
      if (request === this.request) {
        this.state = { kind: 'error', key: errorKeyOf(error) };
        this.focusAfterUpdate = undefined;
      }
    } finally {
      if (request === this.request) {
        this.pendingFollowUp = undefined;
        this.reading = false;
      }
    }
  }

  /**
   * Reads the request shown again without a word, through the same endpoint (the API only ever answers its public messages). The draft, the reply view, the
   * notice and the scroll stay as they are; a failed read leaves the request on screen, and the next tick tries again. A load started meanwhile wins, and so does a send: it ends with its own load, so a copy read before it is dropped.
   */
  private async refresh(): Promise<void> {
    const api = this.api;
    const state = this.state;
    if (api === undefined || state.kind !== 'ready' || this.reading || this.sending) return;
    const request = this.request;
    let ticket: CustomerTicketView;
    try {
      ticket = await api.getTicket(state.ticket.id);
    } catch {
      return;
    }
    if (request !== this.request || this.state.kind !== 'ready' || this.state.ticket.id !== ticket.id) return;
    this.state = { kind: 'ready', ticket };
    this.loadImages(ticket);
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

  /**
   * «Reproducir video» (ADR-0123 §5): the whole clip (10 MB at most) through the API, typed again as the file's video (a download arrives as bytes), played from
   * an object URL; no HTTP Range is needed. One that arrives after the request changed or the element left the page is never turned into an address.
   */
  private async playVideo(ticketId: string, file: Attachment): Promise<void> {
    const api = this.api;
    if (api === undefined || this.videos.get(file.id)?.kind === 'loading' || this.videos.get(file.id)?.kind === 'ready') return;
    this.videos = new Map([...this.videos, [file.id, { kind: 'loading' }]]);
    let next: VideoState;
    try {
      const blob = await api.downloadAttachment(ticketId, file.id);
      if (this.videos.get(file.id)?.kind !== 'loading' || !this.isConnected) return; // released meanwhile
      next = { kind: 'ready', url: URL.createObjectURL(new Blob([blob], { type: file.contentType })) };
    } catch {
      if (this.videos.get(file.id)?.kind !== 'loading') return;
      next = { kind: 'failed' };
    }
    this.videos = new Map([...this.videos, [file.id, next]]);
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
    this.moveFocus(box);
    if (!this.revealLast) return;
    this.revealLast = false;
    // Scrolling, not focus: focus stays where the launcher put it (its back button), so a keyboard or screen reader user is not moved.
    [...this.renderRoot.querySelectorAll<HTMLElement>('.letter, .bubble-row')].at(-1)?.scrollIntoView({ block: 'start' });
  }

  private moveFocus(box: HTMLTextAreaElement | null): void {
    const target = this.focusAfterUpdate;
    if (target === 'box' && box !== null) {
      this.focusAfterUpdate = undefined;
      const view = this.chat ? null : this.renderRoot.querySelector('[part~="reply"]');
      if (this.inPanel) view?.scrollIntoView({ block: 'start' }); // the view starts at its heading, not where the request was scrolled
      box.focus({ preventScroll: this.inPanel && view !== null });
    }
    const button = this.renderRoot.querySelector<HTMLElement>('[part~="reply-button"]');
    if (target === 'reply-button' && button !== null && !this.replying) {
      this.focusAfterUpdate = undefined;
      button.focus();
    }
  }

  private async send(event: Event): Promise<void> {
    event.preventDefault();
    const api = this.api;
    const state = this.state;
    if (api === undefined || state.kind !== 'ready' || this.sending) return;
    const body = this.draft.trim();
    if (this.files.busy) {
      this.replyError = { key: 'attachments.busy', field: false };
      return;
    }
    const attachmentIds = this.chat ? [] : this.files.attachmentIds;
    if (body === '' && attachmentIds.length === 0) {
      this.replyError = { key: 'thread.emptyReply', field: true };
      this.renderRoot.querySelector('textarea')?.focus();
      return;
    }
    this.sending = true;
    this.replyError = undefined;
    this.notice = undefined;
    try {
      const created = await api.reply(state.ticket.id, body, attachmentIds);
      this.draft = '';
      this.files.forget(attachmentIds);
      const followUp = created.ticketId !== state.ticket.id;
      if (this.chat) {
        this.focusAfterUpdate = 'box'; // the composer stays open: the customer may write again
        this.revealLast = true; // and the bubble just sent shows (on a follow-up, once its load ends)
      } else this.closeReply(); // back on the request, with focus on «Responder» and the notice beside it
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
    if (this.api === undefined) return renderState(this, { kind: 'error', textKey: this.configError });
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
    if (this.chat) return this.renderChat(ticket);
    return html`<div class="case-view" ?hidden=${this.replying}>
        ${this.renderCase(ticket)} ${this.fields.render(ticket, this.renderRoot)}
        <section class="history" part="letters" aria-labelledby="history-title">
          <h3 id="history-title" class="section-title">${this.t('thread.letters')}</h3>
          ${ticket.messages.length === 0 ? html`<p class="no-letters">${this.t('thread.noLetters')}</p>` : ticket.messages.map((message) => this.renderLetter(ticket.id, message))}
        </section>
        ${this.renderFoot(ticket)}
      </div>
      ${this.replying ? this.renderReply(ticket) : nothing}`;
  }

  /**
   * ADR-0043 and ADR-0107 point 3: the number and the opening day, the customer's own subject as the title, then the status block: the label of the status
   * category and what it means for the customer. The seal stamps a solved request (brand layer and `seal` on); without it, the label and the line still say it is solved.
   */
  private renderCase(ticket: CustomerTicketView): TemplateResult {
    const solved = ticket.statusCategory === 'SOLVED' && this.sealOn;
    return html`<header class="card raised case" part="header case-card">
      <div class="case-top">
        <div class="case-head">
          <p class="case-meta" part="case-meta">
            ${this.t('thread.case')} <span class="number" part="ticket-number">${ticket.number}</span> ·
            <time datetime=${ticket.createdAt}>${this.t('thread.openedOn', { date: formatShortDay(ticket.createdAt, this.language, new Date()) })}</time>
          </p>
          <h2 id="case-title">${subjectOf(ticket)}</h2>
        </div>
        ${solved ? renderSeal() : nothing}
      </div>
      <div class="case-status" part="case-status" data-category=${ticket.statusCategory}>
        ${renderStatus(this, ticket.statusCategory)}${renderSolvedOn(this, ticket, 'thread.solvedOn')}
        <p part="case-status-text">${this.t(`thread.caseStatus.${caseStatusOf(ticket.statusCategory)}`)}</p>
      </div>
    </header>`;
  }

  /** «Responder» (or «Volver a escribir sobre esto» on a solved or closed request, ADR-0107 point 14), the notice of a reply just sent, and where the answer will be. */
  private renderFoot(ticket: CustomerTicketView): TemplateResult {
    const done = ticket.statusCategory === 'SOLVED' || ticket.statusCategory === 'CLOSED';
    const notice = this.noticeText();
    return html`<div class="foot" part="thread-foot">
      <p class="notice" part="notice" id="thread-notice" role="status">${notice ?? nothing}</p>
      <button type="button" class="action wide" part="reply-button" aria-describedby=${notice === undefined ? nothing : 'thread-notice'} @click=${() => this.openReply()}>
        ${done ? this.t('thread.writeAgain') : this.t('thread.reply')}
      </button>
      <p class="hint">${ticket.statusCategory === 'CLOSED' ? this.t('thread.followUpHint') : this.t('thread.footHint')}</p>
    </div>`;
  }

  /** The words of the notice of a reply just sent, if any. */
  private noticeText(): string | undefined {
    if (this.notice === undefined) return undefined;
    return this.notice.kind === 'follow-up' ? this.t('thread.followUp', { number: this.notice.number }) : this.t('thread.sent');
  }

  /** ADR-0107 point 16: the case card as in `case`, then the messages as bubbles, a pill for each day, and the composer at the foot. */
  private renderChat(ticket: CustomerTicketView): TemplateResult {
    const now = new Date();
    const messages = ticket.messages;
    return html`<div class="case-view">
      ${this.renderCase(ticket)} ${this.fields.render(ticket, this.renderRoot)}
      <section class="history chat" part="letters" aria-labelledby="history-title">
        <h3 id="history-title" class="visually-hidden">${this.t('thread.letters')}</h3>
        ${messages.length === 0
          ? html`<p class="no-letters">${this.t('thread.noLetters')}</p>`
          : messages.map((message, index) => {
              const day = formatDay(message.createdAt, this.language);
              const previous = messages[index - 1];
              const newDay = previous === undefined || formatDay(previous.createdAt, this.language) !== day;
              return html`${newDay
                ? html`<p class="day" part="day"><time datetime=${message.createdAt}>${formatShortDay(message.createdAt, this.language, now)}</time></p>`
                : nothing}${this.renderBubble(ticket.id, message)}`;
            })}
      </section>
      ${this.renderComposer(ticket)}
    </div>`;
  }

  /** One message as a bubble, its author said to assistive technology only (no names shown, ADR-0107 point 10), and its time under it. */
  private renderBubble(ticketId: string, message: CustomerTicketViewMessagesItem): TemplateResult {
    const support = message.author === 'SUPPORT';
    const headingId = `letter-${message.id}`;
    const inline = inlineIdsOf(markdownOf(message));
    const listed = (message.attachments ?? []).filter((file) => !inline.has(file.id));
    const failure = (attachmentId: string): string | undefined => this.failureOf(attachmentId);
    return html`<div class="bubble-row ${support ? 'support' : 'customer'}" part="bubble-row">
      <div class="bubble-stack">
        <article class="bubble ${support ? 'support' : 'customer'}" part="bubble ${support ? 'bubble-support' : 'bubble-customer'}" aria-labelledby=${headingId}>
          <h4 id=${headingId} class="visually-hidden">${support ? this.t('thread.support') : this.t('thread.you')}</h4>
          ${this.renderBody(ticketId, message, 'bubble-body', failure)}${listed.length === 0 ? nothing : this.renderFiles(ticketId, listed, failure)}
        </article>
        <time class="bubble-time" part="bubble-time" datetime=${message.createdAt}>${formatTime(message.createdAt, this.language)}</time>
      </div>
    </div>`;
  }

  /**
   * ADR-0107 point 16: the reply of the chat, always open at the foot. The notice of a reply just sent, a labelled box of 16 px and one button named «Enviar
   * respuesta» («Enviando…» while it sends). The customer attaches no files. On a closed request the hint says the reply opens a follow-up (ADR-0035 §2).
   */
  private renderComposer(ticket: CustomerTicketView): TemplateResult {
    const fieldError = this.replyError?.field === true ? this.replyError.key : undefined;
    const formError = this.replyError?.field === false ? this.replyError.key : undefined;
    const notice = this.noticeText();
    return html`<form class="composer" part="composer" novalidate aria-label=${this.t('thread.reply')} @submit=${(event: Event) => void this.send(event)}>
      <p class="notice" part="notice" id="thread-notice" role="status">${notice ?? nothing}</p>
      <div class="field">
        <label for="reply" class="visually-hidden">${this.t('thread.replyLabel')}</label>
        <div class="composer-row">
          <textarea
            id="reply"
            part="composer-input"
            rows="1"
            maxlength=${MAX_REPLY}
            placeholder=${this.t('thread.composerPlaceholder')}
            aria-describedby="reply-hint reply-error"
            aria-invalid=${fieldError === undefined ? 'false' : 'true'}
            .value=${live(this.draft)}
            @input=${(event: Event) => {
              this.draft = (event.target as HTMLTextAreaElement).value;
              fit(event.target as HTMLTextAreaElement);
            }}
          ></textarea>
          <button type="submit" class="action send" part="send" aria-label=${this.sending ? this.t('thread.sending') : this.t('thread.send')} aria-disabled=${this.sending ? 'true' : 'false'}>
            ${sendIcon('')}
          </button>
        </div>
        <p class="hint" id="reply-hint">${ticket.statusCategory === 'CLOSED' ? this.t('thread.followUpHint') : this.t('thread.replyHint')}</p>
        <p class="field-error" id="reply-error">${fieldError === undefined ? nothing : this.t(fieldError)}</p>
      </div>
      <p class="field-error" role="alert">${formError === undefined ? nothing : this.t(formError)}</p>
    </form>`;
  }

  /** A message's words: as text, or drawn from the markdown subset for an agent's MARKDOWN reply. */
  private renderBody(ticketId: string, message: CustomerTicketViewMessagesItem, part: string, failure: (attachmentId: string) => string | undefined): TemplateResult {
    const document = markdownOf(message);
    if (document === undefined) return html`<p class="letter-body" part=${part}>${message.body}</p>`;
    return html`<div class="letter-body markdown" part=${part}>${renderMarkdown(document, {
      imageSource: (attachmentId) => this.images.get(attachmentId),
      canDownload: (attachmentId) => downloadable(message, attachmentId) !== undefined,
      download: (attachmentId) => {
        const file = downloadable(message, attachmentId);
        if (file !== undefined) void this.download(ticketId, file);
      },
      failure,
      imageLabel: (alt) => this.t('thread.image', { alt }),
    })}</div>`;
  }

  private failureOf(attachmentId: string): string | undefined {
    const key = this.failures.get(attachmentId);
    return key === undefined ? undefined : this.t(key);
  }

  private renderLetter(ticketId: string, message: CustomerTicketViewMessagesItem): TemplateResult {
    const support = message.author === 'SUPPORT';
    const headingId = `letter-${message.id}`;
    const inline = inlineIdsOf(markdownOf(message));
    const listed = (message.attachments ?? []).filter((file) => !inline.has(file.id));
    const failure = (attachmentId: string): string | undefined => this.failureOf(attachmentId);
    return html`<article class="card letter ${support ? 'raised support' : 'customer'}" part="letter ${support ? 'letter-support' : 'letter-customer'}" aria-labelledby=${headingId}>
      <div class="letter-head">
        <h4 id=${headingId}>${support ? this.t('thread.support') : this.t('thread.you')}</h4>
        <time datetime=${message.createdAt}>${formatDayTime(message.createdAt, this.language)}</time>
      </div>
      ${this.renderBody(ticketId, message, 'letter-body', failure)}${listed.length === 0 ? nothing : this.renderFiles(ticketId, listed, failure)}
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
          ${PLAYABLE_TYPES.has(file.contentType) ? this.renderVideo(ticketId, available) : nothing}
        </li>`;
      })}
    </ul>`;
  }

  /** A video of a letter (ADR-0123 §5): «Reproducir video» until it is asked for, then its player; a failure keeps the download next to it. */
  private renderVideo(ticketId: string, file: Attachment & { readonly filename: string }): TemplateResult {
    const video = this.videos.get(file.id);
    if (video?.kind === 'ready') return html`<video class="file-video" part="file-video" controls preload="metadata" src=${video.url} aria-label=${file.filename}></video>`;
    return html`<button
        type="button"
        class="file-play"
        part="file-play"
        aria-label=${this.t('attachments.playName', { name: file.filename })}
        aria-busy=${video?.kind === 'loading' ? 'true' : nothing}
        @click=${() => void this.playVideo(ticketId, file)}
      >${this.t('attachments.play')}</button
      >${video?.kind === 'failed' ? html`<span class="field-error file-video-error" part="file-video-error" role="status">${this.t('attachments.videoFailed')}</span>` : nothing}`;
  }

  /**
   * ADR-0107 point 5: the reply view. Its heading and the request it answers; Support's last message quoted as context; a labelled box; «Cancelar» and «Enviar
   * respuesta». On a closed request the hint says the reply opens a follow-up (ADR-0035 §2).
   */
  private renderReply(ticket: CustomerTicketView): TemplateResult {
    const fieldError = this.replyError?.field === true ? this.replyError.key : undefined;
    const formError = this.replyError?.field === false ? this.replyError.key : undefined;
    const asked = ticket.messages.findLast((message) => message.author === 'SUPPORT');
    const subject = ticket.subject.trim();
    return html`<form class="reply-view" part="reply" novalidate aria-labelledby="reply-title" @submit=${(event: Event) => void this.send(event)}>
      <header class="reply-head" part="reply-head">
        <h2 id="reply-title" class=${this.inPanel ? 'visually-hidden' : ''}>${this.t('thread.reply')}</h2>
        <p part="reply-context">${subject === '' ? ticket.number : `${ticket.number} · ${subject}`}</p>
      </header>
      ${asked === undefined
        ? nothing
        : html`<figure class="card quote" part="reply-quote">
            <figcaption part="reply-quote-head">${this.t('thread.supportAsked')} · <time datetime=${asked.createdAt}>${formatDayTime(asked.createdAt, this.language)}</time></figcaption>
            <blockquote>${this.renderBody(ticket.id, asked, 'reply-quote-body', (attachmentId) => this.failureOf(attachmentId))}</blockquote>
          </figure>`}
      <div class="card reply-card">
        <div class="field">
          <label for="reply">${this.t('thread.replyLabel')}</label>
          <textarea
            id="reply"
            part="reply-input"
            rows="6"
            maxlength=${MAX_REPLY}
            aria-describedby="reply-hint reply-error"
            aria-invalid=${fieldError === undefined ? 'false' : 'true'}
            .value=${live(this.draft)}
            @input=${(event: Event) => {
              this.draft = (event.target as HTMLTextAreaElement).value;
              fit(event.target as HTMLTextAreaElement);
            }}
          ></textarea>
          <p class="hint" id="reply-hint">${ticket.statusCategory === 'CLOSED' ? this.t('thread.followUpHint') : this.t('thread.replyHint')}</p>
          <p class="field-error" id="reply-error">${fieldError === undefined ? nothing : this.t(fieldError)}</p>
        </div>
        ${renderAttachmentPicker(this, this.files, 'reply', { locked: this.sending })}
      </div>
      <p class="field-error" role="alert">${formError === undefined ? nothing : this.t(formError)}</p>
      <div class="reply-actions" part="reply-actions">
        <button type="button" class="secondary" part="cancel" @click=${() => this.closeReply()}>${this.t('thread.cancel')}</button>
        <button type="submit" class="action" part="send" aria-disabled=${this.sending || this.files.busy ? 'true' : 'false'}>
          <span class="stable"><span aria-hidden=${this.sending ? 'true' : nothing}>${this.t('thread.send')}</span><span aria-hidden=${this.sending ? nothing : 'true'}>${this.t('thread.sending')}</span></span>
        </button>
      </div>
    </form>`;
  }
}

type VideoState = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly url: string } | { readonly kind: 'failed' };

/** The files a letter plays (ADR-0123 §5). */
const PLAYABLE_TYPES: ReadonlySet<string> = new Set(['video/webm', 'video/mp4']);

/** The customer's own subject names the request; an empty one leaves the number (ADR-0043). */
const subjectOf = (ticket: CustomerTicketView): string => (ticket.subject.trim() === '' ? ticket.number : ticket.subject);

type CaseStatus = keyof (typeof es)['thread']['caseStatus'];
/** The line of the status block; a category this version does not know reads as in progress (clients tolerate new enum values). */
const caseStatusOf = (category: string): CaseStatus => (Object.hasOwn(es.thread.caseStatus, category) ? (category as CaseStatus) : 'OPEN');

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
