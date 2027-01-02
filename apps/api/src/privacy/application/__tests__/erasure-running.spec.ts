import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryExternalRemovals } from '../../../../test/in-memory/in-memory-external-removals.js';
import { InMemoryPersonalDataRequestStore } from '../../../../test/in-memory/in-memory-personal-data-request.store.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { None } from '../../../shared/kernel/result.js';
import type { PersonMarks } from '../../domain/erasure-plan.js';
import { ERASING_CONTEXTS } from '../../domain/erasure-run.js';
import type { ErasingContext } from '../../domain/erasure-run.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataErasureBlockedError,
  PersonalDataErasureNotStoppedError,
  PersonalDataErasureStartedError,
  PersonalDataExternalCopiesPendingError,
  PersonalDataNotAllowedError,
} from '../../domain/privacy.errors.js';
import { EraseText, KeepTicket, MarkPerson } from '../erasure-planning.js';
import { PreviewErasure } from '../erasure-preview.js';
import { CancelErasure, ConfirmErasure, ERASE_PERSON_TASK, RetryErasure, RunErasure, SettleExternalCopies } from '../erasure-running.js';
import type { ErasureRunningDeps } from '../erasure-running.js';
import { REMOVE_EXTERNAL_COPY_TASK } from '../external-copies-removing.js';
import { AnswerPersonalDataRequest, ExtendPersonalDataRequest, OpenPersonalDataRequest } from '../personal-data-request-writing.js';
import { GetPersonalDataRequest } from '../personal-data-request-reading.js';
import { ExternalCopySources } from '../ports/external-copies.js';
import type { TextsWanted } from '../ports/external-copies.js';
import type { ErasureNote } from '../ports/erasure-register.js';
import type { PersonTicket, PersonTickets, TextsOfTicket, TicketReference } from '../ports/person-tickets.js';
import { PersonalDataHolders } from '../ports/personal-data-holder.js';
import type { ErasureTarget } from '../ports/personal-data-holder.js';
import type { ErasureNotice } from '../ports/privacy.notifier.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const [ADA, GRACE] = ['f1', 'f2'].map((n) => `019a0000-0000-7000-8000-0000000000${n}`) as [string, string];
const TASK = '019a0000-0000-7000-8000-0000000000d9';
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const ANA = { contactId: '019a0000-0000-7000-8000-0000000000c1', displayName: 'Ana Rojas', email: 'ana@example.test', companyName: null };
const ticket = (n: number, open = false): PersonTicket => ({ id: `019a0000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`, number: `IBU-${n}`, subject: null, openedAt: new Date(`2027-01-0${n}T10:00:00.000Z`), open });
const [FIRST, SECOND, OF_EVA, LATE] = [ticket(1), ticket(2), ticket(3), ticket(4)];
const NOTE = '019a0000-0000-7000-8000-0000000003b1';

/** The tickets of Ana, until they are erased: then nobody finds them by her. */
class Desk implements PersonTickets {
  hers: PersonTicket[] = [FIRST, SECOND];
  copies = [OF_EVA];
  contactKnown = true;
  countOf = () => Promise.resolve(new Map<string, number>());
  openedBy = () => Promise.resolve(this.hers);
  ownedBy = () => Promise.resolve(this.hers);
  wroteIn = () => Promise.resolve<TicketReference[]>([]);
  requestsFrom = () => Promise.resolve(new Map<string, string[]>());
  takenPartIn = (_: PersonMarks, except: readonly string[]) => Promise.resolve(this.copies.filter(({ id }) => !except.includes(id)).map(({ id, number }) => ({ id, number })));
  mentionsIn = () => Promise.resolve([{ textId: NOTE, ticketId: OF_EVA.id, ticketNumber: OF_EVA.number, writtenAt: new Date('2027-01-05T10:00:00.000Z'), kind: 'NOTE' as const, around: 'Ana Rojas called' }]);
  continuedByOthers = () => Promise.resolve<TicketReference[]>([]);
  contentOf = () => Promise.resolve({ messages: 0, files: 0 });
  tracesOf = () => Promise.resolve(this.hers.length === 0 ? { imports: [], mails: [] } : { imports: ['zendesk:7'], mails: ['m1@acme.test'] });
  addressesIn = () => Promise.resolve([]);
  texts: TextsOfTicket = { messageIds: [], describes: false };
  textsToErase = (ticketIds: readonly string[]) => Promise.resolve(new Map(ticketIds.map((id) => [id, this.texts])));
}

/** ADR-0191 §4: from the confirmation of the officer to the last look for the person. */
describe('carrying out an erasure', () => {
  let clock: FakeClock;
  let store: InMemoryPersonalDataRequestStore;
  let scheduler: InMemoryScheduler;
  let desk: Desk;
  let deps: ErasureRunningDeps;
  /** What each context still has of the person, and what it was told, in order. */
  let left: Map<ErasingContext, number>;
  let told: Array<{ readonly context: ErasingContext; readonly target: ErasureTarget }>;
  let broken: ErasingContext | undefined;
  let onErase: ((context: ErasingContext) => Promise<void>) | undefined;
  let notices: ErasureNotice[];
  let noted: ErasureNote[];
  let registerAway: boolean;
  let logger: FakeAppLogger;
  let requestId: string;
  let removals: InMemoryExternalRemovals;

  beforeEach(async () => {
    clock = new FakeClock(new Date('2027-03-10T15:00:00.000Z'));
    const ids = new FakeIdGenerator();
    store = new InMemoryPersonalDataRequestStore();
    scheduler = new InMemoryScheduler(ids);
    removals = new InMemoryExternalRemovals();
    desk = new Desk();
    logger = new FakeAppLogger();
    left = new Map(ERASING_CONTEXTS.map((context) => [context, 1]));
    [told, notices, noted, broken, onErase, registerAway] = [[], [], [], undefined, undefined, false];
    const holders = new PersonalDataHolders();
    for (const context of ERASING_CONTEXTS) {
      holders.register({
        context,
        erase: async (target) => {
          told.push({ context, target });
          if (broken === context) throw new Error('The store is away');
          left.set(context, 0);
          if (context === 'ticketing') desk.hers = [];
          if (context === 'contacts') desk.contactKnown = false;
          await onErase?.(context);
        },
        remaining: () => Promise.resolve(left.get(context)!),
      });
    }
    deps = {
      requests: store, tickets: { findByNumber: () => Promise.resolve(None) }, policy: new PrivacyPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids), scheduler,
      people: { byEmail: () => Promise.resolve([]), byName: () => Promise.resolve([]), byIds: () => Promise.resolve(desk.contactKnown ? [ANA] : []), frozen: () => Promise.resolve([]), frozenAmong: () => Promise.resolve([]) },
      personTickets: desk, external: new ExternalCopySources(), removals, holders, logger, officers: { officerIds: () => Promise.resolve([ADA, GRACE]) },
      register: { note: (erasure) => (registerAway ? Promise.reject(new Error('The store of files is away')) : Promise.resolve(void noted.push(erasure))) },
      notifier: { remind: () => Promise.resolve(), tellErasure: (notice) => Promise.resolve(void notices.push(notice)) },
    };
    requestId = (await new OpenPersonalDataRequest(deps).execute({ actor: officer, kind: 'ERASURE', name: 'Ana Rojas', email: 'ana@example.test', askedOn: '2027-03-08', identityCheck: 'OTHER' })).unwrap().requestId;
    (await new MarkPerson(deps).execute({ actor: officer, requestId, contactIds: [ANA.contactId], copyAddresses: ['ana@home.test'] })).unwrap();
    store.outbox.length = 0;
  });

  const confirm = (number = 'PRI-1', actor = officer) => new ConfirmErasure(deps).execute({ actor, requestId, number });
  const cancel = (actor = officer) => new CancelErasure(deps).execute({ actor, requestId });
  const retry = (actor = officer) => new RetryErasure(deps).execute({ actor, requestId });
  const erasing = () => scheduler.pending().filter(({ type }) => type === ERASE_PERSON_TASK);
  const read = async () => (await store.findById(requestId)).unwrap().toSnapshot();
  const states = async () => (await read()).run?.steps.map(({ state }) => state);
  const START = '2027-03-11T15:00:00.000Z';
  const run = (lastAttempt = false, startsAt = START) => new RunErasure(deps).execute({ tenantId: TEST_TENANT_ID, taskId: TASK, requestId, startsAt: new Date(startsAt), lastAttempt });
  const confirmedAndDue = async () => {
    (await confirm()).unwrap();
    clock.advance({ minutes: 24 * 60 });
    store.outbox.length = 0;
  };
  const events = () => store.outbox.map(({ type }) => type.replace('privacy.request-erasure-', ''));

  describe('confirming', () => {
    it('is of the officer only', async () => {
      for (const result of [await confirm('PRI-1', admin), await cancel(admin), await retry(admin)]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
    });

    it('plans the erasure a day later, with nothing about the person', async () => {
      (await confirm()).unwrap();
      expect(erasing().map(({ payload, runAt }) => ({ payload, runAt: runAt.toISOString() }))).toEqual([{ payload: { requestId, startsAt: START }, runAt: START }]);
      expect(events()).toEqual(['confirmed']);
      expect((await new PreviewErasure(deps).execute({ actor: officer, requestId })).unwrap().tickets).toHaveLength(2); // what it takes is still to be seen
    });

    it('plans nothing with another number, or while a ticket is open, kept or not', async () => {
      expect((await confirm('PRI-2')).unwrapErr()).toBeInstanceOf(InvalidPersonalDataRequestError);
      desk.hers = [FIRST, { ...SECOND, open: true }];
      expect((await confirm()).unwrapErr()).toBeInstanceOf(PersonalDataErasureBlockedError);
      (await new KeepTicket(deps).execute({ actor: officer, requestId, ticketId: SECOND.id, reason: 'LEGAL_CLAIMS' })).unwrap();
      expect((await confirm()).unwrapErr()).toBeInstanceOf(PersonalDataErasureBlockedError);
      expect(erasing()).toEqual([]);
    });

    it('is undone until then, and confirmed again it waits a whole day again', async () => {
      (await confirm()).unwrap();
      (await cancel()).unwrap();
      expect(erasing()).toEqual([]);
      clock.advance({ minutes: 60 });
      (await confirm()).unwrap();
      expect(erasing().map(({ runAt }) => runAt.toISOString())).toEqual(['2027-03-11T16:00:00.000Z']);
      clock.advance({ minutes: 24 * 60 });
      await run(); // the first task, which was running when it was cancelled
      expect(told).toEqual([]);
    });
  });

  describe('its time comes', () => {
    beforeEach(confirmedAndDue);

    it('erases context by context, in order, over what it found when it started, and tells the officers to answer', async () => {
      await run();
      expect(told.map(({ context }) => context)).toEqual([...ERASING_CONTEXTS]);
      for (const { target } of told) {
        expect(target).toEqual({ contactIds: [ANA.contactId], addresses: ['ana@example.test', 'ana@home.test'], erased: [SECOND.id, FIRST.id], inCopy: [OF_EVA.id], texts: [], kept: [], at: clock.now() });
      }
      expect(events()).toEqual(['started', ...ERASING_CONTEXTS.map(() => 'step-done'), 'finished']);
      expect(JSON.stringify(store.outbox.map(({ payload }) => payload))).not.toMatch(/ana/i);
      expect(notices).toEqual([{ tenantId: TEST_TENANT_ID, taskId: TASK, requestId, number: 'PRI-1', outcome: 'FINISHED', recipientIds: [ADA, GRACE] }]);
      expect((await read()).person?.email).toBe('ana@example.test');
      (await new AnswerPersonalDataRequest(deps).execute({ actor: officer, requestId })).unwrap();
      expect((await read()).person).toBeNull();
    });

    it('leaves out the ticket that is kept, and erases the text that was chosen', async () => {
      (await cancel()).unwrap();
      (await new EraseText(deps).execute({ actor: officer, requestId, textId: NOTE })).unwrap();
      (await new KeepTicket(deps).execute({ actor: officer, requestId, ticketId: SECOND.id, reason: 'LEGAL_CLAIMS' })).unwrap();
      (await confirm()).unwrap();
      const startsAt = new Date(clock.now().getTime() + 24 * 60 * 60_000).toISOString();
      clock.advance({ minutes: 24 * 60 });
      await run(false, startsAt);
      expect(told[0]?.target).toMatchObject({ erased: [FIRST.id], kept: [SECOND.id], texts: [NOTE] });
      expect((await read()).run?.counts).toEqual({ tickets: 1, inCopy: 1, texts: 1 });
    });

    it('does nothing said again, nor for a request that does not exist', async () => {
      await run();
      const [before, count] = [await read(), told.length];
      await run();
      expect(told).toHaveLength(count);
      expect(await read()).toEqual(before);
      requestId = '019a0000-0000-7000-8000-0000000000ee';
      await run();
      expect(told).toHaveLength(count);
    });

    it('starts nothing when a ticket was opened again: it has to be confirmed again, and the officers know', async () => {
      desk.hers = [FIRST, { ...SECOND, open: true }];
      await run();
      expect(told).toEqual([]);
      expect((await read()).run).toBeNull();
      expect(events()).toEqual(['blocked']);
      expect(notices).toMatchObject([{ outcome: 'BLOCKED', recipientIds: [ADA, GRACE] }]);
    });

    it('stops where a context breaks, and goes on from there', async () => {
      broken = 'satisfaction';
      await expect(run()).rejects.toThrow('The store is away');
      expect(await states()).toEqual(['DONE', 'DONE', 'FAILED', 'PENDING', 'PENDING', 'PENDING']);
      expect((await read()).run?.steps[2]).toMatchObject({ remaining: null });
      expect(notices).toEqual([]); // it is tried again by itself
      expect((await cancel()).unwrapErr()).toBeInstanceOf(PersonalDataErasureStartedError);

      broken = undefined;
      told = [];
      await run();
      expect(told.map(({ context }) => context)).toEqual(ERASING_CONTEXTS.slice(2));
      expect(told[0]?.target.erased).toEqual([SECOND.id, FIRST.id]); // nobody finds them by her any more
      expect((await read()).run?.finishedAt).toEqual(clock.now());
    });

    it('tells the officers when it will not be tried again by itself, and is tried again when they ask', async () => {
      broken = 'contacts';
      await expect(run(true)).rejects.toThrow('The store is away');
      expect(notices).toMatchObject([{ outcome: 'STOPPED', number: 'PRI-1' }]);
      scheduler.complete(erasing()[0]!.dedupeKey!);
      (await retry()).unwrap();
      expect(erasing().map(({ payload, runAt }) => ({ payload, runAt: runAt.toISOString() }))).toEqual([{ payload: { requestId, startsAt: START }, runAt: clock.now().toISOString() }]);
      (await retry()).unwrap();
      expect(erasing()).toHaveLength(1);
      broken = undefined;
      await run();
      expect((await retry()).unwrapErr()).toBeInstanceOf(PersonalDataErasureNotStoppedError);
    });

    it('does not say that a context is done while it still finds something of them', async () => {
      onErase = (context) => Promise.resolve(void (context === 'knowledge' && left.set('knowledge', 2)));
      await expect(run()).rejects.toThrow(/knowledge/);
      expect((await read()).run?.steps[3]).toMatchObject({ state: 'FAILED', remaining: 2 });
      expect(told.map(({ context }) => context)).not.toContain('contacts');
    });

    it('looks for them once more at the end, and does not finish when they are found', async () => {
      onErase = (context) => Promise.resolve(void (context === 'contacts' && left.set('ticketing', 1))); // they wrote again meanwhile
      await expect(run()).rejects.toThrow(/ticketing/);
      expect((await read()).run).toMatchObject({ finishedAt: null });
      expect((await states())?.[0]).toBe('FAILED');

      desk.hers = [LATE];
      told = [];
      onErase = undefined;
      await run();
      expect(told.map(({ context }) => context)).toEqual([...ERASING_CONTEXTS]); // the new ticket has texts everywhere
      expect(told[0]?.target.erased).toEqual([SECOND.id, FIRST.id, LATE.id]);
      expect((await read()).run?.counts).toEqual({ tickets: 3, inCopy: 1, texts: 0 });
      expect((await read()).run?.finishedAt).toEqual(clock.now());
    });

    it('erases nothing more while they have a ticket open again, and goes on once it is solved', async () => {
      broken = 'satisfaction';
      await expect(run()).rejects.toThrow('The store is away');
      [broken, told] = [undefined, []];
      desk.hers = [{ ...LATE, open: true }];
      await expect(run(true)).rejects.toThrow('ticketing still holds 1');
      expect(told).toEqual([]);
      expect((await read()).run).toMatchObject({ counts: { tickets: 2 }, steps: [{ state: 'FAILED', remaining: 1 }, { state: 'DONE' }, { state: 'FAILED' }, {}, {}, {}] });
      expect(notices).toMatchObject([{ outcome: 'STOPPED' }]);

      desk.hers = [LATE];
      await run();
      expect(told[0]?.target.erased).toEqual([SECOND.id, FIRST.id, LATE.id]);
      expect((await read()).run?.finishedAt).toEqual(clock.now());
    });

    it('says why it broke, although neither that nor the notice can be written', async () => {
      deps = { ...deps, notifier: { ...deps.notifier, tellErasure: () => Promise.reject(new Error('No notices')) } };
      onErase = (context) => {
        if (context !== 'contacts') return Promise.resolve();
        store.save = () => Promise.reject(new Error('No writes'));
        return Promise.reject(new Error('The store is away'));
      };
      await expect(run(true)).rejects.toThrow('The store is away');
      expect(logger.errors).toEqual([
        { event: 'erasure_step_not_written', fields: { requestId, context: 'contacts', reason: 'Error' } },
        { event: 'erasure_notice_not_sent', fields: { requestId, reason: 'Error' } },
      ]);
    });

    it('writes in the register what it is going to erase, before it erases anything', async () => {
      onErase = () => (noted.length === 1 ? Promise.resolve() : Promise.reject(new Error('Nothing was written down')));
      await run();
      expect(noted).toEqual([
        {
          requestId, at: clock.now(), contactIds: [ANA.contactId], addresses: ['ana@example.test', 'ana@home.test'], erased: [SECOND.id, FIRST.id], inCopy: [OF_EVA.id], kept: [], texts: [],
          traces: { imports: ['zendesk:7'], mails: ['m1@acme.test'] },
        },
      ]);
    });

    it('erases nothing while the register cannot be written', async () => {
      registerAway = true;
      await expect(run(true)).rejects.toThrow('The store of files is away');
      expect([told, notices.map(({ outcome }) => outcome)]).toEqual([[], ['STOPPED']]);
      registerAway = false;
      (await retry()).unwrap();
      await run();
      expect((await read()).run?.finishedAt).toEqual(clock.now());
    });

    it('keeps where each ticket is copied outside before anything is erased, and is not answered until somebody erased it there', async () => {
      const asked: string[][] = [];
      const place = (ticketId: string) => ({ ticketId, place: `TEC-${ticketId.slice(-1)}`, url: null, trace: null });
      const askedTexts: TextsWanted[] = [];
      deps.external.register({
        destination: 'LINEAR',
        remove: () => Promise.reject(new Error('Nothing of it can be removed')),
        copiesOf: (ids) => {
          expect(told).toHaveLength(asked.length === 0 ? 0 : 1); // before the first step each time
          asked.push([...ids]);
          return Promise.resolve(ids.filter((id) => id !== SECOND.id).map(place));
        },
        copiesOfTexts: (texts) => (askedTexts.push(...texts), Promise.resolve(texts.map(({ ticketId }) => place(ticketId)))),
      });
      onErase = (context) => (context === 'ticketing' && asked.length === 1 ? Promise.reject(new Error('Not yet')) : Promise.resolve());
      await expect(run()).rejects.toThrow('Not yet');
      desk.hers = [LATE];
      await run();
      expect(asked).toEqual([[SECOND.id, FIRST.id], [LATE.id]]); // each ticket once: what is known of the others is gone
      expect(askedTexts).toEqual([{ ticketId: OF_EVA.id, messageIds: [] }]);
      const { external } = (await read()).run!;
      expect(external).toMatchObject([{ destination: 'LINEAR', count: 3, doneAt: null, copies: [{ ticketNumber: 'IBU-1', place: 'TEC-1', byHand: 'NOT_KNOWN' }, { ticketNumber: 'IBU-3', byHand: 'SOMEBODY_ELSES' }, { ticketNumber: 'IBU-4' }] }]);
      expect(removals.all()).toEqual([]);

      const answer = () => new AnswerPersonalDataRequest(deps).execute({ actor: officer, requestId });
      const settle = (erased: boolean, actor = officer) => new SettleExternalCopies(deps).execute({ actor, requestId, destination: 'LINEAR', erased });
      expect((await answer()).unwrapErr()).toBeInstanceOf(PersonalDataExternalCopiesPendingError);
      expect((await settle(true, admin)).unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
      for (const erased of [true, false, true]) (await settle(erased)).unwrap();
      (await answer()).unwrap();
      expect((await read()).run?.external).toEqual([{ destination: 'LINEAR', count: 3, copies: [], doneAt: clock.now(), doneBy: ADA }]);
    });

    it('writes down what has to be removed outside before it erases, and has it removed once it finished', async () => {
      deps.external.register({
        destination: 'SLACK',
        copiesOf: (ids) => Promise.resolve(ids.map((ticketId) => ({ ticketId, place: '#support', url: null, trace: { ts: ticketId.slice(-1) } }))),
        copiesOfTexts: (texts) => Promise.resolve(texts.map(({ ticketId }) => ({ ticketId, place: '#support', url: null, trace: null }))),
        remove: () => Promise.reject(new Error('Not here')),
      });
      const removing = () => scheduler.pending().filter(({ type }) => type === REMOVE_EXTERNAL_COPY_TASK);
      broken = 'contacts';
      await expect(run()).rejects.toThrow('The store is away');
      const written = removals.all();
      const common = { requestId, destination: 'SLACK', place: '#support', url: null, deleteIssue: false, state: 'PENDING', reason: null, round: 1 };
      expect(written).toMatchObject([{ ...common, ticketNumber: 'IBU-2', trace: { ts: '2' } }, { ...common, ticketNumber: 'IBU-1', trace: { ts: '1' } }]); // the one of Eva is for a person
      const { copies } = (await read()).run!.external[0]!;
      expect(copies.map(({ id, byHand }) => [id, byHand])).toEqual([...written.map(({ id }) => [id, null]), [expect.any(String), 'SOMEBODY_ELSES']]);
      expect(removing()).toEqual([]); // while it is not erased here, what is outside is still told apart

      broken = undefined;
      await run();
      expect(removing().map(({ payload, runAt }) => ({ payload, runAt }))).toEqual(written.map(({ id }) => ({ payload: { removalId: id, round: 1 }, runAt: clock.now() })));
      const settle = () => new SettleExternalCopies(deps).execute({ actor: officer, requestId, destination: 'SLACK', erased: true });
      expect((await settle()).unwrapErr()).toBeInstanceOf(PersonalDataExternalCopiesPendingError);
      for (const one of written) await removals.settle(one, { state: 'STOPPED', reason: 'DISCONNECTED' });
      (await settle()).unwrap();
      expect(removals.all()).toEqual([]); // the officer did it: nothing is left to do
    });

    it('deletes the issues when the officer chose it', async () => {
      (await cancel()).unwrap();
      (await new ConfirmErasure(deps).execute({ actor: officer, requestId, number: 'PRI-1', issues: 'DELETE' })).unwrap();
      const startsAt = (await read()).run!.startsAt.toISOString();
      clock.advance({ minutes: 24 * 60 });
      deps.external.register({ destination: 'LINEAR', copiesOf: () => Promise.resolve([{ ticketId: FIRST.id, place: 'TEC-1', url: null, trace: { issue: 'i1' } }]), copiesOfTexts: (texts) => Promise.resolve(texts.map(({ ticketId, messageIds }) => ({ ticketId, place: 'TEC-3', url: null, trace: { comments: [...messageIds] } }))), remove: () => Promise.reject(new Error('Not here')) });
      desk.texts = { messageIds: ['m7'], describes: false };
      await run(false, startsAt);
      expect(removals.all()).toMatchObject([
        { destination: 'LINEAR', trace: { issue: 'i1' }, deleteIssue: true },
        { destination: 'LINEAR', trace: { comments: ['m7'] }, ticketId: OF_EVA.id, ticketNumber: 'IBU-3', deleteIssue: false }, // the issue of somebody else stays
      ]);
    });

    it('says of each copy whether it waits, is removed or is for a person, and why', async () => {
      desk.hers = [FIRST, SECOND, LATE];
      const trace = (ticketId: string) => (ticketId === LATE.id ? null : { ts: ticketId.slice(-1) });
      deps.external.register({
        destination: 'SLACK',
        copiesOf: (ids) => Promise.resolve(ids.map((ticketId) => ({ ticketId, place: '#support', url: null, trace: trace(ticketId) }))),
        copiesOfTexts: (texts) => Promise.resolve(texts.map(({ ticketId }) => ({ ticketId, place: '#support', url: null, trace: null }))),
        remove: () => Promise.reject(new Error('Not here')),
      });
      await run();
      const view = async () => {
        const [external] = (await new GetPersonalDataRequest({ reader: store, removals, agents: { displayNamesOf: () => Promise.resolve(new Map()) }, policy: deps.policy }).execute({ actor: officer, requestId })).unwrap().run!.external;
        return external!.copies.map(({ ticketNumber, state, reason }) => [ticketNumber, state, reason]);
      };
      const settle = (erased: boolean) => new SettleExternalCopies(deps).execute({ actor: officer, requestId, destination: 'SLACK', erased });
      const others = [['IBU-4', 'BY_HAND', 'NOT_KNOWN'], ['IBU-3', 'BY_HAND', 'SOMEBODY_ELSES']];
      const sorted = async () => (await view()).sort();
      expect(await sorted()).toEqual([['IBU-1', 'PENDING', null], ['IBU-2', 'PENDING', null], ...others].sort());
      for (const removal of removals.all()) await removals.settle(removal, removal.ticketId === FIRST.id ? { state: 'REMOVED' } : { state: 'STOPPED', reason: 'PEOPLE_WROTE' });
      expect(await sorted()).toEqual([['IBU-1', 'REMOVED', null], ['IBU-2', 'BY_HAND', 'PEOPLE_WROTE'], ...others].sort());
      await settle(true);
      expect(new Set((await view()).map(([, state]) => state))).toEqual(new Set(['REMOVED']));
      await settle(false); // what removes them is gone: the officer said that they did it
      expect(await sorted()).toEqual([['IBU-1', 'BY_HAND', null], ['IBU-2', 'BY_HAND', null], ...others].sort());
    });

    it('leaves to a person the copies of a ticket of somebody else that is known by what they wrote', async () => {
      const source = (ids: readonly string[]) => Promise.resolve(ids.map((ticketId) => ({ ticketId, place: '#support', url: null, trace: { ts: '1' } })));
      deps.external.register({ destination: 'SLACK', copiesOf: source, copiesOfTexts: () => Promise.reject(new Error('Nobody could tell them apart')), remove: () => Promise.reject(new Error('Not here')) });
      desk.texts = { messageIds: ['m7'], describes: true };
      await run();
      expect(removals.all().map(({ ticketId }) => ticketId)).toEqual([SECOND.id, FIRST.id]);
      expect((await read()).run!.external[0]!.copies.find(({ ticketId }) => ticketId === OF_EVA.id)).toMatchObject({ place: '#support', byHand: 'SOMEBODY_ELSES' });
    });

    it('keeps its results although the request changes meanwhile', async () => {
      onErase = async (context) => {
        if (context === 'escalations') (await new ExtendPersonalDataRequest(deps).execute({ actor: officer, requestId, reason: 'COMPLEX' })).unwrap();
      };
      await run();
      expect(await read()).toMatchObject({ extension: { reason: 'COMPLEX' }, run: { finishedAt: clock.now() } });
    });
  });
});
