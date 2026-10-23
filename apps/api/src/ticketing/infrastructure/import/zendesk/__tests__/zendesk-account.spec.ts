import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { ZendeskClientAccount } from '../zendesk-account.js';
import { CONNECTION, EXPECTED_AUTHORIZATION, FakeZendesk, at, fakeSleeper, json } from './fake-zendesk.js';

const ME = '/api/v2/users/me.json';

/**
 * ADR-0079 §2 through the real client over a fake Zendesk. The endpoint is modelled defensively (ADR-0079 «Verificación pendiente»): `users/me` with
 * the token user's `role`, unknown fields tolerated.
 */
describe('ZendeskClientAccount', () => {
  let clock: FakeClock;
  let zendesk: FakeZendesk;
  let sleeper: ReturnType<typeof fakeSleeper>;
  const account = () => new ZendeskClientAccount({ clock, fetchImpl: zendesk.fetch, sleep: sleeper.sleep });

  beforeEach(() => {
    clock = new FakeClock();
    zendesk = new FakeZendesk();
    sleeper = fakeSleeper(clock);
  });

  describe('test', () => {
    it('answers OK for a token of a Zendesk administrator, asked of the account host only with its credentials', async () => {
      zendesk.on(at(ME), json({ user: { id: 7, role: 'admin', name: 'Ada', email: 'admin@acme.example', extra: { anything: true } } }));

      expect(await account().test(CONNECTION)).toBe('OK');
      expect(zendesk.requests.map((request) => request.url.href)).toEqual([`https://acme.zendesk.com${ME}`]);
      expect(zendesk.requests[0]?.headers.get('authorization')).toBe(EXPECTED_AUTHORIZATION);
    });

    it.each([
      ['an agent', { user: { id: 7, role: 'agent' } }, 'NOT_ADMIN'],
      ['an end user', { user: { id: 7, role: 'end-user' } }, 'NOT_ADMIN'],
      ['a user without a role', { user: { id: 7 } }, 'NOT_ADMIN'],
      ['the anonymous user Zendesk answers when it did not authenticate', { user: { id: null, role: 'end-user' } }, 'UNAUTHORIZED'],
      ['a body without a user', { users: [] }, 'UNEXPECTED_RESPONSE'],
    ])('answers %s as %s', async (_, body, outcome) => {
      zendesk.on(at(ME), json(body));

      expect(await account().test(CONNECTION)).toBe(outcome);
    });

    it.each([
      [401, 'UNAUTHORIZED'],
      [403, 'UNAUTHORIZED'],
      [404, 'NOT_FOUND'],
      [400, 'UNEXPECTED_RESPONSE'],
      [503, 'UNAVAILABLE'],
    ] as const)('answers a %i as %s', async (status, outcome) => {
      zendesk.on(at(ME), json({ error: 'Couldn\'t authenticate you' }, status));

      expect(await account().test(CONNECTION)).toBe(outcome);
    });

    it('answers a rate limit at once as UNAVAILABLE, without waiting it out', async () => {
      zendesk.on(at(ME), json({}, 429, { 'retry-after': '120' }));

      expect(await account().test(CONNECTION)).toBe('UNAVAILABLE');
      expect(zendesk.requestsTo(ME)).toHaveLength(1);
      expect(sleeper.waits.filter((ms) => ms >= 60_000)).toEqual([]);
    });
  });
});
