import { Readable } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { MAX_FILE_ATTEMPTS } from '../../domain/data-file.js';
import type { DataFileCounts } from '../../domain/data-file.js';
import type { RequestKind } from '../../domain/personal-data-request.js';
import {
  InvalidPersonalDataRequestError,
  PersonalDataFileNotReadyError,
  PersonalDataIdentityNotCheckedError,
  PersonalDataNotAllowedError,
  PersonalDataPersonNotMarkedError,
  PersonalDataRequestClosedError,
  PersonalDataRequestNotDisclosureError,
} from '../../domain/privacy.errors.js';
import { DeleteDataFile, PrepareDataFile } from '../data-file-running.js';
import { DELETE_DATA_FILE_TASK, PREPARE_DATA_FILE_TASK } from '../data-file-tasks.js';
import { AskDataFile, DownloadDataFile, PreviewDisclosure, ReadInternalTexts, WriteExtract } from '../disclosing.js';
import { MarkPerson } from '../erasure-planning.js';
import { GetPersonalDataRequest } from '../personal-data-request-reading.js';
import { AnswerPersonalDataRequest, CheckRequesterIdentity, OpenPersonalDataRequest, RejectPersonalDataRequest } from '../personal-data-request-writing.js';
import type { DataFileInput, DataFileWriter } from '../ports/data-file-writer.js';
import type { DataFileStore } from '../ports/data-file.store.js';
import { ExternalCopySources } from '../ports/external-copies.js';
import { PersonDataSources } from '../ports/person-data.js';
import type { InternalText } from '../ports/person-data.js';
import type { PersonTicket, PersonTickets, TicketReference } from '../ports/person-tickets.js';
import { PrivacyPolicy } from '../privacy.policy.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const officer: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], privacyOfficer: true };
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const ANA = { contactId: '019a0000-0000-7000-8000-0000000000c1', displayName: 'Ana Rojas', email: 'ana@example.test', companyName: null };
const ticket = (n: number): PersonTicket => ({ id: `019a0000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`, number: `IBU-${n}`, subject: null, openedAt: new Date(`2027-01-0${n}T10:00:00.000Z`), open: true });
/** Two of hers, the internal request that somebody of the team opened from the second, one of Eva with Ana in copy, and one of Eva where Ana wrote. */
const [FIRST, SECOND, REQUEST, OF_EVA, ANSWERED] = [ticket(1), ticket(2), ticket(3), ticket(4), ticket(5)] as [PersonTicket, PersonTicket, PersonTicket, PersonTicket, PersonTicket];
const referenceOf = ({ id, number }: PersonTicket): TicketReference => ({ id, number });
const note = (text: string): InternalText => ({ kind: 'NOTE', label: null, writtenAt: new Date('2027-01-02T10:00:00.000Z'), text });
const MENTION = { textId: '019a0000-0000-7000-8000-0000000003b1', ticketId: OF_EVA.id, ticketNumber: OF_EVA.number, writtenAt: new Date('2027-01-05T10:00:00.000Z'), kind: 'NOTE' as const, around: 'Ana Rojas called' };

const desk: PersonTickets = {
  countOf: () => Promise.resolve(new Map()),
  ownedBy: () => Promise.resolve([SECOND, FIRST]),
  openedBy: () => Promise.resolve([REQUEST, SECOND, FIRST]),
  takenPartIn: ({ addresses }, except) => Promise.resolve([...(addresses.length === 0 ? [] : [OF_EVA]), ANSWERED].filter(({ id }) => !except.includes(id)).map(referenceOf)),
  wroteIn: (contactIds) => Promise.resolve(contactIds.length === 0 ? [] : [referenceOf(ANSWERED)]),
  requestsFrom: (ticketIds) => Promise.resolve(new Map(ticketIds.includes(SECOND.id) ? [[SECOND.id, [REQUEST.id]]] : [])),
  continuedByOthers: () => Promise.resolve([]),
  mentionsIn: () => Promise.resolve([MENTION]),
  contentOf: () => Promise.resolve({ messages: 0, files: 0 }),
  tracesOf: () => Promise.resolve({ imports: [], mails: [] }),
  addressesIn: () => Promise.resolve([]),
  textsToErase: () => Promise.resolve(new Map()),
};

/** ADR-0191 §3: from who the person is to the file they take, and its end. */
describe('telling a person what is kept of them', () => {
  let clock: FakeClock;
  let store: InMemoryPersonalDataRequestStore;
  let scheduler: InMemoryScheduler;
  let logger: FakeAppLogger;
  let files: Map<string, string>;
  let fileStore: DataFileStore;
  let inputs: DataFileInput[];
  /** What happens while the file is written. */
  let onWrite: (() => Promise<void>) | undefined;
  /** What happens once it is whole in the store, before anybody says that it is ready. */
  let onStored: (() => Promise<void>) | undefined;
  let said: DataFileCounts;
  let deps: ConstructorParameters<typeof PrepareDataFile>[0];
  let requestId: string;

  const open = async (kind: RequestKind = 'ACCESS') => (await new OpenPersonalDataRequest(deps).execute({ actor: officer, kind, name: 'Ana Rojas', email: 'ana@example.test', askedOn: '2027-03-08' })).unwrap().requestId;
  const check = () => new CheckRequesterIdentity(deps).execute({ actor: officer, requestId, identityCheck: 'OTHER' });
  const mark = (copyAddresses = ['ana@home.test']) => new MarkPerson(deps).execute({ actor: officer, requestId, contactIds: [ANA.contactId], copyAddresses });
  const write = (text: string, actor = officer) => new WriteExtract(deps).execute({ actor, requestId, text });
  const ask = (actor = officer) => new AskDataFile(deps).execute({ actor, requestId, language: 'es' });
  const preview = (actor = officer) => new PreviewDisclosure(deps).execute({ actor, requestId });
  const texts = (ticketId: string, actor = officer) => new ReadInternalTexts(deps).execute({ actor, requestId, ticketId });
  const download = (actor = officer) => new DownloadDataFile(deps).execute({ actor, requestId });
  const fileOf = async () => (await store.findById(requestId)).unwrap().toSnapshot().disclosure?.file ?? null;
  const tasks = (type: string) => scheduler.pending().filter((task) => task.type === type).map(({ payload, runAt }) => ({ payload, runAt: runAt.toISOString() }));
  const prepare = (fileId: string, lastAttempt = false) => new PrepareDataFile(deps).execute({ requestId, fileId, tenantId: TEST_TENANT_ID, lastAttempt });
  const at = (fileId: string, attempt = 1) => `${fileId}#${attempt}`;
  const remove = (fileId: string) => new DeleteDataFile(deps).execute({ requestId, fileId, tenantId: TEST_TENANT_ID });
  const asked = async () => {
    (await ask()).unwrap();
    return (await fileOf())!.id;
  };
  const ready = async () => {
    const fileId = await asked();
    await prepare(fileId);
    return fileId;
  };
  const events = () => store.outbox.map(({ type }) => type.replace('privacy.request-', ''));

  beforeEach(async () => {
    clock = new FakeClock(new Date('2027-03-10T15:00:00.000Z'));
    const ids = new FakeIdGenerator();
    store = new InMemoryPersonalDataRequestStore();
    scheduler = new InMemoryScheduler(ids);
    logger = new FakeAppLogger();
    [files, inputs, onWrite, onStored] = [new Map(), [], undefined, undefined];
    said = { tickets: 2, messages: 7, files: 1, withheld: 0 };
    fileStore = {
      put: async (fileId, attempt, content) => {
        files.delete(at(fileId, attempt)); // as GridFS: what was there goes before the first byte
        const parts: Uint8Array[] = [];
        for await (const part of content) parts.push(part);
        const bytes = Buffer.concat(parts);
        files.set(at(fileId, attempt), bytes.toString());
        await onStored?.();
        return bytes.length;
      },
      open: (fileId, attempt) => Promise.resolve(files.has(at(fileId, attempt)) ? Readable.from([Buffer.from(files.get(at(fileId, attempt))!)]) : undefined),
      delete: (fileId, attempt) => Promise.resolve(void files.delete(at(fileId, attempt))),
    };
    const writer: DataFileWriter = {
      write: (input) => {
        inputs.push(input);
        return {
          content: (async function* () {
            await onWrite?.();
            yield Buffer.from('the file');
          })(),
          counts: () => ({ ...said, withheld: input.withheld }),
        };
      },
    };
    const sources = new PersonDataSources();
    sources.register({ context: 'contacts', read: (contactIds) => Promise.resolve(contactIds.map(() => ({ name: 'Ana Rojas', email: 'ana@example.test', companyName: 'Acme', identities: [] }))) });
    sources.register({ context: 'satisfaction', read: () => Promise.resolve([]) });
    sources.register({ context: 'knowledge', read: () => Promise.resolve({ readings: [], exams: [], progress: [], certificates: [] }) });
    sources.register({ context: 'bulletins', read: () => Promise.resolve([{ title: 'Slow sign-in', at: new Date('2027-01-06T10:00:00.000Z') }]) });
    const internal = (context: 'ticketing' | 'escalations', found: ReadonlyMap<string, readonly InternalText[]>) =>
      sources.registerInternal({
        context,
        countOf: (ticketIds) => Promise.resolve(new Map([...found].filter(([id]) => ticketIds.includes(id)).map(([id, list]) => [id, list.length]))),
        textsOf: (ticketId) => Promise.resolve(found.get(ticketId) ?? []),
      });
    internal('ticketing', new Map([[FIRST.id, [note('She is right')]], [REQUEST.id, [note('Of the request itself')]]]));
    internal('escalations', new Map([[FIRST.id, [{ ...note('It is a bug'), kind: 'ESCALATION', writtenAt: new Date('2027-01-01T12:00:00.000Z') }]]]));
    const external = new ExternalCopySources();
    external.register({ destination: 'SLACK', copiesOfTexts: () => Promise.resolve([]), copiesOf: (ticketIds) => Promise.resolve([FIRST, FIRST, SECOND, REQUEST, OF_EVA, ANSWERED].filter(({ id }) => ticketIds.includes(id)).map(({ id }) => ({ ticketId: id, place: '#support', url: null, trace: null }))), remove: () => Promise.reject(new Error('Not here')) });
    external.register({ destination: 'LINEAR', copiesOf: () => Promise.resolve([]), copiesOfTexts: () => Promise.resolve([]), remove: () => Promise.reject(new Error('Not here')) });
    deps = {
      requests: store, tickets: { findByNumber: () => Promise.resolve(None) }, policy: new PrivacyPolicy(), unitOfWork: new InMemoryUnitOfWork(), contexts: new DefaultDomainContextFactory(clock, ids), scheduler, logger,
      people: { byEmail: () => Promise.resolve([]), byName: () => Promise.resolve([]), byIds: (contactIds) => Promise.resolve(contactIds.length === 0 ? [] : [ANA]), frozen: () => Promise.resolve([]), frozenAmong: () => Promise.resolve([]) },
      personTickets: desk, external, removals: new InMemoryExternalRemovals(), sources, writer, files: fileStore,
      conversations: { ofPerson: async function* () {}, openFile: () => Promise.resolve(undefined) },
      organization: { factsFor: (officerId) => Promise.resolve({ name: 'Acme Desk', timeZone: officerId === ADA ? 'America/Santiago' : 'UTC', filesKeptDays: 365 }) },
    };
    requestId = await open();
    (await check()).unwrap();
    (await mark()).unwrap();
    store.outbox.length = 0;
  });

  describe('what the officer reads', () => {
    it('is of the officer only', async () => {
      for (const result of [await preview(admin), await texts(FIRST.id, admin), await write('x', admin), await ask(admin), await download(admin)]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataNotAllowedError);
    });

    it('lists the tickets they opened with how much is internal in each, the ones of others and what names them there', async () => {
      const found = (await preview()).unwrap();
      expect(found.contacts).toEqual([ANA]);
      expect(found.copyAddresses).toEqual(['ana@home.test']);
      expect(found.tickets.map(({ number, internal }) => [number, internal])).toEqual([['IBU-2', 1], ['IBU-1', 2]]);
      expect(found.takenPart.map(({ number }) => number)).toEqual(['IBU-5']); // in the other one they were only in copy: nothing of it goes in the file
      expect(found.mentions).toEqual([MENTION]);
      expect(found).toMatchObject({ moreMentions: false, extract: '', withheld: 4 });
    });

    it('reads the internal texts of one of their tickets, of both contexts, the oldest first', async () => {
      expect((await texts(FIRST.id.toUpperCase())).unwrap().map(({ kind, text }) => [kind, text])).toEqual([['ESCALATION', 'It is a bug'], ['NOTE', 'She is right']]);
    });

    it('reads what the internal requests born from a ticket say with it', async () => {
      expect((await texts(SECOND.id)).unwrap().map(({ text }) => text)).toEqual(['Of the request itself']);
    });

    it('reads no text of a ticket that is not theirs, nor of an internal request by itself', async () => {
      for (const id of [OF_EVA.id, REQUEST.id, 'x']) expect((await texts(id)).unwrapErr()).toBeInstanceOf(InvalidPersonalDataRequestError);
    });

    it('is only for a request to see or to take away that is open', async () => {
      requestId = await open('ERASURE');
      for (const result of [await preview(), await texts(FIRST.id), await write('x'), await ask(), await download()]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataRequestNotDisclosureError);
      requestId = await open('PORTABILITY');
      (await new RejectPersonalDataRequest(deps).execute({ actor: officer, requestId, reason: 'WITHDRAWN' })).unwrap();
      for (const result of [await preview(), await texts(FIRST.id), await write('x'), await ask(), await download()]) expect(result.unwrapErr()).toBeInstanceOf(PersonalDataRequestClosedError);
    });
  });

  describe('asking for the file', () => {
    it('needs who the person is, and that somebody checked it', async () => {
      requestId = await open();
      (await mark()).unwrap();
      expect((await ask()).unwrapErr()).toBeInstanceOf(PersonalDataIdentityNotCheckedError);
      (await check()).unwrap();
      (await new MarkPerson(deps).execute({ actor: officer, requestId, contactIds: [], copyAddresses: [] })).unwrap();
      expect((await ask()).unwrapErr()).toBeInstanceOf(PersonalDataPersonNotMarkedError);
      expect(tasks(PREPARE_DATA_FILE_TASK)).toEqual([]);
    });

    it('prepares it in the background, once, with nothing about the person in the task', async () => {
      const fileId = await asked();
      (await ask()).unwrap(); // while it is being prepared
      expect(tasks(PREPARE_DATA_FILE_TASK)).toEqual([{ payload: { requestId, fileId }, runAt: '2027-03-10T15:00:00.000Z' }]);
      expect((await download()).unwrapErr()).toBeInstanceOf(PersonalDataFileNotReadyError);
    });
  });

  describe('preparing it', () => {
    it('gives the writer everything that is kept, and how much is left out', async () => {
      (await write('The team thought it was a bug.')).unwrap();
      await ready();
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toMatchObject({
        language: 'es', timeZone: 'America/Santiago', organizationName: 'Acme Desk', requestNumber: 'PRI-1', preparedAt: new Date('2027-03-10T15:00:00.000Z'),
        contacts: [{ name: 'Ana Rojas', companyName: 'Acme' }], addresses: ['ana@example.test', 'ana@home.test'], incidents: [{ title: 'Slow sign-in' }],
        extract: 'The team thought it was a bug.', withheld: 4, external: [{ destination: 'SLACK', tickets: 3 }], filesKeptDays: 365,
      });
    });

    it('keeps it seven days, and plans its end', async () => {
      const fileId = await ready();
      expect(files.get(at(fileId))).toBe('the file');
      expect(await fileOf()).toMatchObject({ id: fileId, state: 'READY', size: 8, counts: { tickets: 2, messages: 7, files: 1, withheld: 4 }, expiresAt: new Date('2027-03-17T15:00:00.000Z') });
      expect(tasks(DELETE_DATA_FILE_TASK)).toContainEqual({ payload: { requestId, fileId }, runAt: '2027-03-17T15:00:00.000Z' });
      expect(events()).toEqual(['file-asked', 'file-ready']);
    });

    it('leaves nothing in the store when it stopped being the one that is wanted while it was written', async () => {
      const fileId = await asked();
      onWrite = async () => void (await write('Something else')).unwrap();
      await prepare(fileId);
      expect(files.size).toBe(0);
      expect(await fileOf()).toBeNull();
    });

    it('keeps a ready file when its preparation is delivered again', async () => {
      const fileId = await ready();
      await prepare(fileId);
      await prepare(fileId, true);
      expect([...files]).toEqual([[at(fileId), 'the file']]);
      expect((await download()).isOk()).toBe(true);
    });

    it('keeps the one that another runner finished first, and nothing of the one that came after', async () => {
      const fileId = await asked();
      onWrite = async () => {
        onWrite = undefined;
        await prepare(fileId);
        said = { tickets: 3, messages: 8, files: 1, withheld: 4 };
      };
      await prepare(fileId);
      expect([...files.keys()]).toEqual([at(fileId, 2)]);
      expect(await fileOf()).toMatchObject({ state: 'READY', counts: { tickets: 2, messages: 7 } });
      expect((await download()).isOk()).toBe(true);
    });

    it.each([false, true])('keeps the one that another runner finished, though this one was still writing it and breaks (the last time: %s)', async (last) => {
      const fileId = await asked();
      onWrite = async () => {
        onWrite = undefined;
        await prepare(fileId);
        throw new Error('The store is away');
      };
      await expect(prepare(fileId, last)).rejects.toThrow('The store is away');
      expect([...files]).toEqual([[at(fileId, 2), 'the file']]);
      expect((await fileOf())?.state).toBe('READY');
      expect((await download()).isOk()).toBe(true);
    });

    it('keeps what one runner wrote whole though another, which a shutdown left behind, breaks right then', async () => {
      const fileId = await asked();
      let breakIt: ((why: Error) => void) | undefined;
      onWrite = () => new Promise((_, reject) => (breakIt = reject));
      const old = prepare(fileId).then(() => 'ended', () => 'broke');
      await vi.waitFor(() => expect(breakIt).toBeDefined());
      onWrite = undefined;
      onStored = async () => {
        breakIt?.(new Error('The connection is closed'));
        expect(await old).toBe('broke');
      };
      await prepare(fileId);
      expect([...files.keys()]).toEqual([at(fileId, 2)]);
      expect((await download()).isOk()).toBe(true);
    });

    it('says that it failed when what it has to say cannot be read either, the last time', async () => {
      const fileId = await asked();
      deps = { ...deps, organization: { factsFor: () => Promise.reject(new Error('The database is away')) } };
      await expect(prepare(fileId, true)).rejects.toThrow('The database is away');
      expect((await fileOf())?.state).toBe('FAILED');
    });

    it('is not begun without end: one that was left many times waits to be given up', async () => {
      const fileId = await asked();
      onWrite = () => Promise.reject(new Error('The store is away'));
      for (let time = 1; time <= MAX_FILE_ATTEMPTS; time += 1) await expect(prepare(fileId)).rejects.toThrow('The store is away');
      await prepare(fileId);
      expect([(await fileOf())?.state, files.size]).toEqual(['PREPARING', 0]);
    });

    it('keeps one that was written down as ready though the answer never came', async () => {
      const fileId = await asked();
      const save = store.save.bind(store);
      store.save = async (request) => {
        const saved = await save(request);
        if (request.toSnapshot().disclosure?.file?.state !== 'READY') return saved;
        store.save = save;
        throw new Error('The connection was lost');
      };
      await expect(prepare(fileId)).rejects.toThrow('The connection was lost');
      expect((await download()).isOk()).toBe(true);
    });

    it('is given up when whoever prepared it never said how it ended, and may be asked for again', async () => {
      const fileId = await asked();
      files.set(at(fileId), 'half of it').set(at(fileId, 3), 'half of it');
      expect(tasks(DELETE_DATA_FILE_TASK)).toEqual([{ payload: { requestId, fileId }, runAt: '2027-03-10T21:00:00.000Z' }]);
      clock.advance({ minutes: 6 * 60 });
      await remove(fileId);
      expect((await fileOf())?.state).toBe('FAILED');
      expect(files.size).toBe(0);
      await remove(fileId);
      expect((await fileOf())?.state).toBe('FAILED');
      expect(await ready()).not.toBe(fileId);
    });

    it('is not given up once it is ready', async () => {
      const fileId = await ready();
      clock.advance({ minutes: 6 * 60 });
      await remove(fileId);
      expect(files.has(at(fileId))).toBe(true);
      expect((await download()).isOk()).toBe(true);
    });

    it('does not write one that nobody wants any more, and deletes what a try before may have left', async () => {
      const fileId = await asked();
      files.set(at(fileId), 'half of it');
      (await write('Something else')).unwrap();
      await prepare(fileId);
      expect([inputs.length, files.size]).toEqual([0, 0]);
    });

    it('is tried again when it breaks, and only the last time it is said that it failed', async () => {
      const fileId = await asked();
      onWrite = () => Promise.reject(new Error('The store is away'));
      await expect(prepare(fileId)).rejects.toThrow('The store is away');
      expect((await fileOf())?.state).toBe('PREPARING');
      await expect(prepare(fileId, true)).rejects.toThrow('The store is away');
      expect((await fileOf())?.state).toBe('FAILED');
      expect(files.size).toBe(0);
      onWrite = undefined;
      const again = await ready();
      expect(again).not.toBe(fileId);
      expect((await fileOf())?.state).toBe('READY');
    });
  });

  describe('downloading it', () => {
    it('gives its content and its name, and each time is written down', async () => {
      await ready();
      const file = (await download()).unwrap();
      const read: Uint8Array[] = [];
      for await (const part of file.content) read.push(part);
      expect({ ...file, content: Buffer.concat(read).toString() }).toEqual({ filename: 'datos-personales-PRI-1.zip', size: 8, content: 'the file' });
      (await download()).unwrap();
      expect((await fileOf())?.downloads).toBe(2);
      expect(events().filter((event) => event === 'file-downloaded')).toHaveLength(2);
    });

    it('is not ready when its content is not there', async () => {
      files.delete(at(await ready()));
      expect((await download()).unwrapErr()).toBeInstanceOf(PersonalDataFileNotReadyError);
    });
  });

  describe('its end', () => {
    it('comes by itself after seven days, and only the proof stays', async () => {
      const fileId = await ready();
      clock.advance({ minutes: 7 * 24 * 60 });
      expect((await download()).unwrapErr()).toBeInstanceOf(PersonalDataFileNotReadyError);
      await remove(fileId);
      await remove(fileId);
      expect(files.size).toBe(0);
      expect(await fileOf()).toMatchObject({ state: 'DELETED', counts: { tickets: 2 } });
      expect(events().filter((event) => event === 'file-deleted')).toHaveLength(1);
    });

    it.each([
      ['the extract changes', () => write('Something else')],
      ['the person is marked again', () => mark([])],
      ['another one is asked for', () => ask()],
      ['the request is answered', () => new AnswerPersonalDataRequest(deps).execute({ actor: officer, requestId })],
      ['the request is rejected', () => new RejectPersonalDataRequest(deps).execute({ actor: officer, requestId, reason: 'WITHDRAWN' })],
    ])('comes at once when %s', async (_, change) => {
      const fileId = await ready();
      clock.advance({ minutes: 5 });
      (await change()).unwrap();
      expect(tasks(DELETE_DATA_FILE_TASK)).toContainEqual({ payload: { requestId, fileId }, runAt: '2027-03-10T15:05:00.000Z' });
      const now = await fileOf();
      await remove(fileId);
      expect(files.size).toBe(0);
      expect(await fileOf()).toEqual(now); // the one that took its place is not touched
    });

    it('does not come for a change that changes nothing', async () => {
      await ready();
      (await write('')).unwrap();
      (await mark()).unwrap();
      expect(tasks(DELETE_DATA_FILE_TASK).map(({ runAt }) => runAt)).toEqual(['2027-03-10T21:00:00.000Z', '2027-03-17T15:00:00.000Z']);
    });
  });

  it('shows how the file goes in the request, with who asked for it and never its name in the store', async () => {
    const reading = { reader: store, removals: new InMemoryExternalRemovals(), agents: { displayNamesOf: () => Promise.resolve(new Map([[ADA, 'Ada Lovelace']])) }, policy: new PrivacyPolicy() };
    const read = async () => (await new GetPersonalDataRequest(reading).execute({ actor: officer, requestId })).unwrap().file;
    expect(await read()).toBeNull();
    const fileId = await ready();
    expect(await read()).toMatchObject({ state: 'READY', language: 'es', downloads: 0, askedBy: { agentId: ADA, displayName: 'Ada Lovelace' } });
    expect(JSON.stringify(await read())).not.toContain(fileId);
  });
});
