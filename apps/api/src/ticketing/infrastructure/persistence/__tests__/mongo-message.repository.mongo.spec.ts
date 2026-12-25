import { ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Message } from '../../../domain/message.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { AGENT, CONTACT, messageRepositoryContract, PRODUCT, TICKET } from './message.repository.contract.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

const CANARY_BODY = 'canary body: call +56 9 0000 0000 or canary@example.test';

describe('MongoMessageRepository', () => {
  let db: TestDatabase;
  let messages: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoMessageRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([messages.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoMessageRepository(scoped(messages), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([messages.deleteMany({}), outbox.deleteMany({})]);
  };

  messageRepositoryContract(() => Promise.resolve({ repository, reset, outboxRows: () => outbox.countDocuments({}) }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

  it('reads a reply stored before the send number as its first send (ADR-0061 §3)', async () => {
    await reset();
    const reply = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Ya salió.', signature: null, senderName: 'Ana', sendAt: new Date() }, system()));
    expectOk(await repository.save(reply));
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(reply.id) } as never)) as unknown as { reply: Record<string, unknown> };
    expect(raw.reply['sendNumber']).toBe(1);
    await messages.collection.updateOne({ _id: new mongo.UUID(reply.id) } as never, { $unset: { 'reply.sendNumber': '' } });
    expect((await repository.findById(reply.id)).unwrap().sendNumber).toBe(1);
  });

  it('keeps the mark of an agent\'s e-mail stored as a delivered reply, and reads a reply stored without it as one of Tasuke (ADR-0150 §2)', async () => {
    await reset();
    const email = { messageId: 'ada-1@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] };
    const fromEmail = expectOk(Message.agentEmailReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Resuelto.', email, senderName: 'Ana', deliveredCc: ['bo@example.org'] }, system()));
    const own = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Ya salió.', signature: null, senderName: 'Ana', sendAt: new Date() }, system()));
    expectOk(await repository.saveReceived(fromEmail));
    expectOk(await repository.save(own));
    const stored = (await repository.findById(fromEmail.id)).unwrap();
    expect(stored.fromAgentEmail).toBe(true);
    expect(stored.toSnapshot().reply).toMatchObject({ status: 'SENT', fromAgentEmail: true, deliveredCc: ['bo@example.org'] });
    expect((await repository.findById(own.id)).unwrap().fromAgentEmail).toBe(false);
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(own.id) } as never)) as unknown as { reply: Record<string, unknown> };
    expect(raw.reply).not.toHaveProperty('fromAgentEmail'); // absent, never `false`
  });

  it('keeps the MCP client that wrote a reply, and reads a reply stored without it as one with none (ADR-0153 §2)', async () => {
    await reset();
    const viaClaude = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Listo.', bodyFormat: 'MARKDOWN', signature: null, senderName: 'Ana', sendAt: new Date(), viaMcpClient: 'claude' }, system()));
    const own = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Ya salió.', signature: null, senderName: 'Ana', sendAt: new Date() }, system()));
    expectOk(await repository.save(viaClaude));
    expectOk(await repository.save(own));
    expect((await repository.findById(viaClaude.id)).unwrap().viaMcpClient).toBe('claude');
    expect((await repository.findById(own.id)).unwrap().viaMcpClient).toBeUndefined();
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(own.id) } as never)) as unknown as { reply: Record<string, unknown> };
    expect(raw.reply).not.toHaveProperty('viaMcpClient'); // absent: no migration for the replies stored before
  });

  it('keeps the MCP client that wrote a note outside `pii`, and reads a note stored without it as one with none (ADR-0156 §11)', async () => {
    await reset();
    const via = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: CANARY_BODY, viaMcpClient: 'gemini' }, system()));
    const own = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'By hand.' }, system()));
    expectOk(await repository.save(via));
    expectOk(await repository.save(own));
    expect((await repository.findById(via.id)).unwrap().viaMcpClient).toBe('gemini');
    expect((await repository.findById(own.id)).unwrap().viaMcpClient).toBeUndefined();
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(via.id) } as never)) as unknown as Record<string, unknown> & { pii: Record<string, unknown> };
    expect(raw['viaMcpClient']).toBe('gemini');
    expect(raw.pii['viaMcpClient']).toBeUndefined();
    const plain = (await messages.collection.findOne({ _id: new mongo.UUID(own.id) } as never)) as unknown as Record<string, unknown>;
    expect(plain).not.toHaveProperty('viaMcpClient'); // absent: no migration for the notes stored before
  });

  it('reads a stored MCP client that is no longer a known one as no mark, on a note and on a reply (ADR-0156 §11)', async () => {
    await reset();
    const note = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Checked.', viaMcpClient: 'gemini' }, system()));
    const reply = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Listo.', signature: null, senderName: 'Ana', sendAt: new Date(), viaMcpClient: 'claude' }, system()));
    expectOk(await repository.save(note));
    expectOk(await repository.save(reply));
    await messages.collection.updateOne({ _id: new mongo.UUID(note.id) } as never, { $set: { viaMcpClient: 'retired-client' } });
    await messages.collection.updateOne({ _id: new mongo.UUID(reply.id) } as never, { $set: { 'reply.viaMcpClient': 'retired-client' } });
    expect((await repository.findById(note.id)).unwrap().viaMcpClient).toBeUndefined();
    expect((await repository.findById(reply.id)).unwrap().viaMcpClient).toBeUndefined();
  });

  // ADR-0110 §5: the agent who signed a requester message is an id outside `pii`; every message stored before it reads as unsigned, with no migration.
  it('stores the signing agent as a UUID outside `pii`, and reads a message stored without it as unsigned', async () => {
    await reset();
    const signed = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: CANARY_BODY, writtenByAgentId: AGENT }, system()));
    expectOk(await repository.save(signed));
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(signed.id) } as never)) as unknown as Record<string, unknown> & { pii: Record<string, unknown> };
    expect(raw['writtenByAgentId']).toEqual(new mongo.UUID(AGENT));
    expect(raw.pii['writtenByAgentId']).toBeUndefined();
    const [event] = await outbox.find({ aggregateId: new mongo.UUID(signed.id) } as never).lean();
    expect((event as unknown as { payload: Record<string, unknown> }).payload['writtenByAgentId']).toBe(AGENT);
    await messages.collection.updateOne({ _id: new mongo.UUID(signed.id) } as never, { $unset: { writtenByAgentId: '' } });
    expect((await repository.findById(signed.id)).unwrap().writtenByAgentId).toBeUndefined();
  });

  it('forgets the files an undone reply let go: the write of the whole document is a $set, so an omitted field would stay (ADR-0087)', async () => {
    await reset();
    const FILE = '00000000-0000-7000-8000-0000000000f3';
    const reply = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'Adjunto.', signature: null, senderName: 'Ana', sendAt: new Date(), attachmentIds: [FILE] }, system()));
    expectOk(await repository.save(reply));
    const stored = (await repository.findById(reply.id)).unwrap();
    expectOk(stored.cancelDelivery(AGENT, system()));
    expectOk(await repository.save(stored));

    expect((await repository.findById(reply.id)).unwrap().attachmentIds).toEqual([]);
  });

  it('reads an e-mail stored before ADR-0073 as one without a signature or inline images, and stores the offsets outside `pii`', async () => {
    await reset();
    const FILE = '00000000-0000-7000-8000-0000000000f2';
    const email = { messageId: 'old@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: 2, inlineImages: [{ start: 0, length: 2, attachmentId: FILE }] };
    const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'Hi -- Jane', attachmentIds: [FILE], email }, system()));
    expectOk(await repository.saveReceived(message));
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(message.id) } as never)) as unknown as { email: { inlineImages: Array<{ attachmentId: unknown }> } };
    expect(raw.email).toMatchObject({ signatureStart: 2, inlineImages: [{ start: 0, length: 2 }] });
    expect(raw.email.inlineImages[0]?.attachmentId).toBeInstanceOf(mongo.Binary);
    await messages.collection.updateOne({ _id: new mongo.UUID(message.id) } as never, { $unset: { 'email.signatureStart': '', 'email.inlineImages': '' } });
    expect((await repository.findById(message.id)).unwrap().toSnapshot().email).toMatchObject({ messageId: 'old@mail.example.org', signatureStart: null, inlineImages: [] });
  });

  // ADR-0108 §4, §7: the address of a link is personal data, like the body, so its marks live under `pii`; absent when none, and on a message stored before them.
  it('keeps the link marks of a message under `pii`, and reads a message stored without them as one with none', async () => {
    await reset();
    const body = 'Usa el enlace <https://acme.example.com/r>';
    const link = { start: 7, length: 6, hiddenStart: 13, hiddenLength: 29, href: 'https://acme.example.com/r' };
    const email = { messageId: 'linked@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], links: [link] };
    const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body, email }, system()));
    expectOk(await repository.saveReceived(message));
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(message.id) } as never)) as unknown as { pii: { links?: unknown }; email: Record<string, unknown> } & Record<string, unknown>;
    expect(raw.pii.links).toEqual([link]);
    expect(JSON.stringify({ ...raw, pii: undefined })).not.toContain('acme.example.com');
    expect((await repository.findById(message.id)).unwrap().toSnapshot().links).toEqual([link]);
    await messages.collection.updateOne({ _id: new mongo.UUID(message.id) } as never, { $unset: { 'pii.links': '' } });
    expect((await repository.findById(message.id)).unwrap().toSnapshot()).not.toHaveProperty('links');
    const plain = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body }, system()));
    expectOk(await repository.save(plain));
    expect(((await messages.collection.findOne({ _id: new mongo.UUID(plain.id) } as never)) as unknown as { pii: object }).pii).not.toHaveProperty('links');
  });

  // ADR-0137 §5: the table marks are offsets into the body, so they live with it under `pii`; absent when none, and on a message stored before them (no migration).
  it('keeps the table marks of a message under `pii`, and reads a message stored without them as one with none', async () => {
    await reset();
    const body = 'Hola\n\na   b\n1   2\n\nGracias';
    const table = { start: 6, length: 11 };
    const email = { messageId: 'tabled@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], tables: [table] };
    const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body, email }, system()));
    expectOk(await repository.saveReceived(message));
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(message.id) } as never)) as unknown as { pii: { tables?: unknown }; email: Record<string, unknown> };
    expect(raw.pii.tables).toEqual([table]);
    expect(raw.email).not.toHaveProperty('tables');
    expect((await repository.findById(message.id)).unwrap().toSnapshot().tables).toEqual([table]);
    await messages.collection.updateOne({ _id: new mongo.UUID(message.id) } as never, { $unset: { 'pii.tables': '' } });
    expect((await repository.findById(message.id)).unwrap().toSnapshot()).not.toHaveProperty('tables');
    const plain = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body }, system()));
    expectOk(await repository.save(plain));
    expect(((await messages.collection.findOne({ _id: new mongo.UUID(plain.id) } as never)) as unknown as { pii: object }).pii).not.toHaveProperty('tables');
  });

  // Retention (Ley 21.719, Phase 4, ADR-0021): the body is what a person typed, so it lives in one place that an anonymizer clears.
  it('keeps the body under `pii`, and nothing personal in the rest of the document or in the events', async () => {
    await reset();
    const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: CANARY_BODY }, system()));
    expectOk(await repository.save(message));
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(message.id) } as never)) as unknown as { pii: unknown } & Record<string, unknown>;
    expect(raw.pii).toEqual({ body: CANARY_BODY });
    expect(JSON.stringify({ ...raw, pii: undefined })).not.toMatch(/canary/i); // everything but `pii`
    expect(JSON.stringify(await outbox.find({}).lean())).not.toMatch(/canary/i);
  });

  describe('the body of a markdown message (ADR-0087 §9)', () => {
    const FILE = '00000000-0000-7000-8000-0000000000f7';
    const MARKDOWN = `La **factura** de [marzo](https://portal.example/facturas) y ![el recibo](attachment:${FILE})`;
    const note = () => expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: MARKDOWN, bodyFormat: 'MARKDOWN', attachmentIds: [FILE] }, system()));
    const rawOf = async (id: string) => (await messages.collection.findOne({ _id: new mongo.UUID(id) } as never)) as unknown as MessageDoc;

    it('stores what the text indexes read, its search form, in `pii.body`, and the markdown apart in `pii.markdown`, both personal data', async () => {
      await reset();
      const message = note();
      expectOk(await repository.save(message));
      const raw = await rawOf(message.id);
      expect(raw.pii).toEqual({ body: 'La factura de marzo y el recibo', markdown: MARKDOWN });
      expect(raw.pii.body).toBe(message.searchText());
      expect((await repository.findById(message.id)).unwrap().toSnapshot()).toEqual({ ...message.toSnapshot(), version: 1 });
    });

    it('rewrites the markdown and the search form together when a file expires, so the search no longer finds its name (decision D1, ADR-0072 §8)', async () => {
      await reset();
      await messages.init();
      const message = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: `Va [contrato-juan-perez.pdf](attachment:${FILE}) firmado`, bodyFormat: 'MARKDOWN', attachmentIds: [FILE] }, system()));
      expectOk(await repository.save(message));
      const found = async () => (await messages.collection.find({ tenantId: (await rawOf(message.id)).tenantId, $text: { $search: 'contrato-juan-perez' } } as never).toArray()).length;
      expect(await found()).toBe(1);

      const stored = (await repository.findById(message.id)).unwrap();
      expect(stored.forgetFiles(new Set([FILE]))).toBe('CHANGED');
      expectOk(await repository.save(stored));

      const raw = await rawOf(message.id);
      expect(raw.pii).toEqual({ body: 'Va firmado', markdown: 'Va firmado' });
      expect(await found()).toBe(0);
      expect((await repository.findById(message.id)).unwrap().toSnapshot()).toMatchObject({ visibility: message.visibility, attachmentIds: [FILE], version: 2 });
    });

    it('saves and reads back a markdown body the expiry left empty, with the file still listed so the thread shows it as expired (decision D1, ADR-0072 §8)', async () => {
      await reset();
      const message = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: `[contrato-juan-perez.pdf](attachment:${FILE})`, bodyFormat: 'MARKDOWN', attachmentIds: [FILE] }, system()));
      expectOk(await repository.save(message));

      const stored = (await repository.findById(message.id)).unwrap();
      expect(stored.forgetFiles(new Set([FILE]))).toBe('CHANGED');
      expectOk(await repository.save(stored));

      expect((await rawOf(message.id)).pii).toEqual({ body: '', markdown: '' });
      const reread = (await repository.findById(message.id)).unwrap();
      expect(reread.toSnapshot()).toMatchObject({ body: '', bodyFormat: 'MARKDOWN', attachmentIds: [FILE], version: 2 });
      expect(reread.searchText()).toBe('');
      expect(reread.inlineReferences()).toEqual({ images: [], files: [] });
      expect(reread.forgetFiles(new Set([FILE]))).toBe('UNCHANGED');
    });

    it('rewrites a PLAIN body and the fold of its e-mail together when a file expires, leaving no marker stored (decision D1, ADR-0073 §1)', async () => {
      await reset();
      const body = 'Mira\n[image: contrato-juan.png]\nFirma';
      const email = { messageId: 'plain-marker@mail.example.org', senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [], signatureStart: body.indexOf('Firma'), inlineImages: [{ start: 5, length: 26, attachmentId: FILE }] };
      const message = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body, attachmentIds: [FILE], email }, system()));
      expectOk(await repository.save(message));

      const stored = (await repository.findById(message.id)).unwrap();
      expect(stored.forgetFiles(new Set([FILE]))).toBe('CHANGED');
      expectOk(await repository.save(stored));

      const raw = await rawOf(message.id);
      expect(raw.pii).toEqual({ body: 'Mira\nFirma' });
      expect(raw.email).not.toHaveProperty('inlineImages');
      expect((await repository.findById(message.id)).unwrap().toSnapshot().email).toMatchObject({ signatureStart: 5, inlineImages: [] });
    });

    it('keeps the stored search form through a state transition, never deriving it again from a body that cannot change', async () => {
      await reset();
      const reply = expectOk(Message.scheduleReply({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: '**Ya** salió', bodyFormat: 'MARKDOWN', signature: null, senderName: 'Ana', sendAt: new Date() }, system()));
      expectOk(await repository.save(reply));
      expect((await rawOf(reply.id)).pii.body).toBe('Ya salió');
      await messages.collection.updateOne({ _id: new mongo.UUID(reply.id) } as never, { $set: { 'pii.body': 'the form as stored' } }); // a derivation would overwrite it

      const stored = (await repository.findById(reply.id)).unwrap();
      expectOk(stored.startSending());
      expectOk(await repository.save(stored));

      expect((await rawOf(reply.id)).pii).toMatchObject({ body: 'the form as stored', markdown: '**Ya** salió' });
    });

    it('derives the search form of a markdown message stored before it, when that message is saved again', async () => {
      await reset();
      const message = note();
      expectOk(await repository.save(message));
      await messages.collection.updateOne({ _id: new mongo.UUID(message.id) } as never, { $set: { 'pii.body': MARKDOWN }, $unset: { 'pii.markdown': '' } });

      expectOk(await repository.save((await repository.findById(message.id)).unwrap()));

      expect((await rawOf(message.id)).pii).toEqual({ body: 'La factura de marzo y el recibo', markdown: MARKDOWN });
    });

    it('stores a plain body once, as it is: it is its own search form', async () => {
      await reset();
      const message = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'Mi **factura** <https://x.example>' }, system()));
      expectOk(await repository.save(message));
      expect((await rawOf(message.id)).pii).toEqual({ body: 'Mi **factura** <https://x.example>' });
    });

    it('reads a markdown message stored with its markdown in `pii.body` (before its search form) as that markdown', async () => {
      await reset();
      const message = note();
      expectOk(await repository.save(message));
      await messages.collection.updateOne({ _id: new mongo.UUID(message.id) } as never, { $set: { 'pii.body': MARKDOWN }, $unset: { 'pii.markdown': '' } });
      expect((await repository.findById(message.id)).unwrap().toSnapshot().body).toBe(MARKDOWN);
    });
  });

  it('stores the ids as BSON UUIDs (binary subtype 4), never as text, and the visibility as written', async () => {
    await reset();
    const note = expectOk(Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: AGENT, body: 'x' }, system()));
    expectOk(await repository.save(note));
    const raw = (await messages.collection.findOne({ _id: new mongo.UUID(note.id) } as never)) as unknown as { ticketId: unknown; author: { id: unknown }; visibility: string };
    for (const value of [raw.ticketId, raw.author.id]) {
      expect(value).toBeInstanceOf(mongo.Binary);
      expect((value as InstanceType<typeof mongo.Binary>).sub_type).toBe(mongo.Binary.SUBTYPE_UUID);
    }
    expect(raw.visibility).toBe('INTERNAL');
  });

  describe('an imported message (ADR-0078 §2, §4, §7)', () => {
    const imported = (externalId: string, ticketId = TICKET, knownMessageIds: string[] = []): Message =>
      expectOk(
        Message.import(
          { ticketId, visibility: 'PUBLIC', author: { type: 'IMPORTED', displayName: CANARY_BODY.slice(0, 40) }, body: 'Answered there', createdAt: new Date('2025-03-02T09:30:00.000Z'), externalId, knownMessageIds },
          system(),
        ),
      );

    it('keeps the author name under `pii`, and the source comment and the Message-IDs (ids, nothing personal) outside it', async () => {
      await reset();
      const message = imported('zendesk:901', TICKET, ['zd-1@acme.zendesk.com']);
      expectOk(await repository.save(message));
      const raw = (await messages.collection.findOne({ _id: new mongo.UUID(message.id) } as never)) as unknown as Record<string, unknown> & { pii: Record<string, unknown> };
      expect(raw).toMatchObject({ author: { type: 'IMPORTED' }, externalId: 'zendesk:901', knownMessageIds: ['zd-1@acme.zendesk.com'] });
      expect(raw.pii['authorName']).toMatch(/canary/i);
      expect(JSON.stringify({ ...raw, pii: undefined })).not.toMatch(/canary/i);
    });

    it('reads an imported author stored without a name (cleared with the personal data) as the neutral «—», never an empty name', async () => {
      await reset();
      const message = imported('zendesk:902');
      expectOk(await repository.save(message));
      await messages.collection.updateOne({ _id: new mongo.UUID(message.id) } as never, { $unset: { 'pii.authorName': '' } });
      expect((await repository.findById(message.id)).unwrap().toSnapshot().author).toEqual({ type: 'IMPORTED', displayName: '—' });
      await messages.collection.updateOne({ _id: new mongo.UUID(message.id) } as never, { $set: { 'pii.authorName': '' } });
      expect((await repository.findById(message.id)).unwrap().toSnapshot().author).toEqual({ type: 'IMPORTED', displayName: '—' });
    });

    // ADR-0106 §4: the version of the importer is an optional field, outside `pii`; a message stored before it reads as the first, with no migration.
    it('stores the importer version outside `pii`, reads a message stored without it as the first, and a re-sync writes the body and the version back', async () => {
      await reset();
      const message = imported('zendesk:904');
      expectOk(await repository.save(message));
      const rawOf = async () => (await messages.collection.findOne({ _id: new mongo.UUID(message.id) } as never)) as unknown as MessageDoc & { importVersion?: unknown };
      expect((await rawOf()).importVersion).toBe(2);
      expect((await repository.findById(message.id)).unwrap().importVersion).toBe(2);

      await messages.collection.updateOne({ _id: new mongo.UUID(message.id) } as never, { $unset: { importVersion: '' } });
      const before = (await repository.findById(message.id)).unwrap();
      expect(before.importVersion).toBe(1);
      expect(before.toSnapshot()).not.toHaveProperty('importVersion');

      expect(expectOk(before.reimportBody({ body: 'Answered there, in full', bodyFormat: 'PLAIN', addedAttachmentIds: [] }))).toBe('CHANGED');
      expectOk(await repository.save(before));
      const raw = await rawOf();
      expect(raw).toMatchObject({ importVersion: 2, version: 2, externalId: 'zendesk:904', pii: { body: 'Answered there, in full' } });
      expect((await repository.findById(message.id)).unwrap().toSnapshot()).toEqual({ ...before.toSnapshot(), version: 2 });
      expect(await outbox.countDocuments({})).toBe(0); // silent (ADR-0106 §6)
    });

    it('stores a source comment once per ticket: a second message with it on the same ticket is refused by the store, on another ticket it is not', async () => {
      await reset();
      expectOk(await repository.save(imported('zendesk:903')));
      await expect(repository.save(imported('zendesk:903'))).rejects.toThrow(/E11000/);
      expectOk(await repository.save(imported('zendesk:903', '00000000-0000-7000-8000-0000000000a2')));
      expect(await messages.countDocuments({ externalId: 'zendesk:903' })).toBe(2);
    });

    it('finds a message by a Message-ID it was sent with through the tenant-scoped multikey index, never a scan', async () => {
      const indexes = await messages.collection.indexes();
      expect(indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, knownMessageIds: 1 }))).toMatchObject({ partialFilterExpression: { knownMessageIds: { $exists: true } } });
      expect(indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, ticketId: 1, externalId: 1 }))).toMatchObject({ unique: true, partialFilterExpression: { externalId: { $type: 'string' } } });
      await reset();
      for (let n = 0; n < 20; n += 1) expectOk(await repository.save(imported(`zendesk:${1000 + n}`, TICKET, [`zd-${n}@acme.zendesk.com`, `zd-${n}b@acme.zendesk.com`])));
      expectOk(await repository.save(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'x' }, system()))));
      const plan = (await messages
        .find({ tenantId: new mongo.UUID(TEST_TENANT_ID), knownMessageIds: { $in: ['zd-7b@acme.zendesk.com'] } })
        .explain('executionStats')) as unknown as { executionStats: { nReturned: number; totalDocsExamined: number } };
      expect(JSON.stringify(plan)).toContain('tenantId_1_knownMessageIds_1');
      expect(plan.executionStats).toMatchObject({ nReturned: 1, totalDocsExamined: 1 });
    });

    it('reads only the messages the Message-IDs asked for name, received or imported, however many the organization has', async () => {
      await reset();
      for (let n = 0; n < 20; n += 1) {
        const email = { messageId: `m-${n}@mail.example.org`, senderAuthenticated: true, quoteStart: null, truncated: false, rejectedAttachments: [] };
        expectOk(await repository.saveReceived(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'x', email }, system()))));
        expectOk(await repository.save(imported(`zendesk:${2000 + n}`, TICKET, [`zd-${n}@acme.zendesk.com`])));
      }
      const read = (...ids: string[]) => documentsRead(db, 'messages', () => repository.findByEmailMessageId(ids));
      expect(await read('m-7@mail.example.org', 'zd-9@acme.zendesk.com', 'none@x')).toBe(2);
      expect(await read('none@x')).toBe(0); // every e-mail that is not a replay
    });
  });

  it('reads the thread of a ticket through an index, never a scan', async () => {
    const indexes = await messages.collection.indexes();
    expect(indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, ticketId: 1, createdAt: 1, _id: 1 }))).toBeDefined();
    await reset();
    expectOk(await repository.save(expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: CONTACT, body: 'x' }, system()))));
    const plan = await messages.find({ tenantId: new mongo.UUID(TEST_TENANT_ID), ticketId: new mongo.UUID(TICKET) }).sort({ createdAt: 1, _id: 1 }).explain('queryPlanner');
    expect(JSON.stringify(plan)).toContain('IXSCAN');
    expect(JSON.stringify(plan)).not.toContain('COLLSCAN');
    expect(JSON.stringify(plan)).not.toContain('"SORT"'); // the index already has them in order
  });
});
