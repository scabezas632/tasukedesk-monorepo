/**
 * The words of a text, to find an agent by name. The rules are those of the search of contacts (`searchTokens`, which identity cannot import): words of letters and
 * digits, without accents, in lower case. An agent has no stored search key, so the store matches these words against the name itself. They are PERSONAL DATA: never logged.
 */
export const nameWords = (text: string): string[] => [
  ...new Set(
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== ''),
  ),
];
