import { describe, expect, it } from 'vitest';
import { slackInboundCopyOf } from '../slack-inbound-copy.js';
import { changeStatusModal, MAX_PRIVATE_METADATA, replyComposeModal, replyConfirmModal, REPLY_MAX } from '../slack-modals.js';

const copy = slackInboundCopyOf('es');
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const context = { ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: '1760000000.000001' };

type Modal = { private_metadata: string; blocks: Array<{ block_id?: string; element?: { initial_value?: string; options?: Array<{ text: { text: string }; value: string }> } }> };

/** SP-19: the modals Slack opens. Slack refuses metadata past 3000 characters, more than 100 options and option texts past 75. */
describe('the Slack modals', () => {
  it('keeps the confirmation of the longest ordinary reply within the metadata Slack carries back, cutting a very long contact name', () => {
    const modal = replyConfirmModal(copy, { ...context, contactName: 'J'.repeat(5_000) }, { text: 'é'.repeat(REPLY_MAX), status: { id: 's', name: 'Resuelto' } }) as Modal;

    expect(modal.private_metadata.length).toBeLessThanOrEqual(MAX_PRIVATE_METADATA);
    expect((JSON.parse(modal.private_metadata) as { replyText: string; contactName: string }).replyText).toBe('é'.repeat(REPLY_MAX));
    expect((JSON.parse(modal.private_metadata) as { contactName: string }).contactName.length).toBeLessThanOrEqual(100);
  });

  it('cuts a text handed back longer than its input takes, marking the cut', () => {
    const modal = replyComposeModal(copy, context, [], 'x'.repeat(REPLY_MAX + 10)) as Modal;
    const initial = modal.blocks[0]?.element?.initial_value ?? '';

    expect(Array.from(initial)).toHaveLength(REPLY_MAX);
    expect(initial.endsWith('…')).toBe(true);
  });

  it('offers at most 100 options, each name cut to 75 characters', () => {
    const statuses = Array.from({ length: 150 }, (_, i) => ({ id: `s${i}`, name: `${'n'.repeat(80)}${i}` }));
    const options = (changeStatusModal(copy, context, statuses) as Modal).blocks[0]?.element?.options ?? [];

    expect(options).toHaveLength(100);
    expect(options.every((option) => Array.from(option.text.text).length <= 75)).toBe(true);
  });

  it('builds no select at all without options: the reply modal goes without the status change', () => {
    const modal = replyComposeModal(copy, context, []) as Modal;

    expect(modal.blocks.some((block) => block.block_id === 'status')).toBe(false);
  });
});
