// apps/api/src/shared/kernel/__tests__/result.spec.ts
import { describe } from 'vitest';
import { optionContract, resultContract } from './result.contract.js';

describe('kernel result module', () => {
  resultContract();
  optionContract();
});
