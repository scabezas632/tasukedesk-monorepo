import type { ErasureTarget, PersonalDataHolder } from '../../../privacy/application/ports/personal-data-holder.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ERASED_PERSON } from '../../../shared/kernel/erased-person.js';
import type { EscalationDoc } from './escalation.schema.js';

const NOBODY = toBinary(ERASED_PERSON.id);
/** Of an escalation somebody writes in at the same time. The next run finds what is left. */
const ATTEMPTS = 3;

const isIn = (id: Binary | null | undefined, ids: ReadonlySet<string>): boolean => id !== null && id !== undefined && ids.has(fromBinary(id));

function hasText({ pii, legs, informationRequests, notes, closure, firstTicket }: EscalationDoc): boolean {
  const texts = [
    pii.reason,
    pii.summary,
    ...legs.map((leg) => leg.pii.reason),
    ...informationRequests.flatMap((request) => [request.pii.question, request.pii.answer]),
    ...notes.map((note) => note.pii.body),
    closure?.pii.text,
    firstTicket?.pii.subject,
  ];
  return texts.some((text) => text !== null && text !== undefined && text !== '');
}

/** The escalation without a word of what people wrote in it. Its teams, its times, who did each thing and how it ended stay. */
const withoutTexts = ({ legs, informationRequests, notes, closure, firstTicket }: EscalationDoc): Record<string, unknown> => ({
  pii: { reason: '', summary: '' },
  legs: legs.map((leg) => ({ ...leg, pii: { reason: null } })),
  informationRequests: informationRequests.map((request) => ({ ...request, pii: { question: '', answer: request.pii.answer === null ? null : '' } })),
  notes: notes.map((note) => ({ ...note, pii: { body: '' } })),
  ...(closure === null ? {} : { closure: { ...closure, pii: { text: '' } } }),
  ...(firstTicket === undefined ? {} : { 'firstTicket.pii.subject': null }),
});

/**
 * Implements the privacy port `PersonalDataHolder` for the escalations (ADR-0191 §4). One opened for an erased ticket loses every text. One opened for somebody else's, to which
 * an erased ticket was only linked, keeps its texts, which are of that other case, and forgets whose the linked ticket was.
 */
export class EscalationsPersonalDataHolder implements PersonalDataHolder {
  readonly context = 'escalations';

  constructor(private readonly escalations: TenantScopedCollection<EscalationDoc>) {}

  async erase({ erased }: ErasureTarget): Promise<void> {
    const tickets = new Set(erased);
    const linked = await this.escalations.find({ ticketIds: { $in: erased.map(toBinary) } }, { projection: { _id: 1 } });
    for (const { _id } of linked) await this.empty(_id, tickets);
  }

  async remaining({ contactIds, erased, kept }: ErasureTarget): Promise<number> {
    const [tickets, contacts, left] = [new Set(erased), new Set(contactIds), new Set(kept)];
    const found = await this.escalations.find({ $or: [{ ticketIds: { $in: erased.map(toBinary) } }, { 'windows.contactId': { $in: contactIds.map(toBinary) } }] });
    const theirs = (doc: EscalationDoc): boolean => doc.windows.some(({ ticketId, contactId }) => isIn(contactId, contacts) && !isIn(ticketId, left));
    return found.filter((doc) => theirs(doc) || this.changesOf(doc, tickets) !== undefined).length;
  }

  private async empty(_id: Binary, erased: ReadonlySet<string>): Promise<void> {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const doc = await this.escalations.findOne({ _id }, { readPreference: 'primary' });
      const changes = doc === null ? undefined : this.changesOf(doc, erased);
      if (doc === null || changes === undefined) return;
      const { matchedCount } = await this.escalations.updateOne({ _id, version: doc.version }, { $set: changes, $inc: { version: 1 } });
      if (matchedCount > 0) return;
    }
  }

  /** What is left to change in it; `undefined` when nothing is. */
  private changesOf(doc: EscalationDoc, erased: ReadonlySet<string>): Record<string, unknown> | undefined {
    const named = ({ ticketId, contactId }: EscalationDoc['windows'][number]): boolean => isIn(ticketId, erased) && contactId !== undefined && !isIn(contactId, new Set([ERASED_PERSON.id]));
    const windows = doc.windows.some(named) ? { windows: doc.windows.map((entry) => (named(entry) ? { ...entry, contactId: NOBODY, companyId: null } : entry)) } : {};
    const texts = isIn(doc.ticketIds[0], erased) && hasText(doc) ? withoutTexts(doc) : {};
    const changes = { ...windows, ...texts };
    return Object.keys(changes).length === 0 ? undefined : changes;
  }
}
