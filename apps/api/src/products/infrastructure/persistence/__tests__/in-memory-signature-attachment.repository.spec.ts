import { describe } from 'vitest';
import { InMemorySignatureAttachmentRepository } from '../../../application/__tests__/support/in-memory-signature-attachment.repository.js';
import { signatureAttachmentRepositoryContract } from './signature-attachment.repository.contract.js';

describe('InMemorySignatureAttachmentRepository', () => {
  signatureAttachmentRepositoryContract(() => {
    const repository = new InMemorySignatureAttachmentRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()) });
  });
});
