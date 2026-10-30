import { describe, expect, it } from 'vitest';
import {
  cannedResponseAttachmentSchema,
  cannedResponseHistorySchema,
  cannedResponseListSchema,
  createCannedResponseRequestSchema,
  listCannedResponsesQuerySchema,
  listOfferedCannedResponsesQuerySchema,
  offeredCannedResponseListSchema,
  renderCannedResponseRequestSchema,
  renderedCannedResponseSchema,
  updateCannedResponseRequestSchema,
} from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const TICKET = '00000000-0000-7000-8000-0000000000d1';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';
const REPLY = '00000000-0000-7000-8000-0000000000a1';

const offered = { id: REPLY, scope: 'TEAM', teamId: TEAM, teamName: 'Mesa de ayuda', usage: 'ANY', title: 'Reembolso', shortcut: 'reembolso', topicIds: [], text: 'Hola {{contact.firstName}}', attachmentCount: 0, matchesTicketTopic: false };

describe('quick reply contracts (ADR-0080)', () => {
  it('creates a reply strictly: the owner of a personal reply and the status are never the caller\'s', () => {
    const body = { productId: PRODUCT, scope: 'TEAM', teamId: TEAM, usage: 'ANY', title: 'Reembolso', text: 'Hola' };
    expect(createCannedResponseRequestSchema.parse(body)).toEqual(body);
    expect(createCannedResponseRequestSchema.safeParse({ ...body, scope: 'PERSONAL', agentId: TEAM }).success).toBe(false);
    expect(createCannedResponseRequestSchema.safeParse({ ...body, status: 'ARCHIVED' }).success).toBe(false);
    expect(createCannedResponseRequestSchema.safeParse({ ...body, usage: 'PUBLIC' }).success).toBe(false);
    expect(createCannedResponseRequestSchema.safeParse({ ...body, topicIds: Array.from({ length: 21 }, () => TEAM) }).success).toBe(false);
  });

  it('updates any subset of the content, and never the scope', () => {
    expect(updateCannedResponseRequestSchema.parse({})).toEqual({});
    expect(updateCannedResponseRequestSchema.parse({ shortcut: null })).toEqual({ shortcut: null });
    expect(updateCannedResponseRequestSchema.safeParse({ scope: 'PRODUCT' }).success).toBe(false);
  });

  it('lists one owner, reading the archive flag as a boolean word', () => {
    expect(listCannedResponsesQuerySchema.parse({ productId: PRODUCT, scope: 'TEAM', teamId: TEAM, includeArchived: 'false' })).toEqual({ productId: PRODUCT, scope: 'TEAM', teamId: TEAM, includeArchived: false });
    expect(listCannedResponsesQuerySchema.safeParse({ scope: 'PRODUCT' }).success).toBe(false);
  });

  it.each([
    [{ ticketId: TICKET, composer: 'CUSTOMER_REPLY' }, true],
    [{ escalationId: ESCALATION, composer: 'ESCALATION_NOTE', limit: '10' }, true],
    [{ composer: 'INTERNAL_NOTE' }, false],
    [{ ticketId: TICKET, escalationId: ESCALATION, composer: 'INTERNAL_NOTE' }, false],
    [{ ticketId: TICKET, composer: 'NOTE' }, false],
    [{ ticketId: TICKET, composer: 'INTERNAL_NOTE', limit: '101' }, false],
  ])('asks the picker for exactly one target and a composer: %j → %s', (query, valid) => {
    expect(listOfferedCannedResponsesQuerySchema.safeParse(query).success).toBe(valid);
  });

  it('renders for exactly one target and a composer, strictly', () => {
    expect(renderCannedResponseRequestSchema.parse({ ticketId: TICKET, composer: 'CUSTOMER_REPLY' })).toEqual({ ticketId: TICKET, composer: 'CUSTOMER_REPLY' });
    expect(renderCannedResponseRequestSchema.safeParse({ escalationId: ESCALATION, composer: 'ESCALATION_NOTE' }).success).toBe(true);
    expect(renderCannedResponseRequestSchema.safeParse({ composer: 'INTERNAL_NOTE' }).success).toBe(false);
    expect(renderCannedResponseRequestSchema.safeParse({ ticketId: TICKET, escalationId: ESCALATION, composer: 'INTERNAL_NOTE' }).success).toBe(false);
    expect(renderCannedResponseRequestSchema.safeParse({ ticketId: TICKET, composer: 'INTERNAL_NOTE', text: 'x' }).success).toBe(false);
  });

  // golden rules 2 and 7: the responses are allowlists, so nothing a use case hands over by mistake leaves.
  it('strips what the responses do not declare', () => {
    expect(offeredCannedResponseListSchema.parse({ items: [{ ...offered, contactEmail: 'jane@example.test' }] }).items[0]).not.toHaveProperty('contactEmail');
    const listed = { ...offered, productId: PRODUCT, effectiveUsage: 'ANY', status: 'ACTIVE', attachments: [], createdAt: '2026-10-22T12:00:00.000Z', updatedAt: '2026-10-22T12:00:00.000Z' };
    expect(cannedResponseListSchema.parse({ items: [listed] }).items[0]).not.toHaveProperty('teamName');
    const history = cannedResponseHistorySchema.parse({ items: [{ change: 'UPDATED', actor: { type: 'AGENT', id: TEAM }, occurredAt: '2026-10-22T12:00:00.000Z', text: 'secret' }] });
    expect(history.items[0]).not.toHaveProperty('text');
  });

  it('describes a reply\'s own file by id, name, size and scan result, never its hash or where it is stored (ADR-0080 §7)', () => {
    const file = cannedResponseAttachmentSchema.parse({ id: REPLY, fileName: 'Cotización.pdf', size: 10, scanStatus: 'CLEAN', sha256: 'a'.repeat(64), tenantId: TEAM });
    expect(file).toEqual({ id: REPLY, fileName: 'Cotización.pdf', size: 10, scanStatus: 'CLEAN' });
    expect(cannedResponseAttachmentSchema.safeParse({ id: REPLY, fileName: 'x', size: 10, scanStatus: 'MAYBE' }).success).toBe(false);
  });

  it('renders the text with the copies of the files inserted and the files left out, by name and a closed reason (ADR-0080 §7)', () => {
    const rendered = renderedCannedResponseSchema.parse({
      cannedResponseId: REPLY,
      text: 'Hola',
      textFormat: 'MARKDOWN',
      attachments: [{ id: TICKET, fileName: 'Cotización.pdf', size: 10, scanStatus: 'CLEAN', sha256: 'a'.repeat(64) }],
      skipped: [{ fileName: 'virus.pdf', reason: 'INFECTED' }],
    });
    expect(rendered.attachments).toEqual([{ id: TICKET, fileName: 'Cotización.pdf', size: 10, scanStatus: 'CLEAN' }]);
    expect(renderedCannedResponseSchema.safeParse({ cannedResponseId: REPLY, text: 'x', textFormat: 'MARKDOWN', attachments: [], skipped: [{ fileName: 'a', reason: 'WHATEVER' }] }).success).toBe(false);
  });

  it('says the format of the rendered text: markdown of the subset, or plain text for an escalation note (ADR-0087 §6)', () => {
    const rendered = { cannedResponseId: REPLY, text: 'Hola', attachments: [], skipped: [] };
    expect(renderedCannedResponseSchema.parse({ ...rendered, textFormat: 'PLAIN' }).textFormat).toBe('PLAIN');
    expect(renderedCannedResponseSchema.safeParse(rendered).success).toBe(false);
    expect(renderedCannedResponseSchema.safeParse({ ...rendered, textFormat: 'HTML' }).success).toBe(false);
  });

  it('takes a markdown text of up to 10,000 characters, astral ones included, and leaves the exact count to the API (ADR-0087 §1)', () => {
    const body = { productId: PRODUCT, scope: 'PRODUCT', usage: 'ANY', title: 'Reembolso', text: `**${'\u{1F600}'.repeat(10_000)}**\n` };
    expect(createCannedResponseRequestSchema.safeParse(body).success).toBe(true);
    expect(updateCannedResponseRequestSchema.safeParse({ text: body.text }).success).toBe(true);
    expect(createCannedResponseRequestSchema.safeParse({ ...body, text: 'x'.repeat(20_001) }).success).toBe(false);
  });
});
