/** Prefixes of a word (`reemb` finds «reembolso»), accents folded; the standard analyzer, since stemming a gram makes no sense. */
const AUTOCOMPLETE = { type: 'autocomplete', analyzer: 'lucene.standard', tokenization: 'edgeGram', minGrams: 2, maxGrams: 15, foldDiacritics: true } as const;

/** Words of a Spanish text, stemmed with accents folded (`facturacion` finds «Facturación»), plus their prefixes: the same field indexed as two types. */
const SPANISH_TEXT = [{ type: 'string', analyzer: 'lucene.spanish' }, AUTOCOMPLETE] as const;

/**
 * A name of a person (ADR-0082 §6 phase C): its words as they are, with the standard analyzer (a name is no Spanish word: stemming would merge surnames and
 * the stop words would drop particles such as «de»), plus their prefixes with accents folded. A word typed without its accent finds the name through the
 * prefixes and the one typo of the query (`jose` finds «José»).
 */
const PERSON_NAME = [{ type: 'string', analyzer: 'lucene.standard' }, AUTOCOMPLETE] as const;

/**
 * ADR-0082 §1, §4, §6 (phases A and C): the Atlas Search index of `tickets`, which `AtlasTicketSearch` queries through `TenantScopedCollection.searchIds` and the
 * engine setting creates per tenant location. Static (`dynamic: false`): only what a search reads is indexed: the name of the contact, never its address
 * (golden rule 7) or any other personal data. A changed definition is sent again when Atlas is chosen; Atlas rebuilds the index and the searches use the text
 * indexes (`not_ready`) until it is ready again.
 *
 * - `tenantId` and `productId` are filters of the index, so the tenant is never a post-filter. They are BSON UUIDs (binary subtype 4, `uuid-binary.ts`), so their
 *   type is `uuid` (`equals` and `in` on UUIDs), not `token` as the ADR first said: `token` indexes strings only.
 * - `number` is a `token` for an exact match on the whole number (`equals`, which needs `token` for a string) and a `string` for its words (`1042` of
 *   `IBU-1042`), as the `$text` index finds it.
 *
 * Atlas Search indexes are not in `listIndexes`, so the index audit never sees this one: its unit spec pins the definition.
 */
export const TICKETS_SEARCH_INDEX = {
  name: 'tickets_search',
  definition: {
    mappings: {
      dynamic: false,
      fields: {
        tenantId: { type: 'uuid' },
        productId: { type: 'uuid' },
        number: [{ type: 'token' }, { type: 'string', analyzer: 'lucene.standard' }],
        pii: {
          type: 'document',
          dynamic: false,
          fields: {
            subject: SPANISH_TEXT,
            excerpt: SPANISH_TEXT,
          },
        },
        contact: {
          type: 'document',
          dynamic: false,
          fields: { pii: { type: 'document', dynamic: false, fields: { displayName: PERSON_NAME } } },
        },
      },
    },
  },
} as const;
