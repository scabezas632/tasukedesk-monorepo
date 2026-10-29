import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { companySuggestionListSchema, companySuggestionSchema, listCompanySuggestionsQuerySchema } from '../index.js';

const aSuggestion = { domain: 'acme.example.com', contactCount: 12, dismissed: false };

describe('companySuggestionSchema (ADR-0092 §3: what the organization admin reads of a suggestion)', () => {
  it('is the domain, how many contacts of it have no company, and whether it was dismissed', () => {
    expect(companySuggestionSchema.parse(aSuggestion)).toEqual(aSuggestion);
    expect(companySuggestionSchema.parse({ ...aSuggestion, dismissed: true }).dismissed).toBe(true);
  });

  // A response schema is an allowlist: never the contacts of the domain, their names or addresses, nor the id the audit trail keeps (ADR-0092 §3).
  it('strips what it does not declare', () => {
    expect(JSON.stringify(companySuggestionSchema.parse({ ...aSuggestion, id: 'x', contactIds: ['y'], emails: ['jane@acme.example.com'] }))).not.toMatch(/id|jane/);
  });

  it.each([
    ['no contact', { contactCount: 0 }],
    ['a count that is not whole', { contactCount: 1.5 }],
    ['no domain', { domain: undefined }],
    ['a flag that is not a boolean', { dismissed: 'no' }],
  ])('refuses %s', (_, change) => {
    expect(companySuggestionSchema.safeParse({ ...aSuggestion, ...change }).success).toBe(false);
  });

  it('declares named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(companySuggestionSchema)?.id).toBe('CompanySuggestion');
    expect(z.globalRegistry.get(companySuggestionListSchema)?.id).toBe('CompanySuggestionList');
  });
});

describe('companySuggestionListSchema and listCompanySuggestionsQuerySchema (GET /v1/company-suggestions)', () => {
  it('is a page: the suggestions, and where the next one begins (null on the last)', () => {
    expect(companySuggestionListSchema.parse({ items: [aSuggestion], nextCursor: null })).toEqual({ items: [aSuggestion], nextCursor: null });
    expect(companySuggestionListSchema.safeParse({ items: [aSuggestion] }).success).toBe(false);
  });

  it('reads the page and whether to include the dismissed ones from the query string (text)', () => {
    expect(listCompanySuggestionsQuerySchema.parse({})).toEqual({});
    expect(listCompanySuggestionsQuerySchema.parse({ includeDismissed: 'true', limit: '10', cursor: 'abc' })).toEqual({ includeDismissed: true, limit: 10, cursor: 'abc' });
    expect(listCompanySuggestionsQuerySchema.parse({ includeDismissed: 'false' }).includeDismissed).toBe(false);
  });

  it('refuses what nobody declared and values it cannot read', () => {
    for (const query of [{ limit: '0' }, { limit: '101' }, { cursor: '' }, { includeDismissed: 'maybe' }, { domain: 'acme.example.com' }]) {
      expect(listCompanySuggestionsQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
  });
});
