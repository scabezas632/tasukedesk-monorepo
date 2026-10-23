import type { H3Event } from 'h3';
import type { ZendeskConnection } from '@tasuke/sdk';

/** ADR-0079 §2: the connection as the panel shows it, built field by field: the token never travels to the browser, even if the API one day sent it. */
export const zendeskConnectionView = (connection: ZendeskConnection): ZendeskConnection => ({
  subdomain: connection.subdomain,
  email: connection.email,
  requestsPerMinute: connection.requestsPerMinute,
  connectedAt: connection.connectedAt,
  lastTest: connection.lastTest === null ? null : { at: connection.lastTest.at, outcome: connection.lastTest.outcome },
});

/** Every answer of the import is the organization's current state: never cached. */
export const noStore = (event: H3Event): void => setResponseHeader(event, 'cache-control', 'no-store');

/**
 * A file of the import (the mapping, a run's report), answered with headers the BFF fixes itself, never copied from the API: a download, never cached, never sniffed into
 * something else. `filename` is built by the caller from a fixed name or a UUID, so it needs no escaping.
 */
export interface ZendeskFile {
  readonly contentType: 'application/json' | 'text/csv';
  readonly filename: string;
}

export function zendeskDownloadHeaders(event: H3Event, file: ZendeskFile): void {
  setResponseHeader(event, 'content-type', `${file.contentType}; charset=utf-8`);
  setResponseHeader(event, 'content-disposition', `attachment; filename="${file.filename}"`);
  setResponseHeader(event, 'cache-control', 'no-store');
  setResponseHeader(event, 'x-content-type-options', 'nosniff');
}

export function zendeskDownload(event: H3Event, body: string, file: ZendeskFile): string {
  zendeskDownloadHeaders(event, file);
  return body;
}
