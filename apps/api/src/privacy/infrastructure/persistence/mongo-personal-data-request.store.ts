import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { PersonalDataRequestPage, PersonalDataRequestReader } from '../../application/ports/personal-data-request.reader.js';
import { NOTHING_DISCLOSED } from '../../domain/data-file.js';
import type { Disclosure } from '../../domain/data-file.js';
import { NOTHING_CORRECTED } from '../../domain/correction.js';
import type { Correction } from '../../domain/correction.js';
import { NOTHING_FROZEN } from '../../domain/freeze.js';
import type { Freeze } from '../../domain/freeze.js';
import { PersonalDataRequest } from '../../domain/personal-data-request.js';
import type { ErasureRun } from '../../domain/erasure-run.js';
import type { PersonalDataRequestSnapshot } from '../../domain/personal-data-request.js';
import type { PersonalDataRequestRepository } from '../../domain/personal-data-request.repository.js';
import type { PersonalDataRequestDoc } from './personal-data-request.schema.js';

const AGGREGATE_TYPE = 'PersonalDataRequest';

const runOf = ({ reach, confirmedBy, counts, steps, issues, external, ...times }: NonNullable<PersonalDataRequestDoc['run']>, addresses: readonly string[]): ErasureRun => ({
  confirmedAt: times.confirmedAt,
  confirmedBy: fromBinary(confirmedBy),
  startsAt: times.startsAt,
  startedAt: times.startedAt,
  finishedAt: times.finishedAt,
  reach: reach === null ? null : { contactIds: reach.contactIds.map(fromBinary), addresses, erased: reach.erased.map(fromBinary), inCopy: reach.inCopy.map(fromBinary), texts: reach.texts.map(fromBinary) },
  counts: counts === null ? null : { tickets: counts.tickets, inCopy: counts.inCopy, texts: counts.texts },
  steps: steps.map(({ context, state, at, remaining }) => ({ context, state, at, remaining })),
  // Before the copies were removed by themselves, a run did not say what happens with an issue, and a copy had no id: nobody knows how to find that one any more.
  issues: issues ?? 'EMPTY',
  external: external.map(({ destination, count, copies, doneAt, doneBy }) => ({
    destination,
    count,
    copies: copies.map(({ ticketId, id = ticketId, ticketNumber, place, url, byHand = 'NOT_KNOWN' }) => ({ id: fromBinary(id), ticketId: fromBinary(ticketId), ticketNumber, place, url, byHand })),
    doneAt,
    doneBy: doneBy === null ? null : fromBinary(doneBy),
  })),
});
const runDocOf = ({ reach, confirmedBy, counts, steps, external, ...times }: ErasureRun) => ({
  ...times,
  confirmedBy: toBinary(confirmedBy),
  reach: reach === null ? null : { contactIds: reach.contactIds.map(toBinary), erased: reach.erased.map(toBinary), inCopy: reach.inCopy.map(toBinary), texts: reach.texts.map(toBinary) },
  counts,
  steps: [...steps],
  external: external.map((one) => ({ ...one, copies: one.copies.map((copy) => ({ ...copy, id: toBinary(copy.id), ticketId: toBinary(copy.ticketId) })), doneBy: one.doneBy === null ? null : toBinary(one.doneBy) })),
});

/** One opened before it existed has nothing yet. */
const disclosureOf = ({ kind, disclosure, pii }: PersonalDataRequestDoc): Disclosure | null => {
  if (kind !== 'ACCESS' && kind !== 'PORTABILITY') return null;
  if (disclosure == null) return NOTHING_DISCLOSED;
  const { contactIds, file } = disclosure;
  return {
    contactIds: contactIds.map(fromBinary),
    addresses: pii?.copyAddresses ?? [],
    extract: pii?.extract ?? '',
    file:
      file === null
        ? null
        : {
            id: fromBinary(file.id),
            language: file.language,
            state: file.state,
            askedAt: file.askedAt,
            askedBy: fromBinary(file.askedBy),
            endedAt: file.endedAt,
            expiresAt: file.expiresAt,
            size: file.size,
            counts: file.counts === null ? null : { tickets: file.counts.tickets, messages: file.counts.messages, files: file.counts.files, withheld: file.counts.withheld },
            downloads: file.downloads,
            attempts: file.attempts ?? 1,
            attempt: file.attempt === undefined && file.state === 'READY' ? 1 : (file.attempt ?? null),
          },
  };
};
const disclosureDocOf = ({ contactIds, file }: Disclosure) => ({
  contactIds: contactIds.map(toBinary),
  file: file === null ? null : { ...file, id: toBinary(file.id), askedBy: toBinary(file.askedBy) },
});

/** One opened before it existed has nothing yet. */
const freezeOf = ({ kind, freeze }: PersonalDataRequestDoc): Freeze | null => {
  if (kind !== 'RESTRICTION') return null;
  if (freeze == null) return NOTHING_FROZEN;
  const { contactIds, accepted, done } = freeze;
  return {
    contactIds: contactIds.map(fromBinary),
    addresses: [],
    accepted: accepted.map(({ ticketId, at, by }) => ({ ticketId: fromBinary(ticketId), at, by: fromBinary(by) })),
    done: done === null ? null : { at: done.at, by: fromBinary(done.by), tickets: done.tickets, goingOn: done.goingOn },
  };
};
const freezeDocOf = ({ contactIds, accepted, done }: Freeze) => ({
  contactIds: contactIds.map(toBinary),
  accepted: accepted.map(({ ticketId, at, by }) => ({ ticketId: toBinary(ticketId), at, by: toBinary(by) })),
  done: done === null ? null : { ...done, by: toBinary(done.by) },
});

const correctionOf = ({ kind, correction }: PersonalDataRequestDoc): Correction | null => {
  if (kind !== 'RECTIFICATION') return null;
  if (correction == null) return NOTHING_CORRECTED;
  const { contactIds, done } = correction;
  return { contactIds: contactIds.map(fromBinary), addresses: [], done: done.map(({ at, by, fields, tickets }) => ({ at, by: fromBinary(by), fields: [...fields], tickets })) };
};

const snapshotOf = (doc: PersonalDataRequestDoc): PersonalDataRequestSnapshot => ({
  id: fromBinary(doc._id),
  version: doc.version,
  sequence: doc.sequence,
  kind: doc.kind,
  person: doc.pii === null ? null : { name: doc.pii.name, email: doc.pii.email },
  askedOn: doc.askedOn,
  dueOn: doc.dueOn,
  identityCheck: doc.identityCheck,
  ticket: doc.ticket === null ? null : { id: fromBinary(doc.ticket.id), number: doc.ticket.number },
  extension: doc.extension === null ? null : { reason: doc.extension.reason, at: doc.extension.at, by: fromBinary(doc.extension.by) },
  erasure:
    doc.erasure === null
      ? null
      : {
          contactIds: doc.erasure.contactIds.map(fromBinary),
          addresses: doc.pii?.copyAddresses ?? [],
          kept: doc.erasure.kept.map(({ ticketId, reason, at, by }) => ({ ticketId: fromBinary(ticketId), reason, at, by: fromBinary(by) })),
          texts: doc.erasure.texts.map(fromBinary),
        },
  run: doc.run == null ? null : runOf(doc.run, doc.pii?.erasedAddresses ?? []),
  disclosure: disclosureOf(doc),
  freeze: freezeOf(doc),
  correction: correctionOf(doc),
  outcome: doc.outcome === null ? null : { result: doc.outcome.result, reason: doc.outcome.reason, at: doc.outcome.at, by: fromBinary(doc.outcome.by) },
  openedBy: fromBinary(doc.openedBy),
  openedAt: doc.openedAt,
});

const documentOf = (s: PersonalDataRequestSnapshot) => ({
  _id: toBinary(s.id),
  sequence: s.sequence,
  kind: s.kind,
  pii:
    s.person === null
      ? null
      : {
          ...s.person,
          copyAddresses: [...(s.erasure ?? s.disclosure)?.addresses ?? []],
          ...(s.run?.reach == null ? {} : { erasedAddresses: [...s.run.reach.addresses] }),
          ...(s.disclosure === null ? {} : { extract: s.disclosure.extract }),
        },
  askedOn: s.askedOn,
  dueOn: s.dueOn,
  identityCheck: s.identityCheck,
  ticket: s.ticket === null ? null : { id: toBinary(s.ticket.id), number: s.ticket.number },
  extension: s.extension === null ? null : { ...s.extension, by: toBinary(s.extension.by) },
  erasure: s.erasure === null ? null : { contactIds: s.erasure.contactIds.map(toBinary), kept: s.erasure.kept.map((ticket) => ({ ...ticket, ticketId: toBinary(ticket.ticketId), by: toBinary(ticket.by) })), texts: s.erasure.texts.map(toBinary) },
  run: s.run === null ? null : runDocOf(s.run),
  disclosure: s.disclosure === null ? null : disclosureDocOf(s.disclosure),
  freeze: s.freeze === null ? null : freezeDocOf(s.freeze),
  correction: s.correction === null ? null : { contactIds: s.correction.contactIds.map(toBinary), done: s.correction.done.map((one) => ({ ...one, by: toBinary(one.by), fields: [...one.fields] })) },
  closed: s.outcome !== null,
  outcome: s.outcome === null ? null : { ...s.outcome, by: toBinary(s.outcome.by) },
  openedBy: toBinary(s.openedBy),
  openedAt: s.openedAt,
});

/** The requests about personal data (ADR-0191 §1): the aggregate, and its lists, which go through the driver because Mongoose cannot compare a UUID with `$lt`. */
export class MongoPersonalDataRequestStore implements PersonalDataRequestRepository, PersonalDataRequestReader {
  constructor(
    private readonly requests: TenantScopedCollection<PersonalDataRequestDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<PersonalDataRequest>> {
    const doc = await this.requests.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(PersonalDataRequest.fromSnapshot(snapshotOf(doc)));
  }

  async nextSequence(): Promise<number> {
    const [last] = await this.requests.find({}, { projection: { sequence: 1 }, sort: { sequence: -1 }, limit: 1 });
    return (last?.sequence ?? 0) + 1;
  }

  async save(request: PersonalDataRequest): Promise<Result<void, ConcurrencyError>> {
    try {
      return await this.writer.saveAggregate(this.requests, request, { aggregateType: AGGREGATE_TYPE, document: documentOf(request.toSnapshot()) });
    } catch (error) {
      if (isDuplicateKeyOn(error, 'tenantId', 'sequence')) return Err(new ConcurrencyError(AGGREGATE_TYPE, request.id)); // somebody took its number first
      throw error;
    }
  }

  async open({ limit, after }: PersonalDataRequestPage): Promise<readonly PersonalDataRequestSnapshot[]> {
    const from = after === undefined ? undefined : await this.requests.findOne({ _id: toBinary(after) }, { projection: { dueOn: 1 } });
    if (from === null) return [];
    const later = from === undefined ? {} : { $or: [{ dueOn: { $gt: from.dueOn } }, { dueOn: from.dueOn, _id: { $gt: from._id } }] };
    return (await this.requests.driver.find({ closed: false, ...later }, { sort: { dueOn: 1, _id: 1 }, limit })).map(snapshotOf);
  }

  async closed({ limit, after }: PersonalDataRequestPage): Promise<readonly PersonalDataRequestSnapshot[]> {
    const before = after === undefined ? {} : { _id: { $lt: toBinary(after) } };
    return (await this.requests.driver.find({ closed: true, ...before }, { sort: { _id: -1 }, limit })).map(snapshotOf);
  }

  async keptTickets(): Promise<readonly string[]> {
    const rows = await this.requests.driver.aggregate<{ _id: Binary }>({ 'erasure.kept.0': { $exists: true } }, [{ $unwind: '$erasure.kept' }, { $group: { _id: '$erasure.kept.ticketId' } }]);
    return rows.map(({ _id }) => fromBinary(_id));
  }
}
