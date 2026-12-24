import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentReader } from '../../../../test/in-memory/in-memory-agent.reader.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { KnowledgeAuthors } from '../knowledge-authors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER = '00000000-0000-7000-8000-0000000000bb';

/** ADR-0170 §3, §9: who may be in charge of an article of a product. */
describe('KnowledgeAuthors', () => {
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const world = () => {
    const agents = new InMemoryAgentRepository();
    const add = async (displayName: string, change: (agent: Agent) => void): Promise<string> => {
      const agent = expectOk(Agent.register({ displayName }, ctx));
      change(agent);
      expectOk(await agents.save(agent));
      return agent.id;
    };
    return { add, authors: new KnowledgeAuthors(new InMemoryAgentReader(agents)) };
  };

  it('are the active ones who write in Dojo or administer the product, by name', async () => {
    const { add, authors } = world();
    const wanda = await add('Wanda', (agent) => expectOk(agent.grantKnowledgeRole(PRODUCT, 'AUTHOR', ctx)));
    const angel = await add('Ángel', (agent) => expectOk(agent.grantKnowledgeRole(PRODUCT, 'EDITOR', ctx)));
    const petra = await add('Petra', (agent) => expectOk(agent.grantProductRole(PRODUCT, 'PRODUCT_ADMIN', ctx)));
    await add('Sam', (agent) => expectOk(agent.grantProductRole(PRODUCT, 'SUPERVISOR', ctx)));
    await add('Otto', (agent) => expectOk(agent.grantKnowledgeRole(OTHER, 'EDITOR', ctx)));
    await add('Gone', (agent) => {
      expectOk(agent.grantKnowledgeRole(PRODUCT, 'EDITOR', ctx));
      expectOk(agent.deactivate(ctx));
    });
    expect(await authors.authorsOf(PRODUCT)).toEqual([{ agentId: angel, displayName: 'Ángel' }, { agentId: petra, displayName: 'Petra' }, { agentId: wanda, displayName: 'Wanda' }]);
    expect(await authors.authorsOf('nada')).toEqual([]);
  });

  it('reads past the first page', async () => {
    const { add, authors } = world();
    for (let i = 0; i < 101; i += 1) await add(`Persona ${String(i).padStart(3, '0')}`, (agent) => expectOk(agent.grantKnowledgeRole(PRODUCT, 'AUTHOR', ctx)));
    expect(await authors.authorsOf(PRODUCT)).toHaveLength(101);
  });
});
