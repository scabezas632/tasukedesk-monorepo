import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import type { Agent } from '../../../../identity/domain/agent.js';
import { None, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { DirectorySlackActors } from '../directory-slack-actors.js';

const ADA = '00000000-0000-7000-8000-0000000000a9';
const actor: AgentActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: ['t1'] };
const stored = { id: ADA } as unknown as Agent;

const actorsOf = (options: { mapped?: string | null; found?: boolean; active?: boolean; assembled?: AgentActorRef }) => {
  const asked: string[] = [];
  const actors = new DirectorySlackActors(
    {
      agentIdOf: (tenantId: TenantId, slackUserId: string): Promise<string | null> => {
        asked.push(`${tenantId}:${slackUserId}`);
        return Promise.resolve(options.mapped === undefined ? ADA : options.mapped);
      },
    },
    { findById: (): Promise<Option<Agent>> => Promise.resolve(options.found === false ? None : Some(stored)) },
    { forAgent: (): Promise<Option<AgentActorRef>> => Promise.resolve(options.active === false ? None : Some(options.assembled ?? actor)) },
    () => TEST_TENANT_ID,
  );
  return { actors, asked };
};

/** ADR-0054 §5, golden rule 9: the Slack user, mapped by e-mail to an agent whose roles and teams are read from Tasuke Desk on every action. */
describe('the agent behind a Slack user', () => {
  it('is the ActorRef the identity context assembles for the mapped agent, in the organization of the work', async () => {
    const { actors, asked } = actorsOf({});
    expect(await actors.actorOf('U0ADA')).toEqual(actor);
    expect(asked).toEqual([`${TEST_TENANT_ID}:U0ADA`]);
  });

  it('is never the privacy officer there: what is frozen is read in the panel alone (ADR-0191 §5)', async () => {
    expect(await actorsOf({ assembled: { ...actor, privacyOfficer: true } }).actors.actorOf('U0ADA')).toEqual(actor);
  });

  it.each([
    ['an unmapped Slack user', { mapped: null }],
    ['an agent that no longer exists', { found: false }],
    ['a deactivated agent (the mapping may be cached, the agent is read now)', { active: false }],
  ])('is nobody for %s', async (_, options) => {
    expect(await actorsOf(options).actors.actorOf('U0ADA')).toBeUndefined();
  });
});
