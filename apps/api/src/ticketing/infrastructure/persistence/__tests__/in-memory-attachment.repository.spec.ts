import { describe } from 'vitest';
import { InMemoryAttachmentRepository } from '../../../../../test/in-memory/in-memory-attachment.repository.js';
import { attachmentRepositoryContract } from './attachment.repository.contract.js';

describe('InMemoryAttachmentRepository', () => {
  attachmentRepositoryContract(() => {
    const repository = new InMemoryAttachmentRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve() });
  });
});
