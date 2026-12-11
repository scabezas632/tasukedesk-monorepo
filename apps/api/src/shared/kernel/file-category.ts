/**
 * ADR-0143 §2: the categories a `FILE` custom field accepts. They group the attachment types of ADR-0049 §3; `OTHER` is the rest of the installation's list. Fixed, in the
 * order the panel lists them. `packages/contracts` (`fileCategorySchema`) repeats them: a test ties both lists.
 */
export const FileCategory = {
  IMAGE: 'IMAGE',
  PDF: 'PDF',
  DOCUMENT: 'DOCUMENT',
  SPREADSHEET: 'SPREADSHEET',
  PRESENTATION: 'PRESENTATION',
  VIDEO: 'VIDEO',
  OTHER: 'OTHER',
} as const;
export type FileCategory = (typeof FileCategory)[keyof typeof FileCategory];
export const FILE_CATEGORIES: readonly FileCategory[] = Object.freeze(Object.values(FileCategory));

/** ADR-0143 §2: a `FILE` field admits 1..10 files; 1 when not given. */
export const MAX_CUSTOM_FIELD_FILES = 10;
