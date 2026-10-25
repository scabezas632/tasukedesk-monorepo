import { InMemoryAutomationTimeRuleApplications } from '../../../../../test/fakes/in-memory-automation-runs.js';
import { automationTimeRuleApplicationsContract } from './automation-time-rule-applications.contract.js';

let applications = new InMemoryAutomationTimeRuleApplications();
automationTimeRuleApplicationsContract(() =>
  Promise.resolve({
    get applications() {
      return applications;
    },
    reset: () => {
      applications = new InMemoryAutomationTimeRuleApplications();
      return Promise.resolve();
    },
  }),
);
