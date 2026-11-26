import { describe, expect, it } from 'vitest';
import { MESSAGES_SEARCH_INDEX } from '../message-search-index.js';

describe('MESSAGES_SEARCH_INDEX', () => {
  // A contract of its own (ADR-0082 §4, §6 phase B): Atlas Search indexes are not in `listIndexes`, so the index audit never sees this one.
  // ADR-0104 §6: the visibility and the product are filters of the index too, so a restricted search (the MCP's) filters its candidates in `$search` itself.
  it('is a static index with the tenant, the product (UUID) and the visibility (token) as filters and the body in Spanish, without autocomplete', () => {
    expect(MESSAGES_SEARCH_INDEX).toEqual({
      name: 'messages_search',
      definition: {
        mappings: {
          dynamic: false,
          fields: {
            tenantId: { type: 'uuid' },
            productId: { type: 'uuid' },
            visibility: { type: 'token' },
            pii: { type: 'document', dynamic: false, fields: { body: { type: 'string', analyzer: 'lucene.spanish' } } },
          },
        },
      },
    });
  });
});
