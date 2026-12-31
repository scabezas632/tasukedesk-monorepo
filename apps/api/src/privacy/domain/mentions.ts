/** Of a name or an address: a shorter one is part of half the texts. */
const SHORTEST = 3;
/** How much of the text is shown on each side. */
const AROUND = 70;

const withoutMarks = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const literal = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

/**
 * ADR-0191 §4: finds where a text names somebody, by their full name or an address, whatever its accents, its case and its spaces, and answers what is around it. A first name
 * alone is not looked for: it is of too many people.
 */
export function mentionFinder(terms: ReadonlyArray<string | null>): (text: string) => string | undefined {
  const wanted = terms.map((term) => withoutMarks(term ?? '').trim()).filter((term) => term.length >= SHORTEST);
  if (wanted.length === 0) return () => undefined;
  const any = wanted.map((term) => term.split(/\s+/).map(literal).join('\\s+')).join('|');
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, 'u');

  return (text) => {
    const letters = [...text.normalize('NFC')];
    const plain = letters.map(withoutMarks);
    const found = pattern.exec(plain.join(''));
    if (found === null) return undefined;
    const from = letterAt(plain, found.index);
    const to = letterAt(plain, found.index + found[0].length);
    const around = letters.slice(Math.max(0, from - AROUND), to + AROUND).join('').replace(/\s+/g, ' ').trim();
    return `${from > AROUND ? '…' : ''}${around}${to + AROUND < letters.length ? '…' : ''}`;
  };
}

/** Which letter of the original is at a place of the plain text: a letter may be written with more or fewer signs there. */
function letterAt(plain: readonly string[], place: number): number {
  let read = 0;
  const index = plain.findIndex((letter) => {
    read += letter.length;
    return read > place;
  });
  return index === -1 ? plain.length : index;
}
