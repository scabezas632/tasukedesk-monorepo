import { describe } from 'vitest';
import { InMemoryCannedResponseAttachmentRepository } from '../../../../../test/fakes/in-memory-canned-response-attachment.repository.js';
import { cannedResponseAttachmentRepositoryContract } from './canned-response-attachment.repository.contract.js';

describe('InMemoryCannedResponseAttachmentRepository', () => {
  cannedResponseAttachmentRepositoryContract(() => Promise.resolve({ repository: new InMemoryCannedResponseAttachmentRepository(), reset: () => Promise.resolve() }));
});
