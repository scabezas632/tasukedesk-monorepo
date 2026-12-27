import { describe, expect, it } from 'vitest';
import {
  bulletinAffectedContactPageSchema,
  bulletinsEventSchemas,
  createBulletinRequestSchema,
  customerBulletinSchema,
  describeBulletinRequestSchema,
  joinDraftsRequestSchema,
  postBulletinUpdateRequestSchema,
  saveBulletinDraftRequestSchema,
  componentGroupOrderRequestSchema,
  createComponentGroupRequestSchema,
  createServiceComponentRequestSchema,
  updateComponentGroupRequestSchema,
  updateServiceComponentRequestSchema,
} from '../index.js';

const ID = '019a0000-0000-7000-8000-0000000000a1';

describe('requests of the components of Shirase (ADR-0173 §3)', () => {
  it('trims a name and bounds it to 100 characters', () => {
    expect(createComponentGroupRequestSchema.parse({ name: '  iBuilder  ' })).toEqual({ name: 'iBuilder' });
    expect(createComponentGroupRequestSchema.safeParse({ name: 'x'.repeat(101) }).success).toBe(false);
    expect(createComponentGroupRequestSchema.safeParse({ name: '  ' }).success).toBe(false);
  });

  it('bounds a description to 300 code points', () => {
    expect(createServiceComponentRequestSchema.safeParse({ name: 'a', description: '\u{1F600}'.repeat(300) }).success).toBe(true);
    expect(createServiceComponentRequestSchema.safeParse({ name: 'a', description: 'x'.repeat(301) }).success).toBe(false);
  });

  it('takes every widget or some, and nothing else', () => {
    for (const visibility of [{ kind: 'ALL' }, { kind: 'SOME', widgets: [] }, { kind: 'SOME', widgets: [{ kind: 'PRODUCT_GROUP', id: ID }] }]) {
      expect(createComponentGroupRequestSchema.safeParse({ name: 'a', visibility }).success).toBe(true);
    }
    expect(createComponentGroupRequestSchema.safeParse({ name: 'a', visibility: { kind: 'ALL', widgets: [] } }).success).toBe(false);
    expect(createComponentGroupRequestSchema.safeParse({ name: 'a', visibility: { kind: 'SOME', widgets: [{ kind: 'TEAM', id: ID }] } }).success).toBe(false);
  });

  it('asks a group change for its visibility and a component change for its group', () => {
    expect(updateComponentGroupRequestSchema.safeParse({ name: 'a' }).success).toBe(false);
    expect(updateServiceComponentRequestSchema.safeParse({ name: 'a' }).success).toBe(false);
    expect(updateServiceComponentRequestSchema.safeParse({ name: 'a', groupId: null }).success).toBe(true);
  });

  it('refuses a key nobody declared', () => {
    expect(componentGroupOrderRequestSchema.safeParse({ groupIds: [ID], extra: 1 }).success).toBe(false);
  });
});

describe('events of the components (ADR-0173 §9)', () => {
  it('carries ids and closed facts, never a name', () => {
    const visibility = bulletinsEventSchemas['bulletins.visibility-changed'];
    expect(visibility.safeParse({ componentGroupId: ID, visibility: 'SOME', widgetIds: [ID] }).success).toBe(true);
    expect(visibility.safeParse({ componentId: ID, visibility: 'ALL', widgetIds: [] }).success).toBe(true);
    expect(visibility.safeParse({ visibility: 'ALL', widgetIds: [] }).success).toBe(false);
    expect(visibility.safeParse({ componentId: ID, componentGroupId: ID, visibility: 'ALL', widgetIds: [] }).success).toBe(false);
    expect(bulletinsEventSchemas['bulletins.component-group-created'].safeParse({ componentGroupId: ID, name: 'x' }).success).toBe(false);
    expect(bulletinsEventSchemas['bulletins.component-created'].safeParse({ componentId: ID, componentGroupId: null }).success).toBe(true);
  });
});

describe('requests of the bulletins of Shirase (ADR-0173 §2)', () => {
  const draft = { kind: 'INCIDENT', title: ' No se puede ingresar ', components: [{ componentId: ID, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: '' };

  it('takes a draft that is not complete, but for its title, and never a resolved one', () => {
    expect(createBulletinRequestSchema.parse({ ...draft, components: [] })).toMatchObject({ title: 'No se puede ingresar', text: '' });
    for (const wrong of [{ title: ' ' }, { title: 'x'.repeat(151) }, { text: 'x'.repeat(2001) }, { stage: 'RESOLVED' }, { startedAt: 'yesterday' }, { kind: 'NEWS' }, { kind: undefined }, { schedule: null }]) {
      expect(createBulletinRequestSchema.safeParse({ ...draft, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
  });

  it('lets a draft wait for how bad each component is, and for a title only when it was already there', () => {
    const waiting = { ...draft, components: [{ componentId: ID, impact: null }] };
    expect([createBulletinRequestSchema.safeParse(waiting).success, saveBulletinDraftRequestSchema.safeParse({ ...waiting, expectedVersion: 1, title: ' ' }).success]).toEqual([true, true]);
    expect(describeBulletinRequestSchema.safeParse({ expectedVersion: 2, kind: 'INCIDENT', title: 'x', components: waiting.components, audience: { kind: 'ALL' } }).success).toBe(false);
  });

  it('joins up to fifty drafts, each with the version that was read', () => {
    const drafts = (count: number) => Array.from({ length: count }, () => ({ id: ID, expectedVersion: 1 }));
    expect([0, 1, 50, 51].map((count) => joinDraftsRequestSchema.safeParse({ drafts: drafts(count) }).success)).toEqual([false, true, true, false]);
    for (const wrong of [{ drafts: [{ id: ID }] }, { drafts: [{ id: 'x', expectedVersion: 1 }] }, { drafts: [{ id: ID, expectedVersion: 0 }] }, { drafts: drafts(1), expectedVersion: 1 }]) {
      expect(joinDraftsRequestSchema.safeParse(wrong).success, JSON.stringify(wrong)).toBe(false);
    }
  });

  it('asks for the version, a text and a component of what the customers already see', () => {
    expect(postBulletinUpdateRequestSchema.safeParse({ expectedVersion: 2, stage: 'RESOLVED', text: 'Listo' }).success).toBe(true);
    expect(postBulletinUpdateRequestSchema.safeParse({ expectedVersion: 2, stage: 'RESOLVED', text: ' ' }).success).toBe(false);
    expect(postBulletinUpdateRequestSchema.safeParse({ stage: 'RESOLVED', text: 'Listo' }).success).toBe(false);
    expect(describeBulletinRequestSchema.safeParse({ expectedVersion: 2, kind: 'INCIDENT', title: 'x', components: [], audience: { kind: 'ALL' } }).success).toBe(false);
  });

  it('asks a maintenance when it is and never what fails, both hours once the customers see it', () => {
    const schedule = { startsAt: '2027-01-03T01:00:00.000Z', endsAt: '2027-01-03T02:30:00.000Z', visibleFrom: null };
    const description = { kind: 'MAINTENANCE', title: 'Mantención de documentos', components: [{ componentId: ID }], audience: { kind: 'ALL' }, schedule };
    const maintenance = { ...description, text: '' };
    const drafted = (over: object) => createBulletinRequestSchema.safeParse({ ...maintenance, ...over }).success;
    expect([{}, { schedule: { startsAt: null, endsAt: null, visibleFrom: null } }, { schedule: { ...schedule, visibleFrom: schedule.startsAt } }].map(drafted)).toEqual([true, true, true]);
    const wrong = [{ components: draft.components }, { stage: 'SCHEDULED' }, { startedAt: null }, { schedule: null }, { schedule: undefined }, { schedule: { startsAt: null, endsAt: null } }, { schedule: { ...schedule, endsAt: 'later' } }];
    expect(wrong.map(drafted)).toEqual(Array(wrong.length).fill(false));
    const described = (over: object) => describeBulletinRequestSchema.safeParse({ expectedVersion: 2, ...description, ...over }).success;
    expect([{}, { schedule: { ...schedule, startsAt: null } }, { schedule: { ...schedule, endsAt: null } }, { components: [] }].map(described)).toEqual([true, false, false, false]);
    for (const stage of ['SCHEDULED', 'IN_PROGRESS', 'FINISHED']) expect(postBulletinUpdateRequestSchema.safeParse({ expectedVersion: 2, stage, text: 'x' }).success).toBe(true);
  });

  it('says for every company or for which, never by leaving it out', () => {
    const parse = (audience: unknown) => createBulletinRequestSchema.safeParse({ ...draft, audience }).success;
    expect([{ kind: 'ALL' }, { kind: 'SOME', companyIds: [] }, { kind: 'SOME', companyIds: [ID] }].map(parse)).toEqual([true, true, true]);
    expect([undefined, null, { kind: 'SOME' }, { kind: 'ALL', companyIds: [ID] }, { kind: 'SOME', companyIds: ['x'] }, { kind: 'SOME', companyIds: Array(501).fill(ID) }].map(parse)).toEqual(Array(6).fill(false));
    const described = { expectedVersion: 2, kind: 'INCIDENT', title: 'x', components: draft.components };
    expect(describeBulletinRequestSchema.safeParse(described).success).toBe(false);
    expect(describeBulletinRequestSchema.safeParse({ ...described, audience: { kind: 'SOME', companyIds: [] } }).success).toBe(true);
  });
});

// A response schema is an allowlist: what a use case hands over by mistake never leaves.
describe('answers about «Me pasa lo mismo» (ADR-0173 §4, §10)', () => {
  const AT = '2026-12-26T12:00:00.000Z';

  it('tells a customer whether they said it, never how many did', () => {
    const shown = { id: ID, kind: 'INCIDENT', title: 'x', stage: 'INVESTIGATING', components: [], startedAt: AT, schedule: null, publishedAt: AT, closedAt: null, updates: [] };
    expect(customerBulletinSchema.parse({ ...shown, affected: true, affectedCount: 23 })).toEqual({ ...shown, affected: true });
    expect(customerBulletinSchema.safeParse(shown).success).toBe(false);
  });

  it('names who said it without their address', () => {
    const [person, page] = [{ contactId: ID, displayName: 'Ana', companyName: null, at: AT }, { total: 1, others: 22, nextCursor: null }];
    expect(bulletinAffectedContactPageSchema.parse({ ...page, items: [{ ...person, email: 'ana@example.test' }] })).toEqual({ ...page, items: [person] });
  });
});
