import { TasukeApiError } from '@tasuke/sdk';
import type { CustomerTopic } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { errorKeyOf } from '../api/error-copy.js';
import type { MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';
import { AttachmentDraft, attachmentStyles, renderAttachmentPicker } from './attachment-draft.js';
import { check } from './icons.js';
import type { TicketSelectedDetail } from './my-tickets.js';
import { TasukeElement } from './tasuke-element.js';

/** Detail of `tasuke:ticket-created`: ids only, never what the customer wrote. */
export interface TicketCreatedDetail {
  readonly ticketId: string;
  readonly number: string;
}

type Field = 'subject' | 'message';

/** Limits of the API (ADR-0039 for the subject; the message body of OpenTicketRequest). */
const MAX_SUBJECT = 200;
const MAX_MESSAGE = 20_000;
/** How much of the message the confirmation repeats, in characters (code points). */
const EXCERPT = 160;

/** What the confirmation shows of a request just sent (ADR-0107 point 9): kept only in this view, never sent anywhere. */
interface SentRequest {
  readonly ticketId: string;
  readonly number: string;
  readonly topic: string | undefined;
  readonly subject: string | undefined;
  readonly excerpt: string;
}

const excerptOf = (body: string): string => {
  const characters = [...body];
  return characters.length <= EXCERPT ? body : `${characters.slice(0, EXCERPT).join('').trimEnd()}…`;
};

/** The field a validation problem points to, by its JSON Pointer in URI-fragment form (`#/subject`, as the API writes it). The problem never repeats the value, and neither does the widget. */
const FIELD_OF_POINTER: Readonly<Record<string, Field>> = { '#/subject': 'subject', '#/body': 'message' };
const FIELD_ERROR: Readonly<Record<Field, MessageKey>> = { subject: 'newTicket.invalidSubject', message: 'newTicket.invalidMessage' };

/**
 * «Nueva consulta»: an optional topic of the product (ADR-0042: a cascade of up to three levels, any node may be chosen), an optional one-line subject and the message,
 * as two cards with the submit at the foot (ADR-0107). On success it emits `tasuke:ticket-created` ({ ticketId, number }) and shows a confirmation in place of the
 * form (ADR-0107 point 9): the number, what was sent, «Ver la consulta» (emits `tasuke:ticket-selected` ({ ticketId })) and «Volver al inicio» (emits
 * `tasuke:home-requested` ({}) and offers an empty form again). A refusal keeps everything the customer wrote.
 *
 * `layout="panel"` is the launcher's: its header names the view, so the form's heading is for assistive technology only, and the submit stays docked at the foot of
 * the panel. Files (ADR-0111 §6) are chosen under the message, uploaded one by one with their progress, and sent with the request; «Enviar consulta» waits while
 * one uploads or a refused one is still listed, and the request still needs its text. Parts: `form`, `topic-card`, `topic`, `topic-1`, `topic-2`, `topic-3`,
 * `topic-path`, `message-card`, `subject`, `message`, the parts of the picker (`attachments`, `attach`, `attachment`... see `renderAttachmentPicker`), `foot`,
 * `submit`, `sent`, `sent-check`, `sent-text`, `sent-summary`, `sent-actions`, `view-ticket`, `home`.
 */
export class TasukeNewTicket extends TasukeElement {
  static override styles = [
    theme,
    attachmentStyles,
    css`
      /* In the launcher the view fills the panel's body, so the foot sits at its bottom even when the form is short. */
      :host([layout='panel']) {
        min-height: 100%;
        display: flex;
        flex-direction: column;
      }
      form,
      .sent-view {
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: var(--_space-4);
        padding: var(--_space-4);
      }
      h2 {
        font-size: 1.25rem;
      }
      h2[tabindex='-1']:focus {
        outline: none;
      }
      .card {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--_space-4);
        padding: var(--_space-4);
      }
      /* ADR-0107 point 13: fields write at 16 px or more, so iOS does not zoom into them. */
      .field input,
      .field textarea,
      .topic select {
        font-size: 1rem;
      }
      .foot {
        display: grid;
        justify-items: center;
        gap: var(--_space-2);
        margin-top: auto;
        text-align: center;
      }
      .wide {
        width: 100%;
      }
      /* Docked: the submit stays on screen at the foot of the panel while a long form scrolls under it. */
      :host([layout='panel']) .foot {
        position: sticky;
        bottom: 0;
        z-index: 1;
        margin: auto calc(-1 * var(--_space-4)) calc(-1 * var(--_space-4));
        padding: var(--_space-3) var(--_space-4) var(--_space-4);
        background: var(--_ground);
        box-shadow: 0 -1px 0 var(--_line);
      }
      [role='alert']:empty {
        display: none;
      }
      .topic select {
        width: 100%;
        min-height: var(--_tap);
        padding: var(--_space-2) var(--_space-3);
        border: 1px solid var(--_edge);
        border-radius: var(--_radius-control);
        background: var(--_surface);
        color: var(--_ink);
        font-family: inherit;
      }
      .topic-level.nested {
        position: relative;
        margin-inline-start: var(--_space-5);
      }
      /* The elbow that hangs a subtopic from its parent, as in the approved sketch. */
      .topic-level.nested::before {
        content: '';
        position: absolute;
        inset-inline-start: calc(-1 * var(--_space-3));
        top: calc(-1 * var(--_space-1));
        width: var(--_space-2);
        height: calc(50% + var(--_space-1));
        border-inline-start: 2px solid var(--_edge);
        border-bottom: 2px solid var(--_edge);
      }
      .topic-path {
        font-size: 0.8125rem;
        font-weight: 600;
        color: var(--_muted);
        overflow-wrap: anywhere;
      }
      /* The confirmation: a raised card with a check in the accent's tint, what was sent, then the way on. */
      .sent {
        justify-items: start;
        gap: var(--_space-2);
      }
      .check {
        display: grid;
        place-items: center;
        width: 2.75rem;
        height: 2.75rem;
        margin-bottom: var(--_space-1);
        border-radius: 50%;
        background: var(--_status-tint);
        color: var(--_accent);
      }
      .check svg {
        width: 1.5rem;
        height: 1.5rem;
      }
      .sent-text {
        color: var(--_muted);
      }
      .summary {
        gap: var(--_space-3);
      }
      .summary h3 {
        font-size: 0.875rem;
      }
      dl {
        display: grid;
        gap: var(--_space-3);
        margin: 0;
      }
      dt {
        color: var(--_muted);
        font-size: 0.8125rem;
        font-weight: 700;
      }
      dd {
        margin: 0;
        overflow-wrap: anywhere;
      }
      .actions {
        display: grid;
        gap: var(--_space-2);
        margin-top: auto;
      }
    `,
  ];

  static override properties = {
    topics: { state: true },
    topicPath: { state: true },
    subject: { state: true },
    message: { state: true },
    sending: { state: true },
    invalid: { state: true },
    formError: { state: true },
    sent: { state: true },
    layout: {},
  };

  /** `panel` inside the launcher; anything else, or nothing, is a form on the host's page. */
  declare layout: string | undefined;

  /** The active topics of the product, as the API answers them (by level and name). Empty: no topic field. */
  declare private topics: readonly CustomerTopic[];
  /** The chosen topic at each level, root first; the request is filed under the last one. */
  declare private topicPath: readonly string[];
  declare private subject: string;
  declare private message: string;
  declare private sending: boolean;
  declare private invalid: Partial<Record<Field, MessageKey>>;
  declare private formError: MessageKey | undefined;
  /** The request just sent, while its confirmation shows. */
  declare private sent: SentRequest | undefined;
  /** The files of the request being written (ADR-0111 §6). */
  private readonly files = new AttachmentDraft(this);

  constructor() {
    super();
    this.topics = [];
    this.topicPath = [];
    this.subject = '';
    this.message = '';
    this.sending = false;
    this.invalid = {};
  }

  /** The topics are optional: a product without them, or one whose topics cannot be read now, shows no topic field and the request goes without one. */
  protected override configured(): void {
    const api = this.api;
    this.topics = [];
    this.topicPath = [];
    if (api === undefined) return;
    api.listTopics().then(
      (list) => {
        if (this.api === api) this.topics = list.items;
      },
      () => undefined,
    );
  }

  private chooseTopic(level: number, topicId: string): void {
    this.topicPath = [...this.topicPath.slice(0, level - 1), ...(topicId === '' ? [] : [topicId])];
  }

  /** Moves focus to the first field (to the heading of the confirmation while it shows), for a host or the launcher that just showed the view. */
  override focus(options?: FocusOptions): void {
    const target = this.sent !== undefined ? '#sent-title' : this.topics.length > 0 ? '#topic-1' : '#subject';
    this.renderRoot.querySelector<HTMLElement>(target)?.focus(options);
  }

  private get inPanel(): boolean {
    return this.layout?.trim().toLowerCase() === 'panel';
  }

  private nameOf(id: string): string {
    return this.topics.find((topic) => topic.id === id)?.name ?? '';
  }

  private viewTicket(sent: SentRequest): void {
    this.emit<TicketSelectedDetail>('tasuke:ticket-selected', { ticketId: sent.ticketId });
  }

  /**
   * «Volver al inicio»: the launcher goes to its home and moves focus itself (to its header title), so the form takes none; a form on a host's page is offered
   * empty again, with focus on its first field.
   */
  private async goHome(): Promise<void> {
    this.sent = undefined;
    this.emit('tasuke:home-requested', {});
    if (this.inPanel) return;
    await this.updateComplete;
    this.focus();
  }

  private async submit(event: Event): Promise<void> {
    event.preventDefault();
    const api = this.api;
    if (api === undefined || this.sending) return;
    const subject = this.subject.trim();
    const body = this.message.trim();
    this.formError = undefined;
    if (this.files.busy) {
      this.formError = 'attachments.busy';
      return;
    }
    if (body === '') {
      this.invalid = { message: 'newTicket.emptyMessage' };
      await this.updateComplete;
      this.renderRoot.querySelector<HTMLElement>('#message')?.focus();
      return;
    }
    this.invalid = {};
    this.sending = true;
    try {
      const topicId = this.topicPath.at(-1);
      const attachmentIds = this.files.attachmentIds;
      const opened = await api.openTicket({ body, ...(subject === '' ? {} : { subject }), ...(topicId === undefined ? {} : { topicId }), ...(attachmentIds.length === 0 ? {} : { attachmentIds }) });
      const topic = this.topicPath.length === 0 ? undefined : this.topicPath.map((id) => this.nameOf(id)).join(' › ');
      this.sent = { ticketId: opened.id, number: opened.number, topic, subject: subject === '' ? undefined : subject, excerpt: excerptOf(body) };
      this.topicPath = [];
      this.subject = '';
      this.message = '';
      this.files.forget(attachmentIds);
      this.emit<TicketCreatedDetail>('tasuke:ticket-created', { ticketId: opened.id, number: opened.number });
      await this.updateComplete;
      this.renderRoot.querySelector<HTMLElement>('#sent-title')?.focus();
    } catch (error) {
      const fields = error instanceof TasukeApiError ? error.errors.map((problem) => FIELD_OF_POINTER[problem.pointer]).filter((field) => field !== undefined) : [];
      if (fields.length > 0) {
        this.invalid = Object.fromEntries(fields.map((field) => [field, FIELD_ERROR[field]]));
        await this.updateComplete;
        this.renderRoot.querySelector<HTMLElement>(`#${fields[0] ?? 'message'}`)?.focus();
      } else {
        this.formError = errorKeyOf(error);
      }
    } finally {
      this.sending = false;
    }
  }

  override render(): TemplateResult {
    if (this.sent !== undefined) return this.renderSent(this.sent);
    return html`<form part="form" novalidate aria-labelledby="title" @submit=${(event: Event) => void this.submit(event)}>
      <h2 id="title" class=${this.inPanel ? 'visually-hidden' : ''}>${this.t('newTicket.title')}</h2>
      ${this.renderTopic()}
      <section class="card" part="message-card">
        <div class="field">
          <label for="subject">${this.t('newTicket.subject')} <span class="optional">${this.t('newTicket.optional')}</span></label>
          <input
            id="subject"
            part="subject"
            type="text"
            autocomplete="off"
            maxlength=${MAX_SUBJECT}
            aria-describedby="subject-hint subject-error"
            aria-invalid=${this.invalid.subject === undefined ? 'false' : 'true'}
            .value=${live(this.subject)}
            @input=${(event: Event) => (this.subject = (event.target as HTMLInputElement).value)}
          />
          <p class="hint" id="subject-hint">${this.t('newTicket.subjectHint')}</p>
          <p class="field-error" id="subject-error">${this.invalid.subject === undefined ? nothing : this.t(this.invalid.subject)}</p>
        </div>
        <div class="field">
          <label for="message">${this.t('newTicket.message')}</label>
          <textarea
            id="message"
            part="message"
            rows="5"
            required
            maxlength=${MAX_MESSAGE}
            aria-describedby="message-hint message-error"
            aria-invalid=${this.invalid.message === undefined ? 'false' : 'true'}
            .value=${live(this.message)}
            @input=${(event: Event) => (this.message = (event.target as HTMLTextAreaElement).value)}
          ></textarea>
          <p class="hint" id="message-hint">${this.t('newTicket.messageHint')}</p>
          <p class="field-error" id="message-error">${this.invalid.message === undefined ? nothing : this.t(this.invalid.message)}</p>
        </div>
        ${renderAttachmentPicker(this, this.files, 'new-ticket', { locked: this.sending })}
      </section>
      <p class="field-error" role="alert">${this.api === undefined ? this.t('errors.CONFIG') : this.formError === undefined ? nothing : this.t(this.formError)}</p>
      <div class="foot" part="foot">
        <button type="submit" class="action wide" part="submit" aria-disabled=${this.sending || this.api === undefined || this.files.busy ? 'true' : 'false'}>
          ${this.sending ? this.t('newTicket.submitting') : this.t('newTicket.submit')}
        </button>
        <p class="hint">${this.t('newTicket.hint')}</p>
      </div>
    </form>`;
  }

  /** ADR-0107 point 9: the confirmation, announced as a status, with focus on its heading; what was sent, as the customer wrote it. */
  private renderSent(sent: SentRequest): TemplateResult {
    const rows: ReadonlyArray<readonly [MessageKey, string | undefined]> = [
      ['newTicket.topic', sent.topic],
      ['newTicket.subject', sent.subject],
      ['newTicket.message', sent.excerpt],
    ];
    return html`<div class="sent-view">
      <section class="card raised sent" part="sent" role="status" aria-labelledby="sent-title">
        <span class="check" part="sent-check" aria-hidden="true">${check('')}</span>
        <h2 id="sent-title" tabindex="-1">${this.t('newTicket.sent.title', { number: sent.number })}</h2>
        <p class="sent-text" part="sent-text">${this.t('newTicket.sent.text')}</p>
      </section>
      <section class="card summary" part="sent-summary" aria-labelledby="summary-title">
        <h3 id="summary-title">${this.t('newTicket.sent.summary')}</h3>
        <dl>
          ${rows.map(([key, value]) => (value === undefined ? nothing : html`<div><dt>${this.t(key)}</dt><dd>${value}</dd></div>`))}
        </dl>
      </section>
      <div class="actions" part="sent-actions">
        <button type="button" class="action wide" part="view-ticket" @click=${() => this.viewTicket(sent)}>${this.t('newTicket.sent.view')}</button>
        <button type="button" class="secondary wide" part="home" @click=${() => void this.goHome()}>${this.t('newTicket.sent.home')}</button>
      </div>
    </div>`;
  }

  /**
   * The topic as a cascade (ADR-0042): the roots first, then, under a chosen topic that has children, one more select whose first option keeps the parent («Solo X»). Up to
   * three levels; nothing is required. The path of the chosen topic is spelled out under the selects.
   */
  private renderTopic(): TemplateResult | typeof nothing {
    if (this.topics.length === 0) return nothing;
    const childrenOf = (parentTopicId: string | null) => this.topics.filter((topic) => topic.parentTopicId === parentTopicId);
    const nameOf = (id: string) => this.nameOf(id);
    const levels: Array<{ readonly parent: string | null; readonly options: readonly CustomerTopic[] }> = [{ parent: null, options: childrenOf(null) }];
    for (const chosen of this.topicPath) {
      const options = childrenOf(chosen);
      if (options.length > 0 && levels.length < 3) levels.push({ parent: chosen, options });
    }
    return html`<section class="card" part="topic-card"><div class="field topic" part="topic">
      ${levels.map((level, index) => {
        const id = `topic-${index + 1}`;
        const chosen = this.topicPath[index] ?? '';
        const label = level.parent === null ? html`${this.t('newTicket.topic')} <span class="optional">${this.t('newTicket.optional')}</span>` : this.t('newTicket.subtopic', { name: nameOf(level.parent) });
        return html`<div class="topic-level ${index > 0 ? 'nested' : ''}">
          <label for=${id} class=${index > 0 ? 'visually-hidden' : ''}>${label}</label>
          <select id=${id} part=${id} aria-describedby="topic-hint" .value=${live(chosen)} @change=${(event: Event) => this.chooseTopic(index + 1, (event.target as HTMLSelectElement).value)}>
            <option value="" ?selected=${chosen === ''}>${level.parent === null ? this.t('newTicket.noTopic') : this.t('newTicket.onlyTopic', { name: nameOf(level.parent) })}</option>
            ${level.options.map((topic) => html`<option value=${topic.id} ?selected=${chosen === topic.id}>${topic.name}</option>`)}
          </select>
        </div>`;
      })}
      <p class="hint" id="topic-hint">${this.t('newTicket.topicHint')}</p>
      ${this.topicPath.length === 0 ? nothing : html`<p class="topic-path" part="topic-path">${this.topicPath.map(nameOf).join(' › ')}</p>`}
    </div></section>`;
  }
}

customElements.define('tasuke-new-ticket', TasukeNewTicket);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-new-ticket': TasukeNewTicket;
  }
}
