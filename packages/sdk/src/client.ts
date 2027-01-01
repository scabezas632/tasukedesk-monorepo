import { TasukeNetworkError, toApiError } from './errors.js';
import * as endpoints from './generated/endpoints.js';
import type { PublicWidgetAppearance } from './generated/models.js';
import { GROUP_KEY_HEADER, PRODUCT_KEY_HEADER, runWithClient } from './http/client-context.js';
import { tasukeResponse } from './http/tasuke-fetch.js';
import type { ClientContext, TasukeClientOptions } from './http/client-context.js';

type AnyFunction = (...args: never[]) => unknown;
type Endpoints = typeof endpoints;
type GeneratedClient = { [K in keyof Endpoints as Endpoints[K] extends AnyFunction ? K : never]: Endpoints[K] };

export interface AttachmentsOpenParams {
  /** `inline` asks to show a raster image (a preview); any other file is a download whatever is asked. */
  readonly disposition?: 'attachment' | 'inline';
}

export interface ZendeskImportReportOpenParams {
  /** `csv`, or JSON (the format of the command's `--report`) when left out. */
  readonly format?: 'json' | 'csv';
}

export interface WidgetAppearanceLoadParams {
  /** The `ETag` of the appearance the caller holds: an unchanged appearance answers `not-modified` without a body. */
  readonly etag?: string;
  /** The product whose widget asks; the client's `productKey` when left out. */
  readonly productKey?: string;
  /** The product group whose widget asks (ADR-0116 §5), in place of a product; the client's `groupKey` when neither is given. */
  readonly groupKey?: string;
}

/** What `widgetAppearanceLoad` answers: the fresh appearance with its ETag, or `not-modified` when the ETag sent is still current. */
export type WidgetAppearanceLoadResult =
  | { readonly status: 'modified'; readonly appearance: PublicWidgetAppearance; readonly etag: string | null }
  | { readonly status: 'not-modified'; readonly etag: string };

const isAbort = (error: unknown): boolean => error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError');

/** Hand-written beside the generated calls: what a generated function cannot do, because it reads the whole body or treats a 304 as an error. */
export interface StreamingCalls {
  /**
   * `GET /v1/tickets/{id}/attachments/{attachmentId}` (ADR-0049 §4), answered as the raw `Response`, unread: a server (the panel's BFF) streams its body and
   * copies its headers (`Content-Type`, `Content-Length`, `Content-Disposition`, `X-Content-Type-Options`, `Content-Security-Policy`, `Cache-Control`) without
   * holding the file. Refusals are a `TasukeApiError` like any call. `attachmentsDownload` reads the same file as a `Blob`.
   */
  attachmentsOpen(ticketId: string, attachmentId: string, params?: AttachmentsOpenParams, options?: RequestInit): Promise<Response>;
  /**
   * `GET /v1/tickets/{id}/dependencies/{dependentTicketId}/attachments/{attachmentId}` (ADR-0110 §5), a file of the conversation of an internal request for a
   * reader of the origin ticket, answered as the raw `Response`, unread, with the same headers as a ticket's file, for a server to stream through. Refusals are a
   * `TasukeApiError`. `internalRequestsAttachment` reads the same file as a `Blob`.
   */
  internalRequestAttachmentsOpen(ticketId: string, dependentTicketId: string, attachmentId: string, params?: AttachmentsOpenParams, options?: RequestInit): Promise<Response>;
  /**
   * `GET /v1/imports/zendesk/runs/{id}/report` (ADR-0079 §5), answered as the raw `Response`, unread: a server (the panel's BFF) streams the report through without
   * holding it. Refusals are a `TasukeApiError` like any call. `zendeskImportReport` reads the same report whole.
   */
  zendeskImportReportOpen(runId: string, params?: ZendeskImportReportOpenParams, options?: RequestInit): Promise<Response>;
  /**
   * `GET /v1/canned-responses/{id}/attachments/{attachmentId}` (ADR-0080 §7), a quick reply's own file, answered as the raw `Response`, unread, with the same headers
   * as a ticket's file, for a server to stream through. Refusals are a `TasukeApiError`. `cannedResponsesDownloadAttachment` reads the same file as a `Blob`.
   */
  cannedResponseAttachmentsOpen(cannedResponseId: string, attachmentId: string, params?: AttachmentsOpenParams, options?: RequestInit): Promise<Response>;
  /**
   * `GET /v1/privacy/requests/{id}/file` (ADR-0191 §3), the file with the data of a person, answered as the raw `Response`, unread, for a server to stream through: it may
   * be very big. Refusals are a `TasukeApiError`. `disclosuresDownload` reads the same file as a `Blob`.
   */
  personalDataFileOpen(requestId: string, options?: RequestInit): Promise<Response>;
  /**
   * `GET /v1/widget/appearance` (ADR-0107 §18): the resolved appearance a widget paints before anyone signs in. It sends the `product-key` (or a group's `group-key`, ADR-0116 §5) alone, whatever the
   * client's auth (no token is asked for), and revalidates: with `etag`, an unchanged appearance is `{ status: 'not-modified' }` instead of the generated call's
   * error on a 304. Refusals are a `TasukeApiError` like any call. `publicWidgetAppearanceRead` is the same read without the product-key or the 304.
   */
  widgetAppearanceLoad(params?: WidgetAppearanceLoadParams, options?: RequestInit): Promise<WidgetAppearanceLoadResult>;
}

export type TasukeClient = GeneratedClient & StreamingCalls;

/**
 * Creates a client bound to one base URL and one authentication. Every generated operation is a method
 * of the returned object; failures are exceptions (`TasukeApiError`, `TasukeNetworkError`).
 */
export function createClient(options: TasukeClientOptions): TasukeClient {
  if (options.productKey !== undefined) {
    if (options.auth.type !== 'bearer') throw new TypeError('productKey goes with bearer auth: an API key belongs to its product by itself');
    if (options.productKey.trim() === '') throw new TypeError('productKey cannot be blank');
  }
  if (options.groupKey !== undefined) {
    if (options.auth.type !== 'bearer') throw new TypeError('groupKey goes with bearer auth: an API key belongs to its product by itself');
    if (options.groupKey.trim() === '') throw new TypeError('groupKey cannot be blank');
    if (options.productKey !== undefined) throw new TypeError('groupKey and productKey are exclusive: a widget talks for one product or for one group (ADR-0116 §2)');
  }
  const context: ClientContext = {
    baseUrl: options.baseUrl,
    auth: options.auth,
    ...(options.productKey === undefined ? {} : { productKey: options.productKey }),
    ...(options.groupKey === undefined ? {} : { groupKey: options.groupKey }),
    fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
  };
  const client: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(endpoints)) {
    if (typeof member === 'function') {
      client[name] = (...args: unknown[]) => runWithClient(context, () => (member as (...a: unknown[]) => unknown)(...args));
    }
  }
  /** A file answered unread, under `/v1/<owner>/<id>/attachments/<attachmentId>`, every id encoded. */
  const openFile = (owner: string, ownerId: string, attachmentId: string, params: AttachmentsOpenParams, options: RequestInit, encoded = false) => {
    const query = params.disposition === undefined ? '' : `?disposition=${encodeURIComponent(params.disposition)}`;
    const path = `/v1/${owner}/${encoded ? ownerId : encodeURIComponent(ownerId)}/attachments/${encodeURIComponent(attachmentId)}${query}`;
    return runWithClient(context, () => tasukeResponse(path, { ...options, method: 'GET' }));
  };
  client['attachmentsOpen'] = (ticketId: string, attachmentId: string, params: AttachmentsOpenParams = {}, options: RequestInit = {}) => openFile('tickets', ticketId, attachmentId, params, options);
  client['internalRequestAttachmentsOpen'] = (ticketId: string, dependentTicketId: string, attachmentId: string, params: AttachmentsOpenParams = {}, options: RequestInit = {}) =>
    openFile('tickets', `${encodeURIComponent(ticketId)}/dependencies/${encodeURIComponent(dependentTicketId)}`, attachmentId, params, options, true);
  client['cannedResponseAttachmentsOpen'] = (cannedResponseId: string, attachmentId: string, params: AttachmentsOpenParams = {}, options: RequestInit = {}) =>
    openFile('canned-responses', cannedResponseId, attachmentId, params, options);
  client['zendeskImportReportOpen'] = (runId: string, params: ZendeskImportReportOpenParams = {}, options: RequestInit = {}) => {
    const query = params.format === undefined ? '' : `?format=${encodeURIComponent(params.format)}`;
    return runWithClient(context, () => tasukeResponse(`/v1/imports/zendesk/runs/${encodeURIComponent(runId)}/report${query}`, { ...options, method: 'GET' }));
  };
  client['personalDataFileOpen'] = (requestId: string, options: RequestInit = {}) =>
    runWithClient(context, () => tasukeResponse(`/v1/privacy/requests/${encodeURIComponent(requestId)}/file`, { ...options, method: 'GET' }));
  client['widgetAppearanceLoad'] = async (params: WidgetAppearanceLoadParams = {}, options: RequestInit = {}): Promise<WidgetAppearanceLoadResult> => {
    if (params.productKey !== undefined && params.groupKey !== undefined) throw new TypeError('widgetAppearanceLoad takes a productKey or a groupKey, not both');
    const named = params.productKey ?? params.groupKey;
    const [header, key] =
      named !== undefined ? [params.productKey === undefined ? GROUP_KEY_HEADER : PRODUCT_KEY_HEADER, named] : context.productKey !== undefined ? [PRODUCT_KEY_HEADER, context.productKey] : [GROUP_KEY_HEADER, context.groupKey];
    if (key === undefined || key.trim() === '') throw new TypeError('widgetAppearanceLoad needs a productKey or a groupKey: the client\'s or the call\'s');
    const headers = new Headers(options.headers);
    headers.set(header, key);
    if (params.etag !== undefined) headers.set('If-None-Match', params.etag);
    let response: Response;
    try {
      response = await context.fetch(`${context.baseUrl.replace(/\/+$/, '')}/v1/widget/appearance`, { ...options, method: 'GET', headers });
    } catch (error) {
      if (isAbort(error)) throw error; // the caller cancelled: not a network failure
      throw new TasukeNetworkError(error);
    }
    if (response.status === 304 && params.etag !== undefined) return { status: 'not-modified', etag: response.headers.get('etag') ?? params.etag };
    if (!response.ok) throw await toApiError(response);
    try {
      return { status: 'modified', appearance: (await response.json()) as PublicWidgetAppearance, etag: response.headers.get('etag') };
    } catch (error) {
      if (isAbort(error)) throw error;
      // The parser's message echoes part of the body: it is not kept as the cause.
      throw new TasukeNetworkError(new Error('Response body is not valid JSON'), 'The response from Tasuke Desk could not be read', response.status);
    }
  };
  return client as unknown as TasukeClient;
}
