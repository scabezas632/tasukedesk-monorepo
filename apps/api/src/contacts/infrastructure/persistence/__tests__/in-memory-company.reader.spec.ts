import { describe } from 'vitest';
import { InMemoryCompanyReader } from '../../../../../test/in-memory/in-memory-company.reader.js';
import { InMemoryCompanyRepository } from '../../../../../test/in-memory/in-memory-company.repository.js';
import { companyReaderContract } from './company.reader.contract.js';

describe('InMemoryCompanyReader', () =>
  companyReaderContract(() => {
    let repository = new InMemoryCompanyRepository();
    return Promise.resolve({
      get repository() { return repository; },
      get reader() { return new InMemoryCompanyReader(repository); },
      reset: () => { repository = new InMemoryCompanyRepository(); return Promise.resolve(); },
    });
  }));
