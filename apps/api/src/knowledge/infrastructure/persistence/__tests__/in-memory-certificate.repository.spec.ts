import { describe } from 'vitest';
import { InMemoryCertificateRepository } from '../../../../../test/fakes/in-memory-certificate.repository.js';
import { certificateRepositoryContract } from './certificate.repository.contract.js';

describe('the in-memory store of the certificates', () => {
  certificateRepositoryContract(() => {
    const certificates = new InMemoryCertificateRepository();
    return Promise.resolve({ certificates, reset: () => Promise.resolve(), events: () => Promise.resolve(certificates.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
