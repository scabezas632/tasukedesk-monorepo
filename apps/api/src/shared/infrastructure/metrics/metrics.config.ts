import { isIP } from 'node:net';
import { registerAs } from '@nestjs/config';
import { InvalidEnvironmentError } from '../../../config/env.js';

/**
 * The operational metrics (SP-14, docs/14): served in the Prometheus text format on a port of their own, never on the API's port, so the Ingress or the
 * reverse proxy that publishes the API never publishes them.
 *
 * Off by default. An installation without a scraper gains nothing from them and would open one more port and run the gauges' queries on every scrape;
 * the operator turns them on where something collects them (the Helm chart's `metrics.enabled`, docs/15).
 */
export interface MetricsConfig {
  /** `METRICS_ENABLED`: `true` or `false` (default). */
  readonly enabled: boolean;
  /** `METRICS_PORT`: 1 to 65535 (default 9464, the port registered for the Prometheus exporter), never the API's `PORT`. */
  readonly port: number;
  /** `METRICS_HOST`: the IP address the server listens on (default `0.0.0.0`, every interface of the pod or container). */
  readonly host: string;
}

export const DEFAULT_METRICS_CONFIG: MetricsConfig = { enabled: false, port: 9464, host: '0.0.0.0' };

function parseEnabled(env: NodeJS.ProcessEnv): boolean {
  const raw = env['METRICS_ENABLED']?.trim().toLowerCase() ?? '';
  if (raw === '' || raw === 'false') return false;
  if (raw === 'true') return true;
  throw new InvalidEnvironmentError(['METRICS_ENABLED']);
}

function parsePort(env: NodeJS.ProcessEnv): number {
  const raw = env['METRICS_PORT']?.trim() ?? '';
  if (raw === '') return DEFAULT_METRICS_CONFIG.port;
  const port = /^\d{1,5}$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new InvalidEnvironmentError(['METRICS_PORT']);
  // main.ts listens on PORT (3000 when unset): the metrics never share it.
  if (port === Number(env['PORT']?.trim() || 3000)) throw new InvalidEnvironmentError(['METRICS_PORT']);
  return port;
}

function parseHost(env: NodeJS.ProcessEnv): string {
  const raw = env['METRICS_HOST']?.trim() ?? '';
  if (raw === '') return DEFAULT_METRICS_CONFIG.host;
  if (isIP(raw) === 0) throw new InvalidEnvironmentError(['METRICS_HOST']);
  return raw;
}

export function parseMetricsEnv(env: NodeJS.ProcessEnv): MetricsConfig {
  return { enabled: parseEnabled(env), port: parsePort(env), host: parseHost(env) };
}

export const metricsConfig = registerAs('metrics', (): MetricsConfig => parseMetricsEnv(process.env));
