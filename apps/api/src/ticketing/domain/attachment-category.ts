import { FileCategory } from '../../shared/kernel/file-category.js';
import { AttachmentType } from './attachment-type.js';

/** ADR-0143 §2: the category of each type of the list of ADR-0049 §3 that is not `OTHER`. Anything else (`eml`, `log`, `zip`, `mpp`, a type added later) is `OTHER`. */
const CATEGORY_OF: Readonly<Partial<Record<AttachmentType, FileCategory>>> = Object.freeze({
  [AttachmentType.PNG]: FileCategory.IMAGE,
  [AttachmentType.JPEG]: FileCategory.IMAGE,
  [AttachmentType.GIF]: FileCategory.IMAGE,
  [AttachmentType.WEBP]: FileCategory.IMAGE,
  [AttachmentType.HEIC]: FileCategory.IMAGE,
  [AttachmentType.BMP]: FileCategory.IMAGE,
  [AttachmentType.TIFF]: FileCategory.IMAGE,
  [AttachmentType.AVIF]: FileCategory.IMAGE,
  [AttachmentType.PDF]: FileCategory.PDF,
  [AttachmentType.DOCX]: FileCategory.DOCUMENT,
  [AttachmentType.ODT]: FileCategory.DOCUMENT,
  [AttachmentType.TXT]: FileCategory.DOCUMENT,
  [AttachmentType.XLSX]: FileCategory.SPREADSHEET,
  [AttachmentType.XLS]: FileCategory.SPREADSHEET,
  [AttachmentType.ODS]: FileCategory.SPREADSHEET,
  [AttachmentType.CSV]: FileCategory.SPREADSHEET,
  [AttachmentType.PPTX]: FileCategory.PRESENTATION,
  [AttachmentType.ODP]: FileCategory.PRESENTATION,
  [AttachmentType.WEBM]: FileCategory.VIDEO,
  [AttachmentType.MP4]: FileCategory.VIDEO,
});

/**
 * ADR-0143 §2: the category of a file, from the type detected by its content (never its extension). A category never widens the installation's allowlist: it only
 * names a group of the types the installation already allows, so a `FILE` field accepts a file when this category is one of its `accepts` (or it has none).
 */
export function attachmentCategoryOf(type: AttachmentType): FileCategory {
  return CATEGORY_OF[type] ?? FileCategory.OTHER;
}
