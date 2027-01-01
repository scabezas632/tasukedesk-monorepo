import { describe } from 'vitest';
import { InMemoryOrganizationReportDashboardRepository } from '../../../../../test/in-memory/in-memory-organization-report-dashboard.repository.js';
import { organizationReportDashboardRepositoryContract } from './organization-report-dashboard.repository.contract.js';

describe('InMemoryOrganizationReportDashboardRepository', () => {
  organizationReportDashboardRepositoryContract(() => {
    const repository = new InMemoryOrganizationReportDashboardRepository();
    return Promise.resolve({
      repository,
      reset: () => Promise.resolve(),
      events: () => Promise.resolve(repository.outbox.map(({ type, payload, productId }) => ({ type, payload, productId }))),
    });
  });
});
