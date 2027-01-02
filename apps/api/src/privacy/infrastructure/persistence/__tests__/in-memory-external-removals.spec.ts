import { describe } from 'vitest';
import { InMemoryExternalRemovals } from '../../../../../test/in-memory/in-memory-external-removals.js';
import { externalRemovalsContract } from './external-removals.contract.js';

describe('the in-memory copies to remove outside', () => {
  externalRemovalsContract(() => Promise.resolve(new InMemoryExternalRemovals()));
});
