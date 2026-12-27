import type { IncomingMessage } from 'node:http';
import { readRawBody, useExactPathRawBody } from '../../../mcp/infrastructure/http/mcp-raw-body.js';
import type { RawBody, UsesMiddleware } from '../../../mcp/infrastructure/http/mcp-raw-body.js';

/** ADR-0173 §6: where a monitoring tool sends its signals. */
export const MONITORING_SIGNALS_PATH = '/v1/monitoring/signals';

/** 256 KiB: an alert takes a few hundred bytes in Alertmanager and one or two KiB in Grafana, so a group of more than a hundred fits. */
const MONITORING_SIGNAL_LIMIT_BYTES = 256 * 1024;

export type RequestWithMonitoringRawBody = IncomingMessage & { monitoringRawBody?: RawBody };

/**
 * Reads the message of a signal as bytes, before Nest's JSON parser, whatever type the tool says it has: one that is not JSON is a signal too, ignored with its reason. Shared by
 * main.ts and the e2e tests, before `init`.
 */
export function useMonitoringRawBody(app: UsesMiddleware): void {
  useExactPathRawBody(app, MONITORING_SIGNALS_PATH, readRawBody('monitoringRawBody', MONITORING_SIGNAL_LIMIT_BYTES));
}
