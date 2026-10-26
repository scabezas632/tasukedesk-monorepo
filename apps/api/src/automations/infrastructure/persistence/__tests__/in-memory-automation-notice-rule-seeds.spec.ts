import { InMemoryAutomationNoticeRuleSeeds } from '../../../../../test/fakes/in-memory-automation-rule.repository.js';
import { automationNoticeRuleSeedsContract } from './automation-notice-rule-seeds.contract.js';

let seeds = new InMemoryAutomationNoticeRuleSeeds();
automationNoticeRuleSeedsContract(() =>
  Promise.resolve({
    get seeds() {
      return seeds;
    },
    reset: () => {
      seeds = new InMemoryAutomationNoticeRuleSeeds();
      return Promise.resolve();
    },
  }),
);
