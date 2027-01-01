import type { OutboxDoc } from '../../../shared/infrastructure/persistence/outbox.schema.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TicketActivityDoc } from './ticket-activity.schema.js';

type Clause = Record<string, unknown>;

/** What is left where the name of a file was: the contract of the history asks for one, and the panel writes a dash for whatever it does not know. */
const NO_FILE_NAME = '—';
/** What is left where the number of an imported ticket in its help desk was, which leads to the same conversation there. */
const NO_EXTERNAL_NUMBER = '-';

interface KeptText {
  readonly fact: string;
  readonly event?: string;
  /** From the field that holds the fact: `facts` in a line, `payload` in an event. */
  readonly saying: (at: string) => Clause;
  readonly emptied: (at: string) => Clause;
}

const unless = (path: string, left: string): Clause => ({ [path]: { $type: 'string', $ne: left } });

const FILE = {
  fact: 'ATTACHMENT_OBTAINED', // the name of a file (ADR-0157 §6)
  event: 'ticketing.attachment-obtained',
  saying: (at: string) => unless(`${at}.fileName`, NO_FILE_NAME),
  emptied: (at: string) => ({ [`${at}.fileName`]: NO_FILE_NAME }),
} as const satisfies KeptText;
/** The facts of a ticket that carry something a person wrote, or that leads to them. Every other one holds ids, codes and numbers. */
const KEPT: readonly KeptText[] = [
  FILE,
  {
    fact: 'CUSTOM_FIELDS_CHANGED', // the values of its fields, before and after (ADR-0118 §3)
    event: 'ticketing.ticket-custom-fields-changed',
    saying: (at) => ({ [`${at}.changes`]: { $elemMatch: { $or: [{ from: { $ne: null } }, { to: { $ne: null } }] } } }),
    emptied: (at) => ({ [`${at}.changes.$[].from`]: null, [`${at}.changes.$[].to`]: null }),
  },
  {
    fact: 'SATISFACTION_RATED', // the comment of who answered the survey, which its event does not carry (ADR-0086 §8)
    saying: (at) => ({ [`${at}.comment`]: { $type: 'string' } }),
    emptied: (at) => ({ [`${at}.comment`]: null }),
  },
];
/** The line has the number alone, and the event has it behind the name of the help desk (ADR-0078 §2). */
const IMPORTED = {
  line: { type: 'TICKET_IMPORTED', ...unless('facts.externalNumber', NO_EXTERNAL_NUMBER) },
  event: { type: 'ticketing.ticket-imported', ...unless('payload.externalId', `zendesk:${NO_EXTERNAL_NUMBER}`) },
} as const;

const LINE_SAYING_SOMETHING: Clause = { $or: [...KEPT.map(({ fact, saying }) => ({ type: fact, ...saying('facts') })), IMPORTED.line] };
const EVENT_SAYING_SOMETHING: Clause = { $or: [...KEPT.flatMap(({ event, saying }) => (event === undefined ? [] : [{ type: event, ...saying('payload') }])), IMPORTED.event] };

/**
 * The words that the history of a ticket and the events it is made from keep of a person (ADR-0191 §4). The facts stay, with when and by whom. An event goes too, delivered or not:
 * one that still waits would write the same words into the history of a ticket that is already erased.
 */
export class TicketHistoryTexts {
  constructor(
    private readonly lines: TenantScopedCollection<TicketActivityDoc>,
    private readonly events: TenantScopedCollection<OutboxDoc>,
  ) {}

  /** Of a whole ticket. */
  async erase(ticketId: Binary): Promise<void> {
    const ofTicket = { aggregateType: 'Ticket', aggregateId: ticketId };
    for (const { fact, event, saying, emptied } of KEPT) {
      await this.lines.updateMany({ ticketId, type: fact, ...saying('facts') }, { $set: emptied('facts') });
      if (event !== undefined) await this.events.updateMany({ ...ofTicket, type: event, ...saying('payload') }, { $set: emptied('payload') });
    }
    await this.lines.updateMany({ ticketId, ...IMPORTED.line }, { $set: { 'facts.externalNumber': NO_EXTERNAL_NUMBER } });
    await this.events.updateMany({ ...ofTicket, ...IMPORTED.event }, { $set: { 'payload.externalId': `zendesk:${NO_EXTERNAL_NUMBER}` } });
  }

  /** The names of some files of a ticket that stays somebody else's. */
  async eraseFileNames(ticketId: Binary, attachmentIds: readonly string[]): Promise<void> {
    const those = { $in: [...attachmentIds] };
    await this.lines.updateMany({ ticketId, type: FILE.fact, 'facts.attachmentId': those }, { $set: FILE.emptied('facts') });
    await this.events.updateMany({ aggregateType: 'Ticket', aggregateId: ticketId, type: FILE.event, 'payload.attachmentId': those }, { $set: FILE.emptied('payload') });
  }

  /** How many lines and events of these tickets still say something. */
  async saying(ticketIds: readonly Binary[]): Promise<number> {
    const those = { $in: [...ticketIds] };
    const [lines, events] = await Promise.all([
      this.lines.driver.countDocuments({ ticketId: those, ...LINE_SAYING_SOMETHING }),
      this.events.driver.countDocuments({ aggregateType: 'Ticket', aggregateId: those, ...EVENT_SAYING_SOMETHING }),
    ]);
    return lines + events;
  }
}
