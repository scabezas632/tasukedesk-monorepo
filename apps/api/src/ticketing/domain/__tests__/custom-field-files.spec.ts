import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { checkFieldFileCategories, duplicatedFieldFiles, fileFieldIdsOf } from '../custom-field-files.js';
import { AttachmentNotFoundError, CustomFieldInvalidError } from '../ticketing.errors.js';

const A = '00000000-0000-7000-8000-0000000000a1';
const B = '00000000-0000-7000-8000-0000000000a2';
const C = '00000000-0000-7000-8000-0000000000a3';

describe('the files of a FILE custom field (ADR-0143 §3)', () => {
  describe('fileFieldIdsOf: the ids a request gives a field, canonical and in the order given', () => {
    it('answers the canonical ids of the list', () => {
      expect(expectOk(fileFieldIdsOf('invoice', [A, B.toUpperCase()]))).toEqual([A, B]);
    });

    it('names no file for a value that is not an id (not found, as for the files of a message), whatever else the list holds', () => {
      expectErr(fileFieldIdsOf('invoice', [A, 'boleta.pdf']), AttachmentNotFoundError);
      expectErr(fileFieldIdsOf('invoice', [A, 7]), AttachmentNotFoundError);
    });

    it('refuses the same file twice, whatever its spelling, with TYPE for the key (like a repeated option)', () => {
      expect(expectErr(fileFieldIdsOf('invoice', [A, A.toUpperCase()]), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
    });

    it('refuses a value that is not a list with TYPE', () => {
      expect(expectErr(fileFieldIdsOf('invoice', A), CustomFieldInvalidError).customFieldErrors).toEqual([{ key: 'invoice', reason: 'TYPE' }]);
    });
  });

  describe('duplicatedFieldFiles: a file is in one field at most, and not in the message and a field', () => {
    it('is empty for distinct files', () => {
      expect(duplicatedFieldFiles([{ key: 'invoice', attachmentIds: [A] }, { key: 'plans', attachmentIds: [B] }], [C])).toEqual([]);
    });

    it('names the field that repeats a file of an earlier field, or of the message, in field order', () => {
      expect(duplicatedFieldFiles([{ key: 'invoice', attachmentIds: [A, B] }, { key: 'plans', attachmentIds: [B] }, { key: 'photos', attachmentIds: [C] }], [C])).toEqual([
        { key: 'plans', reason: 'TYPE' },
        { key: 'photos', reason: 'TYPE' },
      ]);
    });
  });

  describe('checkFieldFileCategories: the category of a file must be one the field accepts', () => {
    it('accepts anything when the field names no category, and a file of an accepted one', () => {
      expect(checkFieldFileCategories([{ key: 'plans', accepts: [], categories: ['OTHER', 'VIDEO'] }, { key: 'invoice', accepts: ['IMAGE', 'PDF'], categories: ['PDF', 'IMAGE'] }])).toEqual([]);
    });

    it('names every field that holds a file of another category, once, in field order', () => {
      expect(checkFieldFileCategories([{ key: 'invoice', accepts: ['PDF'], categories: ['PDF', 'IMAGE', 'VIDEO'] }, { key: 'plans', accepts: [], categories: ['VIDEO'] }, { key: 'photos', accepts: ['IMAGE'], categories: ['SPREADSHEET'] }])).toEqual([
        { key: 'invoice', reason: 'TYPE' },
        { key: 'photos', reason: 'TYPE' },
      ]);
    });
  });
});
