import { describe } from 'vitest';
import { InMemoryKnowledgeSettingsRepository } from '../../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { knowledgeSettingsContract } from './knowledge-settings.repository.contract.js';

describe('the in-memory settings of the academy', () => {
  knowledgeSettingsContract(() => {
    const settings = new InMemoryKnowledgeSettingsRepository();
    return Promise.resolve({ settings, reset: () => Promise.resolve(), events: () => Promise.resolve(settings.outbox.map(({ type, payload }) => ({ type, payload }))) });
  });
});
