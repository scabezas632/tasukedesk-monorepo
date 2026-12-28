import { describe } from 'vitest';
import { InMemoryAcademyPortalRepository } from '../../../../../test/fakes/in-memory-academy-portal.repository.js';
import { academyPortalContract } from './academy-portal.repository.contract.js';

describe('the in-memory portals of the academy', () => {
  academyPortalContract(() => {
    const portals = new InMemoryAcademyPortalRepository();
    return Promise.resolve({ portals, reset: () => Promise.resolve(), events: () => Promise.resolve(portals.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
