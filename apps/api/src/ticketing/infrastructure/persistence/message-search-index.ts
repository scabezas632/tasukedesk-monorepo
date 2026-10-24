/**
 * ADR-0082 §6 phase B: the Atlas Search index of `messages`, which `AtlasTicketSearch` queries through `TenantScopedCollection.searchIds` and the engine setting
 * creates per tenant location next to `TICKETS_SEARCH_INDEX`. Static (`dynamic: false`): the tenant and the body only, never the author or any other field.
 *
 * - `tenantId` is a filter of the index (a BSON UUID, so `uuid`), so the tenant is never a post-filter. Messages have no product of their own: the scope and
 *   the filters of the list apply when the tickets they name are read back.
 * - `pii.body` is Spanish words, stemmed with accents folded, searched with one typo per word. No autocomplete: prefixes of every body would make the index
 *   much larger than the tickets', for a search whose prefixes the subject and the excerpt already serve.
 *
 * Atlas Search indexes are not in `listIndexes`, so the index audit never sees this one: its unit spec pins the definition.
 */
export const MESSAGES_SEARCH_INDEX = {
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
} as const;
