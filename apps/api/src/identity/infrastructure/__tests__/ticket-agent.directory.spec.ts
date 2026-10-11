import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { TicketAgentDirectory } from '../ticket-agent.directory.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('TicketAgentDirectory (answers ticketing: the display name of an agent for a reply, ADR-0048 §8)', () => {
  it('answers the display name, never the e-mail, whatever the letter case of the id', async () => {
    const agents = new InMemoryAgentRepository();
    const agent = expectOk(Agent.register({ displayName: 'Ada Lovelace', email: 'ada@example.test' }, ctx));
    expectOk(await agents.save(agent));
    const directory = new TicketAgentDirectory(agents);

    expect((await directory.displayNameOf(agent.id.toUpperCase())).unwrap()).toBe('Ada Lovelace');
    expect((await directory.displayNameOf('00000000-0000-7000-8000-000000000999')).isNone()).toBe(true);
    expect((await directory.displayNameOf('ada@example.test')).isNone()).toBe(true);
  });
});
