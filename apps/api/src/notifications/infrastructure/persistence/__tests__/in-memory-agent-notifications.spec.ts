import { describe } from 'vitest';
import { InMemoryAgentNotifications } from '../../../../../test/in-memory/in-memory-agent-notifications.js';
import { agentNotificationsContract } from './agent-notifications.contract.js';

describe('InMemoryAgentNotifications', () =>
  agentNotificationsContract(() => {
    let store = new InMemoryAgentNotifications();
    return Promise.resolve({
      get store() { return store; },
      reset: () => {
        store = new InMemoryAgentNotifications();
        return Promise.resolve();
      },
    });
  }));
