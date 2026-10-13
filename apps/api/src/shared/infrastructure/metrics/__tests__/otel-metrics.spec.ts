import { afterEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { counter, gauge, histogram } from '../../../application/metrics.js';
import { startMetricsServer } from '../metrics-server.js';
import type { MetricsServer } from '../metrics-server.js';
import { OtelMetrics } from '../otel-metrics.js';

const runs = counter('tasuke_test_runs_total', 'Runs by outcome.', { outcome: { oneOf: ['COMPLETED', 'FAILED'] } });
const delays = histogram('tasuke_test_delay_seconds', 'Delays.', {}, [1, 5]);
const backlog = gauge('tasuke_test_backlog', 'Backlog by task type.', { type: { shape: 'task-type' } });
const broken = gauge('tasuke_test_broken', 'A gauge whose read fails.', {});

describe('OtelMetrics: the port over the OpenTelemetry SDK, exposed in the Prometheus text format', () => {
  const opened: Array<{ close(): Promise<void> }> = [];
  afterEach(async () => {
    for (const each of opened.splice(0)) await each.close();
  });

  const metricsWith = (logger = new FakeAppLogger()) => {
    const metrics = new OtelMetrics(logger);
    opened.push({ close: () => metrics.shutdown() });
    return metrics;
  };

  it('exposes a counter by its labels, a value outside a rule as other', async () => {
    const metrics = metricsWith();
    metrics.increment(runs, { outcome: 'FAILED' });
    metrics.increment(runs, { outcome: 'FAILED' }, 2);
    metrics.increment(runs, { outcome: 'jane@example.test' });

    const text = await metrics.exposition();
    expect(text).toContain('# HELP tasuke_test_runs_total Runs by outcome.');
    expect(text).toContain('# TYPE tasuke_test_runs_total counter');
    expect(text).toMatch(/^tasuke_test_runs_total\{outcome="FAILED"\} 3$/m);
    expect(text).toMatch(/^tasuke_test_runs_total\{outcome="other"\} 1$/m);
    expect(text).not.toContain('example.test');
    expect(text).not.toContain('otel_scope');
    expect(text).not.toContain('target_info');
  });

  it('exposes a histogram with its own buckets', async () => {
    const metrics = metricsWith();
    metrics.observe(delays, 0.5, {});
    metrics.observe(delays, 3, {});

    const text = await metrics.exposition();
    expect(text).toMatch(/^tasuke_test_delay_seconds_bucket\{le="1"\} 1$/m);
    expect(text).toMatch(/^tasuke_test_delay_seconds_bucket\{le="5"\} 2$/m);
    expect(text).toMatch(/^tasuke_test_delay_seconds_count 2$/m);
    expect(text).toMatch(/^tasuke_test_delay_seconds_sum 3.5$/m);
  });

  it('reads a gauge on every scrape; a read that fails drops its series, logs its name and keeps the rest', async () => {
    const logger = new FakeAppLogger();
    const metrics = metricsWith(logger);
    let due = 3;
    metrics.gauge(backlog, () => Promise.resolve([{ value: due, labels: { type: 'ticketing.deliver-reply' } }]));
    metrics.gauge(broken, () => Promise.reject(Object.assign(new Error('jane@example.test'), { code: 'ECONNREFUSED' })));

    expect(await metrics.exposition()).toMatch(/^tasuke_test_backlog\{type="ticketing.deliver-reply"\} 3$/m);
    due = 1;
    const text = await metrics.exposition();
    expect(text).toMatch(/^tasuke_test_backlog\{type="ticketing.deliver-reply"\} 1$/m);
    expect(text).not.toMatch(/^tasuke_test_broken /m);
    expect(logger.warnings).toContainEqual({ event: 'metrics_gauge_failed', fields: { metric: 'tasuke_test_broken', error: 'Error', errorCode: 'ECONNREFUSED' } });
    expect(JSON.stringify(logger.warnings)).not.toContain('example.test');
  });

  it('refuses a gauge registered twice (a wiring fault)', () => {
    const metrics = metricsWith();
    metrics.gauge(backlog, () => Promise.resolve([]));
    expect(() => metrics.gauge(backlog, () => Promise.resolve([]))).toThrow(/registered twice/);
  });

  describe('the metrics server', () => {
    const serve = async (metrics: OtelMetrics): Promise<MetricsServer> => {
      const server = await startMetricsServer(metrics, { host: '127.0.0.1', port: 0 });
      opened.unshift(server);
      return server;
    };

    it('serves GET /metrics in the Prometheus text format and nothing else', async () => {
      const metrics = metricsWith();
      metrics.increment(runs, { outcome: 'COMPLETED' });
      const server = await serve(metrics);
      const base = `http://127.0.0.1:${String(server.port)}`;

      const scraped = await fetch(`${base}/metrics`);
      expect(scraped.status).toBe(200);
      expect(scraped.headers.get('content-type')).toContain('text/plain');
      expect(await scraped.text()).toMatch(/^tasuke_test_runs_total\{outcome="COMPLETED"\} 1$/m);

      expect((await fetch(`${base}/`)).status).toBe(404);
      expect((await fetch(`${base}/metrics/x`)).status).toBe(404);
      expect((await fetch(`${base}/metrics`, { method: 'POST' })).status).toBe(405);
    });

    it('stops listening when closed', async () => {
      const server = await serve(metricsWith());
      const base = `http://127.0.0.1:${String(server.port)}`;
      await server.close();
      await expect(fetch(`${base}/metrics`)).rejects.toThrow();
    });
  });
});
