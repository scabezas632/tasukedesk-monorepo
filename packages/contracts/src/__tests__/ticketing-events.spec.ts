import { describe, expect, it } from 'vitest';
import { ticketingEventSchemas } from '../index.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';

const valid = {
  'ticketing.ticket-opened': { ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'API', contactId: CONTACT, topicId: TOPIC, messageId: MESSAGE },
  'ticketing.customer-message-added': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'PUBLIC' },
  'ticketing.internal-note-added': { ticketId: TICKET, productId: PRODUCT, messageId: MESSAGE, visibility: 'INTERNAL' },
  'ticketing.ticket-assigned': { ticketId: TICKET, productId: PRODUCT, from: null, to: AGENT },
} as const;
const types = Object.keys(valid) as Array<keyof typeof valid>;

describe('ticketingEventSchemas (outbox payload contracts, ADR-0021)', () => {
  it('declares exactly the events the ticketing context records', () => {
    expect(Object.keys(ticketingEventSchemas).sort()).toEqual([...types].sort());
  });

  it.each(types)('accepts a well-formed %s', (type) => {
    expect(ticketingEventSchemas[type].safeParse(valid[type]).success).toBe(true);
  });

  it('accepts a ticket without a topic, and an assignment that replaces an assignee or fills an empty seat', () => {
    expect(ticketingEventSchemas['ticketing.ticket-opened'].safeParse({ ...valid['ticketing.ticket-opened'], topicId: null }).success).toBe(true);
    expect(ticketingEventSchemas['ticketing.ticket-assigned'].safeParse({ ...valid['ticketing.ticket-assigned'], from: AGENT }).success).toBe(true);
  });

  // Strict on purpose (golden rule 7): a message body, a name or an e-mail address refuses the event instead of reaching the outbox
  // and the audit trail. `externalId` is here too: it would pass the audit allowlist by its spelling (it ends in `Id`) and it is
  // whatever the sender chose (an e-mail Message-ID can carry an address).
  it.each(types.flatMap((type) => ['body', 'text', 'subject', 'email', 'displayName', 'name', 'externalId', 'number', 'phone'].map((key) => [type, key] as const)))(
    'refuses a %s that carries %s, a key it does not declare',
    (type, key) => {
      expect(ticketingEventSchemas[type].safeParse({ ...valid[type], [key]: 'jane@example.test' }).success).toBe(false);
    },
  );

  it.each(types)('refuses a %s with a missing key or an id that is not a UUID', (type) => {
    expect(ticketingEventSchemas[type].safeParse({}).success).toBe(false);
    const [firstKey] = Object.keys(valid[type]);
    expect(ticketingEventSchemas[type].safeParse({ ...valid[type], [firstKey!]: 'IBU-1042' }).success).toBe(false);
  });

  it.each([
    ['a priority outside the fixed set', { priority: 'CRITICAL' }],
    ['a priority in lower case', { priority: 'normal' }],
    ['a source that is not an intake source (Slack is not one, ADR-0033 is only a proposal)', { source: 'SLACK' }],
    ['a workflow version of zero', { workflowVersion: 0 }],
    ['a workflow version that is not an integer', { workflowVersion: 1.5 }],
  ])('refuses a ticket-opened with %s', (_, override) => {
    expect(ticketingEventSchemas['ticketing.ticket-opened'].safeParse({ ...valid['ticketing.ticket-opened'], ...override }).success).toBe(false);
  });

  it('fixes the visibility of each message event: a customer message is PUBLIC and a note is INTERNAL, nothing else', () => {
    expect(ticketingEventSchemas['ticketing.customer-message-added'].safeParse({ ...valid['ticketing.customer-message-added'], visibility: 'INTERNAL' }).success).toBe(false);
    expect(ticketingEventSchemas['ticketing.internal-note-added'].safeParse({ ...valid['ticketing.internal-note-added'], visibility: 'PUBLIC' }).success).toBe(false);
  });

  it('refuses an assignment to nobody: unassigning is not an event of this slice', () => {
    expect(ticketingEventSchemas['ticketing.ticket-assigned'].safeParse({ ...valid['ticketing.ticket-assigned'], to: null }).success).toBe(false);
  });
});
