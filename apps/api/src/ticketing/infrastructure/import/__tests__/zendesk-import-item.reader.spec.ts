import { describe } from 'vitest';
import { InMemoryZendeskImportItemRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { zendeskImportItemReaderContract } from './zendesk-import-item.reader.contract.js';

describe('in-memory Zendesk import item reader', () => {
  zendeskImportItemReaderContract(() => {
    const repository = new InMemoryZendeskImportItemRepository();
    return Promise.resolve({ repository, reader: repository, cleanup: repository, reset: () => Promise.resolve() });
  });
});
