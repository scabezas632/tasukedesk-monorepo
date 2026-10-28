import { describe } from 'vitest';
import { InMemoryCsatSurveyFactStore } from '../../../../../test/in-memory/in-memory-csat-survey-fact.store.js';
import { csatSurveyFactStoreContract } from './csat-survey-fact.contract.js';

describe('InMemoryCsatSurveyFactStore', () =>
  csatSurveyFactStoreContract(() => {
    let store = new InMemoryCsatSurveyFactStore();
    return Promise.resolve({
      get store() { return store; },
      reset: () => {
        store = new InMemoryCsatSurveyFactStore();
        return Promise.resolve();
      },
    });
  }));
