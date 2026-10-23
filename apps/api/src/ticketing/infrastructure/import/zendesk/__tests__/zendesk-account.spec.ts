import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../../test/fakes/fake-clock.js';
import { ZendeskClientAccount } from '../zendesk-account.js';
import { CONNECTION, EXPECTED_AUTHORIZATION, FakeZendesk, at, fakeSleeper, json } from './fake-zendesk.js';

const ME = '/api/v2/users/me.json';
const BRANDS = '/api/v2/brands.json';
const GROUPS = '/api/v2/groups.json';
const STATUSES = '/api/v2/custom_statuses.json';

/**
 * ADR-0079 §2-3 through the real client over a fake Zendesk. The endpoints are modelled defensively (ADR-0079 «Verificación pendiente»): `users/me` with
 * the token user's `role`, the catalogs with cursor (`links.next`, `meta.has_more`) or offset (`next_page`) pagination, unknown fields tolerated.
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

  describe('catalog', () => {
    it('reads every page of brands (cursor), groups (offset) and custom statuses, as entries for the mapping editor', async () => {
      zendesk
        .on(at(BRANDS, { 'page[size]': '100' }), json({ brands: [{ id: 3601, name: 'Acme', active: true, subdomain: 'acme' }], meta: { has_more: true }, links: { next: `https://acme.zendesk.com${BRANDS}?page[after]=x` } }))
        .on(at(BRANDS, { 'page[after]': 'x' }), json({ brands: [{ id: 3602, name: 'Acme Labs', active: false }], meta: { has_more: false }, links: { next: null } }))
        .on(at(GROUPS, { 'page[size]': '100' }), json({ groups: [{ id: 3701, name: 'Tier 1', deleted: false }], next_page: `https://acme.zendesk.com${GROUPS}?page=2` }))
        .on(at(GROUPS, { page: '2' }), json({ groups: [{ id: '3702', name: 'Old tier', deleted: true }], next_page: null }))
        .on(at(STATUSES), json({ custom_statuses: [{ id: 3801, agent_label: 'Waiting on vendor', end_user_label: 'In progress', active: true, status_category: 'hold' }, { id: 3802, name: 'Legacy', active: false }] }));

      const catalog = (await account().catalog(CONNECTION)).unwrap();

      expect(catalog).toEqual({
        brands: [
          { id: '3601', name: 'Acme', active: true },
          { id: '3602', name: 'Acme Labs', active: false },
        ],
        groups: [
          { id: '3701', name: 'Tier 1', active: true },
          { id: '3702', name: 'Old tier', active: false },
        ],
        customStatuses: [
          { id: '3801', name: 'Waiting on vendor', active: true, category: 'hold' },
          { id: '3802', name: 'Legacy', active: false },
        ],
      });
      expect(zendesk.requests.every((request) => request.headers.get('authorization') === EXPECTED_AUTHORIZATION)).toBe(true);
    });

    it('never follows a next page to another host, nor sends it the credentials', async () => {
      zendesk.on(at(BRANDS), json({ brands: [], meta: { has_more: true }, links: { next: 'https://evil.example/api/v2/brands.json' } }));

      expect((await account().catalog(CONNECTION)).unwrapErr()).toBe('UNEXPECTED_RESPONSE');
      expect(zendesk.requests.map((request) => request.url.host)).toEqual(['acme.zendesk.com']);
    });

    it.each([
      [401, 'UNAUTHORIZED'],
      [404, 'NOT_FOUND'],
      [429, 'UNAVAILABLE'],
    ] as const)('answers a %i as %s', async (status, failure) => {
      zendesk.on(at(BRANDS), json({}, status));

      expect((await account().catalog(CONNECTION)).unwrapErr()).toBe(failure);
    });

    it('answers an entry without a name as an unexpected response', async () => {
      zendesk.on(at(BRANDS), json({ brands: [{ id: 1 }] }));

      expect((await account().catalog(CONNECTION)).unwrapErr()).toBe('UNEXPECTED_RESPONSE');
    });

    // P4 review: an empty (or blank) agent label is no name; the status's own name is used instead of an empty entry.
    it('names a custom status with an empty agent label by its name', async () => {
      zendesk
        .on(at(BRANDS, { 'page[size]': '100' }), json({ brands: [], meta: { has_more: false }, links: { next: null } }))
        .on(at(GROUPS, { 'page[size]': '100' }), json({ groups: [], next_page: null }))
        .on(at(STATUSES), json({ custom_statuses: [{ id: 3801, agent_label: '', name: 'Waiting on vendor' }, { id: 3802, agent_label: '  ', name: 'Legacy' }] }));

      expect((await account().catalog(CONNECTION)).unwrap().customStatuses).toEqual([
        { id: '3801', name: 'Waiting on vendor' },
        { id: '3802', name: 'Legacy' },
      ]);
    });

    it('answers a custom status with neither an agent label nor a name as an unexpected response, like a brand or group without one', async () => {
      zendesk
        .on(at(BRANDS), json({ brands: [{ id: 3601, name: 'Acme' }], meta: { has_more: false }, links: { next: null } }))
        .on(at(GROUPS), json({ groups: [], next_page: null }))
        .on(at(STATUSES), json({ custom_statuses: [{ id: 3801, active: true, status_category: 'hold' }] }));

      expect((await account().catalog(CONNECTION)).unwrapErr()).toBe('UNEXPECTED_RESPONSE');
    });
  });
});
