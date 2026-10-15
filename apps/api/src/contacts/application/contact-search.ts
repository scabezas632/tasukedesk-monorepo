/**
 * The search keys of a contact's name (ADR-0057 "Consecuencias": search without regard to letter case or accents). A name is cut into words of letters and digits, each
 * without its accents and in lower case; a search matches a contact when every word typed is the beginning of one of the words of its name. The same function cuts the
 * name when it is stored and the text when it is searched, so the two cannot drift apart. The words are PERSONAL DATA: they are stored beside the name, never logged.
 */
const MAX_NAME_TOKENS = 32;

export function searchTokens(text: string): string[] {
  const words = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');
  return [...new Set(words)].slice(0, MAX_NAME_TOKENS);
}
