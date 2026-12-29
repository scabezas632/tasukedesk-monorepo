/**
 * ADR-0143 §2, §12: what a `FILE` custom field accepts, as the widget helps the customer with it. The categories are the API's (`IMAGE`, `PDF`, `DOCUMENT`,
 * `SPREADSHEET`, `PRESENTATION`, `VIDEO`, `OTHER`); the extensions of each are only a hint for the file dialog and the first check before uploading: the API reads the
 * type from the content and decides.
 */
const CATEGORY_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  IMAGE: ['png', 'jpg', 'jpeg', 'jpe', 'jfif', 'gif', 'webp', 'heic', 'heif', 'bmp', 'dib', 'tif', 'tiff', 'avif'],
  PDF: ['pdf'],
  DOCUMENT: ['docx', 'odt', 'txt', 'text'],
  SPREADSHEET: ['xlsx', 'xls', 'ods', 'csv'],
  PRESENTATION: ['pptx', 'odp'],
  VIDEO: ['webm', 'mp4', 'm4v'],
};

/** `OTHER` is every extension no other category names, the types an installation added included. */
const isOther = (extension: string): boolean => !Object.values(CATEGORY_EXTENSIONS).some((list) => list.includes(extension));

/** The extensions of `allowed` (what the installation takes) that the categories cover, in its order; no categories means all of them. */
export function extensionsOfCategories(accepts: readonly string[] | undefined, allowed: readonly string[]): readonly string[] {
  if (accepts === undefined || accepts.length === 0) return allowed;
  return allowed.filter((extension) => accepts.some((category) => (category === 'OTHER' ? isOther(extension) : (CATEGORY_EXTENSIONS[category] ?? []).includes(extension))));
}

/** The field the picker is drawn for: its limit, and the categories it accepts. */
export interface FileFieldShape {
  readonly type: string;
  readonly maxFiles?: number | undefined;
  readonly accepts?: readonly string[] | undefined;
}

export const isFileField = (field: Pick<FileFieldShape, 'type'>): boolean => field.type === 'FILE';

/** How many files a FILE field admits (1 when the API did not say). */
export const maxFilesOf = (field: FileFieldShape): number => field.maxFiles ?? 1;
