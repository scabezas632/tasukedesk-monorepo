/**
 * «Persona eliminada» (ADR-0191 §4): who every erased ticket points to, the same one for everybody, so that nobody tells which ones were of the same person. It is no
 * contact: no document has this id. The address is under a domain that can never exist (RFC 2606) and of a machine (`isSystemAddress`), so no notice leaves for it. The
 * name is for whoever reads the raw data: the panel has its own words, by `erasedAt`.
 */
export const ERASED_PERSON = Object.freeze({ id: '00000000-0000-7000-8000-000000000000', displayName: 'Erased person', email: 'noreply@erased.invalid' });
