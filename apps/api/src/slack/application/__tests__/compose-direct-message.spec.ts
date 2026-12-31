import { describe, expect, it } from 'vitest';
import { composeDirectMessage } from '../compose-direct-message.js';
import type { DirectMessageInput, DirectMessageTicket } from '../compose-direct-message.js';
import type { DirectMessageNotice } from '../ports/notice-for-direct-message.js';

const TICKET_ID = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT_ID = '00000000-0000-7000-8000-0000000000d1';
const notice = (over: Partial<DirectMessageNotice> = {}): DirectMessageNotice => ({
  id: 'n1', kind: 'TICKET_ASSIGNED', ticketId: TICKET_ID, ticketNumber: 'IBU-1042', productId: PRODUCT_ID, slaClock: null, slaDueAt: null, automation: null, subscription: null, maintenance: null, incident: null, personalData: null, ...over,
});
const ticket: DirectMessageTicket = { number: 'IBU-1042', productName: 'Billing', subject: 'Invoice <b>missing</b> & late', excerptAsSubject: false, contactName: 'Ada Lovelace', companyName: 'ACME Ltda.' };
const input = (over: Partial<DirectMessageInput> = {}): DirectMessageInput => ({ notice: notice(), ticket, locale: 'es', panelUrl: 'https://desk.example.com', ...over });
const texts = (blocks: readonly Record<string, unknown>[]): string => JSON.stringify(blocks);

/** ADR-0140 §4, S6: the content of a direct message. */
describe('composeDirectMessage', () => {
  it.each([
    ['TICKET_ASSIGNED', 'es', 'Te asignaron IBU-1042'],
    ['CUSTOMER_MESSAGE', 'es', 'El cliente escribió en IBU-1042'],
    ['ESCALATION_RELEASED', 'es', 'Soltaron la derivación de IBU-1042: espera que alguien del equipo la tome'],
    ['SLA_BREACHED', 'es', 'El ticket IBU-1042 venció su SLA'],
    ['ESCALATION_SLA_AT_RISK', 'es', 'La derivación del ticket IBU-1042 está en riesgo de vencer su plazo'],
    ['REPLY_BOUNCED', 'es', 'Una respuesta de IBU-1042 no se entregó'],
    ['INTERNAL_REQUEST_ORIGIN_ENDED', 'es', 'Terminó el ticket de origen de la solicitud IBU-1042'],
    ['SOMETHING_NEW', 'es', 'Novedad en IBU-1042'],
    ['TICKET_ASSIGNED', 'en', 'IBU-1042 was assigned to you'],
    ['ESCALATION_ASSIGNED', 'en', 'You were assigned the escalation of IBU-1042'],
    ['INTERNAL_REQUEST_REPLIED', 'en', 'An internal request of IBU-1042 got a reply'],
    ['INTERNAL_REQUEST_ORIGIN_ENDED', 'en', 'The origin ticket of request IBU-1042 ended'],
    ['SOMETHING_NEW', 'en', 'News on IBU-1042'],
  ] as const)('words %s in %s as the bell does', (kind, locale, expected) => {
    const message = composeDirectMessage(input({ notice: notice({ kind }), locale }));

    expect(message.text).toBe(expected);
    expect(texts(message.blocks)).toContain(`*${expected}*`);
  });

  it('names the followed contact or company of a subscription notice, as the bell does', () => {
    const opened = composeDirectMessage(input({ notice: notice({ kind: 'SUBSCRIPTION_TICKET', subscription: { target: 'COMPANY', targetId: 'x', reason: 'OPENED', current: true } }) }));
    const linked = composeDirectMessage(input({ notice: notice({ kind: 'SUBSCRIPTION_TICKET', subscription: { target: 'CONTACT', targetId: 'x', reason: 'LINKED', current: true } }), locale: 'en' }));

    expect(opened.text).toBe('Nuevo ticket de ACME Ltda.');
    expect(linked.text).toBe('Ticket linked to Ada Lovelace');
  });

  it('does not name a followed company the ticket no longer has: it says the ticket number', () => {
    const moved = composeDirectMessage(input({ notice: notice({ kind: 'SUBSCRIPTION_TICKET', subscription: { target: 'COMPANY', targetId: 'x', reason: 'LINKED', current: false } }) }));
    expect(moved.text).toBe('Ticket IBU-1042 de lo que sigues');
    expect(JSON.stringify(moved.blocks)).not.toContain('Ticket vinculado a');
  });

  it('never writes the excerpt of the opening message in place of a missing subject (no message text, ADR-0140 §4)', () => {
    const { text, blocks } = composeDirectMessage(input({ ticket: { ...ticket, subject: 'Hi, my card number is 4111', excerptAsSubject: true } }));
    expect(JSON.stringify(blocks)).not.toContain('4111');
    expect(text).not.toContain('4111');
    expect(JSON.stringify(blocks)).toContain('(sin asunto)');
  });

  it('writes the ticket facts, escaped, and a link button to the panel in the ticket product', () => {
    const { blocks } = composeDirectMessage(input());

    expect(blocks[1]).toEqual({ type: 'section', text: { type: 'mrkdwn', text: '*IBU-1042* · Billing · Invoice &lt;b&gt;missing&lt;/b&gt; &amp; late\nAda Lovelace (ACME Ltda.)' } });
    expect(blocks.at(-1)).toEqual({
      type: 'actions',
      elements: [{ type: 'button', action_id: 'tasuke_direct_message_open', text: { type: 'plain_text', text: 'Abrir en el panel' }, url: `https://desk.example.com/inbox/${TICKET_ID}?product=${PRODUCT_ID}` }],
    });
    expect(texts(composeDirectMessage(input({ locale: 'en' })).blocks)).toContain('Open in the panel');
  });

  it('has no link without a panel address and says «sin asunto» without a subject', () => {
    const { blocks } = composeDirectMessage(input({ panelUrl: undefined, ticket: { ...ticket, subject: null } }));

    expect(blocks.some((block) => block['type'] === 'actions')).toBe(false);
    expect(texts(blocks)).toContain('(sin asunto)');
  });

  it('adds the clock and the due time in Slack date format to an SLA notice', () => {
    const due = new Date('2026-12-04T15:30:00.000Z');
    const { blocks } = composeDirectMessage(input({ notice: notice({ kind: 'SLA_AT_RISK', slaClock: 'RESOLUTION', slaDueAt: due }) }));

    expect(blocks[2]).toEqual({ type: 'context', elements: [{ type: 'mrkdwn', text: `Reloj: Resolución · Vence <!date^${due.getTime() / 1000}^{date_short_pretty} {time}|2026-12-04 15:30 UTC>` }] });
  });

  it('adds the name and text of the rule to an automation notice', () => {
    const { blocks } = composeDirectMessage(input({ notice: notice({ kind: 'AUTOMATION_NOTICE', automation: { ruleName: 'VIP <alert>', text: 'Call them' } }) }));

    expect(blocks[2]).toEqual({ type: 'section', text: { type: 'mrkdwn', text: '*VIP &lt;alert&gt;*\nCall them' } });
  });

  it('has the text only for a notice about the agent', () => {
    const message = composeDirectMessage(input({ notice: notice({ kind: 'AGENT_RENAMED', ticketId: null, ticketNumber: null, productId: null }), ticket: undefined, locale: 'en' }));

    expect(message.text).toBe('Your display name changed');
    expect(message.blocks).toHaveLength(1);
  });

  // ADR-0173 §2, golden rule 7: what the customers read is written by people, so it does not travel; the button opens it in Shirase.
  it.each([
    ['START', 'es', 'Llegó la hora de una mantención: pásala a «En curso» cuando empiece'],
    ['END', 'es', 'Llegó la hora de terminar una mantención: pásala a «Terminada» o cambia su horario'],
    ['START', 'en', 'It is time for a maintenance: move it to “In progress” when it starts'],
    ['END', 'en', 'It is time to finish a maintenance: move it to “Finished” or change its schedule'],
  ] as const)('says the %s of a maintenance in %s, never its title, and opens it in Shirase', (moment, locale, expected) => {
    const maintenance = { bulletinId: '00000000-0000-7000-8000-0000000000b1', moment };
    const due = notice({ kind: 'MAINTENANCE_DUE', ticketId: null, ticketNumber: null, productId: null, maintenance });
    const message = composeDirectMessage(input({ notice: due, ticket: undefined, locale }));

    expect(message.text).toBe(expected);
    expect(message.blocks).toHaveLength(2);
    expect(message.blocks[1]).toMatchObject({ type: 'actions', elements: [{ action_id: 'tasuke_direct_message_open', url: `https://desk.example.com/shirase/bulletins/${maintenance.bulletinId}` }] });
    expect(composeDirectMessage(input({ notice: due, ticket: undefined, locale, panelUrl: undefined })).blocks).toHaveLength(1);
  });

  // Golden rule 7: neither the service of the alert nor the component, whose names stay in the panel.
  it.each([
    ['es', 'Llegó una alerta de monitoreo: revisa el borrador del comunicado', 'Abrir en el panel'],
    ['en', 'A monitoring alert arrived: review the draft bulletin', 'Open in the panel'],
  ] as const)('says that an alert left a draft in %s, and opens it in Shirase', (locale, expected, open) => {
    const incident = { bulletinId: '00000000-0000-7000-8000-0000000000b1' };
    const message = composeDirectMessage(input({ notice: notice({ kind: 'INCIDENT_DRAFTED', ticketId: null, ticketNumber: null, productId: null, incident }), ticket: undefined, locale }));
    expect(message.text).toBe(expected);
    expect(message.blocks).toHaveLength(2);
    expect(message.blocks[1]).toMatchObject({ elements: [{ text: { text: open }, url: `https://desk.example.com/shirase/bulletins/${incident.bulletinId}` }] });
  });

  // ADR-0191: which request it is stays in the panel, and so does who asked.
  it.each(['PERSONAL_DATA_REQUEST_DUE', 'PERSONAL_DATA_ERASURE'])('opens the request of a %s notice in «Privacidad»', (kind) => {
    const personalData = { requestId: '00000000-0000-7000-8000-0000000000c1' };
    const message = composeDirectMessage(input({ notice: notice({ kind, ticketId: null, ticketNumber: null, productId: null, personalData }), ticket: undefined, locale: 'es' }));
    expect(message.blocks).toHaveLength(2);
    expect(message.blocks[1]).toMatchObject({ elements: [{ url: `https://desk.example.com/platform/privacy/${personalData.requestId}` }] });
    expect(texts(message.blocks)).not.toContain('PRI-');
  });

  it('never carries message text, notes, field values, or the e-mail and phone of the customer, whatever the digest and the notice hold', () => {
    const rich = {
      ...ticket,
      body: 'MESSAGE-BODY', internalNote: 'INTERNAL-NOTE', escalationStep: 'ESCALATION-STEP', fields: [{ label: 'x', text: 'FIELD-VALUE' }], email: 'ada@customer.test', phone: '+56 9 1234 5678', assigneeName: 'ASSIGNEE-NAME',
    } as unknown as DirectMessageTicket;
    const noisy = { ...notice({ kind: 'SATISFACTION_LOW_RATING' }), satisfactionRating: 1, bounceCode: 'REJECTED', body: 'MESSAGE-BODY', email: 'ada@customer.test' } as DirectMessageNotice;

    const message = composeDirectMessage(input({ notice: noisy, ticket: rich }));
    const everything = `${message.text}${texts(message.blocks)}`;

    for (const secret of ['MESSAGE-BODY', 'INTERNAL-NOTE', 'ESCALATION-STEP', 'FIELD-VALUE', 'ada@customer.test', '+56 9 1234 5678', 'ASSIGNEE-NAME', 'REJECTED']) expect(everything).not.toContain(secret);
  });
});
