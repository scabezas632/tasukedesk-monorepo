import { FileCategory } from '../../shared/kernel/file-category.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import type { TicketSnapshot } from '../domain/ticket.js';
import { customFieldValuesAfter, missingCustomerFields } from '../domain/ticket-custom-fields.js';
import type { CustomFieldDefinition, CustomFieldFormEntry } from '../domain/ticket-custom-fields.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';

/**
 * ADR-0145: the required fields the customer is asked for that a ticket misses now, in form order, with its topic and its values as they are. None for a ticket in
 * triage. The options of a HOST field are the caller's to give here, so the form answers it; the domain then leaves it out, as it does any field only the product knows.
 */
export async function missingCustomerFieldsOf(forms: Pick<CustomFieldFormDirectory, 'formOf'>, ticket: Pick<TicketSnapshot, 'productId' | 'topicId' | 'customFields'>): Promise<CustomFieldFormEntry[]> {
  if (ticket.productId === null) return [];
  const form = await forms.formOf({ productId: ticket.productId, topicId: ticket.topicId, values: customFieldValuesAfter(ticket.customFields, {}), hostOptions: 'LABELLED' });
  return missingCustomerFields(form, ticket.customFields);
}

interface FileWords {
  readonly one: string;
  readonly upTo: (count: number) => string;
  readonly categories: Readonly<Record<FileCategory, string>>;
}

/** How a FILE field says what it takes, in the language of the product's customer. */
const FILE_WORDS: Readonly<Record<CustomerLanguage, FileWords>> = Object.freeze({
  es: {
    one: '1 archivo',
    upTo: (count: number) => `hasta ${count} archivos`,
    categories: { IMAGE: 'imágenes', PDF: 'PDF', DOCUMENT: 'documentos', SPREADSHEET: 'hojas de cálculo', PRESENTATION: 'presentaciones', VIDEO: 'videos', OTHER: 'otros' },
  },
  en: {
    one: '1 file',
    upTo: (count: number) => `up to ${count} files`,
    categories: { IMAGE: 'images', PDF: 'PDF', DOCUMENT: 'documents', SPREADSHEET: 'spreadsheets', PRESENTATION: 'presentations', VIDEO: 'videos', OTHER: 'others' },
  },
});

/** A name or a help the admin wrote over several lines is one line here: each field is one item of the list. */
const inOneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

function filesText(definition: CustomFieldDefinition, language: CustomerLanguage): string | undefined {
  if (definition.type !== 'FILE') return undefined;
  const words = FILE_WORDS[language];
  const count = definition.maxFiles ?? 1;
  const types = new Intl.ListFormat(language, { type: 'disjunction' }).format((definition.accepts ?? []).map((category) => words.categories[category]));
  return [count === 1 ? words.one : words.upTo(count), types].filter((part) => part !== '').join(', ');
}

function fieldLine(entry: CustomFieldFormEntry, language: CustomerLanguage): string {
  const { definition } = entry;
  if (definition === undefined) return `- ${entry.key}`;
  const help = definition.help === null ? '' : inOneLine(definition.help);
  const files = filesText(definition, language);
  const detail = help === '' ? (files ?? '') : files === undefined ? help : `${help} (${files})`;
  return `- ${inOneLine(definition.label)}${detail === '' ? '' : `: ${detail}`}`;
}

/**
 * ADR-0145 §2: the text of `{{ticket.missingFields}}`: one line per field, in the order given, with its name, its help and, for a FILE field, how many files and of
 * what type. Only what the admin wrote for the customer and the widget already shows: never a value, a message nor internal data (golden rule 1).
 */
export const missingFieldsText = (fields: readonly CustomFieldFormEntry[], language: CustomerLanguage): string => fields.map((entry) => fieldLine(entry, language)).join('\n');
