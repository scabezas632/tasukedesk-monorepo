import { describe } from 'vitest';
import { InMemoryMcpSigningKeyRingRepository } from '../../../../../test/in-memory/in-memory-mcp-signing-key-ring.repository.js';
import { mcpSigningKeyRingRepositoryContract } from './mcp-signing-key-ring.repository.contract.js';

describe('InMemoryMcpSigningKeyRingRepository', () => {
  mcpSigningKeyRingRepositoryContract(() => Promise.resolve({ repository: new InMemoryMcpSigningKeyRingRepository(), reset: () => Promise.resolve() }));
});
