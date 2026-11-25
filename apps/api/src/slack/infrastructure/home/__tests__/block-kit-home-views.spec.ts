import { describe, expect, it } from 'vitest';
import type { HomeContent, HomeEscalationRow, HomeSection, HomeTicketRow, SlackHomeView } from '../../../application/ports/slack-home.js';
import { SlackHomeAction } from '../../inbound/slack-actions.js';
import { BlockKitHomeViews } from '../block-kit-home-views.js';

const PANEL = 'https://desk.example';
const PRODUCT = '00000000-0000-7000-8000-00000000p001';
const OTHER_PRODUCT = '00000000-0000-7000-8000-00000000p002';
const AT = new Date('2026-10-20T14:05:00.000Z');
const UNIX = AT.getTime() / 1000;

const ticket = (n: number, overrides: Partial<HomeTicketRow['ticket']> = {}): HomeTicketRow['ticket'] => ({
  ticketId: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`,
  number: `IBU-${1000 + n}`,
  productName: 'iBuilder',
  subject: `No puedo entrar ${n}`,
  contactName: 'Ana Pérez',
  companyName: 'Acme',
  ...overrides,
});
const ticketRow = (n: number, overrides: Partial<HomeTicketRow> = {}): HomeTicketRow => ({ ticket: ticket(n), productId: PRODUCT, sla: null, linkable: false, ...overrides });
const escalationRow = (n: number, overrides: Partial<HomeEscalationRow> = {}): HomeEscalationRow => ({
  escalationId: `00000000-0000-7000-8000-e${String(n).padStart(11, '0')}`,
  productId: PRODUCT,
  ticket: ticket(n),
  state: 'PENDING',
  teamName: 'Tecnología',
  level: 2,
  sla: null,
  linkedTickets: 1,
  yours: false,
  takeable: false,
  ...overrides,
});
const rows = <R>(items: readonly R[], more = false): HomeSection<R> => ({ kind: 'ROWS', rows: items, more });
const HIDDEN = { kind: 'HIDDEN' } as const;
const content = (overrides: Partial<HomeContent> = {}): HomeContent => ({
  at: AT,
  slaAtRisk: HIDDEN,
  myTickets: HIDDEN,
  pendingCommunication: HIDDEN,
  pendingUnassigned: null,
  myEscalations: HIDDEN,
  teamEscalations: HIDDEN,
  teamIds: [],
  teamProductId: null,
  productTickets: [],
  ...overrides,
});

/** Everything the view says, as one text: what a test looks for, whatever block it is in. */
const textOf = (view: SlackHomeView): string => JSON.stringify(view.blocks);
const buttonsOf = (view: SlackHomeView): unknown[] =>
  view.blocks.flatMap((block) => [...((block['elements'] as unknown[] | undefined) ?? []), ...(block['accessory'] === undefined ? [] : [block['accessory']])]).filter((element) => (element as { type?: string }).type === 'button');

/** ADR-0074 §1, §2, §4 and §6: the Home tab as Block Kit, from sections already read as the agent. */
describe('BlockKitHomeViews', () => {
  const views = new BlockKitHomeViews('es', PANEL);

  it('starts with when it was read, in each viewer\'s own time zone, and a Refresh button', () => {
    const view = views.home(content({ myTickets: rows([ticketRow(1)]) }));

    expect(view.type).toBe('home');
    expect(view.blocks[0]).toEqual({ type: 'context', elements: [{ type: 'mrkdwn', text: `Actualizado a las <!date^${UNIX}^{time}|14:05 UTC>` }] });
    expect(buttonsOf(view)).toEqual([{ type: 'button', action_id: SlackHomeAction.REFRESH, text: { type: 'plain_text', text: 'Actualizar' }, value: '{}' }]);
  });

  it('lists my tickets with their number, product, subject, contact, SLA badge and a link to the panel', () => {
    const view = views.home(content({ myTickets: rows([ticketRow(1, { sla: { tone: 'BREACHED', dueAt: new Date('2026-10-20T12:00:00.000Z') } }), ticketRow(2, { sla: { tone: 'AT_RISK', dueAt: new Date('2026-10-20T15:00:00.000Z') } })]) }));
    const text = textOf(view);

    expect(text).toContain('Mis tickets');
    expect(text).toContain('*IBU-1001* · iBuilder · No puedo entrar 1');
    expect(text).toContain('Ana Pérez (Acme)');
    expect(text).toContain(':red_circle: Vencido');
    expect(text).toContain(`:large_orange_circle: En riesgo · vence <!date^${new Date('2026-10-20T15:00:00.000Z').getTime() / 1000}^{date_short_pretty} {time}|2026-10-20 15:00 UTC>`);
    expect(text).toContain(`<${PANEL}/inbox/${ticket(1).ticketId}?product=${PRODUCT}|Abrir en el panel>`);
  });

  it('lists my escalations and my teams\' with state, team, level, badge, linked tickets and the «Yours» mark', () => {
    const view = views.home(
      content({
        myEscalations: rows([escalationRow(1, { state: 'AWAITING_INFORMATION', linkedTickets: 3 })]),
        teamEscalations: rows([escalationRow(2, { state: 'IN_PROGRESS', yours: true, sla: { tone: 'ON_TIME', dueAt: AT } }), escalationRow(3)]),
        teamIds: ['t1'],
        teamProductId: PRODUCT,
      }),
    );
    const text = textOf(view);

    expect(text).toContain('Mis derivaciones');
    expect(text).toContain('Derivaciones de mi equipo');
    expect(text).toContain('Tecnología · nivel 2 · Esperando información · +2 tickets');
    expect(text).toContain(`<${PANEL}/inbox/${ticket(1).ticketId}?product=${PRODUCT}#escalations|Abrir en el panel>`);
    expect(text).toContain('Tecnología · nivel 2 · En curso · :large_green_circle: Vence');
    expect(text).toContain('*Tuya*');
    expect(text).toContain(`<${PANEL}/escalations/${escalationRow(2).escalationId}?product=${PRODUCT}|Abrir en el panel>`);
    expect(text.match(/\*Tuya\*/g)).toHaveLength(1);
  });

  it('shows five rows a section and then links to the whole list in the panel, with its filters', () => {
    const view = views.home(
      content({
        myTickets: rows([1, 2, 3, 4, 5, 6].map((n) => ticketRow(n)), true),
        myEscalations: rows([escalationRow(1)], true),
        teamEscalations: rows([escalationRow(2)], true),
        teamIds: ['00000000-0000-7000-8000-0000000000t1'],
        teamProductId: PRODUCT,
      }),
    );
    const text = textOf(view);

    expect(text).toContain('IBU-1005');
    expect(text).not.toContain('IBU-1006');
    expect(text).toContain(`<${PANEL}/assigned?sort=triage&status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD|Hay más: ver todo en el panel>`);
    expect(text).toContain(`<${PANEL}/my-escalations?scope=assigned|Hay más: ver todo en el panel>`);
    expect(text).toContain(`<${PANEL}/escalations?teamId=00000000-0000-7000-8000-0000000000t1&product=${PRODUCT}|Hay más: ver todo en el panel>`);
  });

  it('links the queue page without a team when the agent is in several, naming their product only when they share one', () => {
    const one = textOf(views.home(content({ teamEscalations: rows([escalationRow(2)], true), teamIds: ['t1', 't2'], teamProductId: PRODUCT })));
    expect(one).toContain(`<${PANEL}/escalations?product=${PRODUCT}|Hay más: ver todo en el panel>`);

    const several = textOf(views.home(content({ teamEscalations: rows([escalationRow(2)], true), teamIds: ['t1', 't2'], teamProductId: null })));
    expect(several).toContain(`<${PANEL}/escalations|Hay más: ver todo en el panel>`);
  });

  it('names the product of each row in its link, so the panel opens it in that product (ADR-0074 §2)', () => {
    const text = textOf(
      views.home(
        content({
          myTickets: rows([ticketRow(1, { productId: OTHER_PRODUCT })]),
          myEscalations: rows([escalationRow(2, { productId: OTHER_PRODUCT })]),
          teamEscalations: rows([escalationRow(3, { productId: OTHER_PRODUCT })]),
          teamIds: ['t1'],
          teamProductId: OTHER_PRODUCT,
        }),
      ),
    );

    expect(text).toContain(`<${PANEL}/inbox/${ticket(1).ticketId}?product=${OTHER_PRODUCT}|Abrir en el panel>`);
    expect(text).toContain(`<${PANEL}/inbox/${ticket(2).ticketId}?product=${OTHER_PRODUCT}#escalations|Abrir en el panel>`);
    expect(text).toContain(`<${PANEL}/escalations/${escalationRow(3).escalationId}?product=${OTHER_PRODUCT}|Abrir en el panel>`);
    expect(text).not.toContain(PRODUCT);
  });

  it('keeps the sections that span every product of the agent linked without a product', () => {
    const text = textOf(
      views.home(
        content({
          slaAtRisk: rows([ticketRow(1)], true),
          myTickets: rows([ticketRow(2)], true),
          myEscalations: rows([escalationRow(3)], true),
        }),
      ),
    );

    expect(text).toContain(`<${PANEL}/assigned?sort=triage&status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD|Hay más: ver todo en el panel>`);
    expect(text).toContain(`<${PANEL}/my-escalations?scope=assigned|Hay más: ver todo en el panel>`);
    expect(text).not.toMatch(/(assigned|my-escalations)\?[^|]*product=/);
  });

  it('always ends with a link to the panel', () => {
    const view = views.home(content({ myTickets: rows([ticketRow(1)]) }));

    expect(view.blocks.at(-1)).toEqual({ type: 'context', elements: [{ type: 'mrkdwn', text: `<${PANEL}/|Abrir Tasuke Desk>` }] });
  });

  it('hides an empty or unreadable section, and says when a section failed while the rest still shows', () => {
    const view = views.home(content({ myTickets: rows([ticketRow(1)]), myEscalations: { kind: 'FAILED' }, teamEscalations: rows([]) }));
    const text = textOf(view);

    expect(text).toContain('Mis tickets');
    expect(text).toContain('Mis derivaciones');
    expect(text).toContain('No se pudo cargar esta sección');
    expect(text).not.toContain('Derivaciones de mi equipo');
  });

  it('says there is no pending work when every section is empty, with the link to the panel', () => {
    const view = views.home(content({ myTickets: rows([]), myEscalations: HIDDEN, teamEscalations: rows([]) }));
    const text = textOf(view);

    expect(text).toContain('No tienes trabajo pendiente en Tasuke Desk');
    expect(text).not.toContain('Mis tickets');
    expect(view.blocks.at(-1)).toEqual({ type: 'context', elements: [{ type: 'mrkdwn', text: `<${PANEL}/|Abrir Tasuke Desk>` }] });
  });

  it('carries no link without the panel\'s address, and says the panel is not configured', () => {
    const view = new BlockKitHomeViews('es', undefined).home(content({ myTickets: rows([ticketRow(1)], true), teamEscalations: rows([escalationRow(2)]) }));
    const text = textOf(view);

    expect(text).not.toContain('http');
    expect(text).toContain('Hay más: ver todo en el panel');
    expect(text).toContain('*IBU-1001*');
    expect(view.blocks.at(-1)).toEqual({ type: 'context', elements: [{ type: 'mrkdwn', text: 'El panel de Tasuke Desk no está configurado en esta instalación.' }] });
  });

  // Golden rule 7 and ADR-0070 §3: what people wrote is made inert, so a name cannot forge a link or mention a channel.
  it('escapes and cuts what people wrote', () => {
    const view = views.home(content({ myTickets: rows([ticketRow(1, { ticket: ticket(1, { subject: `<!channel> ${'x'.repeat(300)}`, contactName: '<https://evil.example|Ana>', companyName: null }) })]) }));
    const text = textOf(view);

    expect(text).not.toContain('<!channel>');
    expect(text).toContain('&lt;!channel&gt;');
    expect(text).not.toContain('<https://evil.example');
    expect(text).not.toContain('x'.repeat(120));
    expect(text).toContain('…');
  });

  it('shows the fixed view to a Slack user without an agent: no data and no buttons, only the way to sign in', () => {
    const view = views.unmapped();
    const text = textOf(view);

    expect(view.type).toBe('home');
    expect(text).toContain('Tu usuario de Slack no corresponde a un agente activo de Tasuke Desk');
    expect(text).toContain(`<${PANEL}/login|Iniciar sesión en Tasuke Desk>`);
    expect(buttonsOf(view)).toEqual([]);
    expect(new BlockKitHomeViews('es', undefined).unmapped().blocks.length).toBeGreaterThan(0);
    expect(textOf(new BlockKitHomeViews('es', undefined).unmapped())).not.toContain('http');
  });

  // ADR-0121 §7: a viewer («Lector») sees the open tickets of the product it reads, after the escalations, without a button: it only reads.
  it('lists the open tickets of each product a viewer reads, named by the product, linking the product inbox with the same filters', () => {
    const view = views.home(
      content({
        productTickets: [
          { productId: PRODUCT, productName: 'iBuilder', section: rows([1, 2, 3, 4, 5, 6].map((n) => ticketRow(n)), true) },
          { productId: OTHER_PRODUCT, productName: null, section: { kind: 'FAILED' } },
        ],
      }),
    );
    const text = textOf(view);

    expect(text).toContain('Tickets de iBuilder');
    expect(text).toContain('IBU-1005');
    expect(text).not.toContain('IBU-1006');
    expect(text).toContain(`<${PANEL}/inbox?sort=triage&status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&product=${PRODUCT}|Hay más: ver todo en el panel>`);
    expect(text).toContain('Tickets del producto');
    expect(text).toContain('No se pudo cargar esta sección.');
    expect(buttonsOf(view)).toHaveLength(1); // Refresh only
    expect(text).not.toContain('No tienes trabajo pendiente');
  });

  it('puts a viewer\'s product tickets after the escalations, and names them in English too', () => {
    const view = views.home(content({ teamEscalations: rows([escalationRow(2)]), productTickets: [{ productId: PRODUCT, productName: 'iBuilder', section: rows([ticketRow(1)]) }] }));
    const text = textOf(view);

    expect(text.indexOf('Tickets de iBuilder')).toBeGreaterThan(text.indexOf('Derivaciones de mi equipo'));
    expect(textOf(new BlockKitHomeViews('en', PANEL).home(content({ productTickets: [{ productId: PRODUCT, productName: 'iBuilder', section: rows([ticketRow(1)]) }] })))).toContain('iBuilder tickets');
  });

  it('writes in the installation\'s language', () => {
    const english = new BlockKitHomeViews('en', PANEL);
    const text = textOf(english.home(content({ myTickets: rows([ticketRow(1)]), teamEscalations: rows([escalationRow(2, { yours: true, state: 'IN_PROGRESS' })]) })));

    expect(text).toContain('Updated at');
    expect(text).toContain('My tickets');
    expect(text).toContain("My teams' escalations");
    expect(text).toContain('*Yours*');
    expect(text).toContain('Open in the panel');
    expect(textOf(english.unmapped())).toContain('Your Slack user is not an active agent of Tasuke Desk');
  });

  // ADR-0074 §3: «Take escalation» on a PENDING row of section 5 the agent may probably take (a hint: TakeEscalation decides), as the row's own accessory.
  it('offers «Take escalation» on the takeable rows of my teams\' escalations only, naming the escalation alone', () => {
    const takeable = escalationRow(1, { takeable: true });
    const view = views.home(
      content({
        myEscalations: rows([escalationRow(2, { takeable: true })]),
        teamEscalations: rows([takeable, escalationRow(3, { state: 'IN_PROGRESS' })]),
      }),
    );

    const takes = buttonsOf(view).filter((button) => (button as { action_id: string }).action_id === SlackHomeAction.TAKE_ESCALATION);
    expect(takes).toEqual([{ type: 'button', action_id: SlackHomeAction.TAKE_ESCALATION, text: { type: 'plain_text', text: 'Tomar derivación' }, value: JSON.stringify({ escalationId: takeable.escalationId }) }]);
    const row = view.blocks.find((block) => block['accessory'] !== undefined);
    expect(row?.['type']).toBe('section');
    expect(String((row?.['text'] as { text: string }).text)).toContain(takeable.ticket?.number ?? '');
  });

  // ADR-0074 §3: «Link to an escalation» on «My tickets» rows of the help desk that owns them; «Unlink» on «My escalations» rows with other linked tickets.
  it('offers «Link to an escalation» on my linkable tickets and «Unlink» on my escalations with other tickets, naming ids only', () => {
    const linkable = ticketRow(1, { linkable: true });
    const several = escalationRow(4, { linkedTickets: 3 });
    const view = views.home(
      content({
        slaAtRisk: rows([ticketRow(7, { linkable: true })]),
        myTickets: rows([linkable, ticketRow(2)]),
        pendingCommunication: rows([ticketRow(8, { linkable: true })]),
        myEscalations: rows([several, escalationRow(5)]),
        teamEscalations: rows([escalationRow(6, { linkedTickets: 2 })]),
      }),
    );
    const of = (action: string) => buttonsOf(view).filter((button) => (button as { action_id: string }).action_id === action);

    expect(of(SlackHomeAction.LINK_TICKET)).toEqual([{ type: 'button', action_id: SlackHomeAction.LINK_TICKET, text: { type: 'plain_text', text: 'Vincular a derivación' }, value: JSON.stringify({ ticketId: linkable.ticket.ticketId }) }]);
    expect(of(SlackHomeAction.UNLINK_TICKET)).toEqual([{ type: 'button', action_id: SlackHomeAction.UNLINK_TICKET, text: { type: 'plain_text', text: 'Desvincular' }, value: JSON.stringify({ escalationId: several.escalationId }) }]);
  });

  it('says first what came of the agent\'s last action, when there is a notice', () => {
    const view = views.home(content({ myTickets: rows([ticketRow(1)]) }), 'Tomaste la derivación.');

    expect(view.blocks[0]).toEqual({ type: 'section', text: { type: 'mrkdwn', text: ':information_source: Tomaste la derivación.' } });
    expect(view.blocks[1]).toMatchObject({ type: 'context' });
    expect(textOf(views.home(content({ myTickets: rows([ticketRow(1)]) })))).not.toContain(':information_source:');
  });

  it('stays well under Slack\'s 100 blocks with every section full', () => {
    const five = [1, 2, 3, 4, 5];
    const view = views.home(
      content({
        slaAtRisk: rows(five.map((n) => ticketRow(n + 20)), true),
        myTickets: rows(five.map((n) => ticketRow(n, { linkable: true })), true),
        pendingCommunication: rows(five.map((n) => ticketRow(n + 30)), true),
        pendingUnassigned: { count: 12, capped: false, teamIds: ['t9'], productId: PRODUCT },
        myEscalations: rows(five.map((n) => escalationRow(n, { linkedTickets: 4 })), true),
        teamEscalations: rows(five.map((n) => escalationRow(n + 10, { takeable: true })), true),
        teamIds: ['t1'],
      }),
      'Tomaste la derivación.',
    );

    expect(view.blocks.length).toBeLessThan(70);
  });

  it('stays under Slack\'s 100 blocks with every section full and three products a viewer reads', () => {
    const five = [1, 2, 3, 4, 5];
    const full = rows(five.map((n) => ticketRow(n)), true);
    const view = views.home(
      content({
        slaAtRisk: full,
        myTickets: full,
        pendingCommunication: full,
        pendingUnassigned: { count: 12, capped: false, teamIds: ['t9'], productId: PRODUCT },
        myEscalations: rows(five.map((n) => escalationRow(n, { linkedTickets: 4 })), true),
        teamEscalations: rows(five.map((n) => escalationRow(n + 10, { takeable: true })), true),
        teamIds: ['t1'],
        productTickets: [1, 2, 3].map((n) => ({ productId: `p${n}`, productName: `Product ${n}`, section: full })),
      }),
      'Tomaste la derivación.',
    );

    expect(view.blocks.length).toBeLessThan(100);
  });

  // ADR-0074 §1, §2 (rollout slice 2): sections 1 and 3, in the order 1, 2, 3, 4, 5.
  it('puts the SLA at risk or breached first and pending communication after my tickets, before the escalations', () => {
    const view = views.home(
      content({
        slaAtRisk: rows([ticketRow(1, { sla: { tone: 'BREACHED', dueAt: AT } })], true),
        myTickets: rows([ticketRow(2)]),
        pendingCommunication: rows([ticketRow(3)], true),
        myEscalations: rows([escalationRow(4)]),
        teamEscalations: rows([escalationRow(5)]),
        teamIds: ['t1'],
      }),
    );
    const text = textOf(view);
    const order = ['SLA en riesgo o vencido', 'Mis tickets', 'Pendientes de comunicar', 'Mis derivaciones', 'Derivaciones de mi equipo'].map((title) => text.indexOf(title));

    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // The panel has no address for these filters yet: «see all» opens the closest view, my open tickets.
    expect(text.match(new RegExp(`<${PANEL}/assigned\\?sort=triage&status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD\\|Hay más: ver todo en el panel>`, 'g'))).toHaveLength(2);
  });

  it('says below section 3 how many tickets of my help desk wait for an assignee, linking to the queue nobody has taken, only when there are some', () => {
    const one = textOf(views.home(content({ pendingCommunication: rows([ticketRow(3)]), pendingUnassigned: { count: 1, capped: false, teamIds: ['00000000-0000-7000-8000-0000000000b1'], productId: PRODUCT } })));
    expect(one).toContain(`<${PANEL}/unassigned?team=00000000-0000-7000-8000-0000000000b1&product=${PRODUCT}|1 ticket de tu mesa de ayuda está pendiente de comunicar sin asignado>`);

    const many = textOf(views.home(content({ pendingCommunication: rows([]), pendingUnassigned: { count: 1000, capped: true, teamIds: ['t1', 't2'], productId: null } })));
    expect(many).toContain('Pendientes de comunicar'); // the line alone still shows the section
    expect(many).toContain(`<${PANEL}/unassigned|1000+ tickets de tu mesa de ayuda están pendientes de comunicar sin asignado>`);

    const none = textOf(views.home(content({ pendingCommunication: rows([ticketRow(3)]), pendingUnassigned: { count: 0, capped: false, teamIds: ['t1'], productId: PRODUCT } })));
    expect(none).not.toContain('sin asignado');

    const english = textOf(new BlockKitHomeViews('en', PANEL).home(content({ slaAtRisk: rows([ticketRow(1)]), pendingCommunication: rows([]), pendingUnassigned: { count: 2, capped: false, teamIds: ['t1'], productId: PRODUCT } })));
    expect(english).toContain('SLA at risk or breached');
    expect(english).toContain('Pending communication');
    expect(english).toContain('2 tickets of your help desk are pending communication without an assignee');
  });
});
