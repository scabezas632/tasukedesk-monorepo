/** A text cut to a length: the text, and whether it was longer and was cut. */
export interface CutText {
  readonly text: string;
  readonly truncated: boolean;
}

/**
 * ADR-0104 §4 (4): at most `maxLength` characters, counted in code points so that a character (an emoji, any astral one) is never split in two; the whole text
 * without a length. The one rule every text that leaves for an integration is cut by.
 */
export function cutToCodePoints(text: string, maxLength: number | undefined): CutText {
  if (maxLength === undefined) return { text, truncated: false };
  const characters = Array.from(text);
  return characters.length <= maxLength ? { text, truncated: false } : { text: characters.slice(0, maxLength).join(''), truncated: true };
}
