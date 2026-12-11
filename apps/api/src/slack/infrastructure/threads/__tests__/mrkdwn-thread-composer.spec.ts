import { describe, expect, it } from 'vitest';
import { SlackAction } from '../../inbound/slack-actions.js';
import { MAX_MIRRORED_CHARACTERS, MAX_SECTION_CHARACTERS, MrkdwnThreadComposer } from '../mrkdwn-thread-composer.js';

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

  // SP-19 (ADR-0054 §6, ADR-0055 §7): the parent carries the buttons of its channel; each names the ticket (and the team) only.
  it('gives a product thread\'s parent the ticket buttons, with the text as its first block', () => {
    const blocks = es.parentBlocks({ ...internalParent, actions: { kind: 'TICKET' } });

    expect(blocks?.[0]).toEqual({ type: 'section', text: { type: 'mrkdwn', text: es.parent(internalParent) } });
    const buttons = (blocks?.[1] as { elements: Array<{ action_id: string; value: string; text: { text: string } }> }).elements;
    expect(buttons.map((button) => [button.action_id, button.text.text])).toEqual([
      [SlackAction.TAKE_TICKET, 'Tomar'],
      [SlackAction.ESCALATE, 'Derivar'],
      [SlackAction.CHANGE_STATUS, 'Cambiar estado'],
      [SlackAction.REPLY, 'Responder al cliente'],
    ]);
    expect(buttons.map((button) => JSON.parse(button.value) as unknown)).toEqual(buttons.map(() => ({ ticketId: TICKET })));
  });

  // Slack refuses a section whose text passes 3000 characters (invalid_blocks): the thread would never open.
  it('keeps a parent built from a very long subject, contact and company within the 3000 characters of a section, never cutting inside an escape', () => {
    const long = { ...internalParent, subject: 'a&'.repeat(3_000), contactName: '<b>'.repeat(1_000), companyName: '&'.repeat(2_000), actions: { kind: 'TICKET' } } as const;

    const text = (es.parentBlocks(long)?.[0] as { text: { text: string } }).text.text;

    expect(text.length).toBeLessThanOrEqual(3_000);
    expect(text.replaceAll(/&(amp|lt|gt);/g, '')).not.toContain('&');
    expect(text).toContain('…');
    expect(text).toContain(`<https://desk.example.com/inbox/${TICKET}|Abrir en Tasuke Desk>`);
  });

  it('gives a team thread\'s parent the escalation buttons of that team', () => {
    const TEAM = '00000000-0000-7000-8000-0000000000b1';
    const blocks = new MrkdwnThreadComposer('en', undefined).parentBlocks({ ...internalParent, actions: { kind: 'ESCALATION', teamId: TEAM } });

    const buttons = (blocks?.[1] as { elements: Array<{ action_id: string; value: string; text: { text: string } }> }).elements;
    expect(buttons.map((button) => [button.action_id, button.text.text])).toEqual([
      [SlackAction.TAKE_ESCALATION, 'Take escalation'],
      [SlackAction.REQUEST_INFORMATION, 'Request information'],
      [SlackAction.RETURN_ESCALATION, 'Return'],
      [SlackAction.REDIRECT_ESCALATION, 'Redirect'],
    ]);
    expect(JSON.parse(buttons[0]?.value ?? '')).toEqual({ ticketId: TICKET, teamId: TEAM });
  });

  // ADR-0118 §12: the shared custom field values, a compact list under the facts; which ones an audience gets was decided before (PostSlackThreadUpdate).
  describe('the shared custom field values of an internal parent', () => {
    it('lists each as its label and its text under the status, before the link, escaped', () => {
      const fields = [
        { label: 'Obra', text: 'Las Condes <!channel>' },
        { label: 'Módulos & más', text: 'Planos, Costos' },
      ];

      expect(es.parent({ ...internalParent, fields })).toBe(
        [
          '*AAA-7* · Cannot sign in',
          'Cliente: Jane Customer (Acme)',
          'Estado: Abierto',
          '• Obra: Las Condes &lt;!channel&gt;',
          '• Módulos &amp; más: Planos, Costos',
          `<https://desk.example.com/inbox/${TICKET}|Abrir en Tasuke Desk>`,
        ].join('\n'),
      );
    });

    it('writes a value on one line', () => {
      expect(es.parent({ ...internalParent, fields: [{ label: 'Notas', text: 'one\ntwo\r\nthree' }] })).toContain('• Notas: one two three');
    });

    it('writes the parent as before when there is none', () => {
      expect(es.parent({ ...internalParent, fields: [] })).toBe(es.parent(internalParent));
    });

    // ADR-0143 §10: a FILE field's file names, escaped and cut like a mirrored message's, each linking to the ticket in the panel and never to the file.
    describe('the names of a FILE field\'s files', () => {
      const LINK = `https://desk.example.com/inbox/${TICKET}`;
      const files = { label: 'Planos', text: '2 adjuntos', fileNames: ['captura.png', 'a<b>&c.pdf'] };

      it('lists each name under its field, escaped, linking to the ticket, and keeps the count line', () => {
        expect(es.parent({ ...internalParent, fields: [{ label: 'Obra', text: 'Las Condes' }, files] }).split('\n')).toEqual([
          '*AAA-7* · Cannot sign in',
          'Cliente: Jane Customer (Acme)',
          'Estado: Abierto',
          '• Obra: Las Condes',
          '• Planos: 2 adjuntos',
          `    ◦ <${LINK}|captura.png>`,
          `    ◦ <${LINK}|a&lt;b&gt;&amp;c.pdf>`,
          `<${LINK}|Abrir en Tasuke Desk>`,
        ]);
      });

      it('links a ticket in triage to the triage page, and writes plain names when the panel address is unknown', () => {
        expect(es.parent({ ...internalParent, inTriage: true, fields: [files] })).toContain(`◦ <https://desk.example.com/triage/${TICKET}|captura.png>`);
        expect(new MrkdwnThreadComposer('es', undefined).parent({ ...internalParent, fields: [files] })).toContain('    ◦ captura.png\n    ◦ a&lt;b&gt;&amp;c.pdf');
      });

      it('cuts a name at 100 characters, lists 10 at most within the fields budget, then how many more, in English too', () => {
        const fileNames = ['x'.repeat(150), ...Array.from({ length: 12 }, (_, index) => `f${index}.txt`)];
        const text = new MrkdwnThreadComposer('en', undefined).parent({ ...internalParent, fields: [{ label: 'Plans', text: '13 attachments', fileNames }] });
        const lines = text.split('\n');

        expect(lines).toContain(`    ◦ ${'x'.repeat(99)}…`);
        expect(lines.filter((line) => line.startsWith('    ◦ '))).toHaveLength(10);
        expect(lines).toContain('    _and 3 more_');
      });

      it('flattens a name with line breaks, separators and bidi controls to one line', () => {
        const text = es.parent({ ...internalParent, fields: [{ label: 'Planos', text: '1 adjunto', fileNames: ['a\r\nb\u2028c\u2029d\u202Ee.pdf'] }] });

        expect(text).toContain(`    ◦ <${LINK}|a b c d e.pdf>`);
        expect(text).not.toMatch(/[\u2028\u2029\u202E]/);
      });

      it('counts the \u00aband N more\u00bb line in the fields budget, so several FILE fields stay within it', () => {
        const fileNames = Array.from({ length: 12 }, (_, index) => `${'n'.repeat(90)}${index}`);
        const fields = Array.from({ length: 6 }, (_, index) => ({ label: `Plans ${index}`, text: '12 attachments', fileNames }));
        const lines = new MrkdwnThreadComposer('en', undefined).parent({ ...internalParent, fields }).split('\n').filter((line) => line.startsWith('•') || line.startsWith('    '));

        expect(lines.reduce((sum, line) => sum + line.length + 1, 0)).toBeLessThanOrEqual(800);
        expect(lines.some((line) => line.includes('more'))).toBe(true);
      });

      it('writes a field without names as before', () => {
        expect(es.parent({ ...internalParent, fields: [{ label: 'Planos', text: '2 adjuntos' }] })).toContain('• Planos: 2 adjuntos\n<');
      });
    });

    it('keeps the longest parent within a section block, saying how many values were left out, in both languages', () => {
      const fields = Array.from({ length: 20 }, (_, i) => ({ label: `L${i}`.padEnd(300, '&'), text: 'v'.repeat(500) }));
      const long = { ...internalParent, subject: 'a&'.repeat(3_000), contactName: '<b>'.repeat(1_000), companyName: '&'.repeat(2_000), fields, actions: { kind: 'TICKET' } } as const;

      const text = (es.parentBlocks(long)?.[0] as { text: { text: string } }).text.text;

      expect(text.length).toBeLessThanOrEqual(MAX_SECTION_CHARACTERS);
      expect(text.replaceAll(/&(amp|lt|gt);/g, '')).not.toContain('&');
      expect(text).toMatch(/_y \d+ campos más en Tasuke Desk_/);
      expect(text).toContain(`<https://desk.example.com/inbox/${TICKET}|Abrir en Tasuke Desk>`);
      expect(new MrkdwnThreadComposer('en', undefined).parent(long)).toMatch(/_and \d+ more fields in Tasuke Desk_/);
    });
  });

  it('gives no blocks to a parent without actions or of an external channel', () => {
    expect(es.parentBlocks(internalParent)).toBeUndefined();
    expect(es.parentBlocks({ audience: 'EXTERNAL', ticketId: TICKET, number: 'AAA-7', inTriage: false, statusCategory: 'OPEN' })).toBeUndefined();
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
  it('gives an escalation step the help desk buttons it carries, naming the ticket and the escalation only (ADR-0056 §4)', () => {
    const value = JSON.stringify({ ticketId: 't1', escalationId: 'e1' });
    const blocks = es.replyBlocks({ kind: 'ESCALATION', event: 'INFORMATION_REQUESTED', actions: { ticketId: 't1', escalationId: 'e1', answer: true } }) as Array<Record<string, unknown>>;
    expect(blocks[0]).toEqual({ type: 'section', text: { type: 'mrkdwn', text: es.reply({ kind: 'ESCALATION', event: 'INFORMATION_REQUESTED' }) } });
    expect((blocks[1]?.['elements'] as Array<Record<string, unknown>>).map((button) => [button['action_id'], (button['text'] as { text: string }).text, button['value']])).toEqual([
      ['tasuke_provide_escalation_information', 'Responder a la derivación', value],
      ['tasuke_add_escalation_note', 'Nota a la derivación', value],
    ]);
    const noteOnly = es.replyBlocks({ kind: 'ESCALATION', event: 'TAKEN', actions: { ticketId: 't1', escalationId: 'e1', answer: false } }) as Array<Record<string, unknown>>;
    expect((noteOnly[1]?.['elements'] as Array<Record<string, unknown>>).map((button) => button['action_id'])).toEqual(['tasuke_add_escalation_note']);
    expect(es.replyBlocks({ kind: 'ESCALATION', event: 'RESOLVED' })).toBeUndefined();
    expect(es.replyBlocks({ kind: 'REOPENED' })).toBeUndefined();
  });

  it('quotes a note of the escalation with its author, escaped, in both languages (ADR-0056 §3)', () => {
    expect(es.reply({ kind: 'ESCALATION_NOTE', authorName: 'Grace <Hopper>', body: 'Revisé <!channel>' })).toBe(':pushpin: Nota de la derivación de Grace &lt;Hopper&gt;:\n> Revisé &lt;!channel&gt;');
    expect(new MrkdwnThreadComposer('en', undefined).reply({ kind: 'ESCALATION_NOTE', authorName: null, body: 'Checked' })).toBe(':pushpin: Escalation note:\n> Checked');
  });

  it('tells each step of an escalation in a line, in both languages, with nothing a person wrote', () => {
    const en = new MrkdwnThreadComposer('en', 'https://desk.example.com');
    const events = ['OPENED', 'TAKEN', 'ASSIGNED', 'INFORMATION_REQUESTED', 'INFORMATION_PROVIDED', 'REDIRECTED', 'RESOLVED', 'RETURNED', 'RELEASED'] as const;
    const lines = events.map((event) => es.reply({ kind: 'ESCALATION', event }));
    expect(lines[0]).toBe(':arrow_heading_up: Ticket derivado a un equipo especialista');
    expect(en.reply({ kind: 'ESCALATION', event: 'RESOLVED' })).toBe(':white_check_mark: Escalation resolved: the help desk has something to tell the customer');
    expect(es.reply({ kind: 'ESCALATION', event: 'RELEASED' })).toBe(':arrows_counterclockwise: La derivación volvió sin tomar a la cola del equipo especialista'); // ADR-0065: no name
    expect(en.reply({ kind: 'ESCALATION', event: 'RELEASED' })).toBe(':arrows_counterclockwise: The escalation went back, untaken, to the specialist team queue');
    expect(new Set(lines).size).toBe(events.length);
    for (const event of events) expect(en.reply({ kind: 'ESCALATION', event })).not.toBe('');
  });

  // ADR-0071 §5, §9: an assignment and a release by a person are told as facts, without names.
  it('tells an assignment and a release by a person, in both languages, without names', () => {
    const en = new MrkdwnThreadComposer('en', undefined);
    expect(es.reply({ kind: 'ESCALATION', event: 'ASSIGNED' })).toBe(':bust_in_silhouette: La derivación se asignó a un miembro del equipo especialista');
    expect(en.reply({ kind: 'ESCALATION', event: 'ASSIGNED' })).toBe(':bust_in_silhouette: The escalation was assigned to a member of the specialist team');
    expect(es.reply({ kind: 'ESCALATION', event: 'RELEASED', releasedByAgent: true })).toBe(':warning: Se soltó la derivación y espera que alguien del equipo la tome');
    expect(en.reply({ kind: 'ESCALATION', event: 'RELEASED', releasedByAgent: true })).toBe(':warning: The escalation was released and waits for someone on the team to take it');
    expect(es.reply({ kind: 'ESCALATION', event: 'RELEASED', releasedByAgent: true, thread: 'TEAM' })).toBe(':warning: Se soltó la derivación y espera que alguien del equipo la tome');
  });

  // ADR-0070 §2, §3: with the organization's integration content on, a step shows its text, escaped and quoted, under its line.
  describe('the text of an escalation step (ADR-0070)', () => {
    const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
    const actions = { ticketId: TICKET, escalationId: ESCALATION, answer: false };
    const LINK = `<https://desk.example.com/inbox/${TICKET}|Abrir en Tasuke Desk>`;

    it('quotes the reason and the summary of an opening under their labels, escaped so that nothing can mention or link', () => {
      const text = es.reply({ kind: 'ESCALATION', event: 'OPENED', actions, content: { ticketId: TICKET, text: { kind: 'REASON_AND_SUMMARY', reason: 'Ping <!channel> & @here', summary: 'Línea 1\nLínea 2' } } });

      expect(text).toBe([':arrow_heading_up: Ticket derivado a un equipo especialista', '*Motivo*', '> Ping &lt;!channel&gt; &amp; @here', '*Resumen*', '> Línea 1', '> Línea 2'].join('\n'));
    });

    it('quotes the closing text of a step without buttons, in English too', () => {
      expect(new MrkdwnThreadComposer('en', undefined).reply({ kind: 'ESCALATION', event: 'RETURNED', content: { ticketId: TICKET, text: { kind: 'TEXT', text: 'Not ours' } } })).toBe(
        [':leftwards_arrow_with_hook: Escalation returned to the help desk', '> Not ours'].join('\n'),
      );
    });

    it('cuts a long text of a step without buttons at the mirrored length, with the mark and the link to the ticket', () => {
      const text = es.reply({ kind: 'ESCALATION', event: 'RESOLVED', content: { ticketId: TICKET, text: { kind: 'TEXT', text: 'x'.repeat(MAX_MIRRORED_CHARACTERS + 50) } } });

      expect(text).toContain(`> ${'x'.repeat(MAX_MIRRORED_CHARACTERS)}\n`);
      expect(text).not.toContain('x'.repeat(MAX_MIRRORED_CHARACTERS + 1));
      expect(text.split('\n').at(-1)).toBe(`_(continúa en Tasuke Desk)_ ${LINK}`);
    });

    it('keeps a step with buttons within one section, never cutting inside an escape or an emoji, with the mark and the link', () => {
      const view = { kind: 'ESCALATION', event: 'OPENED', actions, content: { ticketId: TICKET, text: { kind: 'REASON_AND_SUMMARY', reason: '<&>'.repeat(400), summary: '😀\n'.repeat(3000) } } } as const;
      const section = es.replyBlocks(view)?.[0] as { text: { text: string } };

      expect(section.text.text.length).toBeLessThanOrEqual(MAX_SECTION_CHARACTERS);
      expect(section.text.text).toBe(es.reply(view));
      expect(section.text.text.split('\n').at(-1)).toBe(`_(continúa en Tasuke Desk)_ ${LINK}`);
      expect(section.text.text).not.toMatch(/&(?:a|am|amp|l|g)?$/m);
      expect(section.text.text).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    });

    it('tells the team in its own thread that the escalation reached it, with the reason and the summary, in both languages', () => {
      const text = { kind: 'REASON_AND_SUMMARY', reason: 'Login fails', summary: 'Since 4.1' } as const;
      expect(es.reply({ kind: 'ESCALATION', event: 'OPENED', thread: 'TEAM', content: { ticketId: TICKET, text } }).split('\n')).toEqual([':arrow_heading_up: Derivación recibida por este equipo', '*Motivo*', '> Login fails', '*Resumen*', '> Since 4.1']);
      expect(new MrkdwnThreadComposer('en', undefined).reply({ kind: 'ESCALATION', event: 'REDIRECTED', thread: 'TEAM', content: { ticketId: TICKET, text } }).split('\n')[0]).toBe(':twisted_rightwards_arrows: Escalation redirected to this team');
      expect(es.reply({ kind: 'ESCALATION', event: 'INFORMATION_REQUESTED', thread: 'TEAM' })).toBe(':question: El equipo especialista pidió información a la mesa de ayuda');
    });

    // ADR-0070 §2 (clarified 2026-10-20): a redirection in the new team's thread also says why it was redirected.
    it('writes the reason of a redirection under the summary when the view carries it', () => {
      const text = { kind: 'REASON_AND_SUMMARY', reason: 'Login fails', summary: 'Since 4.1', redirectReason: 'Billing <owns> it' } as const;
      expect(es.reply({ kind: 'ESCALATION', event: 'REDIRECTED', thread: 'TEAM', content: { ticketId: TICKET, text } }).split('\n').slice(-2)).toEqual(['*Motivo de la redirección*', '> Billing &lt;owns&gt; it']);
    });

    it('writes the step alone when the view carries no text, as before', () => {
      expect(es.reply({ kind: 'ESCALATION', event: 'RESOLVED' })).toBe(':white_check_mark: Derivación resuelta: la mesa de ayuda tiene algo que contarle al cliente');
    });
  });

  // ADR-0070 §2: with the content on, the files of a mirrored message by name, each linking to the ticket in the panel (never to the file).
  describe('the files of a mirrored message (ADR-0070)', () => {
    const LINK = `https://desk.example.com/inbox/${TICKET}`;
    const message = (names: readonly string[]) => ({ kind: 'CUSTOMER_MESSAGE', authorName: 'Jane', body: 'Hola', attachments: names.length, files: { ticketId: TICKET, inTriage: false, names } }) as const;

    it('lists each name, escaped, linking to the ticket, instead of the count', () => {
      expect(es.reply(message(['captura.png', 'a<b>&c.pdf'])).split('\n')).toEqual([':speech_balloon: Jane escribió:', '> Hola', '_Adjuntos:_', `• <${LINK}|captura.png>`, `• <${LINK}|a&lt;b&gt;&amp;c.pdf>`]);
    });

    it('cuts a name at 100 characters and lists 10 names at most, then how many more, in English too', () => {
      const names = ['x'.repeat(150), ...Array.from({ length: 12 }, (_, index) => `f${index}.txt`)];
      const lines = new MrkdwnThreadComposer('en', undefined).reply(message(names)).split('\n');

      expect(lines[2]).toBe('_Attachments:_');
      expect(lines[3]).toBe(`• ${'x'.repeat(99)}…`);
      expect(lines.filter((line) => line.startsWith('• '))).toHaveLength(10);
      expect(lines.at(-1)).toBe('_and 3 more_');
    });
  });
});
