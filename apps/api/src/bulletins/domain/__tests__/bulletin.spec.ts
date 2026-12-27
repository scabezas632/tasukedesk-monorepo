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
import type { IncidentDescription, IncidentDraftInput, MaintenanceDraftInput, Nameable } from '../bulletin.js';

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

const input: IncidentDraftInput & IncidentDescription = { kind: 'INCIDENT', title: ' No se puede ingresar ', components: [{ componentId: LOGIN, impact: 'DOWN' }], audience: { kind: 'ALL' }, startedAt: null, stage: 'INVESTIGATING', text: 'Estamos revisando.' };
/** A maintenance without its hours yet. */
const works: MaintenanceDraftInput = { kind: 'MAINTENANCE', title: 'Mantención', components: [{ componentId: LOGIN }], audience: { kind: 'ALL' }, schedule: { startsAt: null, endsAt: null, visibleFrom: null }, text: '' };
const drafted = (patch: Partial<IncidentDraftInput> = {}) => Bulletin.draft({ ...input, ...patch }, known, ctx()).unwrap();
const published = (patch: Partial<IncidentDraftInput> = {}) => {
  const bulletin = drafted(patch);
  bulletin.publish(known.component, ctx()).unwrap();
  return bulletin;
};
const nameOf = (id: string) => ({ [LOGIN]: 'Ingreso', [UPLOAD]: 'Documentos' })[id];
const monitoring = () => contexts.create({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: GONE } });
const ago = (minutes: number) => new Date(clock.now().getTime() - minutes * 60_000);
/** The draft of an alert that fired those minutes ago. */
const preparedAgo = (minutes: number, ...componentIds: string[]) => Bulletin.prepare({ componentIds, nameOf, startedAt: ago(minutes) }, monitoring());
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
    expect(bulletin.toSnapshot()).toEqual({ ...before, discarded: { at: clock.now(), by: actor.agentId, into: null } });
    expect(events(bulletin)).toEqual([]);
    expect(published().discard(ctx()).unwrapErr()).toBeInstanceOf(BulletinPublishedError);
  });

  it('is discarded by nobody when no person did it', () => {
    const bulletin = drafted();
    bulletin.discard(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'recovered' } })).unwrap();
    expect(bulletin.toSnapshot().discarded).toEqual({ at: clock.now(), by: null, into: null });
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

describe('the draft that the monitoring prepares (ADR-0173 §6)', () => {
  const firedAt = ago(1);
  const prepared = (...componentIds: string[]) => preparedAgo(1, ...componentIds);

  it('has a title, a message and the hour of the alert, nobody as its author, and does not say how bad each component is', () => {
    const bulletin = prepared(LOGIN, UPLOAD);
    expect(bulletin.toSnapshot()).toEqual({
      ...{ id: expect.any(String) as string, version: 0, kind: 'INCIDENT', title: 'Problemas en Ingreso y Documentos', audience: { kind: 'ALL' }, startedAt: firedAt, schedule: null, updates: [] },
      components: [{ componentId: LOGIN, impact: null }, { componentId: UPLOAD, impact: null }],
      draft: { stage: 'INVESTIGATING', text: 'Algunas personas pueden tener problemas con Ingreso y Documentos. Estamos revisando y avisaremos aquí.' },
      ...{ createdBy: null, untouched: true, createdAt: clock.now(), publishedAt: null, closedAt: null, affectedTotal: null, discarded: null },
    });
    expect([bulletin.takesAlerts, bulletin.discardsItself, events(bulletin)]).toEqual([true, true, []]);
  });

  it('is not published until a person says what it lacks', () => {
    expect(prepared(LOGIN).publish(known.component, ctx()).unwrapErr()).toEqual(new BulletinIncompleteError(['impact']));
    expect(prepared().publish(known.component, ctx()).unwrapErr()).toEqual(new BulletinIncompleteError(['title', 'components', 'text']));
  });

  it('follows its alerts while nobody saved it, and is as the person left it from then on', () => {
    const bulletin = prepared(LOGIN);
    expect(bulletin.prepareAgain([LOGIN, UPLOAD], nameOf)).toBe(true);
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'Problemas en Ingreso y Documentos', components: [{ componentId: LOGIN }, { componentId: UPLOAD }], startedAt: firedAt, untouched: true });
    expect(bulletin.prepareAgain([UPLOAD], nameOf)).toBe(false); // it says the same
    bulletin.changeDraft({ ...input, components: [{ componentId: UPLOAD, impact: 'DOWN' }] }, known).unwrap();
    const saved = bulletin.toSnapshot();
    expect(saved).toMatchObject({ title: 'No se puede ingresar', components: [{ componentId: UPLOAD, impact: 'DOWN' }], untouched: false, createdBy: null });
    expect(bulletin.prepareAgain([LOGIN], nameOf)).toBe(false);
    expect(bulletin.toSnapshot()).toEqual(saved);
    expect(bulletin.discardsItself).toBe(true); // nobody told the customers of it yet
  });

  it('leaves out a component that is no longer there when it is written again', () => {
    const bulletin = prepared(LOGIN, UPLOAD);
    expect(bulletin.prepareAgain([], (id) => (id === LOGIN ? undefined : nameOf(id)))).toBe(true);
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'Problemas en Documentos', components: [{ componentId: UPLOAD, impact: null }] });
  });

  it('is saved half done, without a title and with an impact to choose, and is always an incident', () => {
    const bulletin = prepared(LOGIN);
    const half: IncidentDraftInput = { ...input, title: ' ', components: [{ componentId: LOGIN, impact: 'DOWN' }, { componentId: UPLOAD, impact: null }] };
    bulletin.changeDraft(half, known).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ title: '', components: half.components });
    expect(bulletin.publish(known.component, ctx()).unwrapErr()).toEqual(new BulletinIncompleteError(['title', 'impact']));
    expect(bulletin.changeDraft(works, known).unwrapErr()).toEqual(new InvalidBulletinDataError('kind'));
    expect(drafted().changeDraft(half, known).unwrapErr()).toEqual(new InvalidBulletinDataError('title')); // one that a person began has a title from the first day
  });

  it('is told once it is complete, and keeps nobody as its author', () => {
    const bulletin = prepared(LOGIN);
    bulletin.changeDraft(input, known).unwrap();
    bulletin.publish(known.component, ctx()).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ createdBy: null, publishedAt: clock.now(), updates: [{ authorId: actor.agentId }] });
    expect([bulletin.takesAlerts, bulletin.discardsItself, bulletin.publishedBy]).toEqual([true, false, actor.agentId]);
    bulletin.post({ stage: 'RESOLVED', text: 'Listo' }, ctx()).unwrap();
    expect(bulletin.takesAlerts).toBe(false);
  });

  it('is over once it is discarded', () => {
    const bulletin = prepared(LOGIN);
    bulletin.discard(ctx()).unwrap();
    const kept = bulletin.toSnapshot();
    expect([bulletin.prepareAgain([UPLOAD], nameOf), bulletin.toSnapshot(), bulletin.takesAlerts, bulletin.discardsItself]).toEqual([false, kept, false, false]);
  });

  it('reads back what it wrote, and only a draft may lack what the customers read', () => {
    for (const bulletin of [prepared(), prepared(LOGIN)]) expect(Bulletin.fromSnapshot(bulletin.toSnapshot()).toSnapshot()).toEqual(bulletin.toSnapshot());
    const told = published().toSnapshot();
    const broken = [
      { ...told, title: '' },
      { ...told, components: [{ componentId: LOGIN, impact: null }] },
      { ...told, untouched: true },
      { ...drafted().toSnapshot(), title: '' },
      { ...drafted().toSnapshot(), untouched: true },
    ];
    for (const snapshot of broken) expect(() => Bulletin.fromSnapshot(snapshot), JSON.stringify(snapshot)).toThrow('invariants');
  });
});

describe('the alerts of a bulletin a person wrote (ADR-0173 §6)', () => {
  it('may join it while it is an incident that is not over, and never discard it by themselves', () => {
    expect([drafted().takesAlerts, published().takesAlerts, drafted().discardsItself]).toEqual([true, true, false]);
    const discarded = drafted();
    discarded.discard(ctx()).unwrap();
    expect(discarded.takesAlerts).toBe(false);
  });

  it('keep it an incident: no alert is of a maintenance, and one that waits there would never leave it', () => {
    expect(drafted().changeDraft(works, known, true).unwrapErr()).toEqual(new InvalidBulletinDataError('kind'));
    for (const [next, alerted] of [[works, false], [input, true]] as const) expect(drafted().changeDraft(next, known, alerted).isOk()).toBe(true);
  });

  it('do not write in it: its title and its components are of who wrote it', () => {
    const bulletin = drafted();
    const before = bulletin.toSnapshot();
    expect([bulletin.prepareAgain([UPLOAD], () => 'Documentos'), bulletin.toSnapshot()]).toEqual([false, before]);
  });
});

describe('drafts joined in one (ADR-0173 §6)', () => {
  const [DOWN, DEGRADED] = [{ componentId: LOGIN, impact: 'DOWN' }, { componentId: UPLOAD, impact: 'DEGRADED' }] as const;
  const saved = (minutes: number, over: Partial<IncidentDraftInput>) => {
    const bulletin = preparedAgo(minutes, LOGIN);
    bulletin.changeDraft({ ...input, startedAt: ago(minutes), ...over }, known).unwrap();
    return bulletin;
  };

  it('keep what a person wrote in the one that stays, and add their components to it, each once and with the first impact that somebody chose', () => {
    const bulletin = drafted({ components: [{ componentId: UPLOAD, impact: null }], audience: only(BUILDER), startedAt: ago(5), stage: 'IDENTIFIED' });
    const before = bulletin.toSnapshot();
    bulletin.takeIn([preparedAgo(30, UPLOAD), saved(40, { title: 'Otro', components: [DOWN, DEGRADED] })], nameOf).unwrap();
    expect(bulletin.toSnapshot()).toEqual({ ...before, components: [DEGRADED, DOWN] });
    expect(events(bulletin)).toEqual([]);
  });

  it('are written again while nobody wrote in any of them, since the first alert, and follow their alerts as one', () => {
    const bulletin = preparedAgo(10, LOGIN);
    bulletin.takeIn([preparedAgo(30, UPLOAD), preparedAgo(5, LOGIN)], nameOf).unwrap();
    const said = preparedAgo(30, LOGIN, UPLOAD).toSnapshot();
    expect(bulletin.toSnapshot()).toEqual({ ...said, id: bulletin.id });
    expect(bulletin.prepareAgain([], (id) => (id === LOGIN ? undefined : nameOf(id)))).toBe(true);
  });

  it('leave the one that a person saved as they left it, and the alerts of the others do not write in it either', () => {
    const bulletin = saved(10, { title: 'Otro', components: [DOWN] });
    bulletin.takeIn([preparedAgo(30, UPLOAD)], nameOf).unwrap();
    expect(bulletin.toSnapshot()).toMatchObject({ title: 'Otro', components: [DOWN, { componentId: UPLOAD, impact: null }], startedAt: ago(10), untouched: false, createdBy: null });
    expect(bulletin.prepareAgain([], () => undefined)).toBe(false);
  });

  // Its words would be lost for those of nobody, and what the monitoring prepared goes away by itself once its alerts recovered: never one that a person wrote.
  it.each([
    ['one that a person wrote, into one that nobody did', () => preparedAgo(10, UPLOAD), () => drafted()],
    ['one that a person wrote, into one of an alert that somebody saved', () => saved(10, { title: 'Otro' }), () => drafted()],
    ['one that somebody saved, into one that nobody did', () => preparedAgo(10, UPLOAD), () => saved(30, { title: 'Otro' })],
  ])('never leave %s', (_, stays, goes) => {
    const bulletin = stays();
    const before = bulletin.toSnapshot();
    expect(bulletin.takeIn([preparedAgo(5, LOGIN), goes()], nameOf).unwrapErr()).toEqual(new InvalidBulletinDataError('drafts'));
    expect(bulletin.toSnapshot()).toEqual(before);
  });

  it.each([
    ['the first hour of the others when whoever wrote it said none', [10, 30], 30],
    ['none when nobody said any', [], undefined],
  ] as const)('have %s', (_, minutes, expected) => {
    const bulletin = drafted({ startedAt: null });
    bulletin.takeIn([drafted(), ...minutes.map((some) => preparedAgo(some, LOGIN))], nameOf).unwrap();
    expect(bulletin.toSnapshot().startedAt).toEqual(expected === undefined ? null : ago(expected));
  });

  it('leave out a component that is no longer offered, unless a person had named it in the one that stays', () => {
    const [ofPerson, ofAlert] = [drafted(), preparedAgo(10, LOGIN)];
    const onlyUpload = (id: string) => (id === UPLOAD ? 'Documentos' : undefined);
    for (const bulletin of [ofPerson, ofAlert]) bulletin.takeIn([preparedAgo(5, LOGIN, UPLOAD)], onlyUpload).unwrap();
    ofPerson.takeIn([Bulletin.prepare({ componentIds: [GONE], nameOf: () => 'Antiguo', startedAt: ago(5) }, monitoring())], onlyUpload).unwrap();
    expect([ofPerson, ofAlert].map((bulletin) => bulletin.componentIds)).toEqual([[LOGIN, UPLOAD], [UPLOAD]]);
  });

  // The customers read it: whoever publishes is suggested the components, and says what changes.
  it('change nothing of what a published incident says, though an alert prepared it and a person wrote one of them', () => {
    const ofAlert = saved(10, {});
    ofAlert.publish(known.component, ctx()).unwrap();
    for (const bulletin of [published(), ofAlert]) {
      bulletin.pullEvents();
      const told = bulletin.toSnapshot();
      bulletin.takeIn([preparedAgo(10, UPLOAD), drafted()], nameOf).unwrap();
      expect([bulletin.toSnapshot(), events(bulletin)]).toEqual([told, []]);
    }
  });

  it('go neither into a maintenance nor into what is over', () => {
    const [discarded, closed] = [drafted(), published()];
    discarded.discard(ctx()).unwrap();
    closed.post({ stage: 'RESOLVED', text: 'Listo' }, ctx()).unwrap();
    const maintenance = Bulletin.draft(works, known, ctx()).unwrap();
    const refused = [maintenance, discarded, closed].map((bulletin) => bulletin.takeIn([preparedAgo(10, UPLOAD)], nameOf).unwrapErr());
    expect(refused).toEqual([new InvalidBulletinDataError('kind'), new BulletinDiscardedError(), new BulletinClosedError()]);
  });

  it('stay as they were, each with who joined it, when and in which one', () => {
    const bulletin = preparedAgo(10, LOGIN);
    const before = bulletin.toSnapshot();
    bulletin.joinInto(GONE, ctx()).unwrap();
    const kept = bulletin.toSnapshot();
    expect(kept).toEqual({ ...before, discarded: { at: clock.now(), by: actor.agentId, into: GONE } });
    expect([bulletin.isDraft, bulletin.takesAlerts, bulletin.discardsItself, events(bulletin)]).toEqual([false, false, false, []]);
    expect(Bulletin.fromSnapshot(kept).toSnapshot()).toEqual(kept);
  });

  it('are neither published, nor discarded, nor a maintenance', () => {
    const discarded = drafted();
    discarded.discard(ctx()).unwrap();
    const refused = [published(), discarded, Bulletin.draft(works, known, ctx()).unwrap()].map((bulletin) => bulletin.joinInto(GONE, ctx()).unwrapErr());
    expect(refused).toEqual([new BulletinPublishedError(), new BulletinDiscardedError(), new InvalidBulletinDataError('kind')]);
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
    expect(drafted({ components: [{ componentId: LOGIN, impact: null }] }).publish(known.component, ctx()).unwrapErr()).toEqual(new BulletinIncompleteError(['impact']));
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
