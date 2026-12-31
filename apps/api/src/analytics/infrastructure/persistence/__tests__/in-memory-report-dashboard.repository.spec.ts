import { describe } from 'vitest';
import { InMemoryReportDashboardRepository } from '../../../../../test/in-memory/in-memory-report-dashboard.repository.js';
import { reportDashboardRepositoryContract } from './report-dashboard.repository.contract.js';

describe('InMemoryReportDashboardRepository', () => {
  reportDashboardRepositoryContract(() => {
    const repository = new InMemoryReportDashboardRepository();
    return Promise.resolve({ repository, reset: () => Promise.resolve(), events: () => Promise.resolve(repository.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
