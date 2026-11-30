import type { IncomingMessage } from 'node:http';
import { readRawBody, useExactPathRawBody } from '../../../mcp/infrastructure/http/mcp-raw-body.js';
import type { RawBody, UsesMiddleware } from '../../../mcp/infrastructure/http/mcp-raw-body.js';

/** The raw body of a Linear webhook, as the reader below leaves it on the request: the Linear side's one name for it. */
export type LinearRawBody = RawBody;

/** ADR-0124 §7: the route of Linear's webhooks, configured on the installation's OAuth app. */
export const LINEAR_WEBHOOK_PATH = '/v1/integrations/linear/webhooks';

/**
 * The body-size limit of a Linear webhook. 1 MiB: a delivery carries one entity (an issue with its description, a comment with its body), a few KiB in
 * practice; Linear documents no maximum, so this leaves ample room and keeps a flood cheap to refuse. Over it the reader only marks the body `tooLarge` and
 * passes the request on; the gate decides `tooLarge` and the controller answers it 413.
 */
export const LINEAR_WEBHOOK_BODY_LIMIT_BYTES = 1024 * 1024;

export type RequestWithLinearRawBody = IncomingMessage & { linearRawBody?: LinearRawBody };

/** Mounts the raw body reader on the webhook route itself only, before Nest's JSON parser; shared by main.ts and the e2e tests, before `init`. */
export function useLinearRawBodies(app: UsesMiddleware): void {
  useExactPathRawBody(app, LINEAR_WEBHOOK_PATH, readRawBody('linearRawBody', LINEAR_WEBHOOK_BODY_LIMIT_BYTES));
}
