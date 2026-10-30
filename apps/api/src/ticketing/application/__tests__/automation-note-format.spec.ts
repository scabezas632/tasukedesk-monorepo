import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeStatusDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidMessageMarkdownError } from '../../domain/ticketing.errors.js';
import { AddInternalNote } from '../add-internal-note.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const RULE = '00000000-0000-7000-8000-0000000000f9';
const NOTE = '00000000-0000-7000-8000-0000000000f8';

const rule: ActorRef = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: RULE };
const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };

/** ADR-0085 §3, ADR-0087 §6: the note a rule leaves through AddInternalNote keeps the format the rule hands over; it stays internal (golden rules 1 and 2). */
describe('AddInternalNote for a rule: the format of its note', () => {
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let addInternalNote: AddInternalNote;
  let ticketId: string;
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), ids);

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, StatusCategory.NEW);
    addInternalNote = new AddInternalNote(tickets, messages, statuses, new TicketAccessPolicy(), new InMemoryUnitOfWork(), contexts);
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'My invoice is wrong',
        },
        contexts.create({ actor: customer }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  it('keeps the markdown of a quick reply, internal and authored by the rule', async () => {
    const { messageId } = expectOk(await addInternalNote.execute({ actor: rule, ticketId, body: '**Revisar** la factura', bodyFormat: 'MARKDOWN', noteId: NOTE }));
    expect((await messages.findById(messageId)).unwrap().toSnapshot()).toMatchObject({ visibility: 'INTERNAL', author: { type: 'AUTOMATION', id: RULE }, body: '**Revisar** la factura', bodyFormat: 'MARKDOWN' });
  });

  it('keeps the text a rule\'s author typed as plain text', async () => {
    const { messageId } = expectOk(await addInternalNote.execute({ actor: rule, ticketId, body: '**no es negrita**', bodyFormat: 'PLAIN', noteId: NOTE }));
    expect((await messages.findById(messageId)).unwrap().toSnapshot()).toMatchObject({ body: '**no es negrita**', bodyFormat: 'PLAIN' });
  });

  it('refuses markdown outside the subset and writes nothing', async () => {
    expectErr(await addInternalNote.execute({ actor: rule, ticketId, body: 'Hola <b>Ana</b>', bodyFormat: 'MARKDOWN', noteId: NOTE }), InvalidMessageMarkdownError);
    expect(await messages.findByTicket(ticketId)).toEqual([]);
    expect(messages.outbox).toEqual([]);
  });
});
