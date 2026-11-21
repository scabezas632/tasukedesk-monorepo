import { cannedResponsesEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import {
  CANNED_RESPONSE_ARCHIVED,
  CANNED_RESPONSE_CREATED,
  CANNED_RESPONSE_DELETED,
  CANNED_RESPONSE_RESTORED,
  CANNED_RESPONSE_UPDATED,
  CannedResponse,
  MAX_CANNED_RESPONSE_SHORTCUT,
  MAX_CANNED_RESPONSE_TITLE,
  MAX_CANNED_RESPONSE_TOPICS,
  cannedResponseTitleKey,
} from '../canned-response.js';
import type { CannedResponseContent, CannedResponseOwner, CreateCannedResponseInput } from '../canned-response.js';
import { AttachmentNotFoundError, AttachmentTooLargeError, TooManyAttachmentsError } from '../../../shared/kernel/attachment-file.js';
import { CannedResponseArchivedError, CannedResponseNotArchivedError, InvalidCannedResponseError } from '../canned-response.errors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const TOPIC_A = '00000000-0000-7000-8000-0000000000c1';
const TOPIC_B = '00000000-0000-7000-8000-0000000000c2';
const SECRET_TEXT = 'Hola {{contact.firstName}}, el reembolso de jane@acme.example.com ya salió.';

const ada: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [TEAM] };
const clock = new FakeClock(new Date('2026-10-22T12:00:00.000Z'));
const ctx = () => new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: ada, correlationId: 'corr-1' });

const content = (overrides: Partial<CannedResponseContent> = {}): CannedResponseContent => ({
  usage: 'ANY',
  title: 'Reembolso aprobado',
  shortcut: 'reembolso',
  topicIds: [TOPIC_A],
  text: SECRET_TEXT,
  ...overrides,
});
const input = (overrides: Partial<CreateCannedResponseInput> = {}): CreateCannedResponseInput => ({ productId: PRODUCT, owner: { scope: 'TEAM', teamId: TEAM }, ...content(), ...overrides });
const created = (overrides: Partial<CreateCannedResponseInput> = {}): CannedResponse => {
  const reply = expectOk(CannedResponse.create(input(overrides), ctx()));
  reply.pullEvents();
  return reply;
};

/** ADR-0080: a quick reply is saved text of one product, in one scope, that an agent inserts in a composer. */
describe('CannedResponse', () => {
  describe('forgetTopic (ADR-0115 §2: a deleted topic leaves every reply that named it)', () => {
    it('removes the topic, keeps the others in order, and records the update', () => {
      const reply = created({ topicIds: [TOPIC_A, TOPIC_B] });
      reply.forgetTopic(TOPIC_A, ctx());
      expect(reply.toSnapshot().topicIds).toEqual([TOPIC_B]);
      expect(reply.pullEvents().map((e) => e.type)).toEqual([CANNED_RESPONSE_UPDATED]);
    });

    it('works on an archived reply too, which would otherwise come back naming a topic that no longer exists', () => {
      const reply = created({ topicIds: [TOPIC_A] });
      reply.archive(ctx());
      reply.pullEvents();
      reply.forgetTopic(TOPIC_A, ctx());
      expect(reply.toSnapshot()).toMatchObject({ topicIds: [], status: 'ARCHIVED' });
      expect(reply.pullEvents().map((e) => e.type)).toEqual([CANNED_RESPONSE_UPDATED]);
    });

    it('records nothing for a topic it does not name', () => {
      const reply = created({ topicIds: [TOPIC_B] });
      reply.forgetTopic(TOPIC_A, ctx());
      expect(reply.toSnapshot().topicIds).toEqual([TOPIC_B]);
      expect(reply.peekEvents()).toEqual([]);
    });
  });

  describe('create', () => {
    it.each<[string, CannedResponseOwner]>([
      ['a product reply', { scope: 'PRODUCT' }],
      ['a team reply', { scope: 'TEAM', teamId: TEAM }],
      ['a personal reply', { scope: 'PERSONAL', agentId: ADA }],
    ])('creates %s, active, with its content cleaned', (_, owner) => {
      const reply = expectOk(CannedResponse.create(input({ owner, title: '  Reembolso  ', shortcut: ' Reembolso-2 ', topicIds: [TOPIC_A, TOPIC_A.toUpperCase(), TOPIC_B] }), ctx()));
      expect(reply.toSnapshot()).toMatchObject({
        productId: PRODUCT,
        owner,
        usage: 'ANY',
        title: 'Reembolso',
        shortcut: 'reembolso-2',
        topicIds: [TOPIC_A, TOPIC_B],
        text: SECRET_TEXT,
        attachments: [],
        status: 'ACTIVE',
        createdAt: clock.now(),
        updatedAt: clock.now(),
        version: 0,
      });
    });

    it('records the created event with ids, scope and team only: never the title nor the text', () => {
      const reply = expectOk(CannedResponse.create(input(), ctx()));
      const [event] = reply.pullEvents();
      expect(event).toMatchObject({ type: CANNED_RESPONSE_CREATED, aggregateType: 'CannedResponse', aggregateId: reply.id, productId: PRODUCT });
      expect(event?.payload).toEqual({ cannedResponseId: reply.id, productId: PRODUCT, scope: 'TEAM', teamId: TEAM });
      expect(JSON.stringify(event)).not.toMatch(/Reembolso|reembolso|jane@/);
    });

    it('records a null team for a product or a personal reply', () => {
      for (const owner of [{ scope: 'PRODUCT' }, { scope: 'PERSONAL', agentId: ADA }] as const) {
        const [event] = expectOk(CannedResponse.create(input({ owner }), ctx())).pullEvents();
        expect(event?.payload).toMatchObject({ scope: owner.scope, teamId: null });
      }
    });

    it('takes no shortcut and no topics', () => {
      const reply = expectOk(CannedResponse.create(input({ shortcut: null, topicIds: [] }), ctx()));
      expect(reply.toSnapshot()).toMatchObject({ shortcut: null, topicIds: [] });
      expect(expectOk(CannedResponse.create(input({ shortcut: '   ' }), ctx())).toSnapshot().shortcut).toBeNull();
    });

    it.each<[string, Partial<CreateCannedResponseInput>, string, string]>([
      ['a product that is not an id', { productId: 'acme' }, 'productId', 'INVALID'],
      ['a team that is not an id', { owner: { scope: 'TEAM', teamId: 'core' } }, 'teamId', 'INVALID'],
      ['an owner that is not an id', { owner: { scope: 'PERSONAL', agentId: 'ada' } }, 'agentId', 'INVALID'],
      ['an unknown usage', { usage: 'PUBLIC' as never }, 'usage', 'INVALID'],
      ['a blank title', { title: '   ' }, 'title', 'REQUIRED'],
      ['a title too long', { title: 'x'.repeat(MAX_CANNED_RESPONSE_TITLE + 1) }, 'title', 'TOO_LONG'],
      ['a shortcut with spaces', { shortcut: 'mi atajo' }, 'shortcut', 'INVALID'],
      ['a shortcut with accents', { shortcut: 'devolución' }, 'shortcut', 'INVALID'],
      ['a shortcut too long', { shortcut: 'a'.repeat(MAX_CANNED_RESPONSE_SHORTCUT + 1) }, 'shortcut', 'TOO_LONG'],
      ['a topic that is not an id', { topicIds: ['billing'] }, 'topicIds', 'INVALID'],
      ['too many topics', { topicIds: Array.from({ length: MAX_CANNED_RESPONSE_TOPICS + 1 }, (_, n) => `00000000-0000-7000-8000-${(0x100 + n).toString(16).padStart(12, '0')}`) }, 'topicIds', 'TOO_LONG'],
      ['an empty text without attachments', { text: '  ' }, 'text', 'REQUIRED'],
      ['a field outside the allowed set', { text: 'Te escribimos a {{contact.email}}' }, 'text', 'UNKNOWN_FIELD'],
      ['a malformed field', { text: 'Hola {{contact.firstName' }, 'text', 'MALFORMED'],
      ['a text too long', { text: 'x'.repeat(10_001) }, 'text', 'TOO_LONG'],
      ['markdown outside the subset (ADR-0087 §2)', { text: 'Hola <b>{{contact.firstName}}</b>' }, 'text', 'HTML_NOT_ALLOWED'],
      ['a remote image', { text: '![x](https://example.com/x.png)' }, 'text', 'IMAGE_SOURCE_NOT_ALLOWED'],
      ['a reference to a file it does not carry', { text: '[guía](attachment:00000000-0000-7000-8000-000000000101)' }, 'text', 'ATTACHMENT_NOT_LISTED'],
      ['a field in a link address', { text: '[estado](https://example.com/{{ticket.number}})' }, 'text', 'FIELD_IN_LINK_ADDRESS'],
      ['a custom field whose key no field may have (ADR-0118 §13)', { text: 'Obra {{ticket.fields.1st}}' }, 'text', 'UNKNOWN_FIELD'],
    ])('refuses %s, naming the field and never the value', (_, overrides, field, reason) => {
      const error = expectErr(CannedResponse.create(input(overrides), ctx()), InvalidCannedResponseError);
      expect(error.problemField).toEqual({ field, reason });
      expect(error.code).toBe('INVALID_CANNED_RESPONSE');
      expect(error.message).not.toMatch(/email|devoluci|mi atajo/);
    });

    it('accepts a custom field by any key a field may have, checked by its syntax only (ADR-0118 §13)', () => {
      expect(expectOk(CannedResponse.create(input({ text: 'Obra **{{ticket.fields.project}}** de {{contact.firstName}}' }), ctx())).toSnapshot().text).toBe('Obra **{{ticket.fields.project}}** de {{contact.firstName}}');
    });

    it('accepts the longest title and shortcut', () => {
      expect(CannedResponse.create(input({ title: '\u{1F600}'.repeat(MAX_CANNED_RESPONSE_TITLE), shortcut: 'a'.repeat(MAX_CANNED_RESPONSE_SHORTCUT) }), ctx()).isOk()).toBe(true);
    });
  });

  describe('names', () => {
    it('compares titles without letter case, blanks or Unicode form', () => {
      expect(cannedResponseTitleKey('  Reembolso Aprobado ')).toBe(cannedResponseTitleKey('reembolso aprobado'));
      expect(cannedResponseTitleKey('Café')).toBe(cannedResponseTitleKey('CAFÉ'));
      expect(created().titleKey).toBe('reembolso aprobado');
    });

    it('tells its owner key: the product, the team or the agent', () => {
      expect(created({ owner: { scope: 'PRODUCT' } }).ownerId).toBe(PRODUCT);
      expect(created({ owner: { scope: 'TEAM', teamId: TEAM } }).ownerId).toBe(TEAM);
      expect(created({ owner: { scope: 'PERSONAL', agentId: ADA } }).ownerId).toBe(ADA);
    });
  });

  describe('update', () => {
    it('replaces its content and records the updated event with ids only', () => {
      const reply = created();
      clock.advance({ minutes: 5 });
      expectOk(reply.update(content({ usage: 'INTERNAL_ONLY', title: 'Reembolso parcial', shortcut: null, topicIds: [TOPIC_B], text: 'Nuevo {{ticket.number}}' }), ctx()));
      expect(reply.toSnapshot()).toMatchObject({ usage: 'INTERNAL_ONLY', title: 'Reembolso parcial', shortcut: null, topicIds: [TOPIC_B], text: 'Nuevo {{ticket.number}}', updatedAt: clock.now() });
      const [event] = reply.pullEvents();
      expect(event).toMatchObject({ type: CANNED_RESPONSE_UPDATED, payload: { cannedResponseId: reply.id, productId: PRODUCT, scope: 'TEAM', teamId: TEAM } });
    });

    it('records nothing when nothing changes', () => {
      const reply = created();
      expectOk(reply.update(content({ title: ' Reembolso aprobado ' }), ctx()));
      expect(reply.pullEvents()).toEqual([]);
    });

    it('refuses invalid content and changes nothing', () => {
      const reply = created();
      expectErr(reply.update(content({ text: '{{ticket.subject}}' }), ctx()), InvalidCannedResponseError);
      expect(reply.toSnapshot().text).toBe(SECRET_TEXT);
      expect(reply.pullEvents()).toEqual([]);
    });

    it('refuses an archived reply: restore it first', () => {
      const reply = created();
      expectOk(reply.archive(ctx()));
      expectErr(reply.update(content({ title: 'Otro' }), ctx()), CannedResponseArchivedError);
    });
  });

  describe('archive and restore', () => {
    it('archives and restores, recording each change once', () => {
      const reply = created();
      expectOk(reply.archive(ctx()));
      expectOk(reply.archive(ctx()));
      expect(reply.isArchived).toBe(true);
      expectOk(reply.restore(ctx()));
      expectOk(reply.restore(ctx()));
      expect(reply.isArchived).toBe(false);
      expect(reply.pullEvents().map((event) => event.type)).toEqual([CANNED_RESPONSE_ARCHIVED, CANNED_RESPONSE_RESTORED]);
    });

    it('archives a personal reply too', () => {
      const reply = created({ owner: { scope: 'PERSONAL', agentId: ADA } });
      expectOk(reply.archive(ctx()));
      expect(reply.pullEvents()[0]?.payload).toEqual({ cannedResponseId: reply.id, productId: PRODUCT, scope: 'PERSONAL', teamId: null });
    });
  });

  describe('delete (ADR-0080 §8)', () => {
    it.each<[string, CannedResponseOwner]>([
      ['a product reply', { scope: 'PRODUCT' }],
      ['a team reply', { scope: 'TEAM', teamId: TEAM }],
    ])('refuses to delete %s that is not archived', (_, owner) => {
      const reply = created({ owner });
      expectErr(reply.delete(ctx()), CannedResponseNotArchivedError);
      expect(reply.isDeleted).toBe(false);
      expect(reply.pullEvents()).toEqual([]);
    });

    it('deletes an archived team reply, recording the deleted event with ids only', () => {
      const reply = created();
      expectOk(reply.archive(ctx()));
      reply.pullEvents();
      expectOk(reply.delete(ctx()));
      expect(reply.isDeleted).toBe(true);
      const [event] = reply.pullEvents();
      expect(event).toMatchObject({ type: CANNED_RESPONSE_DELETED, payload: { cannedResponseId: reply.id, productId: PRODUCT, scope: 'TEAM', teamId: TEAM } });
      expect(JSON.stringify(event)).not.toMatch(/Reembolso|jane@/);
    });

    it('deletes a personal reply directly', () => {
      const reply = created({ owner: { scope: 'PERSONAL', agentId: ADA } });
      expectOk(reply.delete(ctx()));
      expect(reply.isDeleted).toBe(true);
    });

    it('deletes once: a second delete records nothing', () => {
      const reply = created({ owner: { scope: 'PERSONAL', agentId: ADA } });
      expectOk(reply.delete(ctx()));
      expectOk(reply.delete(ctx()));
      expect(reply.pullEvents()).toHaveLength(1);
    });
  });

  describe('files (ADR-0080 §7)', () => {
    const MIB = 1024 * 1024;
    const limits = { maxFiles: 10, maxTotalBytes: 18 * MIB };
    const file = (n: number, size = MIB) => ({ id: `00000000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`, size });

    it('attaches a file and records the updated event with ids only', () => {
      const reply = created();
      expectOk(reply.attach(file(1), limits, ctx()));
      expect(reply.toSnapshot().attachments).toEqual([file(1)]);
      const [event] = reply.pullEvents();
      expect(event).toMatchObject({ type: CANNED_RESPONSE_UPDATED, payload: { cannedResponseId: reply.id, productId: PRODUCT, scope: 'TEAM', teamId: TEAM } });
    });

    it('keeps at most ten files: the eleventh is refused and nothing is recorded', () => {
      const reply = created();
      for (let n = 1; n <= 10; n += 1) expectOk(reply.attach(file(n), limits, ctx()));
      reply.pullEvents();
      expectErr(reply.attach(file(11), limits, ctx()), TooManyAttachmentsError);
      expect(reply.toSnapshot().attachments).toHaveLength(10);
      expect(reply.pullEvents()).toEqual([]);
    });

    it('keeps at most 18 MB together, the total of a reply that goes out', () => {
      const reply = created();
      expectOk(reply.attach(file(1, 10 * MIB), limits, ctx()));
      expectOk(reply.attach(file(2, 8 * MIB), limits, ctx()));
      const refused = expectErr(reply.attach(file(3, 1), limits, ctx()), AttachmentTooLargeError);
      expect(refused.scope).toBe('MESSAGE');
    });

    it('refuses files on an archived reply: restore it first', () => {
      const reply = created();
      expectOk(reply.archive(ctx()));
      expectErr(reply.attach(file(1), limits, ctx()), CannedResponseArchivedError);
      expectErr(reply.detach(file(1).id, ctx()), CannedResponseArchivedError);
    });

    it('detaches one of its files, by any letter case of its id', () => {
      const reply = created();
      expectOk(reply.attach(file(1), limits, ctx()));
      expectOk(reply.attach(file(2), limits, ctx()));
      reply.pullEvents();
      expectOk(reply.detach(file(1).id.toUpperCase(), ctx()));
      expect(reply.toSnapshot().attachments).toEqual([file(2)]);
      expect(reply.pullEvents().map((event) => event.type)).toEqual([CANNED_RESPONSE_UPDATED]);
    });

    it('refuses to detach a file it does not have', () => {
      expectErr(created().detach(file(1).id, ctx()), AttachmentNotFoundError);
    });

    it('takes markdown that shows and names its own files inline (ADR-0087 §6)', () => {
      const reply = created();
      expectOk(reply.attach(file(1), limits, ctx()));
      expectOk(reply.attach(file(2), limits, ctx()));
      const text = `![logo](attachment:${file(1).id}) **Hola** {{contact.firstName}}, la [guía](attachment:${file(2).id})`;
      expectOk(reply.update(content({ text }), ctx()));
      expect(reply.toSnapshot().text).toBe(text);
      expect(reply.inlineReferences()).toEqual({ images: [file(1).id], files: [file(2).id] });
    });

    it('keeps a file its text references: the reference would point at nothing (ADR-0087 §2)', () => {
      const reply = created();
      expectOk(reply.attach(file(1), limits, ctx()));
      expectOk(reply.update(content({ text: `Mirá la [guía](attachment:${file(1).id})` }), ctx()));
      reply.pullEvents();
      const refused = expectErr(reply.detach(file(1).id, ctx()), InvalidCannedResponseError);
      expect(refused.problemField).toEqual({ field: 'text', reason: 'ATTACHMENT_IN_TEXT' });
      expect(reply.toSnapshot().attachments).toEqual([file(1)]);
      expect(reply.pullEvents()).toEqual([]);
    });

    it('lets the text be empty while it carries a file, and not once the last one goes', () => {
      const reply = created();
      expectOk(reply.attach(file(1), limits, ctx()));
      expectOk(reply.update(content({ text: '' }), ctx()));
      expect(reply.toSnapshot().text).toBe('');
      const refused = expectErr(reply.detach(file(1).id, ctx()), InvalidCannedResponseError);
      expect(refused).toMatchObject({ field: 'text', reason: 'REQUIRED' });
      expect(reply.toSnapshot().attachments).toEqual([file(1)]);
    });
  });

  it('records every event with a payload its contract accepts', () => {
    const reply = expectOk(CannedResponse.create(input(), ctx()));
    expectOk(reply.update(content({ title: 'Otro' }), ctx()));
    expectOk(reply.archive(ctx()));
    expectOk(reply.restore(ctx()));
    expectOk(reply.archive(ctx()));
    expectOk(reply.delete(ctx()));
    const events = reply.pullEvents();
    expect(events.map((event) => event.type)).toEqual([CANNED_RESPONSE_CREATED, CANNED_RESPONSE_UPDATED, CANNED_RESPONSE_ARCHIVED, CANNED_RESPONSE_RESTORED, CANNED_RESPONSE_ARCHIVED, CANNED_RESPONSE_DELETED]);
    for (const event of events) expect(cannedResponsesEventSchemas[event.type as keyof typeof cannedResponsesEventSchemas].safeParse(event.payload).success).toBe(true);
  });

  it('round-trips through its snapshot', () => {
    const reply = created();
    const copy = CannedResponse.fromSnapshot(reply.toSnapshot());
    expect(copy.toSnapshot()).toEqual(reply.toSnapshot());
  });
});
