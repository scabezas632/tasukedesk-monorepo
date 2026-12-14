import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { FIELD_REQUEST_PATH, withoutFieldRequestLinks } from '../../../../shared/kernel/field-request-link.js';
import { ConfigFieldRequestLink } from '../config-field-request-link.js';

const input = { requestId: '00000000-0000-7000-8000-000000000001', tenantId: TEST_TENANT_ID, expiresAt: new Date('2026-12-28T12:00:00.000Z') };

describe('ConfigFieldRequestLink (ADR-0145 §5)', () => {
  it.each(['https://api.desk.example.com', 'https://api.desk.example.com/'])('joins the public address %s of the API and the token of the request', async (base) => {
    const asked: unknown[] = [];
    const link = new ConfigFieldRequestLink(base, { available: true, issue: (given) => Promise.resolve((asked.push(given), 'a.b.c')) });
    expect(link.canIssue).toBe(true);
    expect(await link.linkFor(input)).toBe(`https://api.desk.example.com${FIELD_REQUEST_PATH}a.b.c`);
    expect(asked).toEqual([input]);
  });

  it('says it cannot make one when the installation has no key', () => {
    expect(new ConfigFieldRequestLink('https://api.desk.example.com', { available: false, issue: () => Promise.reject(new Error('no key')) }).canIssue).toBe(false);
  });

  it('makes a link that inbound mail is cleaned of', async () => {
    const link = new ConfigFieldRequestLink('https://api.desk.example.com', { available: true, issue: () => Promise.resolve('k7Qm2x-n9RtB4s_w8YpZcA') });
    expect(withoutFieldRequestLinks(`> ${await link.linkFor(input)}`, 'text')).toBe('> ');
  });
});
