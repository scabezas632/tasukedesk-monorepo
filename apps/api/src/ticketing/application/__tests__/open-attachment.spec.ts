import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAgentDirectory, FakeReplySettingsDirectory, FakeStatusDirectory, FakeTeamDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryAttachmentRepository } from '../../../../test/in-memory/in-memory-attachment.repository.js';
import { InMemoryAttachmentStore } from '../../../../test/in-memory/in-memory-attachment.store.js';
import { InMemoryGroupMembershipDirectory } from '../../../../test/in-memory/in-memory-group-membership.directory.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryScheduler } from '../../../../test/in-memory/in-memory-scheduler.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { FILES } from '../../../../test/support/files.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { AttachmentLimits, ScanStatus } from '../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError, TicketNotFoundError } from '../../domain/ticketing.errors.js';
import { AddInternalNote } from '../add-internal-note.js';
import { OpenAttachment } from '../open-attachment.js';
import type { MalwareScanner } from '../ports/malware.scanner.js';
import { ReplyToCustomer } from '../reply-to-customer.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { UploadAttachment } from '../upload-attachment.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const JOHN = '00000000-0000-7000-8000-0000000000ca';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SAM = '00000000-0000-7000-8000-0000000000e3';
const LINUS = '00000000-0000-7000-8000-0000000000e5';

const agent = (agentId: string, role: 'AGENT' | 'SUPERVISOR', teamIds: readonly string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds });
const ada = agent(ADA, 'AGENT', [TEAM]);
const grace = agent(GRACE, 'AGENT', [TEAM]);
const sam = agent(SAM, 'SUPERVISOR', []);
const specialist = agent(LINUS, 'AGENT', ['00000000-0000-7000-8000-0000000000b2']);
const jane: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false };
const john: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JOHN, productId: PRODUCT, companyScope: false };

const read = async (content: AsyncIterable<Uint8Array>): Promise<Buffer> => {
  const parts: Buffer[] = [];
  for await (const part of content) parts.push(Buffer.from(part));
  return Buffer.concat(parts);
};

describe('OpenAttachment: a file goes to whoever may read its message (ADR-0049 §4)', () => {
  const clock = new FakeClock(new Date('2026-10-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const access = new TicketAccessPolicy();
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let attachments: InMemoryAttachmentRepository;
  let store: InMemoryAttachmentStore;
  let scheduler: InMemoryScheduler;
  let scanStatus: ScanStatus;
  let ticketId: string;

  const scanner: MalwareScanner = { scan: () => Promise.resolve(scanStatus) };
  const upload = async (actor: ActorRef = ada, content: Uint8Array = FILES.png, filename = 'captura.png'): Promise<string> =>
    expectOk(
      await new UploadAttachment({ tickets, access, attachments, store, scanner, scheduler, contexts, limits: AttachmentLimits.DEFAULTS, allowedTypes: DEFAULT_ATTACHMENT_TYPES }).execute({ actor, ticketId, filename, content }),
    ).attachmentId;
  const statuses = (): FakeStatusDirectory => {
    const directory = new FakeStatusDirectory();
    directory.set(PRODUCT, STATUS, StatusCategory.OPEN);
    return directory;
  };
  const note = async (attachmentIds: readonly string[]): Promise<void> => {
    expectOk(await new AddInternalNote(tickets, messages, statuses(), access, new InMemoryUnitOfWork(), contexts, { attachments, limits: AttachmentLimits.DEFAULTS }).execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'internal', attachmentIds }));
  };
  const reply = async (attachmentIds: readonly string[]): Promise<string> => {
    const settings = new FakeReplySettingsDirectory();
    settings.set(PRODUCT, 'Acme');
    const teams = new FakeTeamDirectory();
    teams.name(TEAM, 'Soporte');
    const agents = new FakeAgentDirectory();
    agents.set(ADA, 'Ada');
    const use = new ReplyToCustomer({ tickets, messages, statuses: statuses(), access, settings, teams, agents, scheduler, unitOfWork: new InMemoryUnitOfWork(), contexts, attachments, limits: AttachmentLimits.DEFAULTS });
    return expectOk(await use.execute({ bodyFormat: 'PLAIN', actor: ada, ticketId, body: 'see attached', attachmentIds })).messageId;
  };
  const delivered = async (messageId: string): Promise<void> => {
    const message = (await messages.findById(messageId)).unwrap();
    expectOk(message.startSending());
    expectOk(message.markDelivered(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await messages.save(message));
  };
  const open = (actor: ActorRef, attachmentId: string, onTicket = ticketId) => new OpenAttachment({ tickets, messages, attachments, store, access }).execute({ actor, ticketId: onTicket, attachmentId });

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    attachments = new InMemoryAttachmentRepository();
    store = new InMemoryAttachmentStore();
    scheduler = new InMemoryScheduler(ids);
    scanStatus = ScanStatus.NOT_SCANNED;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Duplicate charge',
        },
        contexts.create({ actor: jane }),
      ),
    );
    expectOk(await tickets.save(opened));
    ticketId = opened.id;
  });

  it('hands an agent who sees the ticket the bytes, the name and the type of a file of a note', async () => {
    const file = await upload(ada, FILES.pdf, 'Cotización.pdf');
    await note([file]);
    for (const reader of [ada, grace, sam]) {
      const download = expectOk(await open(reader, file));
      expect(download).toMatchObject({ filename: 'Cotización.pdf', contentType: 'application/pdf', size: FILES.pdf.length, inlinable: false });
      expect((await read(download.content)).equals(FILES.pdf)).toBe(true);
    }
  });

  it('says a raster image may be previewed inline', async () => {
    const file = await upload();
    await note([file]);
    expect(expectOk(await open(ada, file)).inlinable).toBe(true);
  });

  it('never hands the customer a file of an internal note: not found (golden rule 2)', async () => {
    const file = await upload();
    await note([file]);
    expectErr(await open(jane, file), AttachmentNotFoundError);
  });

  it('hands the customer the files of a reply once it was SENT, never before (golden rule 4)', async () => {
    const file = await upload(ada, FILES.pdf, 'factura.pdf');
    const messageId = await reply([file]);
    expectErr(await open(jane, file), AttachmentNotFoundError);
    await delivered(messageId);
    expect((await read(expectOk(await open(jane, file)).content)).equals(FILES.pdf)).toBe(true);
  });

  it('tells whoever does not see the ticket that it does not exist: another customer, an agent of another product', async () => {
    const file = await upload();
    await delivered(await reply([file]));
    expectErr(await open(john, file), TicketNotFoundError);
    expectErr(await open({ ...specialist, memberships: [{ productId: '00000000-0000-7000-8000-0000000000bb', role: 'AGENT' }] } as ActorRef, file), TicketNotFoundError);
  });

  // ADR-0116 §9: a customer of a group's widget downloads the files of their ticket as its customer does, while its product is a member of the group.
  it('hands a customer of a group the files of a SENT reply on their ticket of a member product, and nothing once the product left the group', async () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f7';
    const groups = new InMemoryGroupMembershipDirectory();
    const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, groupId: GROUP, companyScope: false };
    const openAs = (attachmentId: string) => new OpenAttachment({ tickets, messages, attachments, store, access, groups }).execute({ actor: ofGroup, ticketId, attachmentId });
    const file = await upload(ada, FILES.pdf, 'factura.pdf');
    await delivered(await reply([file]));
    const noted = await upload();
    await note([noted]);
    groups.add(GROUP, PRODUCT);
    expect((await read(expectOk(await openAs(file)).content)).equals(FILES.pdf)).toBe(true);
    expectErr(await openAs(noted), AttachmentNotFoundError); // golden rule 2, for a group's customer too
    groups.remove(GROUP, PRODUCT);
    expectErr(await openAs(file), TicketNotFoundError);
  });

  // ADR-0063 §1: an agent of the product who does not work the ticket reads its conversation like a specialist does, files included; never a pending upload.
  it('hands an agent of another team of the product the files of the conversation, and still not a pending upload', async () => {
    const file = await upload();
    expectErr(await open(specialist, file), AttachmentNotFoundError);
    await note([file]);
    expectOk(await open(specialist, file));
  });

  // ADR-0063 §7: the current assignee of another team uploads like the owner team, so they preview their own pending upload, and only while they have the ticket.
  it('lets the current assignee of another team preview their own pending upload, and nobody else\'s', async () => {
    const assignTo = async (agentId: string): Promise<void> => {
      const ticket = (await tickets.findById(ticketId)).unwrap();
      expectOk(ticket.assign(agentId, StatusCategory.OPEN, contexts.create({ actor: ada })));
      expectOk(await tickets.save(ticket));
    };
    const others = await upload(ada);
    await assignTo(LINUS);
    const own = await upload(specialist);
    expectOk(await open(specialist, own));
    expectErr(await open(specialist, others), AttachmentNotFoundError);
    await assignTo(ADA);
    expectErr(await open(specialist, own), AttachmentNotFoundError);
  });

  // ADR-0055 §6: every team an escalation of the ticket passed through reads its conversation, files included, read-only: never a pending upload of somebody else.
  it('hands a specialist of an escalated team the files of the conversation, and still not a pending upload', async () => {
    const escalatedTeams = { teamsOf: () => Promise.resolve(['00000000-0000-7000-8000-0000000000b2']), ticketsEscalatedTo: () => Promise.resolve(new Set<string>()) };
    const openAs = (actor: ActorRef, attachmentId: string) => new OpenAttachment({ tickets, messages, attachments, store, access, escalatedTeams }).execute({ actor, ticketId, attachmentId });
    const file = await upload();
    expectErr(await openAs(specialist, file), AttachmentNotFoundError);
    await note([file]);
    expectOk(await openAs(specialist, file));
  });

  it('lets only its uploader preview a pending upload', async () => {
    const file = await upload();
    expectOk(await open(ada, file));
    expectErr(await open(grace, file), AttachmentNotFoundError);
    expectErr(await open(jane, file), AttachmentNotFoundError);
  });

  it('answers not found for a file of another ticket, or one that does not exist', async () => {
    const file = await upload();
    await note([file]);
    expectErr(await open(ada, '00000000-0000-7000-8000-00000000beef'), AttachmentNotFoundError);
    expectErr(await open(ada, 'not-an-id'), AttachmentNotFoundError);
    const other = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1043)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Another',
        },
        contexts.create({ actor: jane }),
      ),
    );
    expectOk(await tickets.save(other));
    expectErr(await open(ada, file, other.id), AttachmentNotFoundError);
  });

  it('holds back a file the scanner found infected (409, ADR-0049 §5)', async () => {
    scanStatus = ScanStatus.INFECTED;
    const file = await upload();
    expectErr(await open(ada, file), AttachmentNotAvailableError);
  });

  describe('a file whose retention ran out (ADR-0072 §8)', () => {
    /** What the expiry does: claim, delete the bytes, mark expired. `claimedOnly`: a run that died between the claim and the end. */
    const expire = async (attachmentId: string, claimedOnly = false): Promise<void> => {
      expect(await attachments.claimForExpiry(attachmentId)).toBe(true);
      await store.delete({ tenantId: TEST_TENANT_ID, attachmentId });
      if (!claimedOnly) expect(await attachments.markExpired(attachmentId, clock.now())).toBe(true);
    };

    it.each([
      ['expired', false],
      ['being expired', true],
    ])('answers 410 to an agent who may read its note when it is %s, without opening the store', async (_, claimedOnly) => {
      const file = await upload(ada, FILES.pdf, 'Cotización.pdf');
      await note([file]);
      await expire(file, claimedOnly);
      for (const reader of [ada, grace, sam]) expect(expectErr(await open(reader, file), AttachmentExpiredError).code).toBe('ATTACHMENT_EXPIRED');
    });

    it('answers 410 to the customer for a file of a reply they received, and never reveals a file of a note', async () => {
      const sent = await upload(ada, FILES.pdf, 'Cotización.pdf');
      const internal = await upload(ada, FILES.png, 'interno.png');
      await delivered(await reply([sent]));
      await note([internal]);
      await expire(sent);
      await expire(internal);
      expectErr(await open(jane, sent), AttachmentExpiredError);
      expectErr(await open(jane, internal), AttachmentNotFoundError); // golden rule 2: an INTERNAL note's file does not exist for the customer, expired or not
      expectErr(await open(john, sent), TicketNotFoundError);
      expectErr(await open({ ...specialist, memberships: [{ productId: '00000000-0000-7000-8000-0000000000bb', role: 'AGENT' }] } as ActorRef, sent), TicketNotFoundError);
      expectErr(await open(specialist, sent), AttachmentExpiredError); // ADR-0063 §1: an agent of the product reads the conversation
    });

    it('answers not found for an expired file of another ticket', async () => {
      const file = await upload();
      await note([file]);
      await expire(file);
      expectErr(await open(ada, file, '00000000-0000-7000-8000-0000000000ff'), TicketNotFoundError);
      const other = expectOk(
        Ticket.open(
          { number: expectOk(TicketNumber.of('IBU', 1043)), productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, source: 'WEB', contactId: JANE, contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: ids.next(), firstMessageBody: 'Other' },
          contexts.create({ actor: jane }),
        ),
      );
      expectOk(await tickets.save(other));
      expectErr(await open(ada, file, other.id), AttachmentNotFoundError);
    });
  });
});
