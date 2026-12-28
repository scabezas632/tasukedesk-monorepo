import { describe } from 'vitest';
import { InMemoryStatusPagesRepository } from '../../../../../test/in-memory/in-memory-status-pages.repository.js';
import { statusPagesRepositoryContract } from './status-pages.repository.contract.js';

describe('InMemoryStatusPagesRepository', () => {
  const pages = new InMemoryStatusPagesRepository();
  statusPagesRepositoryContract(() =>
    Promise.resolve({ pages, reset: () => Promise.resolve(pages.clear()), events: () => Promise.resolve(pages.outbox.map(({ type, payload }) => ({ type, payload }))) }),
  );
});
