import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeCustomerReplyChannel } from '../../../../test/fakes/fake-customer-reply-channel.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { MessageBodyFormat } from '../../../shared/kernel/message-body.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TicketSource } from '../../domain/ticket-vocabulary.js';
import { Message } from '../../domain/message.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { DeliverReply } from '../deliver-reply.js';
import type { SignatureImage, SignatureImages } from '../ports/signature-images.port.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const LOGO = '0199aaaa-0000-7000-8000-00000000f101';
const SEAL = '0199aaaa-0000-7000-8000-00000000f102';
const STAMP = '0199aaaa-0000-7000-8000-00000000f103';
const LOGO_PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);

/** The signature's images as the products context serves them; a test says which are gone and which throw. */
class FakeSignatureImages implements SignatureImages {
  readonly asked: Array<{ productId: string; attachmentId: string }> = [];
  readonly images = new Map<string, SignatureImage>();
  readonly failing = new Set<string>();

  read(query: { readonly tenantId: string; readonly productId: string; readonly attachmentId: string }): Promise<Option<SignatureImage>> {
    this.asked.push({ productId: query.productId, attachmentId: query.attachmentId });
    if (this.failing.has(query.attachmentId)) return Promise.reject(new Error('store down'));
    const image = this.images.get(query.attachmentId);
    return Promise.resolve(image === undefined ? None : Some(image));
  }
}

/** ADR-0087 §5, §7: the e-mail of a MARKDOWN reply shows the images of its signature; the delivery reads them and hands them over with the reply's format. */
describe('DeliverReply with the images of the signature (ADR-0087 §7)', () => {
  const clock = new FakeClock(new Date('2026-10-11T12:00:00.000Z'));
  const ids = new FakeIdGenerator();
  const contexts = new DefaultDomainContextFactory(clock, ids);
  const adaCtx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] } });
  let tickets: InMemoryTicketRepository;
  let messages: InMemoryMessageRepository;
  let channel: FakeCustomerReplyChannel;
  let images: FakeSignatureImages;
  let logger: FakeAppLogger;

  const deliver = () => new DeliverReply({ tickets, messages, channel, contexts, logger, signatureImages: images });
  const ticketOf = async (source: TicketSource): Promise<string> => {
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1042)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source,
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ids.next(),
          firstMessageBody: 'Duplicate charge',
        },
        contexts.create({ actor: { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT, companyScope: false } }),
      ),
    );
    expectOk(await tickets.save(opened));
    return opened.id;
  };
  const replyOn = async (ticketId: string, bodyFormat: MessageBodyFormat, signature: string | null): Promise<string> => {
    const reply = expectOk(Message.scheduleReply({ ticketId, productId: PRODUCT, agentId: ADA, body: 'Ya **salió**.', bodyFormat, signature, senderName: 'Ada · Acme', sendAt: clock.now() }, adaCtx()));
    expectOk(await messages.save(reply));
    return reply.id;
  };

  beforeEach(() => {
    tickets = new InMemoryTicketRepository();
    messages = new InMemoryMessageRepository();
    channel = new FakeCustomerReplyChannel();
    images = new FakeSignatureImages();
    logger = new FakeAppLogger();
    images.images.set(LOGO, { filename: 'logo.png', contentType: 'image/png', content: LOGO_PNG });
  });

  it('hands over the format and the images the signature shows, each once and in order; one it cannot read is left out with a warning, and the reply still leaves', async () => {
    images.failing.add(STAMP);
    const messageId = await replyOn(await ticketOf('EMAIL'), 'MARKDOWN', `**Ada**\n\n![logo](attachment:${LOGO}) ![sello](attachment:${SEAL}) ![logo](attachment:${LOGO}) ![timbre](attachment:${STAMP})`);

    expect(await deliver().execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'COMPLETED' });

    expect(channel.handed[0]).toMatchObject({ bodyFormat: 'MARKDOWN', signatureImages: [{ attachmentId: LOGO, filename: 'logo.png', contentType: 'image/png', content: LOGO_PNG }] });
    expect(images.asked).toEqual([LOGO, SEAL, STAMP].map((attachmentId) => ({ productId: PRODUCT, attachmentId })));
    expect(logger.warnings).toEqual([
      { event: 'reply_signature_image_unavailable', fields: { messageId, attachmentId: SEAL } },
      { event: 'reply_signature_image_unavailable', fields: { messageId, attachmentId: STAMP } },
    ]);
    expect((await messages.findById(messageId)).unwrap().toSnapshot().reply?.status).toBe('SENT');
  });

  it('reads nothing for a PLAIN reply (its signature is text) nor for a signature without images, and hands the format over', async () => {
    const ticketId = await ticketOf('EMAIL');
    const plain = await replyOn(ticketId, 'PLAIN', `![logo](attachment:${LOGO})`);
    const markdown = await replyOn(ticketId, 'MARKDOWN', '**Ada**');
    await deliver().execute({ tenantId: TEST_TENANT_ID, messageId: plain, attempt: 1 });
    await deliver().execute({ tenantId: TEST_TENANT_ID, messageId: markdown, attempt: 1 });
    expect(channel.handed.map((each) => [each.bodyFormat, each.signatureImages])).toEqual([
      ['PLAIN', []],
      ['MARKDOWN', []],
    ]);
    expect(images.asked).toEqual([]);
  });

  it('reads nothing for a reply of a widget ticket: it never leaves by e-mail', async () => {
    const messageId = await replyOn(await ticketOf('WEB'), 'MARKDOWN', `![logo](attachment:${LOGO})`);
    expect(await deliver().execute({ tenantId: TEST_TENANT_ID, messageId, attempt: 1 })).toEqual({ kind: 'COMPLETED' });
    expect(images.asked).toEqual([]);
  });
});
