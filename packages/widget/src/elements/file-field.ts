import { CUSTOMER_ATTACHMENT_RULES } from '@tasuke/sdk';

/**
 * ADR-0143 §2, §12: what a `FILE` custom field accepts, as the widget helps the customer with it. The categories are the API's (`IMAGE`, `PDF`, `DOCUMENT`,
 * `SPREADSHEET`, `PRESENTATION`, `VIDEO`, `OTHER`); the extensions of each are only a hint for the file dialog and the first check before uploading: the API reads the
 * type from the content and decides.
 */
const CATEGORY_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  IMAGE: ['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'gif', 'webp', 'heic', 'heif'],
  PDF: ['pdf'],
  DOCUMENT: ['docx', 'odt', 'txt', 'text'],
  SPREADSHEET: ['xlsx', 'ods', 'csv'],
  PRESENTATION: ['pptx', 'odp'],
  VIDEO: ['webm', 'mp4', 'm4v'],
};

/** The extensions of the installation's default list that no other category names: `OTHER` is the rest. */
const OTHER_EXTENSIONS = CUSTOMER_ATTACHMENT_RULES.extensions.filter((extension) => !Object.values(CATEGORY_EXTENSIONS).some((list) => list.includes(extension)));

/** The extensions the categories cover, in the order of the default list; no categories means any type the list allows. */
export function extensionsOfCategories(accepts: readonly string[] | undefined): readonly string[] {
  if (accepts === undefined || accepts.length === 0) return CUSTOMER_ATTACHMENT_RULES.extensions;
  const named = new Set(accepts.flatMap((category) => (category === 'OTHER' ? OTHER_EXTENSIONS : (CATEGORY_EXTENSIONS[category] ?? []))));
  return CUSTOMER_ATTACHMENT_RULES.extensions.filter((extension) => named.has(extension));
}

/** The `accept` of the file dialog of a field: a help only. */
export const acceptOfCategories = (accepts: readonly string[] | undefined): string => extensionsOfCategories(accepts).map((extension) => `.${extension}`).join(',');

/** The field the picker is drawn for: its limit, and the categories it accepts. */
export interface FileFieldShape {
  readonly type: string;
  readonly maxFiles?: number | undefined;
  readonly accepts?: readonly string[] | undefined;
}

export const isFileField = (field: Pick<FileFieldShape, 'type'>): boolean => field.type === 'FILE';

/** How many files a FILE field admits (1 when the API did not say). */
export const maxFilesOf = (field: FileFieldShape): number => field.maxFiles ?? 1;
