import { describe } from 'vitest';
import { InMemoryAgentAvatarCleanups } from '../../../../../test/fakes/fake-agent-avatar-ports.js';
import { agentAvatarCleanupsContract } from './agent-avatar-cleanups.contract.js';

describe('InMemoryAgentAvatarCleanups', () => {
  agentAvatarCleanupsContract(() => Promise.resolve({ cleanups: new InMemoryAgentAvatarCleanups(), reset: () => Promise.resolve() }));
});
