import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { SlackUnavailableError } from '../../domain/slack.errors.js';
import type { AgentNoticeProfile, AgentNoticeProfiles } from '../ports/agent-notice-profiles.js';
import type { SlackUserLookup, SlackUsersByEmail } from '../ports/slack-users.js';
import { GetMySlackDirectMessages } from '../slack-direct-message-availability.js';
import { SlackDirectMessageUsers } from '../slack-direct-message-users.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const actor: AgentActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: '00000000-0000-7000-8000-0000000000b1', role: 'VIEWER' }], teamIds: [] };

class FakeProfiles implements AgentNoticeProfiles {
  profiles = new Map<string, AgentNoticeProfile>([[ADA, { email: 'ada@acme.example.com', locale: 'es', notifications: {} }]]);
  profileOf(agentId: string): Promise<Option<AgentNoticeProfile>> {
    const profile = this.profiles.get(agentId);
    return Promise.resolve(profile === undefined ? None : Some(profile));
  }
}

class FakeSlackUsers implements SlackUsersByEmail {
  answer: SlackUserLookup = { status: 'FOUND', userId: 'U0ADA' };
  asked = 0;
  userOfEmail(): Promise<SlackUserLookup> {
    this.asked += 1;
    return Promise.resolve(this.answer);
  }
}

/** ADR-0140 §3, §5: whether the signed-in agent can receive direct messages: the organization turned them on (with a Slack app connected) and Slack has a user with their e-mail. */
describe('the availability of the Slack direct messages of an agent', () => {
  let connected: boolean;
  let switchOn: boolean;
  let profiles: FakeProfiles;
  let slack: FakeSlackUsers;
  let availability: GetMySlackDirectMessages;

  beforeEach(() => {
    connected = true;
    switchOn = true;
    profiles = new FakeProfiles();
    slack = new FakeSlackUsers();
    availability = new GetMySlackDirectMessages(() => connected, { isOn: () => Promise.resolve(switchOn) }, profiles, new SlackDirectMessageUsers(slack, new FakeClock()));
  });

  it('is AVAILABLE when the organization turned them on and Slack has a user with the e-mail of the agent', async () => {
    expect(expectOk(await availability.execute({ actor }))).toEqual({ status: 'AVAILABLE' });
  });

  it('is ORGANIZATION_OFF while the organization did not turn them on, without asking Slack', async () => {
    switchOn = false;

    expect(expectOk(await availability.execute({ actor }))).toEqual({ status: 'ORGANIZATION_OFF' });
    expect(slack.asked).toBe(0);
  });

  it('is ORGANIZATION_OFF while the installation has no Slack app connected, even with the switch on, without asking Slack', async () => {
    connected = false;

    expect(expectOk(await availability.execute({ actor }))).toEqual({ status: 'ORGANIZATION_OFF' });
    expect(slack.asked).toBe(0);
  });

  it('is NO_SLACK_USER when Slack has nobody of the workspace with that e-mail', async () => {
    slack.answer = { status: 'NOT_FOUND' };

    expect(expectOk(await availability.execute({ actor }))).toEqual({ status: 'NO_SLACK_USER' });
  });

  it('is NO_SLACK_USER for an agent the profile does not know (or without an e-mail), without asking Slack', async () => {
    profiles.profiles.clear();

    expect(expectOk(await availability.execute({ actor }))).toEqual({ status: 'NO_SLACK_USER' });
    expect(slack.asked).toBe(0);
  });

  it('fails as Slack unavailable when Slack cannot be reached, and decides nothing', async () => {
    slack.answer = { status: 'UNAVAILABLE' };

    expectErr(await availability.execute({ actor }), SlackUnavailableError);
  });
});
