import { InMemoryMessageRepository } from '../../../../../test/in-memory/in-memory-message.repository.js';
import { expect, it } from 'vitest';
import { describe, messageRepositoryContract } from './message.repository.contract.js';

describe('InMemoryMessageRepository', () => {
  const repository = new InMemoryMessageRepository();
  messageRepositoryContract(() => Promise.resolve({ repository, reset: () => Promise.resolve(repository.clear()), outboxRows: () => Promise.resolve(repository.outbox.length) }));

  // R3-iterator-helper-array: what the in-memory ticket search reads is a real array of snapshots.
  it('hands back the stored messages as an array', () => {
    expect(Array.isArray(repository.stored())).toBe(true);
  });
});
