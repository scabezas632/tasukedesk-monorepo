import { describe } from 'vitest';
import { InMemoryAgentInvitationStore } from '../../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { agentInvitationStoreContract } from './agent-invitation.store.contract.js';

describe('InMemoryAgentInvitationStore', () =>
  agentInvitationStoreContract(() => {
    let current = new InMemoryAgentInvitationStore();
    return Promise.resolve({
      get store() { return current; },
      reset: () => { current = new InMemoryAgentInvitationStore(); return Promise.resolve(); },
    });
  }));
