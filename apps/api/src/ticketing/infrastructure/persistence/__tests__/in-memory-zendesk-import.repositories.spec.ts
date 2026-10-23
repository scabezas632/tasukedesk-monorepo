import { describe } from 'vitest';
import { InMemoryZendeskImportConnectionRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-connection.repository.js';
import { InMemoryZendeskImportItemRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { InMemoryZendeskImportRunRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-run.repository.js';
import { zendeskImportConnectionRepositoryContract } from './zendesk-import-connection.repository.contract.js';
import { zendeskImportItemRepositoryContract } from './zendesk-import-item.repository.contract.js';
import { zendeskImportRunRepositoryContract } from './zendesk-import-run.repository.contract.js';

describe('InMemoryZendeskImportRunRepository', () => {
  zendeskImportRunRepositoryContract(() => {
    const repository = new InMemoryZendeskImportRunRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});

describe('InMemoryZendeskImportItemRepository', () => {
  zendeskImportItemRepositoryContract(() => Promise.resolve({ repository: new InMemoryZendeskImportItemRepository(), reset: () => Promise.resolve() }));
});

describe('InMemoryZendeskImportConnectionRepository', () => {
  zendeskImportConnectionRepositoryContract(() => {
    const repository = new InMemoryZendeskImportConnectionRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
