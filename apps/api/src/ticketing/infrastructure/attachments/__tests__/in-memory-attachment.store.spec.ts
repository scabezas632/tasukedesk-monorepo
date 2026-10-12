import { describe } from 'vitest';
import { InMemoryAttachmentStore } from '../../../../../test/in-memory/in-memory-attachment.store.js';
import { attachmentStoreContract } from './attachment-store.contract.js';

describe('InMemoryAttachmentStore (the twin of the use case tests)', () => {
  attachmentStoreContract(() => new InMemoryAttachmentStore());
});
