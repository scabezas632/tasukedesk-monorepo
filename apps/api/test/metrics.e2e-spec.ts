import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MetricsLifecycle } from '../src/shared/infrastructure/metrics/metrics.lifecycle.js';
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
    testApp = await createTestApp({ metrics: { enabled: true, host: '127.0.0.1', port: 0 } });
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
