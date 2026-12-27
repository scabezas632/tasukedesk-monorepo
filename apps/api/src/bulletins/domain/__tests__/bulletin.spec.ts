import { bulletinsEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { BulletinClosedError, BulletinDiscardedError, BulletinIncompleteError, BulletinNotPublishedError, BulletinPublishedError, BulletinUpdateNotFoundError, InvalidBulletinDataError } from '../bulletin.errors.js';
import { Bulletin } from '../bulletin.js';
import type { Audience } from '../audience.js';
import type { IncidentDraftInput, Nameable } from '../bulletin.js';

const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: false, memberships: [], teamIds: [], bulletinPublisher: true };
const clock = new FakeClock();
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor });
const LOGIN = '019a0000-0000-7000-8000-0000000000c1';
const UPLOAD = '019a0000-0000-7000-8000-0000000000c2';
const GONE = '019a0000-0000-7000-8000-0000000000c9';
const [BUILDER, AGILE] = ['019a0000-0000-7000-8000-0000000000e1', '019a0000-0000-7000-8000-0000000000e2'];
const known: Nameable = { component: (id) => id === LOGIN || id === UPLOAD, company: (id) => id === BUILDER || id === AGILE };
const only = (...companyIds: string[]): Audience => ({ kind: 'SOME', companyIds });

const input: IncidentDraftInput = { kind: 'INCIDENT', title: ' No se puede ingresar ', components: [{ componentId: LOGIN, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Estamos revisando.' };
const drafted = (patch: Partial<IncidentDraftInput> = {}) => Bulletin.draft({ ...input, ...patch }, known, ctx()).unwrap();
const published = (patch: Partial<IncidentDraftInput> = {}) => {
  const bulletin = drafted(patch);
  bulletin.publish(known.component, ctx()).unwrap();
  return bulletin;
};
const events = (bulletin: Bulletin) =>
  bulletin.pullEvents().map((event) => {
    expect(bulletinsEventSchemas[event.type as keyof typeof bulletinsEventSchemas].safeParse(event.payload).success, event.type).toBe(true);
    return [event.type, event.payload];
  });

describe('a draft of an incident (ADR-0173 §2)', () => {
  it('needs only a title, is changed as a whole and records nothing: nobody but the panel sees it', () => {
    const bulletin = drafted({ components: [], text: '' });
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'No se puede ingresar', components: [], draft: { stage: 'INVESTIGATING', text: '' }, updates: [], publishedAt: null, closedAt: null, createdBy: actor.agentId });
    bulletin.changeDraft({ ...input, title: 'Documentos', stage: 'IDENTIFIED' }, known).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'Documentos', draft: { stage: 'IDENTIFIED', text: 'Estamos revisando.' }, components: input.components });
    expect(events(bulletin)).toEqual([]);
  });

  it.each([
    ['title', { title: '  ' }],
    ['title', { title: 'a'.repeat(151) }],
    ['text', { text: 'a'.repeat(2001) }],
    ['components', { components: [{ componentId: GONE, impact: 'DOWN' }] }],
    ['components', { components: [{ componentId: LOGIN, impact: 'DOWN' }, { componentId: LOGIN, impact: 'DEGRADED' }] }],
    ['stage', { stage: 'RESOLVED' }],
    ['audience', { audience: only(GONE) }],
    ['audience', { audience: only(BUILDER, BUILDER) }],
    ['audience', { audience: only(...Array.from({ length: 501 }, (_, i) => `${i}`)) }],
  ] as const)('refuses a wrong %s', (field, patch) => {
    const names = { ...known, company: (id: string) => id !== GONE };
    const refused = Bulletin.draft({ ...input, ...patch }, names, ctx());
    expect(refused.unwrapErr()).toEqual(new InvalidBulletinDataError(field));
    expect(drafted().changeDraft({ ...input, ...patch }, names).unwrapErr()).toEqual(new InvalidBulletinDataError(field));
  });

  it('is discarded only while it is a draft, and stays as it was, with who did it and when', () => {
    const bulletin = drafted();
    const before = bulletin.toSnapshot();
    bulletin.discard(ctx()).unwrap();
    expect(bulletin.toSnapshot()).toEqual({ ...before, discarded: { at: clock.now(), by: actor.agentId } });
    expect(events(bulletin)).toEqual([]);
    expect(published().discard(ctx()).unwrapErr()).toBeInstanceOf(BulletinPublishedError);
  });

  it('is discarded by nobody when no person did it', () => {
    const bulletin = drafted();
    bulletin.discard(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'recovered' } })).unwrap();
    expect(bulletin.toSnapshot().discarded).toEqual({ at: clock.now(), by: null });
  });

  it('is over once it is discarded: it is not changed, published nor discarded again', () => {
    const bulletin = drafted();
    bulletin.discard(ctx()).unwrap();
    const kept = bulletin.toSnapshot();
    for (const refused of [bulletin.changeDraft(input, known), bulletin.publish(known.component, ctx()), bulletin.discard(ctx())]) expect(refused.unwrapErr()).toBeInstanceOf(BulletinDiscardedError);
    expect(bulletin.post({ stage: 'IDENTIFIED', text: 'x' }, ctx()).unwrapErr()).toBeInstanceOf(BulletinNotPublishedError);
    expect(bulletin.toSnapshot()).toEqual(kept);
    expect(Bulletin.fromSnapshot(kept).toSnapshot()).toEqual(kept);
    expect(() => Bulletin.fromSnapshot({ ...published().toSnapshot(), discarded: kept.discarded })).toThrow('discarded');
  });
});

describe('publishing it', () => {
  it('makes its message the first update, with the hour and the author, and says so with ids only', () => {
    const bulletin = drafted();
    bulletin.publish(known.component, ctx()).unwrap();
    const { id, updates, draft, publishedAt, startedAt } = bulletin.toSnapshot();
    expect([draft, publishedAt, startedAt]).toEqual([null, clock.now(), clock.now()]); // without another hour it started when it was published
    expect(updates).toEqual([{ id: expect.any(String) as string, stage: 'INVESTIGATING', text: 'Estamos revisando.', at: clock.now(), authorId: actor.agentId, editedAt: null }]);
    expect(events(bulletin)).toEqual([['bulletins.bulletin-published', { bulletinId: id, kind: 'INCIDENT', stage: 'INVESTIGATING', componentIds: [LOGIN], audience: 'ALL', companyIds: [], schedule: null }]]);
  });

  it('keeps the hour it started, never one to come', () => {
    const before = new Date(clock.now().getTime() - 3_600_000);
    expect(published({ startedAt: before }).toSnapshot().startedAt).toEqual(before);
    expect(drafted({ startedAt: new Date(clock.now().getTime() + 60_000) }).publish(known.component, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('startedAt'));
  });

  it('says everything that is missing at once, and what is no longer there', () => {
    expect(drafted({ components: [], text: ' ' }).publish(known.component, ctx()).unwrapErr()).toEqual(new BulletinIncompleteError(['components', 'text']));
    expect(drafted().publish(() => false, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('components'));
  });

  it('is for some companies only when it says which: with none chosen it is not for every one', () => {
    expect(drafted({ audience: only() }).publish(known.component, ctx()).unwrapErr()).toEqual(new BulletinIncompleteError(['audience']));
    const bulletin = published({ audience: only(BUILDER) });
    expect(bulletin.toSnapshot().audience).toEqual(only(BUILDER));
    expect(events(bulletin)).toEqual([['bulletins.bulletin-published', expect.objectContaining({ audience: 'SOME', companyIds: [BUILDER] })]]);
  });

  it('happens once, and the draft is over', () => {
    const bulletin = published();
    expect(bulletin.publish(known.component, ctx()).unwrapErr()).toBeInstanceOf(BulletinPublishedError);
    expect(bulletin.changeDraft(input, known).unwrapErr()).toBeInstanceOf(BulletinPublishedError);
  });
});

describe('a published incident', () => {
  it('adds each update to the others, in any order of stages, back included', () => {
    const bulletin = published();
    bulletin.pullEvents();
    for (const stage of ['MONITORING', 'INVESTIGATING', 'IDENTIFIED'] as const) bulletin.post({ stage, text: ` ${stage} ` }, ctx()).unwrap();
    const { id, updates } = bulletin.toSnapshot();
    expect(updates.map((u) => [u.stage, u.text])).toEqual([['INVESTIGATING', 'Estamos revisando.'], ['MONITORING', 'MONITORING'], ['INVESTIGATING', 'INVESTIGATING'], ['IDENTIFIED', 'IDENTIFIED']]);
    expect([bulletin.stage, bulletin.isOpen]).toEqual(['IDENTIFIED', true]);
    expect(events(bulletin)[0]).toEqual(['bulletins.bulletin-updated', { bulletinId: id, updateId: updates[1]?.id, stage: 'MONITORING' }]);
  });

  it('closes when it is resolved, from any stage, and takes no more updates', () => {
    const bulletin = published();
    bulletin.pullEvents();
    bulletin.post({ stage: 'RESOLVED', text: 'Ya funciona.' }, ctx()).unwrap();
    expect([bulletin.isOpen, bulletin.toSnapshot().closedAt]).toEqual([false, clock.now()]);
    expect(events(bulletin).map(([type]) => type)).toEqual(['bulletins.bulletin-updated', 'bulletins.bulletin-closed']);
    expect(bulletin.post({ stage: 'INVESTIGATING', text: 'Otra vez' }, ctx()).unwrapErr()).toBeInstanceOf(BulletinClosedError);
    // Its title is still read by the customers for a day: a mistake in it is corrected, and nothing else of it.
    expect(bulletin.describe({ ...input, title: 'Otro', components: [{ componentId: UPLOAD, impact: 'DOWN' }] }, known, ctx()).unwrapErr()).toBeInstanceOf(BulletinClosedError);
    expect(bulletin.describe({ ...input, audience: only(BUILDER) }, known, ctx()).unwrapErr()).toBeInstanceOf(BulletinClosedError);
    expect(bulletin.describe({ ...input, title: 'Corregido' }, { ...known, component: () => false }, ctx()).isOk()).toBe(true);
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'Corregido', closedAt: expect.any(Date) as Date });
  });

  it.each([['text', ' '], ['text', 'a'.repeat(2001)]] as const)('refuses an update with a wrong %s', (field, text) => {
    expect(published().post({ stage: 'IDENTIFIED', text }, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError(field));
  });

  it('marks a corrected update as edited, also once it is resolved, and leaves alone the same text', () => {
    const bulletin = published();
    bulletin.post({ stage: 'RESOLVED', text: 'Listo' }, ctx()).unwrap();
    bulletin.pullEvents();
    const { id, updates: [first] } = bulletin.toSnapshot();
    bulletin.correct(first!.id, 'Estamos revisando. ', ctx()).unwrap();
    expect([bulletin.toSnapshot().updates[0]?.editedAt, events(bulletin)]).toEqual([null, []]);
    bulletin.correct(first!.id, 'Lo estamos revisando.', ctx()).unwrap();
    expect(bulletin.toSnapshot().updates[0]).toEqual({ ...first, text: 'Lo estamos revisando.', editedAt: clock.now() });
    expect(events(bulletin)).toEqual([['bulletins.update-corrected', { bulletinId: id, updateId: first!.id }]]);
    expect(bulletin.correct(GONE, 'x', ctx()).unwrapErr()).toBeInstanceOf(BulletinUpdateNotFoundError);
    expect(bulletin.correct(first!.id, ' ', ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('text'));
  });

  it('changes its title and its components, keeping one that was archived meanwhile', () => {
    const bulletin = published();
    bulletin.pullEvents();
    const both = [{ componentId: LOGIN, impact: 'DEGRADED' as const }, { componentId: UPLOAD, impact: 'DOWN' as const }];
    bulletin.describe({ ...input, title: 'Ingreso y documentos', components: both }, { ...known, component: (id) => id === UPLOAD }, ctx()).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'Ingreso y documentos', components: both });
    expect(events(bulletin)).toEqual([['bulletins.bulletin-changed', { bulletinId: bulletin.id, componentIds: [LOGIN, UPLOAD], audience: 'ALL', companyIds: [], schedule: null }]]);
    bulletin.describe({ ...input, title: 'Ingreso y documentos', components: both }, known, ctx()).unwrap();
    expect(events(bulletin)).toEqual([]);
    expect(bulletin.describe({ ...input, components: [] }, known, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('components'));
    expect(bulletin.describe({ ...input, components: [{ componentId: GONE, impact: 'DOWN' }] }, known, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('components'));
  });

  it('changes who it is for, and says so once', () => {
    const bulletin = published({ audience: only(BUILDER, AGILE) });
    bulletin.pullEvents();
    bulletin.describe({ ...input, audience: only(AGILE, BUILDER) }, known, ctx()).unwrap();
    expect(events(bulletin)).toEqual([]);
    bulletin.describe({ ...input, audience: only(AGILE) }, known, ctx()).unwrap();
    expect([bulletin.toSnapshot().audience, events(bulletin)]).toEqual([only(AGILE), [['bulletins.bulletin-changed', { bulletinId: bulletin.id, componentIds: [LOGIN], audience: 'SOME', companyIds: [AGILE], schedule: null }]]]);
    expect(bulletin.describe({ ...input, audience: only() }, known, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('audience'));
    expect(bulletin.describe({ ...input, audience: only(GONE) }, known, ctx()).unwrapErr()).toEqual(new InvalidBulletinDataError('audience'));
  });

  it('is not updated nor corrected before it is published', () => {
    expect(drafted().post({ stage: 'IDENTIFIED', text: 'x' }, ctx()).unwrapErr()).toBeInstanceOf(BulletinNotPublishedError);
    expect(drafted().describe(input, known, ctx()).unwrapErr()).toBeInstanceOf(BulletinNotPublishedError);
  });

  it('reads back as it was written', () => {
    const snapshot = published({ audience: only(BUILDER) }).toSnapshot();
    expect(Bulletin.fromSnapshot(snapshot).toSnapshot()).toEqual(snapshot);
    expect(() => Bulletin.fromSnapshot({ ...snapshot, updates: [] })).toThrow('invariants');
    expect(() => Bulletin.fromSnapshot({ ...snapshot, closedAt: clock.now() })).toThrow('invariants');
  });
});

// ADR-0173 §10: «Me pasa lo mismo» «se borra 90 días después del cierre». How many said it is nobody's data, and stays.
describe('who said that an incident happens to them too', () => {
  const inDays = (days: number): Date => new Date(clock.now().getTime() + days * 24 * 3_600_000);

  it('is forgotten 90 days after it is closed, whatever is corrected later', () => {
    const bulletin = published();
    expect([drafted().forgetsAffectedAt, bulletin.forgetsAffectedAt]).toEqual([null, null]);
    bulletin.post({ stage: 'RESOLVED', text: 'Listo' }, ctx()).unwrap();
    const at = inDays(90);
    expect(bulletin.forgetsAffectedAt).toEqual(at);
    clock.advance({ seconds: 3600 });
    bulletin.correct(bulletin.toSnapshot().updates[0]!.id, 'Lo revisamos.', ctx()).unwrap();
    expect(bulletin.forgetsAffectedAt).toEqual(at);
  });

  it('leaves how many they were, once and for good, and says it in no event', () => {
    const bulletin = published();
    bulletin.keepAffected(5);
    expect(bulletin.toSnapshot().affectedTotal).toBeNull(); // open: more may say it
    bulletin.post({ stage: 'RESOLVED', text: 'Listo' }, ctx()).unwrap();
    bulletin.pullEvents();
    bulletin.keepAffected(23);
    expect([bulletin.toSnapshot().affectedTotal, bulletin.forgetsAffectedAt]).toEqual([23, null]);
    bulletin.keepAffected(0);
    expect(bulletin.toSnapshot().affectedTotal).toBe(23);
    expect(bulletin.pullEvents()).toEqual([]);
    expect(Bulletin.fromSnapshot(bulletin.toSnapshot()).toSnapshot()).toEqual(bulletin.toSnapshot());
  });

  it('has no number written while it is open: a stored one that has is corrupt', () => {
    expect(() => Bulletin.fromSnapshot({ ...published().toSnapshot(), affectedTotal: 1 })).toThrow('affected');
  });
});
