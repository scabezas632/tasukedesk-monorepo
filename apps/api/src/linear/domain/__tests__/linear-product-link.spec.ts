import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { LINEAR_PRODUCT_LINK_CHANGED, LINEAR_PRODUCT_LINKED, LINEAR_PRODUCT_UNLINKED, LinearProductLink } from '../linear-product-link.js';
import type { LinearProductLinkSettings } from '../linear-product-link.js';
import { LinearProductLinkInvalidError } from '../linear.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OPEN = '00000000-0000-7000-8000-0000000000b1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';
const ADMIN = '00000000-0000-7000-8000-0000000000e1';
const OTHER_ADMIN = '00000000-0000-7000-8000-0000000000e2';
const admin = (agentId = ADMIN): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] });

const settings = (overrides: Partial<LinearProductLinkSettings> = {}): LinearProductLinkSettings => ({
  workspaceId: 'org-1',
  team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
  project: null,
  commentMode: 'INTERNAL_NOTE',
  content: { publicMessages: false, internalNotes: false },
  statusesFromLinear: [],
  statusesToLinear: [],
  ...overrides,
});

/** ADR-0124 §1, §3, §4, §6: a product's link to a team of the organization's Linear workspace, and how it syncs. */
describe('LinearProductLink', () => {
  const clock = new FakeClock(new Date('2026-11-26T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = (agentId?: string) => contexts.create({ actor: admin(agentId) });
  const linked = (overrides?: Partial<LinearProductLinkSettings>) => expectOk(LinearProductLink.link(PRODUCT, settings(overrides), ctx()));

  it('links a product with its settings and records the link with ids and switches only', () => {
    const link = linked({ project: { id: 'project-1', name: 'Platform' }, commentMode: 'PUBLIC_REPLY', content: { publicMessages: true, internalNotes: false } });

    expect(link.toSnapshot()).toMatchObject({ productId: PRODUCT, version: 0, linkedBy: ADMIN, linkedAt: clock.now(), updatedAt: clock.now(), updatedBy: ADMIN });
    expect(link.settings.project).toEqual({ id: 'project-1', name: 'Platform' });
    expect(link.peekEvents().map(({ type, payload }) => ({ type, payload }))).toEqual([
      {
        type: LINEAR_PRODUCT_LINKED,
        payload: { linkId: link.id, productId: PRODUCT, workspaceId: 'org-1', linearTeamId: 'team-1', linearProjectId: 'project-1', commentMode: 'PUBLIC_REPLY', publicMessages: true, internalNotes: false },
      },
    ]);
    expect(link.peekEvents()[0]).toMatchObject({ aggregateType: 'LinearProductLink', aggregateId: link.id, productId: PRODUCT });
  });

  it('keeps both status tables, each in a stable order', () => {
    const link = linked({
      statusesFromLinear: [{ linearStateId: 'state-b', statusId: SOLVED }, { linearStateId: 'state-a', statusId: OPEN }],
      statusesToLinear: [{ statusId: SOLVED, linearStateId: 'state-b' }, { statusId: OPEN, linearStateId: 'state-a' }],
    });

    expect(link.settings.statusesFromLinear.map((row) => row.linearStateId)).toEqual(['state-a', 'state-b']);
    expect(link.settings.statusesToLinear.map((row) => row.statusId)).toEqual([OPEN, SOLVED]);
  });

  it('keeps the cached names trimmed and bounded: they are for display only', () => {
    const link = linked({ team: { id: 'team-1', name: `  ${'x'.repeat(300)}  `, key: ' ENG ' } });

    expect(link.settings.team).toEqual({ id: 'team-1', name: 'x'.repeat(256), key: 'ENG' });
  });

  it.each<[string, Partial<LinearProductLinkSettings>]>([
    ['a team id that is no Linear id', { team: { id: 'team 1; drop', name: 'Engineering', key: 'ENG' } }],
    ['a project id that is no Linear id', { project: { id: '', name: 'Platform' } }],
    ['a workspace id that is no Linear id', { workspaceId: 'org/1' }],
    ['a Linear state mapped twice', { statusesFromLinear: [{ linearStateId: 'state-a', statusId: OPEN }, { linearStateId: 'state-a', statusId: SOLVED }] }],
    ['a Tasuke status mapped twice', { statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-a' }, { statusId: OPEN, linearStateId: 'state-b' }] }],
    ['a Tasuke status that is no id', { statusesFromLinear: [{ linearStateId: 'state-a', statusId: 'Open' }] }],
    ['a table longer than any team', { statusesFromLinear: Array.from({ length: 201 }, (_, n) => ({ linearStateId: `state-${n}`, statusId: OPEN })) }],
    ['an empty team name', { team: { id: 'team-1', name: '', key: 'ENG' } }],
    ['a team name of only spaces', { team: { id: 'team-1', name: '   ', key: 'ENG' } }],
    ['a team key of only spaces', { team: { id: 'team-1', name: 'Engineering', key: ' \t ' } }],
    ['a project name of only spaces', { project: { id: 'project-1', name: '  ' } }],
  ])('refuses %s', (_, overrides) => {
    expect(expectErr(LinearProductLink.link(PRODUCT, settings(overrides), ctx()), LinearProductLinkInvalidError).reason).toBe('INVALID_SETTINGS');
  });

  it('changes the settings, recording who and when, and keeps who linked it', () => {
    const link = linked();
    link.pullEvents();
    clock.advance({ minutes: 5 });

    expect(expectOk(link.change(settings({ content: { publicMessages: false, internalNotes: true } }), ctx(OTHER_ADMIN)))).toBe(true);

    expect(link.toSnapshot()).toMatchObject({ linkedBy: ADMIN, linkedAt: new Date('2026-11-26T12:00:00.000Z'), updatedBy: OTHER_ADMIN, updatedAt: clock.now() });
    expect(link.pullEvents().map(({ type, payload }) => ({ type, payload }))).toEqual([
      { type: LINEAR_PRODUCT_LINK_CHANGED, payload: { linkId: link.id, productId: PRODUCT, workspaceId: 'org-1', linearTeamId: 'team-1', linearProjectId: null, commentMode: 'INTERNAL_NOTE', publicMessages: false, internalNotes: true } },
    ]);
  });

  it('changes nothing and records nothing for the same settings, in any order', () => {
    const rows = { statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-a' }, { statusId: SOLVED, linearStateId: 'state-b' }] };
    const link = linked(rows);
    link.pullEvents();

    expect(expectOk(link.change(settings({ statusesToLinear: [...rows.statusesToLinear].reverse() }), ctx(OTHER_ADMIN)))).toBe(false);
    expect(link.peekEvents()).toEqual([]);
    expect(link.toSnapshot().updatedBy).toBe(ADMIN);
  });

  it('refuses invalid new settings and keeps the ones it had', () => {
    const link = linked();

    expectErr(link.change(settings({ team: { id: '', name: 'Engineering', key: 'ENG' } }), ctx()), LinearProductLinkInvalidError);
    expect(link.settings.team.id).toBe('team-1');
  });

  it('records the unlinking for the repository to delete it with', () => {
    const link = linked();
    link.pullEvents();

    link.unlink(ctx());

    expect(link.pullEvents().map(({ type, payload }) => ({ type, payload }))).toEqual([{ type: LINEAR_PRODUCT_UNLINKED, payload: { linkId: link.id, productId: PRODUCT, linearTeamId: 'team-1' } }]);
  });

  it('keeps the Tasuke status ids in canonical form, so a status id in any letter case is the same status', () => {
    const link = linked({ statusesFromLinear: [{ linearStateId: 'state-a', statusId: OPEN.toUpperCase() }], statusesToLinear: [{ statusId: SOLVED.toUpperCase(), linearStateId: 'state-b' }] });

    expect(link.settings.statusesFromLinear).toEqual([{ linearStateId: 'state-a', statusId: OPEN }]);
    expect(link.settings.statusesToLinear).toEqual([{ statusId: SOLVED, linearStateId: 'state-b' }]);
    expect(LinearProductLink.link(PRODUCT, settings({ statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-a' }, { statusId: OPEN.toUpperCase(), linearStateId: 'state-b' }] }), ctx()).isErr()).toBe(true);
  });

  it('comes back from its snapshot unchanged', () => {
    const link = linked({ statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-a' }] });

    expect(LinearProductLink.fromSnapshot(link.toSnapshot()).toSnapshot()).toEqual(link.toSnapshot());
  });
});
