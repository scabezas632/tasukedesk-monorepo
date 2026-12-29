import { createClient, GROUP_KEY_HEADER, PRODUCT_KEY_HEADER, TasukeApiError, TasukeNetworkError, toApiError } from '@tasuke/sdk';
import type {
  ArticleCaptions,
  ArticleLanguage,
  ArticleVideo,
  Attachment,
  CustomerAliasList,
  CustomerArticle,
  CustomerAttachmentRules,
  CustomerForm,
  CustomerMessageCreated,
  CustomerTicketList,
  CustomerTicketView,
  CustomerTopicList,
  OfferedArticle,
  RecordArticleReadingRequestPlace,
  SuggestArticlesRequest,
  SystemContextRequest,
  TicketCustomFields,
  TasukeClient,
  TicketOpened,
} from '@tasuke/sdk';
import { TokenSource } from './token-source.js';
import type { GetToken } from './token-source.js';

/**
 * Whose keys verify the customer's token: a product's `product-key` (ADR-0023), or a product group's `group-key` (ADR-0116 §2), never both. The header of every
 * call is named after the key.
 */
export type WidgetKey = { readonly productKey: string; readonly groupKey?: never } | { readonly groupKey: string; readonly productKey?: never };

export type WidgetApiOptions = WidgetKey & {
  /** Origin (and optional prefix) of the Tasuke Desk API. */
  readonly apiUrl: string;
  readonly getToken: GetToken;
  /** Custom `fetch` (tests). Defaults to the global one at call time. */
  readonly fetch?: typeof fetch;
};

/** The header and value a key travels in. */
export const keyHeaderOf = (key: WidgetKey): readonly [string, string] => (key.groupKey === undefined ? [PRODUCT_KEY_HEADER, key.productKey] : [GROUP_KEY_HEADER, key.groupKey]);

/** A custom field value the customer gives: a scalar, or the options checked in a MULTI_SELECT (ADR-0118 Q8). */
export type CustomFieldInputValue = string | number | boolean | readonly string[];

const isList = (value: CustomFieldInputValue | null): value is readonly string[] => Array.isArray(value);

/** The values as the request carries them: a fresh object, each list copied (the client's types are mutable). */
function requestValuesOf(values: Readonly<Record<string, CustomFieldInputValue | null>>): Record<string, string | number | boolean | string[] | null> {
  return Object.fromEntries(Object.entries(values).map(([key, value]): [string, string | number | boolean | string[] | null] => [key, isList(value) ? [...value] : value]));
}

export interface OpenTicketInput {
  readonly body: string;
  readonly subject?: string | undefined;
  /** A topic of the product (ADR-0042), any level of the tree; for a group, a topic under the alias's level-1 topic. */
  readonly topicId?: string | undefined;
  /** The alias the customer of a group chose (ADR-0116 §9): required by a group's widget, refused by a product's. */
  readonly aliasId?: string | undefined;
  /** The customer's pending uploads the request carries (ADR-0111). */
  readonly attachmentIds?: readonly string[] | undefined;
  /** Where the request was opened and the customer's technical data (ADR-0118 §8), read when the customer sends. */
  readonly systemContext?: SystemContextRequest | undefined;
  /** The custom field values of the form (ADR-0118 §3), by key: only the fields shown for the chosen topic, and only the ones the customer filled. */
  readonly customFields?: Readonly<Record<string, CustomFieldInputValue>> | undefined;
  /** The product's context the page gave (ADR-0118 §8), by the key of a PAGE `CONTEXT` field; the API keeps only what is declared. */
  readonly context?: Readonly<Record<string, string | number>> | undefined;
  /** The incident or maintenance the customer says they write about (ADR-0173 §4): the request is born linked to it. */
  readonly bulletinId?: string | undefined;
}

/** How much of a file went out, from 0 to 1. */
export type UploadProgress = (fraction: number) => void;

/** The most the API takes of what the customer is writing (`MAX_SUGGESTION_TEXT` of the contracts): what is longer is cut, never refused. */
const MAX_SUGGESTION_TEXT = 4000;

/** Tickets per page of «Mis consultas». */
export const PAGE_SIZE = 20;

const isRefusedToken = (error: unknown): boolean => error instanceof TasukeApiError && error.status === 401;

/**
 * The customer calls of the widget, over `@tasuke/sdk`. Every call carries the product key (or the group key) and the customer's token; when the
 * API refuses the token (401) the widget asks the host for a fresh one and repeats the call ONCE. A 401 means nothing was
 * applied, so repeating a write is safe.
 */
export class WidgetApi {
  private readonly client: TasukeClient;
  private readonly tokens: TokenSource;
  private readonly uploadUrl: string;
  private readonly keyHeader: readonly [string, string];
  /** The read of the first page in flight, shared by every caller meanwhile (the launcher's count and the view that opens). */
  private firstPageRead: Promise<CustomerTicketList> | undefined;
  private firstPage: CustomerTicketList | undefined;
  /** Bumped by every write that changes the customer's list: a read that started before it is neither shared nor kept. */
  private listGeneration = 0;
  private readonly topics = new Remembered(() => this.call(() => this.client.myTopicsList()));
  private readonly aliases = new Remembered(() => this.call(() => this.client.myAliasesList()));
  private readonly rules = new Remembered(() => this.call(() => this.client.myAttachmentsRules()));
  /** The forms read, by alias (`''` for a product's widget, which names none). */
  private readonly forms = new Map<string, Remembered<CustomerForm>>();

  constructor(options: WidgetApiOptions) {
    this.tokens = new TokenSource(options.getToken);
    this.uploadUrl = `${options.apiUrl.replace(/\/+$/, '')}/v1/me/attachments`;
    this.keyHeader = keyHeaderOf(options);
    this.client = createClient({
      baseUrl: options.apiUrl,
      ...(options.groupKey === undefined ? { productKey: options.productKey } : { groupKey: options.groupKey }),
      auth: { type: 'bearer', getToken: () => this.tokens.current() },
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  }

  /**
   * One page of the customer's own tickets, newest first. Pass the `nextCursor` of the previous page, never build one. The first page is read once at a time:
   * callers that ask while it is in flight share that read, and its answer is kept as `knownFirstPage`.
   */
  listMyTickets(cursor?: string): Promise<CustomerTicketList> {
    if (cursor !== undefined) return this.call(() => this.client.myTicketsList({ limit: PAGE_SIZE, cursor }));
    if (this.firstPageRead !== undefined) return this.firstPageRead;
    const generation = this.listGeneration;
    const read = this.call(() => this.client.myTicketsList({ limit: PAGE_SIZE })).then((page) => {
      if (generation === this.listGeneration) this.firstPage = page;
      return page;
    });
    const done = (): void => {
      if (this.firstPageRead === read) this.firstPageRead = undefined;
    };
    read.then(done, done);
    this.firstPageRead = read;
    return read;
  }

  /**
   * The first page last read in this page session, if no request was opened or answered since: a view shows it at once while it reads the page again. It lives
   * as long as this client, which belongs to one host configuration (`getToken` and key), like the customer's token.
   */
  get knownFirstPage(): CustomerTicketList | undefined {
    return this.firstPage;
  }

  /** The customer's list changed (a request opened, a reply sent): what is known of it, or being read, is no longer what the list holds. */
  private forgetFirstPage(): void {
    this.listGeneration += 1;
    this.firstPage = undefined;
    this.firstPageRead = undefined;
  }

  /** The customer view of one ticket: its PUBLIC messages only (the API decides). */
  async getTicket(ticketId: string): Promise<CustomerTicketView> {
    const view = await this.call(() => this.client.ticketsGet(ticketId));
    if (!('viewer' in view) || view.viewer !== 'CONTACT') throw new Error('The API answered with a ticket view that is not a customer view');
    return view;
  }

  async openTicket(input: OpenTicketInput): Promise<TicketOpened> {
    const opened = await this.call(() =>
      this.client.ticketsOpen({
        body: input.body,
        ...(input.subject === undefined ? {} : { subject: input.subject }),
        ...(input.aliasId === undefined ? {} : { aliasId: input.aliasId }),
        ...(input.topicId === undefined ? {} : { topicId: input.topicId }),
        ...(input.attachmentIds === undefined || input.attachmentIds.length === 0 ? {} : { attachmentIds: [...input.attachmentIds] }),
        ...(input.systemContext === undefined ? {} : { systemContext: input.systemContext }),
        ...(input.customFields === undefined || Object.keys(input.customFields).length === 0 ? {} : { customFields: requestValuesOf(input.customFields) }),
        ...(input.context === undefined || Object.keys(input.context).length === 0 ? {} : { context: { ...input.context } }),
        ...(input.bulletinId === undefined ? {} : { bulletinId: input.bulletinId }),
      }),
    );
    this.forgetFirstPage();
    return opened;
  }

  /**
   * Uploads one file for the message the customer is writing (ADR-0111 §1): it waits, pending, until `openTicket` or `reply` carries its id. Sent with
   * `XMLHttpRequest`, the one browser API that reports the progress of what goes out; the token and the product key are those of every other call, and a
   * refusal is the same `TasukeApiError`. `signal` cancels it.
   */
  uploadAttachment(file: File, onProgress: UploadProgress, signal?: AbortSignal): Promise<Attachment> {
    return this.call(async () => {
      const response = await sendFile({ url: this.uploadUrl, keyHeader: this.keyHeader, token: await this.tokens.current(), file, onProgress, signal });
      if (!response.ok) throw await toApiError(response);
      return (await response.json()) as Attachment;
    });
  }

  /** What the installation takes from a customer (ADR-0162 §3), read once per client; an older API does not answer it, and a failed read is tried again. */
  attachmentRules(): Promise<CustomerAttachmentRules> {
    return this.rules.read();
  }

  /** The attachment rules already read through this client. */
  get knownAttachmentRules(): CustomerAttachmentRules | undefined {
    return this.rules.known;
  }

  /**
   * The active topics of the customer's product, as one tree by level and name (ADR-0042). A product's widget only: a group reads `listAliases`. Read once per
   * client (they follow the product's configuration, not the customer's writing): every later form gets the same answer, and a failed read is tried again.
   */
  listTopics(): Promise<CustomerTopicList> {
    return this.topics.read();
  }

  /** The topics already read through this client, for a form that shows them at once. */
  get knownTopics(): CustomerTopicList | undefined {
    return this.topics.known;
  }

  /**
   * The aliases a group offers, in its administrator's order, each with the active topics under its level-1 topic (ADR-0116 §9). A group's widget only. Read
   * once per client, like the topics.
   */
  listAliases(): Promise<CustomerAliasList> {
    return this.aliases.read();
  }

  /** The aliases already read through this client. */
  get knownAliases(): CustomerAliasList | undefined {
    return this.aliases.known;
  }

  /**
   * The form of a new request (ADR-0118 §4-§5, §10): the custom fields of the product and the rules its topics fix, which the widget resolves for each topic and
   * value as the API does. A product's widget names no alias; a group's names the one the customer chose and reads the form of its product. Read once per alias
   * and client, like the topics; a failed read is tried again, and `forgetCustomerForm` drops one the API said is out of date.
   */
  customerForm(aliasId?: string): Promise<CustomerForm> {
    const key = aliasId ?? '';
    let form = this.forms.get(key);
    if (form === undefined) {
      form = new Remembered(() => this.call(() => this.client.customFieldsCustomerForm(aliasId === undefined ? {} : { aliasId })));
      this.forms.set(key, form);
    }
    return form.read();
  }

  /** The form already read for this alias (none for a product's widget), for a form that shows it at once. */
  knownCustomerForm(aliasId?: string): CustomerForm | undefined {
    return this.forms.get(aliasId ?? '')?.known;
  }

  /** Forgets the form read for this alias, so the next `customerForm` reads it again. */
  forgetCustomerForm(aliasId?: string): void {
    this.forms.delete(aliasId ?? '');
  }

  /**
   * ADR-0170 §4: at most three articles for the request being written, the best first. What the customer has written and not sent goes in the body, only to be
   * compared: the API neither keeps nor logs it. Asked only while the form says `suggestsArticles`.
   */
  async suggestArticles(request: SuggestArticlesRequest): Promise<readonly OfferedArticle[]> {
    const text = request.text?.slice(0, MAX_SUGGESTION_TEXT);
    return (await this.call(() => this.client.customerArticlesSuggest({ ...request, ...(text === undefined ? {} : { text }) }))).items;
  }

  /** ADR-0170 §4: the widget showed these articles for the request being written. The API adds one to the count of each, and keeps nothing of who saw them. */
  async countShownArticles(articleIds: readonly string[], aliasId?: string): Promise<void> {
    await this.call(() => this.client.customerArticlesShown({ articleIds: [...articleIds], ...(aliasId === undefined ? {} : { aliasId }) }));
  }

  /** What is published of an article of the customer's product, or of any product of their group. */
  article(articleId: string, language?: ArticleLanguage): Promise<CustomerArticle> {
    return this.call(() => this.client.customerArticlesRead(articleId, language === undefined ? {} : { language }));
  }

  /**
   * ADR-0170 §4: the customer opened the article or, with `resolved`, answered what `place` asks them: whether it solved their request, or whether it was of use. The agents who
   * read the ticket they open next see it, which every element says before anything is opened.
   */
  async recordArticleReading(articleId: string, place: RecordArticleReadingRequestPlace, resolved?: boolean, language?: ArticleLanguage): Promise<void> {
    await this.call(() => this.client.customerArticlesRecordReading(articleId, { place, ...(resolved === undefined ? {} : { resolved }), ...(language === undefined ? {} : { language }) }));
  }

  /** The bytes of an image an article shows: like a file of a request, the route asks for the token, so the caller turns the `Blob` into an object URL. */
  articleImage(articleId: string, imageId: string): Promise<Blob> {
    return this.call(() => this.client.customerArticlesImage(articleId, imageId));
  }

  /** ADR-0170 §1: the versions of a video an article shows, each with an address of the store that works for a while: the video itself never goes through the API. */
  articleVideo(articleId: string, videoId: string): Promise<ArticleVideo> {
    return this.call(() => this.client.customerArticlesVideo(articleId, videoId));
  }

  /** ADR-0179 §5: what some of the subtitles of that video say, and when. */
  articleCaptions(articleId: string, captionsId: string): Promise<ArticleCaptions> {
    return this.call(() => this.client.customerArticlesCaptions(articleId, captionsId));
  }

  /**
   * ADR-0118 §10: the customer sets values of the fields they may edit on their request, or clears one with `null`; the API checks everything again and answers the
   * values they see after it. 409 `CUSTOM_FIELDS_NOT_EDITABLE` while the request is solved, closed or discarded.
   */
  changeMyTicketCustomFields(ticketId: string, values: Readonly<Record<string, CustomFieldInputValue | null>>): Promise<TicketCustomFields> {
    return this.call(() => this.client.myTicketsChangeCustomFields(ticketId, { values: requestValuesOf(values) }));
  }

  /** Adds the customer's message. `ticketId` of the answer is the ticket that received it: a follow-up when the ticket was closed (ADR-0035). */
  async reply(ticketId: string, body: string, attachmentIds: readonly string[] = []): Promise<CustomerMessageCreated> {
    const created = await this.call(() => this.client.ticketsAddMessage(ticketId, { body, ...(attachmentIds.length === 0 ? {} : { attachmentIds: [...attachmentIds] }) }));
    this.forgetFirstPage();
    return created;
  }

  /**
   * The bytes of a file of the ticket that the customer may download (ADR-0049 §4). The route asks for the token and the product key like any other, so the
   * widget never hands the browser a bare address: the caller turns the `Blob` into an object URL and lets it go after use.
   */
  downloadAttachment(ticketId: string, attachmentId: string): Promise<Blob> {
    return this.call(() => this.client.attachmentsDownload(ticketId, attachmentId));
  }

  /** A call that only one element makes (`academy-api.ts`): kept out of this class, which every element carries. */
  request<T>(ask: (client: TasukeClient) => Promise<T>): Promise<T> {
    return this.call(() => ask(this.client));
  }

  private async call<T>(request: () => Promise<T>): Promise<T> {
    try {
      return await request();
    } catch (error) {
      if (!isRefusedToken(error)) throw error;
      await this.tokens.refresh();
      return request();
    }
  }
}

/** A read made once per client: callers share it while it is in flight, its answer is kept, and a failure is forgotten so the next call reads again. */
class Remembered<T> {
  private readonly load: () => Promise<T>;
  private pending: Promise<T> | undefined;
  private answer: T | undefined;

  constructor(load: () => Promise<T>) {
    this.load = load;
  }

  get known(): T | undefined {
    return this.answer;
  }

  read(): Promise<T> {
    this.pending ??= this.load().then(
      (answer) => {
        this.answer = answer;
        return answer;
      },
      (error: unknown) => {
        this.pending = undefined;
        throw error;
      },
    );
    return this.pending;
  }
}

interface FileRequest {
  readonly url: string;
  readonly keyHeader: readonly [string, string];
  readonly token: string;
  readonly file: File;
  readonly onProgress: UploadProgress;
  readonly signal: AbortSignal | undefined;
}

/** One multipart upload (field `file`) over `XMLHttpRequest`, answered as a `Response`; no answer at all is a `TasukeNetworkError`, a cancel an `AbortError`. */
function sendFile(request: FileRequest): Promise<Response> {
  return new Promise((resolve, reject) => {
    if (request.signal?.aborted === true) {
      reject(new DOMException('The upload was cancelled', 'AbortError'));
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open('POST', request.url);
    xhr.setRequestHeader('authorization', `Bearer ${request.token}`);
    xhr.setRequestHeader(...request.keyHeader);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) request.onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      const headers = new Headers();
      for (const name of ['content-type', 'retry-after']) {
        const value = xhr.getResponseHeader(name);
        if (value !== null) headers.set(name, value);
      }
      resolve(new Response(xhr.responseText === '' ? null : xhr.responseText, { status: xhr.status, headers }));
    };
    xhr.onerror = () => reject(new TasukeNetworkError(undefined));
    xhr.onabort = () => reject(new DOMException('The upload was cancelled', 'AbortError'));
    request.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    const form = new FormData();
    form.append('file', request.file, request.file.name);
    xhr.send(form);
  });
}

const clients = new WeakMap<GetToken, Map<string, WidgetApi>>();

/** The client of one host configuration, shared by every element configured the same way (one token for all of them). */
export function widgetApiFor(options: WidgetApiOptions): WidgetApi {
  let byProduct = clients.get(options.getToken);
  if (byProduct === undefined) {
    byProduct = new Map();
    clients.set(options.getToken, byProduct);
  }
  const key = `${options.apiUrl}\n${keyHeaderOf(options).join('\n')}`;
  let api = byProduct.get(key);
  if (api === undefined) {
    api = new WidgetApi(options);
    byProduct.set(key, api);
  }
  return api;
}
