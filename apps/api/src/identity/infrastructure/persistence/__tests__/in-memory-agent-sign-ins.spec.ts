import { describe } from 'vitest';
import { InMemoryAgentSignIns } from '../../../../../test/in-memory/in-memory-agent-sign-ins.js';
import { agentSignInsContract } from './agent-sign-ins.contract.js';

describe('InMemoryAgentSignIns', () => {
  agentSignInsContract(() => Promise.resolve({ signIns: new InMemoryAgentSignIns(), reset: () => Promise.resolve() }));
});
