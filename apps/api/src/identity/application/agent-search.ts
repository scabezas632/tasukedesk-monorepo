/** A text without accents, in lower case. What has no mark is put back together: apart, a syllable of Korean is its letters, which no name is written with. */
export const withoutMarks = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase();

/**
 * The words of a text, to find an agent by name. The rules are those of the search of contacts (`searchTokens`, which identity cannot import): words of letters and
 * digits, without accents, in lower case. An agent has no stored search key, so the store matches these words against the name itself. They are PERSONAL DATA: never logged.
 */
export const nameWords = (text: string): string[] => [
  ...new Set(
    withoutMarks(text)
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== ''),
  ),
];
