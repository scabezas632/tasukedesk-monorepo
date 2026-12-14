import { describe } from 'vitest';
import { InMemoryFieldRequestLinkStore } from '../../../../../test/in-memory/in-memory-field-request-link.store.js';
import { fieldRequestLinkStoreContract } from './field-request-link.store.contract.js';

describe('InMemoryFieldRequestLinkStore', () => {
  fieldRequestLinkStoreContract(() => Promise.resolve(new InMemoryFieldRequestLinkStore()));
});
