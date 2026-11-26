/**
 * ADR-0082 §6 phase B: the Atlas Search index of `messages`, which `AtlasTicketSearch` queries through `TenantScopedCollection.searchIds` and the engine setting
 * creates per tenant location next to `TICKETS_SEARCH_INDEX`. Static (`dynamic: false`): the tenant, the product, the visibility and the body only, never the author or any other field.
 *
 * - `tenantId` is a filter of the index (a BSON UUID, so `uuid`), so the tenant is never a post-filter. The scope and the filters of the list apply when the
 *   tickets the messages name are read back.
 * - ADR-0104 §6: `productId` (the product of the ticket, `MessageDoc.productId`, a `uuid`) and `visibility` (a `token`, for an exact `equals`) are filters too, so
 *   a restricted search (the MCP's: `PUBLIC` messages of some products) filters its candidates in `$search` itself, before the cap. Adding them changed the
 *   definition: an organization that already chose Atlas reads the index as `outdated` (its searches fall back to `$text`) until Atlas is chosen again, which
 *   sends this one (ADR-0082 phase C, «Reintentar» in the panel).
 * - `pii.body` is Spanish words, stemmed with accents folded, searched with one typo per word. It is the search form of the body (ADR-0087 §9,
 *   `MessageDoc.pii`): the body of a `PLAIN` message, the text without marks of a `MARKDOWN` one, never its markdown, link addresses or file references. No autocomplete: prefixes of every body would make the index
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
        productId: { type: 'uuid' },
        visibility: { type: 'token' },
        pii: { type: 'document', dynamic: false, fields: { body: { type: 'string', analyzer: 'lucene.spanish' } } },
      },
    },
  },
} as const;
