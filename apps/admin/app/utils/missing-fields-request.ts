import { escapeMarkdownText } from '@tasuke/sdk';
import type { ReplySettings } from '@tasuke/sdk';
import { emailAskOf } from './missing-fields-suggestion';
import type { FieldRow } from './ticket-custom-fields';

/**
 * ADR-0145 §8: what «Pedir al cliente» writes for the agent: an ordinary reply that names the required fields the ticket misses. The link to complete them is an option of the
 * reply, not part of its text, so the text reads the same without it.
 */

/** The names of the missing fields the customer is asked for: never the ones the product fills or suggests, which the customer of an e-mail does not know. */
export const askedFields = (missing: readonly FieldRow[]): string[] => missing.filter((row) => row.field !== undefined && emailAskOf(row.field) === 'ASKED').map((row) => row.label);

/** The words of the suggested reply, in the language the product writes to its customers in (not the panel's): the agent reads and changes them before sending. */
const WORDS: Readonly<Record<ReplySettings['customerLanguage'], { readonly opening: (number: string) => string; readonly closing: string }>> = {
  es: { opening: (number) => `Hola, para avanzar con tu consulta ${number} necesitamos estos datos:`, closing: 'Puedes enviarlos respondiendo a este correo.' },
  en: { opening: (number) => `Hi, to move forward with your request ${number} we need this information:`, closing: 'You can send it by replying to this email.' },
};

/** The suggested reply, as markdown of the messages' subset. A name is written as it is, on one line, whatever signs it has. */
export function missingFieldsText(labels: readonly string[], number: string, language: ReplySettings['customerLanguage']): string {
  const { opening, closing } = WORDS[language];
  const list = labels.map((label) => `- ${escapeMarkdownText(label.replace(/\s+/g, ' ').trim())}`).join('\n');
  return `${opening(escapeMarkdownText(number))}\n\n${list}\n\n${closing}`;
}
