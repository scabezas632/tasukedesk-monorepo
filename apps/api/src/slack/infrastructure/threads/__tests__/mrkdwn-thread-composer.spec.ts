import { describe, expect, it } from 'vitest';
import { MAX_MIRRORED_CHARACTERS, MrkdwnThreadComposer } from '../mrkdwn-thread-composer.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const internalParent = { audience: 'INTERNAL', ticketId: TICKET, number: 'AAA-7', inTriage: false, statusCategory: 'OPEN', subject: 'Cannot sign in', contactName: 'Jane Customer', companyName: 'Acme' } as const;

/** The text of the threads (docs/06): the minimal data, the panel link, and every text a person wrote made inert. */
describe('the mrkdwn of the threads', () => {
  const es = new MrkdwnThreadComposer('es', 'https://desk.example.com');

  it('opens an internal thread with the number, the subject, the contact\'s name and company, the status and the link', () => {
    expect(es.parent(internalParent)).toBe(
      ['*AAA-7* · Cannot sign in', 'Cliente: Jane Customer (Acme)', 'Estado: Abierto', `<https://desk.example.com/inbox/${TICKET}|Abrir en Tasuke Desk>`].join('\n'),
    );
  });

  it('opens an external thread with the number, the status and the link only', () => {
    expect(es.parent({ audience: 'EXTERNAL', ticketId: TICKET, number: 'AAA-7', inTriage: false, statusCategory: 'SOLVED' })).toBe(['*AAA-7*', 'Estado: Resuelto', `<https://desk.example.com/inbox/${TICKET}|Abrir en Tasuke Desk>`].join('\n'));
  });

  it('links a ticket in triage to the triage page, and goes without a link when the panel address is unknown', () => {
    expect(es.parent({ ...internalParent, inTriage: true, statusCategory: null })).toContain(`<https://desk.example.com/triage/${TICKET}|`);
    expect(new MrkdwnThreadComposer('es', undefined).parent(internalParent)).not.toContain('<');
  });

  it('quotes a mirrored message, escaped so that it cannot mention a channel or forge a link', () => {
    const text = es.reply({ kind: 'CUSTOMER_MESSAGE', authorName: 'Jane <@U1>', body: 'Help <!channel> & <https://evil.example|click>\nsecond line', attachments: 2 });

    expect(text).toBe(['Jane &lt;@U1&gt; escribió:'.replace(/^/, ':speech_balloon: '), '> Help &lt;!channel&gt; &amp; &lt;https://evil.example|click&gt;', '> second line', '_2 adjuntos en Tasuke Desk_'].join('\n'));
  });

  it('cuts a long message and says it continues in the panel', () => {
    const text = es.reply({ kind: 'INTERNAL_NOTE', authorName: 'Ada', body: 'x'.repeat(MAX_MIRRORED_CHARACTERS + 10), attachments: 0 });

    expect(text.split('\n').at(-1)).toBe('_(continúa en Tasuke Desk)_');
    expect(text.length).toBeLessThan(MAX_MIRRORED_CHARACTERS + 100);
  });

  it('never cuts a long message inside an emoji (a surrogate pair)', () => {
    const text = es.reply({ kind: 'INTERNAL_NOTE', authorName: 'Ada', body: 'x' + '😀'.repeat(MAX_MIRRORED_CHARACTERS), attachments: 0 });

    expect(text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    expect(text).toContain('😀');
  });

  it('says only that the customer wrote or was answered when the view carries no text (an external channel)', () => {
    expect(es.reply({ kind: 'CUSTOMER_MESSAGE' })).toBe(':speech_balloon: El cliente escribió (léelo en Tasuke Desk)');
    expect(es.reply({ kind: 'REPLY_SENT' })).toBe(':outbox_tray: Se respondió al cliente (léelo en Tasuke Desk)');
  });

  it('writes the updates by category, never by status name (golden rule 5), in English too', () => {
    const en = new MrkdwnThreadComposer('en', undefined);

    expect(en.reply({ kind: 'STATUS_CHANGED', to: 'WAITING_CUSTOMER' })).toBe(':arrows_counterclockwise: Status: Waiting on customer');
    expect(en.reply({ kind: 'ASSIGNED', assigneeName: 'Ada Lovelace' })).toBe(':bust_in_silhouette: Assigned to Ada Lovelace');
    expect(en.reply({ kind: 'TRIAGED_AWAY', productName: 'Product A' })).toBe(":arrow_right: Classified into Product A: it continues in the product's channel");
  });
  it('tells each step of an escalation in a line, in both languages, with nothing a person wrote', () => {
    const en = new MrkdwnThreadComposer('en', 'https://desk.example.com');
    const events = ['OPENED', 'TAKEN', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RESOLVED', 'RETURNED'] as const;
    const lines = events.map((event) => es.reply({ kind: 'ESCALATION', event }));
    expect(lines[0]).toBe(':arrow_heading_up: Ticket derivado a un equipo especialista');
    expect(en.reply({ kind: 'ESCALATION', event: 'RESOLVED' })).toBe(':white_check_mark: Escalation resolved: the help desk has something to tell the customer');
    expect(new Set(lines).size).toBe(events.length);
    for (const event of events) expect(en.reply({ kind: 'ESCALATION', event })).not.toBe('');
  });
});
