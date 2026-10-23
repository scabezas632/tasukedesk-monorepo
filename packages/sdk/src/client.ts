import * as endpoints from './generated/endpoints.js';
import { runWithClient } from './http/client-context.js';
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

/** Hand-written beside the generated calls: what a generated function cannot do because it reads the whole body. */
export interface StreamingCalls {
  /**
   * `GET /v1/tickets/{id}/attachments/{attachmentId}` (ADR-0049 §4), answered as the raw `Response`, unread: a server (the panel's BFF) streams its body and
   * copies its headers (`Content-Type`, `Content-Length`, `Content-Disposition`, `X-Content-Type-Options`, `Content-Security-Policy`, `Cache-Control`) without
   * holding the file. Refusals are a `TasukeApiError` like any call. `attachmentsDownload` reads the same file as a `Blob`.
   */
  attachmentsOpen(ticketId: string, attachmentId: string, params?: AttachmentsOpenParams, options?: RequestInit): Promise<Response>;
  /**
   * `GET /v1/imports/zendesk/runs/{id}/report` (ADR-0079 §5), answered as the raw `Response`, unread: a server (the panel's BFF) streams the report through without
   * holding it. Refusals are a `TasukeApiError` like any call. `zendeskImportReport` reads the same report whole.
   */
  zendeskImportReportOpen(runId: string, params?: ZendeskImportReportOpenParams, options?: RequestInit): Promise<Response>;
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
  const context: ClientContext = {
    baseUrl: options.baseUrl,
    auth: options.auth,
    ...(options.productKey === undefined ? {} : { productKey: options.productKey }),
    fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
  };
  const client: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(endpoints)) {
    if (typeof member === 'function') {
      client[name] = (...args: unknown[]) => runWithClient(context, () => (member as (...a: unknown[]) => unknown)(...args));
    }
  }
  client['attachmentsOpen'] = (ticketId: string, attachmentId: string, params: AttachmentsOpenParams = {}, options: RequestInit = {}) => {
    const query = params.disposition === undefined ? '' : `?disposition=${encodeURIComponent(params.disposition)}`;
    const path = `/v1/tickets/${encodeURIComponent(ticketId)}/attachments/${encodeURIComponent(attachmentId)}${query}`;
    return runWithClient(context, () => tasukeResponse(path, { ...options, method: 'GET' }));
  };
  client['zendeskImportReportOpen'] = (runId: string, params: ZendeskImportReportOpenParams = {}, options: RequestInit = {}) => {
    const query = params.format === undefined ? '' : `?format=${encodeURIComponent(params.format)}`;
    return runWithClient(context, () => tasukeResponse(`/v1/imports/zendesk/runs/${encodeURIComponent(runId)}/report${query}`, { ...options, method: 'GET' }));
  };
  return client as unknown as TasukeClient;
}
