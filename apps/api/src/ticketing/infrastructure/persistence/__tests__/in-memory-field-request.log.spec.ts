import { describe } from 'vitest';
import { InMemoryFieldRequestLog } from '../../../../../test/in-memory/in-memory-field-request.log.js';
import { fieldRequestLogContract } from './field-request.log.contract.js';

describe('InMemoryFieldRequestLog', () => {
  fieldRequestLogContract(() => Promise.resolve(new InMemoryFieldRequestLog()));
});
