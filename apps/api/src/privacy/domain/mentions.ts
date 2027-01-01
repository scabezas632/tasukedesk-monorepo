/** Of a name or an address: a shorter one is part of half the texts. */
const SHORTEST = 3;
/** How much of the text is shown on each side. */
const AROUND = 70;

const withoutMarks = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const literal = (text: string): string => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

const wantedOf = (terms: ReadonlyArray<string | null>, shortest: number): string[] => terms.map((term) => withoutMarks(term ?? '').trim()).filter((term) => term.length >= shortest);

/** Any of them as whole words, over a plain text. `between`: what may separate the words of one. */
function anyOf(wanted: readonly string[], between: (term: string) => string, flags: string): RegExp {
  const any = wanted.map((term) => term.split(new RegExp(between(term), 'u')).filter(Boolean).map(literal).join(between(term))).join('|');
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, flags);
}

/**
 * ADR-0191 §4: finds where a text names somebody, by their full name or an address, whatever its accents, its case and its spaces, and answers what is around it. A first name
 * alone is not looked for: it is of too many people.
 */
export function mentionFinder(terms: ReadonlyArray<string | null>): (text: string) => string | undefined {
  const wanted = wantedOf(terms, SHORTEST);
  if (wanted.length === 0) return () => undefined;
  const pattern = anyOf(wanted, () => '\\s+', 'u');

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

/** What may join the words of a name where it is replaced, as in the name of a file or in an address of the web. An address has no words. */
const joinedBy = (term: string): string => (term.includes('@') ? '\\s+' : '[\\s_.+\\-]+');
const wordsOf = (term: string): string => term.split(new RegExp(joinedBy(term), 'u')).filter(Boolean).join(' ');

/**
 * ADR-0191 §3: puts `word` where a text names one of them, the longest first. Unlike the finder, a name of two letters counts, and the words of a name may be joined as in the
 * name of a file: what is left of somebody else is worse than a word replaced in vain. `kept`: the names and addresses that stay as they are, though one of the others is part of
 * them.
 */
export function mentionReplacer(terms: ReadonlyArray<string | null>, word: string, kept: ReadonlyArray<string | null> = []): (text: string) => string {
  const wanted = wantedOf(terms, 2);
  if (wanted.length === 0) return (text) => text;
  const own = wantedOf(kept, 2);
  const stays = new Set(own.map(wordsOf));
  const pattern = anyOf([...own, ...wanted].sort((one, other) => other.length - one.length), joinedBy, 'gu');

  return (text) => {
    const letters = [...text.normalize('NFC')];
    const plain = letters.map(withoutMarks);
    const found = [...plain.join('').matchAll(pattern)].filter(([match]) => !stays.has(wordsOf(match)));
    if (found.length === 0) return text;
    let result = '';
    let done = 0;
    for (const match of found) {
      const from = letterAt(plain, match.index);
      result += letters.slice(done, from).join('') + word;
      done = letterAt(plain, match.index + match[0].length);
    }
    return result + letters.slice(done).join('');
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
