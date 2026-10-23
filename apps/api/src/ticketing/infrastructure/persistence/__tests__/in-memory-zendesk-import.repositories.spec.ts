import { describe } from 'vitest';
import { InMemoryZendeskImportConnectionRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-connection.repository.js';
import { InMemoryZendeskImportItemRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-item.repository.js';
import { InMemoryZendeskImportRunRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-run.repository.js';
import { InMemoryZendeskImportSetupRepository } from '../../../../../test/in-memory/in-memory-zendesk-import-setup.repository.js';
import { zendeskImportConnectionRepositoryContract } from './zendesk-import-connection.repository.contract.js';
import { zendeskImportItemRepositoryContract } from './zendesk-import-item.repository.contract.js';
import { zendeskImportRunReaderContract } from './zendesk-import-run.reader.contract.js';
import { zendeskImportRunRepositoryContract } from './zendesk-import-run.repository.contract.js';
import { zendeskImportSetupRepositoryContract } from './zendesk-import-setup.repository.contract.js';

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

describe('InMemoryZendeskImportSetupRepository', () => {
  zendeskImportSetupRepositoryContract(() => {
    const repository = new InMemoryZendeskImportSetupRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});

describe('InMemoryZendeskImportRunRepository as the reader of the runs', () => {
  zendeskImportRunReaderContract(() => {
    const repository = new InMemoryZendeskImportRunRepository();
    return Promise.resolve({ repository, reader: repository, reset: () => Promise.resolve() });
  });
});
