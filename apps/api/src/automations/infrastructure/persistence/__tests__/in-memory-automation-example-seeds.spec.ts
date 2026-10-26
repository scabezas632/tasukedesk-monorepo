import { InMemoryAutomationExampleSeeds } from '../../../../../test/fakes/in-memory-automation-rule.repository.js';
import { automationExampleSeedsContract } from './automation-example-seeds.contract.js';

let seeds = new InMemoryAutomationExampleSeeds();
automationExampleSeedsContract(() =>
  Promise.resolve({
    get seeds() {
      return seeds;
    },
    reset: () => {
      seeds = new InMemoryAutomationExampleSeeds();
      return Promise.resolve();
    },
  }),
);
