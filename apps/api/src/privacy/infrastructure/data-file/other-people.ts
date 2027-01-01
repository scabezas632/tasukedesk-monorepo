import { mentionReplacer } from '../../domain/mentions.js';
import { WORDS, type DataFileLanguage } from './data-file-words.js';

/** ADR-0191 §3: takes the other people of a ticket out of a text of it. */
export function withoutOthers(others: readonly string[], language: DataFileLanguage): (text: string) => string {
  return mentionReplacer(others, WORDS[language].otherPerson);
}
