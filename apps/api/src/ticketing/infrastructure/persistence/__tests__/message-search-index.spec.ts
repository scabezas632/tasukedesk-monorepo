import { describe, expect, it } from 'vitest';
import { MESSAGES_SEARCH_INDEX } from '../message-search-index.js';

describe('MESSAGES_SEARCH_INDEX', () => {
  // A contract of its own (ADR-0082 §4, §6 phase B): Atlas Search indexes are not in `listIndexes`, so the index audit never sees this one.
  it('is a static index with the tenant as a UUID filter and the body in Spanish, without autocomplete', () => {
    expect(MESSAGES_SEARCH_INDEX).toEqual({
      name: 'messages_search',
      definition: {
        mappings: {
          dynamic: false,
          fields: {
            tenantId: { type: 'uuid' },
            pii: { type: 'document', dynamic: false, fields: { body: { type: 'string', analyzer: 'lucene.spanish' } } },
          },
        },
      },
    });
  });
});
