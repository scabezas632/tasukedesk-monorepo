import { checkCustomFieldValue, customFieldErrorsOf, formTopicsOf, resolveCustomFieldForm, TasukeApiError } from '@tasuke/sdk';
import type { CustomerAlias, CustomerForm, CustomerFormField, CustomerTopic, OfferedArticle } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { errorKeyOf } from '../api/error-copy.js';
import { BulletinFeed } from './bulletin-feed.js';
import { bulletinStyles, renderFormBulletins, renderNews } from './bulletin-view.js';
import type { WidgetApi } from '../api/widget-api.js';
import { currentSystemContext } from '../context/system-context.js';
import type { MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';
import { ArticleReader } from './article-reader.js';
import type { ArticleReadDetail } from './article-reader.js';
import { ArticleSuggestions } from './article-suggestions.js';
import { articlesFoundText, articleStyles, renderArticle, renderArticles, renderOtherArticles } from './article-view.js';
import { AttachmentDraft, attachmentStyles, renderAttachmentPicker } from './attachment-draft.js';
import { customFieldStyles, problemKeyOf, renderCustomField, valueOf } from './custom-field-control.js';
import { isFileField, maxFilesOf } from './file-field.js';
import type { FieldInput } from './custom-field-control.js';
import { contextOf, hostValuesAttribute, hostValuesOf, suggestedInputOf } from './host-values.js';
import type { HostValues } from './host-values.js';
import { check } from './icons.js';
import { markdownStyles } from './message-body.js';
import type { TicketSelectedDetail } from './my-tickets.js';
import { TasukeElement } from './tasuke-element.js';

/** Detail of `tasuke:ticket-created`: ids only, never what the customer wrote. */
export interface TicketCreatedDetail {
  readonly ticketId: string;
  readonly number: string;
}

type Field = 'subject' | 'message' | 'alias';

/**
 * What the form knows of what the request can be about: the product's topics, or a group's aliases. `none`: there are none, so there is no topic card;
 * `failed`: they could not be read (a product's form then goes without the optional topic; a group's says so and offers a retry, ADR-0116 §9).
 */
type Catalog = { readonly kind: 'loading' } | { readonly kind: 'ready' } | { readonly kind: 'none' } | { readonly kind: 'failed'; readonly reason: MessageKey };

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

/** A custom field the form shows for the chosen topic and values, with its rule (ADR-0118 §4-§5). */
interface ShownField {
  readonly field: CustomerFormField;
  readonly required: boolean;
}

const excerptOf = (body: string): string => {
  const characters = [...body];
  return characters.length <= EXCERPT ? body : `${characters.slice(0, EXCERPT).join('').trimEnd()}…`;
};

/** The field a validation problem points to, by its JSON Pointer in URI-fragment form (`#/subject`, as the API writes it). The problem never repeats the value, and neither does the widget. */
const FIELD_OF_POINTER: Readonly<Record<string, Field>> = { '#/subject': 'subject', '#/body': 'message', '#/aliasId': 'alias' };
const FIELD_ERROR: Readonly<Record<Field, MessageKey>> = { subject: 'newTicket.invalidSubject', message: 'newTicket.invalidMessage', alias: 'newTicket.emptyAlias' };

/**
 * «Nueva consulta»: an optional topic of the product (ADR-0042: a cascade of up to three levels, any node may be chosen), an optional one-line subject and the message,
 * as two cards with the submit at the foot (ADR-0107). On success it emits `tasuke:ticket-created` ({ ticketId, number }) and shows a confirmation in place of the
 * form (ADR-0107 point 9): the number, what was sent, «Ver la consulta» (emits `tasuke:ticket-selected` ({ ticketId })) and «Volver al inicio» (emits
 * `tasuke:home-requested` ({}) and offers an empty form again). A refusal keeps everything the customer wrote.
 *
 * A product group's widget (`group-key`, ADR-0116 §6 and §7) asks first for an alias, required, in the administrator's order, then for the topics under the alias's
 * level-1 topic (levels 2 and 3), and opens the request with the alias (parts `alias`, then `topic-1` and `topic-2` under it).
 *
 * The product's custom fields (ADR-0118 §4-§5, §10) follow the topic, before the subject, in the catalog's order: the form (`GET /v1/me/form`; for a group, the
 * form of the chosen alias's product) is resolved again on every topic and value change, as the API resolves it, so a field shows, hides or becomes required as
 * the customer goes. Each has its visible label, its help, the mark «(obligatorio)» or «(opcional)», and its error tied to it; a CHECKBOX asks «Sí» or «No», so
 * not answering stays possible. Only the values of the fields shown are sent; a form that cannot be read shows no fields, and the API's refusals are still put
 * beside the fields they name. Parts: `custom-fields`, `custom-field`, `custom-field-<key>` and `custom-field-input`.
 * The host may preselect fields (`field-values` or `setFieldValues`, §7) and give the product's context (`context` or `setContext`, §8): JSON objects by key.
 *
 * A product that turned it on offers its articles before the request goes (ADR-0170 §4): as soon as there is a topic, and ordered again with what the customer
 * writes. They wait in one closed row over «Enviar consulta», which opens their titles, so nothing over the foot changes place. One opens over the form, which stays
 * as it is underneath, and ends in «¿Resolvió tu consulta?»: «Sí» closes the form, saying that nothing was sent and offering the others, and «No, continuar» (or
 * `closeArticle()`) goes back to it. They never hold «Enviar consulta»: a read that is slow or fails says nothing. None opens while the request is being sent, or
 * «Sí» would say that nothing was sent when it was. While the form does not say `suggestsArticles`, nothing is asked for and nothing changes.
 *
 * Over the fields, the open incidents and the maintenances of the service (ADR-0173 §4), one line each. An opened one offers «Escribo por este problema», and the request is then born linked to
 * it: one at most, never ticked by itself, or the one the page names (`bulletin-id`). Parts: `bulletins`, `bulletin-disclosure`, `bulletin-toggle`, `bulletin-text`, `bulletin-about`,
 * `bulletin-about-text`, `bulletin-chosen`.
 *
 * `layout="panel"` is the launcher's: its header names the view, so the form's heading is for assistive technology only, and the submit stays docked at the foot of
 * the panel. Files (ADR-0111 §6) are chosen under the message, uploaded one by one with their progress, and sent with the request; «Enviar consulta» waits while
 * one uploads or a refused one is still listed, and the request still needs its text. Parts: `form`, `topic-card`, `topic`, `topic-1`, `topic-2`, `topic-3`,
 * `topic-path`, `message-card`, `subject`, `message`, the parts of the picker (`attachments`, `attach`, `capture`, `record`, `attachment`... see `renderAttachmentPicker`), `foot`,
 * `submit`, `sent`, `sent-check`, `sent-text`, `sent-summary`, `sent-actions`, `view-ticket`, `home`, `resolved`, `keep-writing`, and those of the articles (`renderArticles`,
 * `renderOtherArticles`, `renderArticle`).
 */
export class TasukeNewTicket extends TasukeElement {
  static override styles = [
    theme,
    ...bulletinStyles(),
    attachmentStyles,
    customFieldStyles,
    markdownStyles,
    articleStyles,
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
      form[hidden] {
        display: none;
      }
      /* While the customer writes, what changes above the message scrolls away instead of pushing it: the browser holds on to the message only. */
      form:has([part~='message-card']:focus-within) > :not([part~='message-card']) {
        overflow-anchor: none;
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
      .topic select,
      .custom-fields select {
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
      .topic select,
      .custom-fields select {
        width: 100%;
        min-height: var(--_tap);
        padding: var(--_space-2) var(--_space-3);
        border: 1px solid var(--_edge);
        border-radius: var(--_radius-control);
        background: var(--_surface);
        color: var(--_ink);
        font-family: inherit;
      }
      /* The select's place while the topics load: one bone of its height, none of the skeleton's own padding. */
      .topic-bones {
        padding: 0;
      }
      /* Written as the field's label (theme .field label), with no control to name yet. */
      .topic .label {
        font-weight: 700;
        font-size: 0.875rem;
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
      /* After «Sí» the way on is in the card itself, and the other articles come in one under it. */
      .sent > .actions {
        justify-self: stretch;
        margin-top: var(--_space-2);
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
    aliases: { state: true },
    aliasId: { state: true },
    catalog: { state: true },
    topicPath: { state: true },
    subject: { state: true },
    message: { state: true },
    sending: { state: true },
    invalid: { state: true },
    formError: { state: true },
    sent: { state: true },
    resolved: { state: true },
    form: { state: true },
    fieldInputs: { state: true },
    fieldErrors: { state: true },
    layout: {},
    sourcePage: { attribute: 'source-page' },
    fieldValues: { attribute: 'field-values', converter: hostValuesAttribute },
    context: { converter: hostValuesAttribute },
    bulletinId: { attribute: 'bulletin-id' },
  };

  /** `panel` inside the launcher; anything else, or nothing, is a form on the host's page. */
  declare layout: string | undefined;
  /**
   * The page the request says it was opened from (ADR-0118 §8, attribute `source-page`), in place of the real one: an absolute address or a path
   * (`/obras/:id/planos`), for hash routers or a more readable route. Its query string and fragment are dropped like the page's; a value that is not a web
   * address falls back to the real page.
   */
  declare sourcePage: string | undefined;
  /**
   * Values the host suggests for the form (ADR-0118 §7, attribute `field-values` as a JSON object, or `setFieldValues`), by field key. Each one preselects its
   * field while the customer has not changed it, when the form shows it (on load, or when a topic or a value shows the field): only a MANUAL or SUGGESTED field
   * of the form, only a value its field takes (for a HOST field, one of the options the token signed). Unknown keys and values that do not fit are ignored.
   */
  declare fieldValues: HostValues | undefined;
  /**
   * The product's context the page gives (ADR-0118 §8, attribute `context` as a JSON object, or `setContext`), by the key of a PAGE `CONTEXT` field. Never shown;
   * sent as the request's `context`, read when the customer sends. The API keeps only what is declared.
   */
  declare context: HostValues | undefined;
  /**
   * The incident or maintenance the request is about (ADR-0173 §4): the one the customer ticks, or the one the page names (attribute `bulletin-id`) when they open the request from its detail.
   * Sent only while it is ticked on screen, and forgotten with the draft.
   */
  declare bulletinId: string | undefined;

  /** The active topics of the product, as the API answers them (by level and name). Empty: no topic field. */
  declare private topics: readonly CustomerTopic[];
  /** The aliases a group offers (ADR-0116 §9), in their order; empty for a product's widget. */
  declare private aliases: readonly CustomerAlias[];
  /** Whether the topics (or a group's aliases) are loading, read, absent or unreadable; a group's form sends nothing while its aliases failed. */
  declare private catalog: Catalog;
  /** The alias chosen in a group's widget. */
  declare private aliasId: string | undefined;
  /** The chosen topic at each level, root first (for a group, the first level under the alias's topic); the request is filed under the last one. */
  declare private topicPath: readonly string[];
  declare private subject: string;
  declare private message: string;
  declare private sending: boolean;
  declare private invalid: Partial<Record<Field, MessageKey>>;
  declare private formError: MessageKey | undefined;
  /** The request just sent, while its confirmation shows. */
  declare private sent: SentRequest | undefined;
  /** An article solved the request before it was sent, while the view that says so shows; what was written waits for «Seguir con mi consulta». */
  declare private resolved: boolean;
  /** The custom fields of the product (for a group, of the chosen alias's product) and the rules of its topics; none until read, or when it cannot be read. */
  declare private form: CustomerForm | undefined;
  /** What the customer put in each custom field, by key: kept while a field hides, never sent while hidden (ADR-0118 §4). */
  declare private fieldInputs: Readonly<Record<string, FieldInput>>;
  /** Why a custom field was refused, by key, by the widget or by the API. */
  declare private fieldErrors: Readonly<Record<string, MessageKey>>;
  /** The latest read of the form: only its answer lands. */
  private formRead: object | undefined;
  /** The incidents of the service, said over the form (ADR-0173 §4), and the lines the customer opened, by whether each is open now. */
  private readonly bulletins = new BulletinFeed(this, () => true);
  private readonly bulletinLines = new Map<string, boolean>();
  /** The files of the request being written (ADR-0111 §6). */
  private readonly files = new AttachmentDraft(this);
  /** The articles offered for the request, and the one open in place of the form (ADR-0170 §4). */
  private readonly articles = new ArticleSuggestions(this);
  private readonly reader = new ArticleReader(this, 'REQUEST');
  /** The article that solved the request, left out of those offered after it. */
  private solved: string | undefined;
  /** The files of each FILE custom field (ADR-0143 §12), by key: their own uploads, apart from the message's; kept while a field hides, never sent while hidden. */
  private readonly fieldFiles = new Map<string, AttachmentDraft>();
  /** The uploaded files each FILE field held at the last update, to tell when its value changed. */
  private readonly fieldFileIds = new Map<string, string>();

  constructor() {
    super();
    this.topics = [];
    this.aliases = [];
    this.catalog = { kind: 'none' };
    this.topicPath = [];
    this.subject = '';
    this.message = '';
    this.sending = false;
    this.resolved = false;
    this.invalid = {};
    this.fieldInputs = {};
    this.fieldErrors = {};
  }

  /**
   * The topics are optional: a product without them, or one whose topics cannot be read now, shows no topic field and the request goes without one. While they
   * load, a placeholder holds the topic card's place. The client keeps what it read, so a later visit shows them at once.
   */
  protected override configured(): void {
    const api = this.api;
    this.topics = [];
    this.aliases = [];
    this.aliasId = undefined;
    this.topicPath = [];
    this.catalog = { kind: 'none' };
    this.resetFields();
    this.forgetArticles();
    this.bulletins.connect(api);
    if (api === undefined) return;
    if (this.forGroup) {
      const known = api.knownAliases;
      if (known === undefined) {
        this.catalog = { kind: 'loading' };
        void this.loadAliases(api);
      } else this.showAliases(known.items);
      return;
    }
    this.loadForm(api, undefined);
    const known = api.knownTopics;
    if (known !== undefined) {
      this.showTopics(known.items);
      return;
    }
    this.catalog = { kind: 'loading' };
    api.listTopics().then(
      (list) => {
        if (this.api === api) this.showTopics(list.items);
      },
      (error: unknown) => {
        if (this.api === api) this.catalog = { kind: 'failed', reason: errorKeyOf(error) };
      },
    );
  }

  /** Reads the incidents again, as when the panel is opened again on a form left open. */
  refreshBulletins(): Promise<void> {
    return this.bulletins.read();
  }

  private toggleBulletin(id: string): void {
    this.bulletinLines.set(id, this.bulletinLines.get(id) !== true);
    this.requestUpdate();
  }

  private showTopics(topics: readonly CustomerTopic[]): void {
    this.topics = topics;
    this.catalog = topics.length === 0 ? { kind: 'none' } : { kind: 'ready' };
  }

  private showAliases(aliases: readonly CustomerAlias[]): void {
    this.aliases = aliases;
    this.catalog = aliases.length === 0 ? { kind: 'none' } : { kind: 'ready' };
  }

  /** Why a group's aliases could not be read, if they could not. */
  private get aliasesFailed(): MessageKey | undefined {
    return this.forGroup && this.catalog.kind === 'failed' ? this.catalog.reason : undefined;
  }

  /** The latest aliases read: only its answer lands; an earlier one, for an older connection or request, is dropped when it answers late. */
  private aliasRead: { readonly api: WidgetApi } | undefined;

  /**
   * ADR-0116 §9: a group reads its aliases, never the product's topics. The alias is required, so a failed read is not silent: the form says so with a retry,
   * keeps what the customer wrote, and offers the aliases once a retry reads them (focus moves to them when the retry had it).
   */
  private async loadAliases(api: WidgetApi): Promise<void> {
    if (this.aliasRead?.api === api) return; // the same connection is already reading them
    const read = { api };
    this.aliasRead = read;
    const latest = () => this.aliasRead === read && this.api === api;
    try {
      const list = await api.listAliases();
      if (!latest()) return;
      const retried = this.aliasesFailed !== undefined;
      const hadFocus = this.renderRoot.querySelector('[part~="aliases-retry"]') === (this.renderRoot as ShadowRoot).activeElement;
      this.showAliases(list.items);
      if (retried && hadFocus) {
        await this.updateComplete;
        this.renderRoot.querySelector<HTMLElement>('#alias')?.focus();
      }
    } catch (error) {
      if (latest()) this.catalog = { kind: 'failed', reason: errorKeyOf(error) };
    } finally {
      if (this.aliasRead === read) this.aliasRead = undefined;
    }
  }

  /** Forgets the form and everything the customer put in it, as for another product. */
  private resetFields(): void {
    for (const draft of this.fieldFiles.values()) draft.clear();
    this.form = undefined;
    this.formRead = undefined;
    this.fieldInputs = {};
    this.fieldErrors = {};
  }

  /**
   * ADR-0118 §10: the form of the product, or of the chosen alias's product for a group. The client keeps what it read, so a later visit shows it at once. A form
   * that cannot be read (an older API, a failure) shows no fields: the request still goes, and the API says what it misses.
   */
  private loadForm(api: WidgetApi, aliasId: string | undefined): void {
    const known = api.knownCustomerForm(aliasId);
    if (known !== undefined) {
      this.form = known;
      return;
    }
    const read = {};
    this.formRead = read;
    api.customerForm(aliasId).then(
      (form) => {
        if (this.formRead === read && this.api === api) this.form = form;
      },
      () => undefined,
    );
  }

  /** The topic the form is resolved for: the deepest chosen, else for a group the alias's level-1 topic (the request is filed there), else none. */
  private get formTopicId(): string | null {
    const chosen = this.topicPath.at(-1);
    if (chosen !== undefined) return chosen;
    return this.forGroup ? (this.alias?.topics.find((topic) => topic.depth === 1)?.id ?? null) : null;
  }

  /** The custom fields shown for the chosen topic and values, in the catalog's order (ADR-0118 §4-§5), resolved as the API resolves them. */
  private get shownFields(): ShownField[] {
    const form = this.form;
    if (form === undefined || form.fields.length === 0) return [];
    const values = Object.fromEntries(form.fields.map((field) => [field.key, valueOf(field, this.inputOf(field))]));
    const byId = new Map(form.fields.map((field) => [field.id, field]));
    return resolveCustomFieldForm({ fields: form.fields, topics: formTopicsOf(form.topics), topicId: this.formTopicId, values }).flatMap((resolved) => {
      const field = byId.get(resolved.fieldId);
      return field === undefined || resolved.rule === 'HIDDEN' ? [] : [{ field, required: resolved.rule === 'REQUIRED' }];
    });
  }

  /** A FILE field's value changes when its uploaded files do: its error clears then, as a typed field's does in `setFieldValue`. */
  protected override willUpdate(changed: PropertyValues<this>): void {
    super.willUpdate(changed);
    if (changed.has('bulletinId') && this.bulletinId) this.bulletinLines.set(this.bulletinId, true);
    let errors: Record<string, MessageKey> = this.fieldErrors;
    for (const [key, draft] of this.fieldFiles) {
      const ids = draft.attachmentIds.join(',');
      if (this.fieldFileIds.get(key) === ids) continue;
      this.fieldFileIds.set(key, ids);
      if (errors[key] === undefined) continue;
      errors = { ...errors };
      delete errors[key];
    }
    if (errors !== this.fieldErrors) this.fieldErrors = errors;
    this.articles.follow(this.form?.suggestsArticles === true ? { aliasId: this.aliasId, topicId: this.topicPath.at(-1), text: `${this.subject.trim()}\n${this.message.trim()}` } : undefined);
  }

  /** The uploads of a FILE field, followed to the field as the form last said it (its maximum and categories). */
  private draftOf(field: CustomerFormField): AttachmentDraft {
    let draft = this.fieldFiles.get(field.key);
    if (draft === undefined) {
      draft = new AttachmentDraft(this);
      this.fieldFiles.set(field.key, draft);
    }
    draft.configure({ maxFiles: maxFilesOf(field), accepts: field.accepts });
    return draft;
  }

  /** Sending waits while a file of the message, or of a FILE field shown, uploads or was refused and is still listed. */
  private fileFieldsBusy(shown: readonly ShownField[]): boolean {
    return this.files.busy || shown.some(({ field }) => isFileField(field) && this.draftOf(field).busy);
  }

  /** ADR-0118 §7: replaces the suggested values (see `fieldValues`); anything but a plain object clears them. */
  setFieldValues(values: Readonly<Record<string, unknown>>): void {
    this.fieldValues = hostValuesOf(values);
  }

  /** ADR-0118 §8: replaces the page's context (see `context`); anything but a plain object clears it. */
  setContext(values: Readonly<Record<string, unknown>>): void {
    this.context = hostValuesOf(values);
  }

  /** What a field's control holds: what the customer put in it, else what the host suggests for it. */
  private inputOf(field: CustomerFormField): FieldInput | undefined {
    return this.fieldInputs[field.key] ?? suggestedInputOf(field, this.fieldValues);
  }

  private setFieldValue(key: string, input: FieldInput): void {
    this.fieldInputs = { ...this.fieldInputs, [key]: input };
    if (this.fieldErrors[key] !== undefined) {
      const rest = { ...this.fieldErrors };
      delete rest[key];
      this.fieldErrors = rest;
    }
  }

  /** The values to send (the shown fields the customer filled, as the API types them) and what refuses one, as the API would. */
  private checkFields(shown: readonly ShownField[]): { readonly values: Record<string, string | number | boolean | readonly string[]>; readonly errors: Record<string, MessageKey> } {
    const values: Record<string, string | number | boolean | readonly string[]> = {};
    const errors: Record<string, MessageKey> = {};
    for (const { field, required } of shown) {
      const value = isFileField(field) ? (this.draftOf(field).attachmentIds.length === 0 ? undefined : this.draftOf(field).attachmentIds) : valueOf(field, this.inputOf(field));
      if (value === undefined) {
        if (required) errors[field.key] = 'customFields.errors.REQUIRED';
        continue;
      }
      const checked = checkCustomFieldValue(field, value);
      if (checked.ok) values[field.key] = checked.value;
      else errors[field.key] = problemKeyOf(field, checked.reason);
    }
    return { values, errors };
  }

  /** The chosen alias, if any; its topics become the tree the cascade offers. */
  private get alias(): CustomerAlias | undefined {
    return this.aliases.find((alias) => alias.id === this.aliasId);
  }

  private chooseAlias(aliasId: string): void {
    const before = this.aliasId;
    this.aliasId = aliasId === '' ? undefined : aliasId;
    this.topicPath = [];
    if (this.forGroup) this.topics = this.alias?.topics ?? [];
    // Another alias may be another product, with fields of its own: what was written for the previous one is not carried over.
    if (this.forGroup && this.aliasId !== before) {
      this.resetFields();
      const api = this.api;
      if (api !== undefined && this.aliasId !== undefined) this.loadForm(api, this.aliasId);
    }
    if (this.aliasId !== undefined && this.invalid.alias !== undefined) {
      const rest = { ...this.invalid };
      delete rest.alias;
      this.invalid = rest;
    }
  }

  /** The names of the chosen path, the alias label first for a group, as the path under the selects and the confirmation spell it. */
  private get pathNames(): string[] {
    const alias = this.alias;
    return [...(alias === undefined ? [] : [alias.label]), ...this.topicPath.map((id) => this.nameOf(id))];
  }

  private chooseTopic(level: number, topicId: string): void {
    this.topicPath = [...this.topicPath.slice(0, level - 1), ...(topicId === '' ? [] : [topicId])];
  }

  /** Moves focus to the first field (to the heading of the confirmation, or of the open article, while it shows), for a host or the launcher that just showed the view. */
  override focus(options?: FocusOptions): void {
    this.renderRoot.querySelector<HTMLElement>(this.firstTarget)?.focus(options);
  }

  private get firstTarget(): string {
    if (this.sent !== undefined) return '#sent-title';
    if (this.resolved) return '#resolved-title';
    if (this.reader.open !== undefined) return '#article-title';
    if (this.aliasesFailed !== undefined) return '[part~="aliases-retry"]';
    if (this.aliases.length > 0) return '#alias';
    return this.topics.length > 0 ? '#topic-1' : '#subject';
  }

  /** The open article is read again in the new language; those suggested are asked again by `willUpdate`. */
  protected override readingChanged(): void {
    this.reader.follow();
  }

  /** Titles are shown in the open list of the form, or after one solved the request. */
  protected override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    if (this.sent !== undefined || this.reader.open !== undefined) return;
    this.articles.shown(this.resolved ? this.otherArticles : this.articles.expanded ? this.articles.items : []);
  }

  private get otherArticles(): readonly OfferedArticle[] {
    return this.articles.items.filter(({ id }) => id !== this.solved);
  }

  /** Opens an article offered, over the form, with focus on its title. */
  private async openArticle(article: OfferedArticle): Promise<void> {
    this.resolved = false; // one opened after «Sí» is read over the form too
    this.reader.read(article);
    this.emit<ArticleReadDetail>('tasuke:article-opened', { articleId: article.id });
    await this.updateComplete;
    this.renderRoot.querySelector('[part~="article-back"]')?.scrollIntoView?.({ block: 'nearest' }); // the form may have been scrolled far down
    this.focus();
  }

  /** Leaves the open article, if any, and goes back to the form as it was, with focus on the article that was pressed. */
  async closeArticle(): Promise<void> {
    const articleId = this.leaveArticle();
    if (articleId === undefined) return;
    await this.updateComplete;
    const pressed = this.renderRoot.querySelector<HTMLElement>(`[data-article="${articleId}"]`);
    (pressed ?? this.renderRoot.querySelector<HTMLElement>('#message'))?.focus();
  }

  private leaveArticle(): string | undefined {
    const articleId = this.reader.open?.id;
    if (articleId === undefined) return undefined;
    this.reader.close();
    this.emit<ArticleReadDetail>('tasuke:article-closed', { articleId });
    return articleId;
  }

  /** Forgets the articles offered; one that is open is left first, so whoever heard it open hears it close. */
  private forgetArticles(): void {
    this.leaveArticle();
    this.articles.reset();
  }

  /** ADR-0170 §4: the answer to «¿Resolvió tu consulta?»; «No, continuar» goes back to where they were. */
  private async answerArticle(resolved: boolean): Promise<void> {
    this.reader.answer(resolved);
    await (resolved ? this.resolve() : this.closeArticle());
  }

  /** ADR-0170 §4: «Sí» closes the form. Nothing was sent, and the view says so; the draft stays until the customer leaves, in case they pressed it by mistake. */
  private async resolve(): Promise<void> {
    this.solved = this.leaveArticle();
    this.resolved = true;
    await this.updateComplete;
    this.focus();
  }

  private async keepWriting(): Promise<void> {
    this.resolved = false;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>('#message')?.focus();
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
    if (this.resolved) {
      this.clearDraft();
      this.files.clear();
    }
    this.sent = undefined;
    this.resolved = false;
    this.emit('tasuke:home-requested', {});
    if (this.inPanel) return;
    await this.updateComplete;
    this.focus();
  }

  /** Empties the form, but for the files of the message. */
  private clearDraft(): void {
    this.chooseAlias('');
    this.fieldInputs = {};
    this.fieldErrors = {};
    this.subject = '';
    this.message = '';
    this.bulletinId = undefined;
    this.bulletinLines.clear();
    this.forgetArticles();
    for (const draft of this.fieldFiles.values()) draft.clear();
  }

  private async submit(event: Event): Promise<void> {
    event.preventDefault();
    const api = this.api;
    if (api === undefined || this.sending) return;
    const subject = this.subject.trim();
    const body = this.message.trim();
    this.formError = undefined;
    if (this.fileFieldsBusy(this.shownFields)) {
      this.formError = 'attachments.busy';
      return;
    }
    if (this.aliasesFailed !== undefined) {
      this.renderRoot.querySelector<HTMLElement>('[part~="aliases-retry"]')?.focus(); // nothing to send under until the aliases are read
      return;
    }
    const missingAlias = this.aliases.length > 0 && this.aliasId === undefined;
    const shown = this.shownFields;
    const fields = this.checkFields(shown);
    const refusedField = shown.find(({ field }) => fields.errors[field.key] !== undefined)?.field.key;
    if (missingAlias || refusedField !== undefined || body === '') {
      this.invalid = { ...(missingAlias ? { alias: 'newTicket.emptyAlias' } : {}), ...(body === '' ? { message: 'newTicket.emptyMessage' } : {}) };
      this.fieldErrors = fields.errors;
      await this.updateComplete;
      this.renderRoot.querySelector<HTMLElement>(missingAlias ? '#alias' : refusedField !== undefined ? `#cf-${refusedField}, #cf-${refusedField}-attach` : '#message')?.focus();
      return;
    }
    this.invalid = {};
    this.fieldErrors = {};
    this.sending = true;
    try {
      const topicId = this.topicPath.at(-1);
      const attachmentIds = this.files.attachmentIds;
      const aliasId = this.aliasId;
      const systemContext = currentSystemContext(this.sourcePage); // read now, not at load: a single-page application may have moved on
      const context = contextOf(this.context);
      const about = this.bulletins.items.find(({ id }) => id === this.bulletinId);
      const opened = await api.openTicket({
        body,
        ...(subject === '' ? {} : { subject }),
        ...(aliasId === undefined ? {} : { aliasId }),
        ...(topicId === undefined ? {} : { topicId }),
        ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
        ...(systemContext === undefined ? {} : { systemContext }),
        ...(context === undefined ? {} : { context }),
        ...(about === undefined ? {} : { bulletinId: about.id }),
        ...(Object.keys(fields.values).length === 0 ? {} : { customFields: fields.values }),
      });
      const path = this.pathNames;
      const topic = path.length === 0 ? undefined : path.join(' › ');
      this.sent = { ticketId: opened.id, number: opened.number, topic, subject: subject === '' ? undefined : subject, excerpt: excerptOf(body) };
      this.clearDraft();
      this.files.forget(attachmentIds);
      this.emit<TicketCreatedDetail>('tasuke:ticket-created', { ticketId: opened.id, number: opened.number });
      await this.updateComplete;
      this.renderRoot.querySelector<HTMLElement>('#sent-title')?.focus();
    } catch (error) {
      if (error instanceof TasukeApiError && (await this.showFieldRefusals(api, error, shown))) return;
      const refused = error instanceof TasukeApiError ? error.errors.map((problem) => FIELD_OF_POINTER[problem.pointer]).filter((field) => field !== undefined) : [];
      if (refused.length > 0) {
        this.invalid = Object.fromEntries(refused.map((field) => [field, FIELD_ERROR[field]]));
        await this.updateComplete;
        this.renderRoot.querySelector<HTMLElement>(`#${refused[0] ?? 'message'}`)?.focus();
      } else {
        this.formError = errorKeyOf(error);
      }
    } finally {
      this.sending = false;
    }
  }

  /**
   * ADR-0118 §3: the API refused custom field values (`customFieldErrors`, by key and reason). Each one shown goes beside its field, focus on the first; one the form
   * does not show (the form changed since it was read) is said for the whole form, and the form is read again. Whether the refusal was about custom fields.
   */
  private async showFieldRefusals(api: WidgetApi, error: TasukeApiError, shown: readonly ShownField[]): Promise<boolean> {
    const refusals = customFieldErrorsOf(error);
    if (refusals === undefined) return false;
    const byKey = new Map(shown.map(({ field }) => [field.key, field]));
    const errors: Record<string, MessageKey> = {};
    for (const { key, reason } of refusals) {
      const field = byKey.get(key);
      if (field !== undefined) errors[key] = problemKeyOf(field, reason);
    }
    this.fieldErrors = errors;
    if (Object.keys(errors).length < refusals.length || error.code === 'CUSTOM_FIELD_NOT_AVAILABLE') {
      this.formError = errorKeyOf(error);
      api.forgetCustomerForm(this.forGroup ? this.aliasId : undefined);
      this.loadForm(api, this.forGroup ? this.aliasId : undefined);
    }
    const first = shown.find(({ field }) => errors[field.key] !== undefined)?.field.key;
    if (first !== undefined) {
      await this.updateComplete;
      this.renderRoot.querySelector<HTMLElement>(`#cf-${first}`)?.focus();
    }
    return true;
  }

  override render(): TemplateResult {
    if (this.sent !== undefined) return this.renderSent(this.sent);
    if (this.resolved) return this.renderResolved();
    const actions = { answer: (resolved: boolean) => void this.answerArticle(resolved), back: () => void this.closeArticle() };
    return html`${this.renderForm()}${renderArticle(this, this.reader, this.message.trim() || this.subject, actions)}${renderNews(this, this.bulletins.fresh)}`;
  }

  /** The form stays in the page, hidden, while an article is open: nothing of it is lost. */
  private renderForm(): TemplateResult {
    const lines = { opened: this.bulletinLines, toggle: (id: string) => this.toggleBulletin(id), about: this.bulletinId, choose: (id: string | undefined) => (this.bulletinId = id) };
    return html`<form part="form" novalidate aria-labelledby="title" ?hidden=${this.reader.open !== undefined} @submit=${(event: Event) => void this.submit(event)}>
      <h2 id="title" class=${this.inPanel ? 'visually-hidden' : ''}>${this.t('newTicket.title')}</h2>
      ${renderFormBulletins(this, this.bulletins.items, lines)} ${this.renderFound()} ${this.renderTopic()} ${this.renderCustomFields()}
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
      <p class="field-error" role="alert">${this.api === undefined ? this.t(this.configError) : this.formError === undefined ? nothing : this.t(this.formError)}</p>
      <div class="foot" part="foot">
        ${this.renderOffered()}
        <button type="submit" class="action wide" part="submit" aria-disabled=${this.sending || this.api === undefined || this.fileFieldsBusy(this.shownFields) || this.aliasesFailed !== undefined ? 'true' : 'false'}>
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

  /** How many articles there are, for assistive technology: said again only when the number changes, not at every pause. */
  private renderFound(): TemplateResult | typeof nothing {
    if (this.form?.suggestsArticles !== true) return nothing;
    const count = this.articles.items.length;
    return html`<p class="articles-found visually-hidden" role="status">${count === 0 ? nothing : articlesFoundText(this, count)}</p>`;
  }

  private renderOffered(): TemplateResult | typeof nothing {
    const { items, expanded } = this.articles;
    if (items.length === 0) return nothing;
    return renderArticles(this, items, { expanded, toggle: () => this.articles.toggle(), locked: this.sending, open: (article) => void this.openArticle(article) });
  }

  /** ADR-0170 §4: an article solved it; announced as a status, with focus on its heading. */
  private renderResolved(): TemplateResult {
    return html`<div class="sent-view">
      <section class="card raised sent" part="resolved" role="status" aria-labelledby="resolved-title">
        <span class="check" part="sent-check" aria-hidden="true">${check('')}</span>
        <h2 id="resolved-title" tabindex="-1">${this.t('articles.resolvedTitle')}</h2>
        <p class="sent-text" part="sent-text">${this.t('articles.resolvedText')}</p>
        <div class="actions" part="sent-actions">
          <button type="button" class="action wide" part="home" @click=${() => void this.goHome()}>${this.t('newTicket.sent.home')}</button>
          <button type="button" class="secondary wide" part="keep-writing" @click=${() => void this.keepWriting()}>${this.t('articles.keepWriting')}</button>
        </div>
      </section>
      ${this.otherArticles.length === 0 ? nothing : renderOtherArticles(this, this.otherArticles, { open: (article) => void this.openArticle(article) })}
    </div>`;
  }

  /** ADR-0118 §10: the custom fields shown for the topic, in a card of their own between the topic and the message. */
  private renderCustomFields(): TemplateResult | typeof nothing {
    const shown = this.shownFields;
    if (shown.length === 0) return nothing;
    return html`<section class="card custom-fields" part="custom-fields" aria-label=${this.t('customFields.title')}>
      ${shown.map(({ field, required }) =>
        renderCustomField(this, {
          field,
          required,
          input: this.inputOf(field),
          error: this.fieldErrors[field.key],
          idPrefix: 'cf',
          onInput: (input) => this.setFieldValue(field.key, input),
          ...(isFileField(field) ? { picker: renderAttachmentPicker(this, this.draftOf(field), `cf-${field.key}`, { locked: this.sending, field: { accepts: field.accepts } }) } : {}),
        }),
      )}
    </section>`;
  }

  /**
   * The topic as a cascade (ADR-0042): the roots first, then, under a chosen topic that has children, one more select whose first option keeps the parent («Solo X»). Up to
   * three levels; nothing is required. The path of the chosen topic is spelled out under the selects.
   */
  private renderTopic(): TemplateResult | typeof nothing {
    if (this.catalog.kind === 'loading') return this.renderTopicLoading();
    if (this.forGroup) {
      if (this.aliasesFailed !== undefined) return this.renderAliasesFailed(this.aliasesFailed);
      return this.aliases.length === 0 ? nothing : this.renderTopicCard(this.renderAlias());
    }
    if (this.topics.length === 0) return nothing;
    return this.renderTopicCard(nothing);
  }

  /**
   * The topic card while its topics (or aliases) load: the label and the hint as they will read, a skeleton bone of a select's height in place of the select, so
   * the form does not move when they arrive. Assistive technology hears «Cargando…».
   */
  private renderTopicLoading(): TemplateResult {
    const optional = this.forGroup ? nothing : html` <span class="optional">${this.t('newTicket.optional')}</span>`;
    return html`<section class="card" part="topic-card" aria-busy="true">
      <div class="field topic" part="topic" aria-hidden="true">
        <div class="topic-level">
          <span class="label">${this.t('newTicket.topic')}${optional}</span>
          <div class="skeleton topic-bones"><span class="bone-tap"></span></div>
        </div>
        <p class="hint">${this.t('newTicket.topicHint')}</p>
      </div>
      <span class="visually-hidden" role="status">${this.t('common.loading')}</span>
    </section>`;
  }

  /** The aliases could not be read: what happened, and a retry that keeps the rest of the form as it is. */
  private renderAliasesFailed(reason: MessageKey): TemplateResult {
    const api = this.api;
    return html`<section class="card" part="topic-card"><div class="field" part="aliases-error" role="alert">
      <p>${this.t('newTicket.aliasesFailed')}</p>
      <p class="hint">${this.t(reason)}</p>
      <button type="button" class="secondary" part="aliases-retry" @click=${() => (api === undefined ? undefined : void this.loadAliases(api))}>${this.t('common.retry')}</button>
    </div></section>`;
  }

  /** ADR-0116 §6: the group's aliases, required, in the administrator's order. */
  private renderAlias(): TemplateResult {
    const chosen = this.aliasId ?? '';
    return html`<div class="topic-level">
      <label for="alias">${this.t('newTicket.topic')}</label>
      <select
        id="alias"
        part="alias"
        required
        aria-describedby="topic-hint alias-error"
        aria-invalid=${this.invalid.alias === undefined ? 'false' : 'true'}
        .value=${live(chosen)}
        @change=${(event: Event) => this.chooseAlias((event.target as HTMLSelectElement).value)}
      >
        <option value="" ?selected=${chosen === ''}>${this.t('newTicket.chooseAlias')}</option>
        ${this.aliases.map((alias) => html`<option value=${alias.id} ?selected=${chosen === alias.id}>${alias.label}</option>`)}
      </select>
      <p class="field-error" id="alias-error">${this.invalid.alias === undefined ? nothing : this.t(this.invalid.alias)}</p>
    </div>`;
  }

  /** The card of the topic: for a group, the alias first and the cascade under its level-1 topic (levels 2 and 3); for a product, the cascade from the roots. */
  private renderTopicCard(alias: TemplateResult | typeof nothing): TemplateResult {
    const childrenOf = (parentTopicId: string | null) => this.topics.filter((topic) => topic.parentTopicId === parentTopicId);
    const nameOf = (id: string) => this.nameOf(id);
    const chosenAlias = this.alias;
    // A group's alias root is the topic of depth 1 of its subtree, which the alias label stands for; nothing is offered before an alias is chosen.
    const root = this.forGroup ? (chosenAlias?.topics.find((topic) => topic.depth === 1)?.id ?? undefined) : null;
    const maxLevels = this.forGroup ? 2 : 3;
    const levels: Array<{ readonly parent: string | null; readonly options: readonly CustomerTopic[] }> = [];
    if (root !== undefined) {
      const first = childrenOf(root);
      if (first.length > 0) levels.push({ parent: root, options: first });
      for (const chosen of this.topicPath) {
        const options = childrenOf(chosen);
        if (options.length > 0 && levels.length < maxLevels) levels.push({ parent: chosen, options });
      }
    }
    const parentName = (parent: string) => (parent === root && chosenAlias !== undefined ? chosenAlias.label : nameOf(parent));
    const path = this.pathNames;
    return html`<section class="card" part="topic-card"><div class="field topic" part="topic">
      ${alias}
      ${levels.map((level, index) => {
        const id = `topic-${index + 1}`;
        const chosen = this.topicPath[index] ?? '';
        const nested = index > 0 || this.forGroup;
        const label = level.parent === null ? html`${this.t('newTicket.topic')} <span class="optional">${this.t('newTicket.optional')}</span>` : this.t('newTicket.subtopic', { name: parentName(level.parent) });
        return html`<div class="topic-level ${nested ? 'nested' : ''}">
          <label for=${id} class=${nested ? 'visually-hidden' : ''}>${label}</label>
          <select id=${id} part=${id} aria-describedby="topic-hint" .value=${live(chosen)} @change=${(event: Event) => this.chooseTopic(index + 1, (event.target as HTMLSelectElement).value)}>
            <option value="" ?selected=${chosen === ''}>${level.parent === null ? this.t('newTicket.noTopic') : this.t('newTicket.onlyTopic', { name: parentName(level.parent) })}</option>
            ${level.options.map((topic) => html`<option value=${topic.id} ?selected=${chosen === topic.id}>${topic.name}</option>`)}
          </select>
        </div>`;
      })}
      <p class="hint" id="topic-hint">${this.t('newTicket.topicHint')}</p>
      ${path.length === 0 ? nothing : html`<p class="topic-path" part="topic-path">${path.join(' › ')}</p>`}
    </div></section>`;
  }
}

customElements.define('tasuke-new-ticket', TasukeNewTicket);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-new-ticket': TasukeNewTicket;
  }
}
