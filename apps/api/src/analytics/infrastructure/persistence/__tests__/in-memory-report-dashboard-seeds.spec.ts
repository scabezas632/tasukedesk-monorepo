import { describe } from 'vitest';
import { InMemoryReportDashboardSeeds } from '../../../../../test/in-memory/in-memory-report-dashboard.repository.js';
import { reportDashboardSeedsContract } from './report-dashboard-seeds.contract.js';

describe('InMemoryReportDashboardSeeds', () => {
  reportDashboardSeedsContract(() => new InMemoryReportDashboardSeeds());
});
