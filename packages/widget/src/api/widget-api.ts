import { createClient, TasukeApiError } from '@tasuke/sdk';
import type { CustomerMessageCreated, CustomerTicketList, CustomerTicketView, CustomerTopicList, TasukeClient, TicketOpened } from '@tasuke/sdk';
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
}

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

  constructor(options: WidgetApiOptions) {
    this.tokens = new TokenSource(options.getToken);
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
      }),
    );
  }

  /** The active topics of the customer's product, as one tree by level and name (ADR-0042). */
  listTopics(): Promise<CustomerTopicList> {
    return this.call(() => this.client.myTopicsList());
  }

  /** Adds the customer's message. `ticketId` of the answer is the ticket that received it: a follow-up when the ticket was closed (ADR-0035). */
  reply(ticketId: string, body: string): Promise<CustomerMessageCreated> {
    return this.call(() => this.client.ticketsAddMessage(ticketId, { body }));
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
