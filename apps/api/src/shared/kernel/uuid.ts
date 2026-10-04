const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Ids are canonical lowercase UUID text: the id generator emits it, the stores hand it back, events and the domain use
 * it. A domain invariant ("this is an id") demands exactly that form; there is one regex, here, instead of one per file.
 */
export const isCanonicalUuid = (value: string): boolean => UUID.test(value);

/**
 * What an adapter does with an id it was handed (a port argument, later a path or a body): UUID text is case
 * insensitive, so another spelling of an existing id must find the same row. `undefined` means "not an id": the store
 * would throw on it (BSON UUIDs), so callers answer "not found" without asking.
 */
export const canonicalUuid = (value: string): string | undefined => {
  const lower = value.toLowerCase();
  return UUID.test(lower) ? lower : undefined;
};
