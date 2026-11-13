import { createClient, TasukeApiError, TasukeNetworkError, toApiError } from '@tasuke/sdk';
import type { Attachment, CustomerMessageCreated, CustomerTicketList, CustomerTicketView, CustomerTopicList, TasukeClient, TicketOpened } from '@tasuke/sdk';
import { TokenSource } from './token-source.js';
import type { GetToken } from './token-source.js';

export interface WidgetApiOptions {
  /** Origin (and optional prefix) of the Tasuke Desk API. */
  readonly apiUrl: string;
  /** The `product-key` of the product whose keys verify the customer's token (ADR-0023). */
  readonly productKey: string;
  readonly getToken: GetToken;
  /** Custom `fetch` (tests). Defaults to the global one at call time. */
  readonly fetch?: typeof fetch;
}

export interface OpenTicketInput {
  readonly body: string;
  readonly subject?: string | undefined;
  /** A topic of the product (ADR-0042), any level of the tree. */
  readonly topicId?: string | undefined;
  /** The customer's pending uploads the request carries (ADR-0111). */
  readonly attachmentIds?: readonly string[] | undefined;
}

/** How much of a file went out, from 0 to 1. */
export type UploadProgress = (fraction: number) => void;

/** Tickets per page of «Mis consultas». */
export const PAGE_SIZE = 20;

const isRefusedToken = (error: unknown): boolean => error instanceof TasukeApiError && error.status === 401;

/**
 * The customer calls of the widget, over `@tasuke/sdk`. Every call carries the product key and the customer's token; when the
 * API refuses the token (401) the widget asks the host for a fresh one and repeats the call ONCE. A 401 means nothing was
 * applied, so repeating a write is safe.
 */
export class WidgetApi {
  private readonly client: TasukeClient;
  private readonly tokens: TokenSource;
  private readonly uploadUrl: string;
  private readonly productKey: string;

  constructor(options: WidgetApiOptions) {
    this.tokens = new TokenSource(options.getToken);
    this.uploadUrl = `${options.apiUrl.replace(/\/+$/, '')}/v1/me/attachments`;
    this.productKey = options.productKey;
    this.client = createClient({
      baseUrl: options.apiUrl,
      productKey: options.productKey,
      auth: { type: 'bearer', getToken: () => this.tokens.current() },
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    });
  }

  /** One page of the customer's own tickets, newest first. Pass the `nextCursor` of the previous page, never build one. */
  listMyTickets(cursor?: string): Promise<CustomerTicketList> {
    return this.call(() => this.client.myTicketsList({ limit: PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) }));
  }

  /** The customer view of one ticket: its PUBLIC messages only (the API decides). */
  async getTicket(ticketId: string): Promise<CustomerTicketView> {
    const view = await this.call(() => this.client.ticketsGet(ticketId));
    if (!('viewer' in view) || view.viewer !== 'CONTACT') throw new Error('The API answered with a ticket view that is not a customer view');
    return view;
  }

  openTicket(input: OpenTicketInput): Promise<TicketOpened> {
    return this.call(() =>
      this.client.ticketsOpen({
        body: input.body,
        ...(input.subject === undefined ? {} : { subject: input.subject }),
        ...(input.topicId === undefined ? {} : { topicId: input.topicId }),
        ...(input.attachmentIds === undefined || input.attachmentIds.length === 0 ? {} : { attachmentIds: [...input.attachmentIds] }),
      }),
    );
  }

  /**
   * Uploads one file for the message the customer is writing (ADR-0111 §1): it waits, pending, until `openTicket` or `reply` carries its id. Sent with
   * `XMLHttpRequest`, the one browser API that reports the progress of what goes out; the token and the product key are those of every other call, and a
   * refusal is the same `TasukeApiError`. `signal` cancels it.
   */
  uploadAttachment(file: File, onProgress: UploadProgress, signal?: AbortSignal): Promise<Attachment> {
    return this.call(async () => {
      const response = await sendFile({ url: this.uploadUrl, productKey: this.productKey, token: await this.tokens.current(), file, onProgress, signal });
      if (!response.ok) throw await toApiError(response);
      return (await response.json()) as Attachment;
    });
  }

  /** The active topics of the customer's product, as one tree by level and name (ADR-0042). */
  listTopics(): Promise<CustomerTopicList> {
    return this.call(() => this.client.myTopicsList());
  }

  /** Adds the customer's message. `ticketId` of the answer is the ticket that received it: a follow-up when the ticket was closed (ADR-0035). */
  reply(ticketId: string, body: string, attachmentIds: readonly string[] = []): Promise<CustomerMessageCreated> {
    return this.call(() => this.client.ticketsAddMessage(ticketId, { body, ...(attachmentIds.length === 0 ? {} : { attachmentIds: [...attachmentIds] }) }));
  }

  /**
   * The bytes of a file of the ticket that the customer may download (ADR-0049 §4). The route asks for the token and the product key like any other, so the
   * widget never hands the browser a bare address: the caller turns the `Blob` into an object URL and lets it go after use.
   */
  downloadAttachment(ticketId: string, attachmentId: string): Promise<Blob> {
    return this.call(() => this.client.attachmentsDownload(ticketId, attachmentId));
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

interface FileRequest {
  readonly url: string;
  readonly productKey: string;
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
    xhr.setRequestHeader('product-key', request.productKey);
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
  const key = `${options.apiUrl}\n${options.productKey}`;
  let api = byProduct.get(key);
  if (api === undefined) {
    api = new WidgetApi(options);
    byProduct.set(key, api);
  }
  return api;
}
