import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scheduler } from '../src/shared/application/scheduler.js';
import { MetricsLifecycle } from '../src/shared/infrastructure/metrics/metrics.lifecycle.js';
import { SCHEDULER } from '../src/shared/infrastructure/scheduling/scheduling.tokens.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';

const CANARY_EMAIL = 'canary-1@example.test';
const CANARY_ID = '0190f3a2-0000-7000-8000-00000000c0de';

/** Every label value of the exposition: what PII scans look at. */
const labelValues = (text: string): string[] => [...text.matchAll(/="([^"]*)"/g)].map((match) => match[1] ?? '');

describe('operational metrics (SP-14): an internal port of their own, in the Prometheus text format', () => {
  let testApp: TestApp;
  let scrape: () => Promise<string>;

  beforeAll(async () => {
    // No runner here: a due task stays due, and the backlog gauge has something to report (read before the first scrape: the gauges cache 15 s).
    testApp = await createTestApp({ metrics: { enabled: true, host: '127.0.0.1', port: 0 }, scheduler: { enabled: false } });
    await testApp.get<Scheduler>(SCHEDULER).schedule({ type: 'metrics.probe', payload: {}, runAt: new Date(Date.now() - 60_000) });
    // The probe of the attachment store runs at boot without holding it: under load the first scrape could come before it ends, and the gauges cache what
    // that scrape read. The readiness check awaits the probe, so the gauge has its outcome before any scrape.
    await request(testApp.app.getHttpServer()).get('/v1/health/ready').expect(200);
    const port = testApp.app.get(MetricsLifecycle).port;
    if (port === undefined) throw new Error('The metrics server did not start');
    scrape = async () => {
      const response = await fetch(`http://127.0.0.1:${String(port)}/metrics`);
      expect(response.status).toBe(200);
      return response.text();
    };
  });

  afterAll(async () => {
    await testApp.close();
  });

  const http = () => request(testApp.app.getHttpServer());

  it('counts the requests of the API by route template and status class, never by the path that was sent', async () => {
    await http().get('/v1/health').expect(200);
    // Refused without a session (which status depends on the sign-in configuration of the app): the series is the route's, whatever it answered.
    const ticket = await http().get(`/v1/tickets/${CANARY_ID}`);
    expect(ticket.status).toBeGreaterThanOrEqual(400);
    await http().get(`/v1/contacts/${CANARY_EMAIL}?email=${CANARY_EMAIL}`).expect((res) => expect(res.status).toBeGreaterThanOrEqual(400));
    await http().get(`/v1/nothing-here/${CANARY_EMAIL}`).expect(404);

    const text = await scrape();
    expect(text).toMatch(/^tasuke_http_server_request_duration_seconds_count\{method="GET",route="\/v1\/health",status_class="2xx"\} 1$/m);
    expect(text).toMatch(/^tasuke_http_server_request_duration_seconds_count\{method="GET",route="\/v1\/tickets\/:[A-Za-z]+",status_class="[45]xx"\} 1$/m);
    expect(text).toMatch(/^tasuke_http_server_request_duration_seconds_count\{method="GET",route="unmatched",status_class="4xx"\} [1-9]\d*$/m);
  });

  it('exposes the scheduler and outbox gauges of the installation, read from the database on the scrape', async () => {
    const text = await scrape();
    expect(text).toMatch(/^tasuke_scheduler_due_tasks\{type="metrics.probe"\} 1$/m);
    expect(text).toMatch(/^tasuke_scheduler_oldest_due_task_age_seconds\{type="metrics.probe"\} (6\d|[7-9]\d|\d{3,})(\.\d+)?$/m);
    expect(text).toMatch(/^tasuke_outbox_pending_events \d+$/m);
    expect(text).toMatch(/^tasuke_outbox_oldest_due_event_age_seconds [\d.]+$/m);
    expect(text).toMatch(/^tasuke_outbox_failed_events 0$/m);
  });

  it('exposes the migrations pending at boot, the mailboxes by status and the last probe of the attachment store', async () => {
    const text = await scrape();
    expect(text).toMatch(/^tasuke_migrations_pending 0$/m);
    expect(text).toMatch(/^tasuke_email_mailboxes\{status="CONNECTED"\} 0$/m);
    expect(text).toMatch(/^tasuke_email_mailboxes\{status="DISCONNECTED"\} 0$/m);
    expect(text).toMatch(/^tasuke_attachment_store_up 1$/m);
  });

  it('never carries an address, an id or anything personal in a label (golden rule 7)', async () => {
    const values = labelValues(await scrape());
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) {
      expect(value).not.toMatch(/@/);
      expect(value).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
      expect(value).not.toMatch(/\d{6,}/);
      expect(value).not.toContain('canary');
    }
  });

  it('is never served on the API port', async () => {
    await http().get('/metrics').expect(404);
    await http().get('/v1/metrics').expect(404);
  });
});

describe('operational metrics off (the default)', () => {
  it('opens no metrics port', async () => {
    const testApp = await createTestApp();
    try {
      expect(testApp.app.get(MetricsLifecycle).port).toBeUndefined();
    } finally {
      await testApp.close();
    }
  });
});
