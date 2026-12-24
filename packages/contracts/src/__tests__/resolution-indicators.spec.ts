import { describe, expect, it } from 'vitest';
import { resolutionIndicatorsQuerySchema, resolutionIndicatorsSchema } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const query = (input: Record<string, unknown>) => resolutionIndicatorsQuerySchema.safeParse({ date: '2026-12-22', ...input });

describe('the query of the resolution indicators (ADR-0165)', () => {
  it('takes the date alone, with no filter', () => {
    expect(query({}).data).toEqual({ date: '2026-12-22' });
  });

  it('takes one tag or several, each once', () => {
    expect(query({ tag: 'Billing' }).data?.tag).toEqual(['Billing']);
    expect(query({ tag: ['Billing', 'Access, VPN', 'Billing'] }).data?.tag).toEqual(['Billing', 'Access, VPN']);
  });

  it('takes up to 20 tags, and refuses more, none or an empty name', () => {
    const names = (count: number) => Array.from({ length: count }, (_, n) => `tag ${n}`);
    expect(query({ tag: names(20) }).success).toBe(true);
    expect(query({ tag: names(21) }).success).toBe(false);
    expect(query({ tag: [] }).success).toBe(false);
    expect(query({ tag: '' }).success).toBe(false);
  });

  it('takes a product id to leave out, and refuses any other text', () => {
    expect(query({ excludeRequestsTo: PRODUCT }).data?.excludeRequestsTo).toBe(PRODUCT);
    expect(query({ excludeRequestsTo: 'other' }).success).toBe(false);
  });

  it.each([undefined, '', '2026-02-30', '1999-12-31', 'yesterday'])('refuses the date "%s"', (date) => {
    expect(resolutionIndicatorsQuerySchema.safeParse({ date }).success).toBe(false);
  });
});

describe('the resolution indicators (ADR-0165)', () => {
  const tally = { resolvedCount: 1, sla: { onTimeCount: 1, breachedCount: 0 }, timeInStatus: [{ category: 'OPEN', ticketCount: 1, seconds: 60 }] };
  const answer = {
    productId: PRODUCT,
    date: '2026-12-22',
    timeZone: 'America/Santiago',
    from: '2026-12-22T03:00:00.000Z',
    to: '2026-12-23T03:00:00.000Z',
    total: tally,
    byTopic: [{ topicId: null, name: null, ...tally }],
  };

  it('takes counts by topic, with and without a topic', () => {
    expect(resolutionIndicatorsSchema.parse(answer)).toEqual(answer);
  });

  it('refuses a category that is not one of work, and a negative count', () => {
    const withTotal = (total: unknown) => resolutionIndicatorsSchema.safeParse({ ...answer, total }).success;
    expect(withTotal({ ...tally, timeInStatus: [{ category: 'SOLVED', ticketCount: 1, seconds: 1 }] })).toBe(false);
    expect(withTotal({ ...tally, resolvedCount: -1 })).toBe(false);
  });
});
