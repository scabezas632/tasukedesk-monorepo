import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentRepository } from '../../../../test/in-memory/in-memory-agent.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Agent } from '../../domain/agent.js';
import { IdentityAgentNoticeProfiles } from '../agent-notice-profiles.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

/** ADR-0140 §3: what the Slack context needs of an agent to send a notice as a direct message: where (the e-mail), in which language and whether they turned the kind on. */
describe('IdentityAgentNoticeProfiles (answers Slack: the e-mail, language and notification preferences of an agent)', () => {
  const setup = async () => {
    const agents = new InMemoryAgentRepository();
    const ada = expectOk(Agent.register({ displayName: 'Ada Lovelace', email: 'Ada@Example.test' }, ctx));
    expectOk(ada.updatePreferences({ locale: 'en', notifications: { TICKET_ASSIGNED: { SLACK: true } } }, ctx));
    const grace = expectOk(Agent.register({ displayName: 'Grace Hopper', email: 'grace@example.test' }, ctx));
    const noEmail = expectOk(Agent.register({ displayName: 'No Mail' }, ctx));
    const gone = expectOk(Agent.register({ displayName: 'Gone Agent', email: 'gone@example.test' }, ctx));
    expectOk(gone.deactivate(ctx));
    for (const agent of [ada, grace, noEmail, gone]) expectOk(await agents.save(agent));
    return { profiles: new IdentityAgentNoticeProfiles(agents), ada, grace, noEmail, gone };
  };

  it('answers the e-mail (as the agent keeps it, lowercase), the chosen language and the stored notification preferences', async () => {
    const { profiles, ada } = await setup();

    expect((await profiles.profileOf(ada.id)).unwrap()).toEqual({ email: 'ada@example.test', locale: 'en', notifications: { TICKET_ASSIGNED: { SLACK: true } } });
  });

  it('answers a null language while the agent never chose one, and no notification preference while they never set one', async () => {
    const { profiles, grace } = await setup();

    expect((await profiles.profileOf(grace.id.toUpperCase())).unwrap()).toEqual({ email: 'grace@example.test', locale: null, notifications: {} });
  });

  it('answers nothing for an unknown agent, an id that is not one, a deactivated agent or an agent without an e-mail (nowhere to find their Slack user)', async () => {
    const { profiles, noEmail, gone } = await setup();

    expect((await profiles.profileOf('00000000-0000-7000-8000-000000000999')).isNone()).toBe(true);
    expect((await profiles.profileOf('ada@example.test')).isNone()).toBe(true);
    expect((await profiles.profileOf(gone.id)).isNone()).toBe(true);
    expect((await profiles.profileOf(noEmail.id)).isNone()).toBe(true);
  });
});
