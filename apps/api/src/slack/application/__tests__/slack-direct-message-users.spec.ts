import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { SlackUserLookup, SlackUsersByEmail } from '../ports/slack-users.js';
import { SlackDirectMessageUsers } from '../slack-direct-message-users.js';

class FakeSlackUsers implements SlackUsersByEmail {
  answers = new Map<string, SlackUserLookup>([['ada@acme.example.com', { status: 'FOUND', userId: 'U0ADA' }]]);
  asked: string[] = [];
  userOfEmail(email: string): Promise<SlackUserLookup> {
    this.asked.push(email);
    return Promise.resolve(this.answers.get(email) ?? { status: 'NOT_FOUND' });
  }
}

/** ADR-0140 §3: the Slack user of an agent is found by e-mail, cached per organization and e-mail for a bounded time. */
describe('the Slack users of the direct messages', () => {
  let clock: FakeClock;
  let slack: FakeSlackUsers;
  let users: SlackDirectMessageUsers;

  beforeEach(() => {
    clock = new FakeClock();
    slack = new FakeSlackUsers();
    users = new SlackDirectMessageUsers(slack, clock);
  });

  it('finds the user by the e-mail in lowercase and trimmed, and asks Slack once while the answer is fresh, found or not', async () => {
    expect(await users.userOf(TEST_TENANT_ID, '  Ada@Acme.example.com ')).toEqual({ status: 'FOUND', userId: 'U0ADA' });
    expect(await users.userOf(TEST_TENANT_ID, 'ada@acme.example.com')).toEqual({ status: 'FOUND', userId: 'U0ADA' });
    expect(await users.userOf(TEST_TENANT_ID, 'nobody@acme.example.com')).toEqual({ status: 'NOT_FOUND' });
    expect(await users.userOf(TEST_TENANT_ID, 'nobody@acme.example.com')).toEqual({ status: 'NOT_FOUND' });

    expect(slack.asked).toEqual(['ada@acme.example.com', 'nobody@acme.example.com']);
  });

  it('asks Slack again once the ten minutes are over, so a user who joined (or left) is found (or not) within them', async () => {
    await users.userOf(TEST_TENANT_ID, 'ada@acme.example.com');
    clock.advance({ minutes: 9, seconds: 59 });
    await users.userOf(TEST_TENANT_ID, 'ada@acme.example.com');
    expect(slack.asked).toHaveLength(1);

    clock.advance({ seconds: 1 });
    slack.answers.set('ada@acme.example.com', { status: 'NOT_FOUND' });
    expect(await users.userOf(TEST_TENANT_ID, 'ada@acme.example.com')).toEqual({ status: 'NOT_FOUND' });
    expect(slack.asked).toHaveLength(2);
  });

  it('never keeps an unavailable answer: the next call asks Slack again', async () => {
    slack.answers.set('ada@acme.example.com', { status: 'UNAVAILABLE' });
    expect(await users.userOf(TEST_TENANT_ID, 'ada@acme.example.com')).toEqual({ status: 'UNAVAILABLE' });

    slack.answers.set('ada@acme.example.com', { status: 'FOUND', userId: 'U0ADA' });
    expect(await users.userOf(TEST_TENANT_ID, 'ada@acme.example.com')).toEqual({ status: 'FOUND', userId: 'U0ADA' });
    expect(slack.asked).toHaveLength(2);
  });

  it('keeps each organization apart', async () => {
    await users.userOf(TEST_TENANT_ID, 'ada@acme.example.com');
    await users.userOf(OTHER_TENANT_ID, 'ada@acme.example.com');

    expect(slack.asked).toHaveLength(2);
  });

  it('keeps a bounded table, the oldest answer going first', async () => {
    const small = new SlackDirectMessageUsers(slack, clock, { ttlMs: 600_000, maxEntries: 2 });
    for (const email of ['a@x.test', 'b@x.test', 'c@x.test']) await small.userOf(TEST_TENANT_ID, email);
    expect(small.size()).toBe(2);

    await small.userOf(TEST_TENANT_ID, 'a@x.test');
    expect(slack.asked).toEqual(['a@x.test', 'b@x.test', 'c@x.test', 'a@x.test']);
  });
});
