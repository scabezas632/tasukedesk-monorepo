import { mentionReplacer } from '../../domain/mentions.js';
import { WORDS, type DataFileLanguage } from './data-file-words.js';

/** A sign written as in an address of the web. */
const ENCODED = /%[0-9a-f]{2}/iu;
/** An address may carry another one inside, to go back to. */
const MAX_DEPTH = 3;

function decodedSigns(signs: string): string {
  try {
    return decodeURIComponent(signs);
  } catch {
    return signs.replace(/%[2-7][0-9a-f]/gi, (sign) => String.fromCharCode(Number.parseInt(sign.slice(1), 16))); // the ones that are no text stay as they are
  }
}

function decoded(text: string): string {
  let before = text;
  for (let depth = 1; depth <= MAX_DEPTH; depth += 1) {
    const after = before.replace(/(?:%[0-9a-f]{2})+/gi, decodedSigns);
    if (after === before) break;
    before = after;
  }
  return before;
}

/**
 * ADR-0191 §3: takes the other people of a ticket out of a text of it, also where an address of the web carries them in its own signs; one that names nobody stays as it was
 * written. `own`: the names and the addresses of the person, which stay.
 */
export function withoutOthers(others: readonly string[], language: DataFileLanguage, own: readonly string[] = []): (text: string) => string {
  const replaced = mentionReplacer(others, WORDS[language].otherPerson, own);
  return (text) =>
    replaced(
      text.replace(/\S+/gu, (word) => {
        if (!ENCODED.test(word)) return word;
        const read = decoded(word);
        const clean = replaced(read);
        return clean === read ? word : clean;
      }),
    );
}
