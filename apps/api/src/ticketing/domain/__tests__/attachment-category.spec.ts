import { describe, expect, it } from 'vitest';
import { fileCategorySchema } from '@tasuke/contracts';
import { FILE_CATEGORIES } from '../../../shared/kernel/file-category.js';
import { ATTACHMENT_TYPES } from '../attachment-type.js';
import type { AttachmentType } from '../attachment-type.js';
import { attachmentCategoryOf } from '../attachment-category.js';

describe('attachmentCategoryOf (ADR-0143 §2: the category of a file comes from its type, detected by content)', () => {
  it('keeps the categories equal to the contracts list, in the same order', () => {
    expect(fileCategorySchema.options).toEqual([...FILE_CATEGORIES]);
  });

  it.each<[AttachmentType, string]>([
    ['png', 'IMAGE'],
    ['jpeg', 'IMAGE'],
    ['gif', 'IMAGE'],
    ['webp', 'IMAGE'],
    ['heic', 'IMAGE'],
    ['bmp', 'IMAGE'],
    ['tiff', 'IMAGE'],
    ['avif', 'IMAGE'],
    ['pdf', 'PDF'],
    ['docx', 'DOCUMENT'],
    ['odt', 'DOCUMENT'],
    ['txt', 'DOCUMENT'],
    ['xlsx', 'SPREADSHEET'],
    ['ods', 'SPREADSHEET'],
    ['csv', 'SPREADSHEET'],
    ['xls', 'SPREADSHEET'],
    ['pptx', 'PRESENTATION'],
    ['odp', 'PRESENTATION'],
    ['webm', 'VIDEO'],
    ['mp4', 'VIDEO'],
    ['eml', 'OTHER'],
    ['log', 'OTHER'],
    ['zip', 'OTHER'],
    ['mpp', 'OTHER'],
  ])('puts %s in %s', (type, category) => {
    expect(attachmentCategoryOf(type)).toBe(category);
  });

  it('gives every type of the installation a category, so a type added later is at least OTHER', () => {
    for (const type of ATTACHMENT_TYPES) expect(FILE_CATEGORIES).toContain(attachmentCategoryOf(type));
    expect(attachmentCategoryOf('7z' as AttachmentType)).toBe('OTHER');
  });
});
