// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createLookup } from '../../../utils/directory';
import type { TicketListItem } from '@tasuke/sdk';
import TicketRow from '../TicketRow.vue';

// The dates of a row are written in the browser's time zone. The spec pins one, so it reads the same on a runner anywhere in the world.
const zone = process.env.TZ;
beforeAll(() => {
  process.env.TZ = 'UTC';
});
afterAll(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const lookup = createLookup({
  defaultNewStatusId: 's1',
  statuses: [{ id: 's1', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null }],
  topics: [{ id: 't1', name: 'Acceso', archived: false, productId: 'p', parentTopicId: null, depth: 1 }],
  teams: [],
  agents: [
    { id: 'a1', displayName: 'Ada Agent', active: true },
    { id: 'a2', displayName: 'Bruno Baja', active: false },
  ],
  companies: [{ id: 'c1', name: 'Acme', domains: [] }],
});
const item = (overrides: Partial<TicketListItem> = {}): TicketListItem => ({
  id: 'tk1',
  number: 'IBU-1042',
  productId: 'p',
  ownerTeamId: 'team',
  priority: 'URGENT',
  source: 'WEB',
  statusId: 's1',
  statusCategory: 'OPEN',
  topicId: 't1',
  assigneeId: 'a1',
  subject: 'No puedo entrar al panel',
  excerpt: 'Hola, desde ayer no puedo iniciar sesión y me sale un error',
  contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: 'c1' },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T11:48:00.000Z',
  messageCount: 3,
  discard: null,
  workflowVersion: 1,
  ...overrides,
});
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const row = (overrides: Partial<TicketListItem> = {}, props: Record<string, unknown> = {}) =>
  mount(TicketRow, { props: { item: item(overrides), lookup, now: NOW, selected: false, to: '/inbox/tk1', ...props }, global: { stubs: { NuxtLink } }, attachTo: document.createElement('tbody') });

describe('a row of the inbox', () => {
  it('wears the priority tape first: priority code and time since the last message', () => {
    const wrapper = row();
    expect(wrapper.get('[data-part="code"]').text()).toBe('URG');
    expect(wrapper.get('[data-part="wait"]').text()).toBe('12m');
  });

  // One "Cliente" cell: the company leads and the contact is muted under it. On the page of a company every row is of that company, so the contact leads alone.
  it('merges the company and the contact in one cell, the company first', () => {
    const wrapper = row({});
    expect(wrapper.find('[data-part="company"]').text()).toBe('Acme');
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer');
    expect(wrapper.findAll('td').filter((cell) => cell.find('[data-part="company"]').exists() && cell.find('[data-part="contact"]').exists())).toHaveLength(1);
    expect(wrapper.get('[data-part="contact"]').classes()).toContain('row__contact--muted');
    // One line: the company, then the contact after it (the contact is the one that gives way).
    const cell = wrapper.get('.row__client-line');
    expect(cell.element.children[0]?.getAttribute('data-part')).toBe('company');
    expect(cell.element.children[1]?.getAttribute('data-part')).toBe('contact');
  });

  it('leaves the company out when the page is already about it, and the contact leads', () => {
    const wrapper = row({}, { hideCompany: true });
    expect(wrapper.find('[data-part="company"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="contact"]').classes()).not.toContain('row__contact--muted');
  });

  it('shows the number as the link and the status in its own seal column', () => {
    const wrapper = row();
    expect(wrapper.get('[data-part="number"]').text()).toBe('IBU-1042');
    expect(wrapper.get('.row__seal [data-part="status"]').text()).toBe('En progreso');
    expect(wrapper.get('.row__seal .seal__kanji').text()).toBe('進');
    expect(wrapper.get('.row__seal [data-part="category"]').text()).toBe(', categoría Abierto'); // visually hidden: the row stays one line
  });

  // The status is read on every row without opening it: its word is text for a screen reader, the kanji is decoration.
  it('exposes the status text of the row, and keeps the kanji of the seal away from assistive technology', () => {
    const wrapper = row({ statusCategory: 'SOLVED' });
    expect(wrapper.get('.row__seal').text()).toContain('En progreso');
    expect(wrapper.get('.row__seal [data-part="seal"]').attributes('aria-hidden')).toBe('true');
    expect(wrapper.get('.row__seal .seal').attributes('title')).toBe('Resuelto');
    expect(wrapper.get('.row__seal .seal__kanji').text()).toBe('済');
  });

  it('shows the subject, and the start of the first message under it', () => {
    const wrapper = row();
    expect(wrapper.get('[data-part="subject"]').text()).toBe('No puedo entrar al panel');
    expect(wrapper.get('[data-part="excerpt"]').text()).toContain('desde ayer no puedo iniciar sesión');
  });

  it('shows the start of the first message in the place of a subject that is not there', () => {
    const wrapper = row({ subject: null });
    expect(wrapper.find('[data-part="subject"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="excerpt"]').text()).toContain('desde ayer no puedo iniciar sesión');
    expect(wrapper.get('[data-part="excerpt"]').classes()).toContain('row__excerpt--lead');
  });

  it('names the contact, the company and the assignee, by name and never by id', () => {
    const wrapper = row();
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer');
    expect(wrapper.get('[data-part="company"]').text()).toBe('Acme');
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Ada Agent');
    expect(wrapper.text()).not.toContain('a1');
  });

  it('says what is missing in words: no assignee, and nothing for a contact without company', () => {
    const wrapper = row({ contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: null }, assigneeId: null });
    expect(wrapper.find('[data-part="company"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="contact"]').classes()).not.toContain('row__contact--muted');
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Sin asignar');
  });

  // F58, F59: an id the directory cannot name is not "nobody": it reads as a dash, in every cell that names a record.
  it('shows a dash, not "Sin asignar", for an assignee the directory does not know', () => {
    const wrapper = row({ assigneeId: 'ghost' });
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('—');
    expect(wrapper.text()).not.toContain('ghost');
  });

  it('shows a dash for a company the directory does not know', () => {
    expect(row({ contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: 'ghost' } }).get('[data-part="company"]').text()).toBe('—');
  });

  it('marks an assignee who is no longer active, and shows a dash for a status the directory does not know', () => {
    const wrapper = row({ assigneeId: 'a2', statusId: 'unknown' });
    expect(wrapper.get('[data-part="assignee"]').text()).toBe('Bruno Baja (inactivo)');
    expect(wrapper.get('.row__seal [data-part="status"]').text()).toBe('—');
  });

  it('opens the ticket from the subject, and is named by number and subject for a screen reader', () => {
    const wrapper = row();
    const link = wrapper.get('a');
    expect(link.attributes('href')).toBe('/inbox/tk1');
    expect(link.text()).toContain('IBU-1042');
  });

  it('marks the selected row for assistive technology, not only by color', () => {
    expect(row({}, { selected: true }).get('tr').attributes('aria-selected')).toBe('true');
    expect(row().get('tr').attributes('aria-selected')).toBe('false');
  });

  it('shows the discard stamp with its restore deadline when the ticket is discarded', () => {
    const wrapper = row({ discard: { reason: 'SPAM', discardedAt: '2026-10-01T09:00:00.000Z' } });
    expect(wrapper.get('[data-part="stamp"]').text()).toBe('Descartado');
    expect(wrapper.find('.row__seal [data-part="stamp"]').exists()).toBe(true); // the stamp, word only, takes the place of the seal in the Estado column
    expect(wrapper.find('.row__seal .seal').exists()).toBe(false);
    expect(wrapper.get('.row__seal .sr-only').text()).toBe('En progreso'); // the status is still text for a screen reader
    expect(wrapper.find('.row__summary [data-part="stamp"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="reason"]').exists()).toBe(false);
    // The deadline is short and sits beside the stamp, not under the assignee; the whole sentence is its title.
    const deadline = wrapper.get('.row__seal [data-part="deadline"]');
    expect(deadline.text()).toBe('hasta 31 oct');
    expect(deadline.attributes('title')).toContain('Se puede restaurar hasta el');
    expect(wrapper.find('.row__assignee [data-part="deadline"]').exists()).toBe(false);
    expect(wrapper.get('.row__assignee [data-part="assignee"]').text()).toBe('Ada Agent');
  });

  it('shows no stamp for a ticket that is not discarded', () => {
    expect(row().find('[data-part="stamp"]').exists()).toBe(false);
  });

  // ADR-0058 §4: the most urgent clock in words, right after the number, so the ellipsis of the subject never hides it.
  it('shows the SLA badge of the most urgent clock right after the number, in words', () => {
    const due = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
    const wrapper = row({
      sla: {
        firstResponse: { state: 'RUNNING', standing: 'BREACHED', dueAt: due(-125), breachedAt: due(-125), metAt: null },
        resolution: { state: 'RUNNING', standing: 'ON_TIME', dueAt: due(600), breachedAt: null, metAt: null },
      },
    });
    const badge = wrapper.get('.row__summary [data-part="sla-badge"]');
    expect(badge.get('[data-part="sla-text"]').text()).toBe('Vencido hace 2 h 5 min');
    expect(badge.attributes('data-tone')).toBe('breached');
    const parts = [...wrapper.get('.row__summary').element.children].map((child) => child.getAttribute('data-part'));
    expect(parts.slice(0, 2)).toEqual(['number', 'sla-badge']);
  });

  it('shows no SLA badge without clocks, nor for targets met or stopped', () => {
    expect(row().find('[data-part="sla-badge"]').exists()).toBe(false);
    const met = { state: 'MET', standing: 'MET', dueAt: '2026-10-08T13:00:00.000Z', breachedAt: null, metAt: '2026-10-08T11:00:00.000Z' } as const;
    const stopped = { state: 'STOPPED', standing: 'STOPPED', dueAt: null, breachedAt: null, metAt: null } as const;
    expect(row({ sla: { firstResponse: met, resolution: stopped } }).find('[data-part="sla-badge"]').exists()).toBe(false);
  });
});

describe('a row of the inbox outside the inbox', () => {
  it('names a status the directory does not know by its category, when the screen asks for it', () => {
    const wrapper = row({ statusId: 'elsewhere', statusCategory: 'OPEN' }, { statusFallback: 'category' });
    expect(wrapper.get('.row__seal [data-part="status"]').text()).toBe('Abierto');
  });

  it('says its product when given one, and has no product cell otherwise', () => {
    expect(row({}, { productName: 'Producto Uno' }).get('[data-part="product"]').text()).toBe('Producto Uno');
    expect(row().find('[data-part="product"]').exists()).toBe(false);
  });

  it('has no client cell when the screen is about one customer', () => {
    const wrapper = row({}, { hideClient: true });
    expect(wrapper.find('.row__client').exists()).toBe(false);
    expect(wrapper.find('[data-part="contact"]').exists()).toBe(false);
  });
});

/** The rows of the inbox carry the context menu of their ticket (`menu`): its «⋯» button in the last cell, a right click and Shift+F10 on the row open the same menu. */
describe('the menu of a row of the inbox', () => {
  const mounted: Array<ReturnType<typeof mount>> = [];
  afterEach(() => {
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
    document.body.innerHTML = '';
  });
  /** A row in a table of the page, so the focus can move. */
  const inTable = (props: Record<string, unknown> = {}) => {
    const table = document.createElement('table');
    const body = document.createElement('tbody');
    table.append(body);
    document.body.append(table);
    const wrapper = mount(TicketRow, { props: { item: item(), lookup, now: NOW, selected: false, to: '/inbox/tk1', menu: true, ...props }, global: { stubs: { NuxtLink } }, attachTo: body });
    mounted.push(wrapper);
    return wrapper;
  };
  const items = (wrapper: ReturnType<typeof inTable>) => wrapper.findAll('[role="menuitem"]');

  it('has its «⋯» button in a last cell of its own, named for the ticket', () => {
    const wrapper = inTable();
    const cells = wrapper.findAll('td');
    expect(cells.at(-1)?.classes()).toContain('row__menu');
    expect(cells.at(-1)?.get('[data-part="ticket-menu"]').attributes('aria-label')).toBe('Más acciones de IBU-1042');
  });

  it('opens the menu instead of the browser\'s on a right click on the row', async () => {
    const wrapper = inTable();
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 20 });
    wrapper.get('[data-part="subject"]').element.dispatchEvent(event);
    await flushPromises();
    expect(event.defaultPrevented).toBe(true);
    expect(items(wrapper).length).toBeGreaterThan(0);
  });

  it('opens it with Shift+F10 on the focused row, with the focus in the menu, and gives it back to the row on Escape', async () => {
    const wrapper = inTable();
    const link = wrapper.get('[data-part="number"]');
    (link.element as HTMLElement).focus();
    await link.trigger('keydown', { key: 'F10', shiftKey: true });
    await flushPromises();
    expect(document.activeElement).toBe(items(wrapper)[0]?.element);
    await items(wrapper)[0]?.trigger('keydown', { key: 'Escape' });
    await flushPromises();
    expect(items(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(link.element);
  });

  it('leaves the browser\'s menu and the cells alone outside the inbox, where a row has no menu', () => {
    const wrapper = inTable({ menu: false });
    expect(wrapper.find('.row__menu').exists()).toBe(false);
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    wrapper.get('[data-part="subject"]').element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

