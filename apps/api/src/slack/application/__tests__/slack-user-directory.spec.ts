import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { SlackUnavailableError } from '../../domain/slack.errors.js';
import type { SlackNotConnectedError } from '../../domain/slack.errors.js';
import type { ActiveAgentsByEmail, SlackUserProfiles } from '../ports/slack-users.js';
import { SlackUserDirectory } from '../slack-user-directory.js';

const NOW = new Date('2026-10-13T12:00:00.000Z');
const ADA = '00000000-0000-7000-8000-0000000000a1';

class FakeProfiles implements SlackUserProfiles {
  emails = new Map<string, string>([['U0ADA', 'Ada@Acme.example.com']]);
  unavailable = false;
  asked: string[] = [];
  emailOf(slackUserId: string): Promise<Result<string | undefined, SlackUnavailableError | SlackNotConnectedError>> {
    this.asked.push(slackUserId);
    if (this.unavailable) return Promise.resolve(Err(new SlackUnavailableError()));
    return Promise.resolve(Ok(this.emails.get(slackUserId)));
  }
}

class FakeAgents implements ActiveAgentsByEmail {
  agents = new Map<string, string>([[`${TEST_TENANT_ID}:ada@acme.example.com`, ADA]]);
  asked: string[] = [];
  constructor(private readonly tenant: () => TenantId) {}
  activeAgentIdByEmail(email: string): Promise<string | undefined> {
    this.asked.push(email);
    return Promise.resolve(this.agents.get(`${this.tenant()}:${email}`));
  }
}

/** ADR-0054 §5: the Slack user who acts is mapped to an active agent of the organization by the e-mail Slack gives; the mapping is cached for a bounded time. */
describe('the Slack user directory', () => {
  let clock: FakeClock;
  let profiles: FakeProfiles;
  let agents: FakeAgents;
  let tenant: TenantId;
  let directory: SlackUserDirectory;

  beforeEach(() => {
    clock = new FakeClock(NOW);
    profiles = new FakeProfiles();
    tenant = TEST_TENANT_ID;
    agents = new FakeAgents(() => tenant);
    directory = new SlackUserDirectory(profiles, agents, clock, { ttlMs: 10 * 60_000, maxEntries: 2 });
  });

  it('maps a Slack user to the active agent with the same e-mail, compared without case', async () => {
    expect(await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA')).toBe(ADA);
    expect(agents.asked).toEqual(['ada@acme.example.com']);
  });

  it.each([
    ['a user without an agent', 'U0NOBODY', () => profiles.emails.set('U0NOBODY', 'nobody@acme.example.com')],
    ['a user whose e-mail Slack does not give (a bot, a deleted user, no users:read.email)', 'U0BOT', () => undefined],
  ])('answers null for %s (golden rule 3: unmapped actors are rejected)', async (_, user, arrange) => {
    arrange();
    expect(await directory.agentIdOf(TEST_TENANT_ID, user)).toBeNull();
  });

  it('answers null while Slack cannot be asked, and asks again next time', async () => {
    profiles.unavailable = true;
    expect(await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA')).toBeNull();

    profiles.unavailable = false;
    expect(await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA')).toBe(ADA);
  });

  it('keeps a mapping, unmapped ones included, until it expires, then asks again (a deactivated agent loses Slack within the window)', async () => {
    await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA');
    await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA');
    expect(profiles.asked).toEqual(['U0ADA']);

    agents.agents.clear();
    clock.advance({ minutes: 10 });
    expect(await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA')).toBeNull();
    expect(profiles.asked).toEqual(['U0ADA', 'U0ADA']);
  });

  it('keeps each organization apart', async () => {
    tenant = OTHER_TENANT_ID;
    expect(await directory.agentIdOf(OTHER_TENANT_ID, 'U0ADA')).toBeNull();
    tenant = TEST_TENANT_ID;
    expect(await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA')).toBe(ADA);
  });

  it('holds a bounded number of mappings: the oldest one goes first', async () => {
    profiles.emails.set('U0B', 'b@acme.example.com');
    profiles.emails.set('U0C', 'c@acme.example.com');
    await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA');
    await directory.agentIdOf(TEST_TENANT_ID, 'U0B');
    await directory.agentIdOf(TEST_TENANT_ID, 'U0C');

    await directory.agentIdOf(TEST_TENANT_ID, 'U0ADA');

    expect(profiles.asked).toEqual(['U0ADA', 'U0B', 'U0C', 'U0ADA']);
    expect(directory.size()).toBe(2);
  });
});
