import { describe, expect, it } from 'vitest';
import { slackInboundCopyOf } from '../slack-inbound-copy.js';
import { SlackHomeModal } from '../slack-actions.js';
import { changeStatusModal, linkTicketModal, MAX_PRIVATE_METADATA, replyComposeModal, replyConfirmModal, REPLY_MAX, unlinkTicketModal } from '../slack-modals.js';

const copy = slackInboundCopyOf('es');
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const context = { ticketId: TICKET, channelId: 'C0SUPPORT', threadTs: '1760000000.000001' };

type ContextModal = { private_metadata: string; blocks: Array<{ type: string; elements?: Array<{ type: string; text: string }> }> };
type Modal = { private_metadata: string; blocks: Array<{ block_id?: string; element?: { type?: string; initial_value?: string; options?: Array<{ text: { text: string }; value: string }> } }> };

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

  // ADR-0080 §9: the quick replies are used in the panel; the modal only links to the ticket there, and carries nothing of a quick reply.
  it('links the reply modal to the ticket in the panel to use quick replies there, keeping its metadata as it was', () => {
    const url = `https://panel.example.test/inbox/${TICKET}`;
    const modal = replyComposeModal(copy, { ...context, contactName: 'Jane Customer' }, [], undefined, url) as ContextModal;
    const contexts = modal.blocks.filter((block) => block.type === 'context').flatMap((block) => block.elements ?? []);

    expect(contexts).toContainEqual({ type: 'mrkdwn', text: copy.modal.quickRepliesInPanel(url) });
    expect(copy.modal.quickRepliesInPanel(url)).toContain(`<${url}|`);
    expect(JSON.parse(modal.private_metadata)).toEqual({ ...context, contactName: 'Jane Customer' });
  });

  it('says the quick replies are in the panel without a link when the panel address is not known', () => {
    const modal = replyComposeModal(copy, context, []) as ContextModal;
    const contexts = modal.blocks.filter((block) => block.type === 'context').flatMap((block) => block.elements ?? []);

    expect(contexts).toContainEqual({ type: 'plain_text', text: copy.modal.quickRepliesNoPanel });
    expect(JSON.stringify(modal.blocks)).not.toContain('<http');
  });

  // ADR-0074 §3, ADR-0053: the Home's modals keep ids only, and «Link» says what linking may do before it is submitted.
  it('asks which open escalation to link the ticket to, saying it may move the ticket and send the configured notice', () => {
    const modal = linkTicketModal(copy, { home: true, ticketId: TICKET }, [{ id: 'e1', name: 'IBU-1 · Tecnología · nivel 2 · pendiente' }]) as Modal & { callback_id: string };

    expect(modal.callback_id).toBe(SlackHomeModal.LINK_TICKET);
    expect(JSON.parse(modal.private_metadata)).toEqual({ home: true, ticketId: TICKET });
    expect(JSON.stringify(modal.blocks)).toContain(copy.modal.linkWarning);
    expect(modal.blocks.find((block) => block.block_id === 'escalation')?.element?.options).toEqual([{ text: { type: 'plain_text', text: 'IBU-1 · Tecnología · nivel 2 · pendiente' }, value: 'e1' }]);
  });

  it('asks which linked ticket to unlink with radio buttons, or a select past the ten Slack allows', () => {
    const tickets = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `IBU-${i}` }));
    const radios = unlinkTicketModal(copy, { home: true, escalationId: 'e1' }, tickets(10)) as Modal & { callback_id: string };
    const select = unlinkTicketModal(copy, { home: true, escalationId: 'e1' }, tickets(11)) as Modal;

    expect(radios.callback_id).toBe(SlackHomeModal.UNLINK_TICKET);
    expect(JSON.parse(radios.private_metadata)).toEqual({ home: true, escalationId: 'e1' });
    expect(radios.blocks.find((block) => block.block_id === 'ticket')?.element?.type).toBe('radio_buttons');
    expect(select.blocks.find((block) => block.block_id === 'ticket')?.element?.type).toBe('static_select');
  });
});
