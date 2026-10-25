import { InMemoryAutomationRuleRunLog, InMemoryAutomationTicketTally } from '../../../../../test/fakes/in-memory-automation-runs.js';
import { automationRuleRunsContract } from './automation-rule-runs.contract.js';

let runs = new InMemoryAutomationRuleRunLog();
let tally = new InMemoryAutomationTicketTally();
automationRuleRunsContract(() =>
  Promise.resolve({
    get runs() {
      return runs;
    },
    get tally() {
      return tally;
    },
    reset: () => {
      runs = new InMemoryAutomationRuleRunLog();
      tally = new InMemoryAutomationTicketTally();
      return Promise.resolve();
    },
  }),
);
