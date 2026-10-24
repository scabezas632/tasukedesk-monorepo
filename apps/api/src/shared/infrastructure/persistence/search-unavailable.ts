/**
 * The store cannot run a search (ADR-0082): a MongoDB without Atlas Search (Community, mongodb-memory-server) refuses `$search` and `$listSearchIndexes`.
 * An infrastructure fault, not a business outcome, so it is thrown and never a `Result` (errors-and-results): the search adapter that expects it catches
 * this one class and falls back to the text indexes; anywhere else it is a 500 like any other store failure. The message is static: never the search text.
 */
export class SearchUnavailableError extends Error {
  constructor(options: { readonly cause: unknown }) {
    super('The store cannot run an Atlas Search query', options);
    this.name = 'SearchUnavailableError';
  }
}

/**
 * Server codes of a MongoDB without search: UnrecognizedPipelineStage (an old server that does not know `$search`), CommandNotSupported and
 * SearchNotEnabled (a server that knows it but has no search behind it, `mongot`: what MongoDB 8.2 Community answers to both stages).
 */
const NO_SEARCH_CODES: ReadonlySet<number> = new Set([40324, 115, 31082]);

/** Did the store refuse a `$search` or `$listSearchIndexes` because it has no search, as opposed to failing (network, timeout, a bad query)? */
export function isSearchUnavailable(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code } = error as { code?: unknown };
  return typeof code === 'number' && NO_SEARCH_CODES.has(code);
}
