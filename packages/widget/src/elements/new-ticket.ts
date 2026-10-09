import { TasukeApiError } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { errorKeyOf } from '../api/error-copy.js';
import type { MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';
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

/** The field a validation problem points to, by its JSON Pointer in URI-fragment form (`#/subject`, as the API writes it). The problem never repeats the value, and neither does the widget. */
const FIELD_OF_POINTER: Readonly<Record<string, Field>> = { '#/subject': 'subject', '#/body': 'message' };
const FIELD_ERROR: Readonly<Record<Field, MessageKey>> = { subject: 'newTicket.invalidSubject', message: 'newTicket.invalidMessage' };

/**
 * «Nueva consulta»: an optional one-line subject and the message. On success it emits `tasuke:ticket-created`
 * ({ ticketId, number }) and clears the form; a refusal keeps everything the customer wrote.
 *
 * Parts: `form`, `subject`, `message`, `submit`, `status`. The topic selector arrives with the customer topics of ADR-0042 (W6).
 */
export class TasukeNewTicket extends TasukeElement {
  static override styles = [
    theme,
    css`
      form {
        display: grid;
        gap: var(--_space-4);
        padding: var(--_space-4);
      }
      h2 {
        font-size: 1.25rem;
      }
      .foot {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--_space-3);
        flex-wrap: wrap;
      }
      /* The action stays at the end of its line, also when the hint wraps above it in a narrow panel. */
      .foot .action {
        margin-inline-start: auto;
      }
      [role='status'] {
        font-weight: 600;
      }
      [role='status']:empty,
      [role='alert']:empty {
        display: none;
      }
    `,
  ];

  static override properties = {
    subject: { state: true },
    message: { state: true },
    sending: { state: true },
    invalid: { state: true },
    formError: { state: true },
    created: { state: true },
  };

  declare private subject: string;
  declare private message: string;
  declare private sending: boolean;
  declare private invalid: Partial<Record<Field, MessageKey>>;
  declare private formError: MessageKey | undefined;
  declare private created: string | undefined;

  constructor() {
    super();
    this.subject = '';
    this.message = '';
    this.sending = false;
    this.invalid = {};
  }

  /** Moves focus to the first field, for a host or the launcher that just showed the form. */
  override focus(options?: FocusOptions): void {
    this.renderRoot.querySelector<HTMLElement>('#subject')?.focus(options);
  }

  private async submit(event: Event): Promise<void> {
    event.preventDefault();
    const api = this.api;
    if (api === undefined || this.sending) return;
    const subject = this.subject.trim();
    const body = this.message.trim();
    this.created = undefined;
    this.formError = undefined;
    if (body === '') {
      this.invalid = { message: 'newTicket.emptyMessage' };
      await this.updateComplete;
      this.renderRoot.querySelector<HTMLElement>('#message')?.focus();
      return;
    }
    this.invalid = {};
    this.sending = true;
    try {
      const opened = await api.openTicket({ body, ...(subject === '' ? {} : { subject }) });
      this.subject = '';
      this.message = '';
      this.created = opened.number;
      this.emit<TicketCreatedDetail>('tasuke:ticket-created', { ticketId: opened.id, number: opened.number });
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
    return html`<form part="form" novalidate aria-labelledby="title" @submit=${(event: Event) => void this.submit(event)}>
      <h2 id="title">${this.t('newTicket.title')}</h2>
      ${this.renderTopic()}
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
      <div class="foot">
        <p class="hint">${this.t('newTicket.hint')}</p>
        <button type="submit" class="action" part="submit" aria-disabled=${this.sending || this.api === undefined ? 'true' : 'false'}>
          ${this.sending ? this.t('newTicket.submitting') : this.t('newTicket.submit')}
        </button>
      </div>
      <p part="status" role="status">${this.created === undefined ? nothing : this.t('newTicket.created', { number: this.created })}</p>
      <p class="field-error" role="alert">${this.api === undefined ? this.t('errors.CONFIG') : this.formError === undefined ? nothing : this.t(this.formError)}</p>
    </form>`;
  }

  /** The customer topic selector (cascading selects) comes with the customer topics endpoint of ADR-0042 (W6); nothing until then. */
  private renderTopic(): typeof nothing {
    return nothing;
  }
}

customElements.define('tasuke-new-ticket', TasukeNewTicket);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-new-ticket': TasukeNewTicket;
  }
}
