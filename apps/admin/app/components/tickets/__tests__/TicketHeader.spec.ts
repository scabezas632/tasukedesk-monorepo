// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { defineComponent, h, nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDisplayTimeZone } from '../../../utils/format';
import { slaBadge } from '../../../utils/sla-badge';
import TicketHeader from '../TicketHeader.vue';
import { NOW, erasedTicket, lookup, ticket } from './fixtures';

// The real badge, except where a test needs one the contract does not give today (a paused clock with a due moment).
vi.mock('../../../utils/sla-badge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../utils/sla-badge')>();
  return { ...actual, slaBadge: vi.fn(actual.slaBadge) };
});

const NuxtLink = defineComponent({
  props: { to: { type: [String, Object], required: true } },
  setup(props, { slots }) {
    const href = (): string => {
      const to = props.to as string | { path: string; query?: Record<string, string> };
      return typeof to === 'string' ? to : `${to.path}?${new URLSearchParams(to.query).toString()}`;
    };
    return () => h('a', { href: href() }, slots.default?.());
  },
});
const header = (overrides: Record<string, unknown> = {}, props: Record<string, unknown> = {}) =>
  mount(TicketHeader, { props: { ticket: ticket(overrides as never), lookup, now: NOW, canEdit: true, saving: false, ...props }, global: { stubs: { NuxtLink } } });

// ADR-0057: the name of the customer opens their page in the contacts directory, by id; the link names who it opens and carries nothing personal in its address.
describe('the customer of the ticket', () => {
  it('links the name to the page of the contact, by id, and says whom it opens', () => {
    const wrapper = header();
    const link = wrapper.get('[data-part="contact"] a[data-part="contact-link"]');
    expect(link.text()).toBe('Jane Customer');
    expect(link.attributes('href')).toBe('/contacts/ct1');
    expect(link.attributes('aria-label')).toBe(es.tickets.detail.openContactOf.replace('{name}', 'Jane Customer'));
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer · Acme');
  });

  it('links the company after the name to the page of the company, by id, and says which company it opens', () => {
    const wrapper = header();
    const link = wrapper.get('[data-part="contact"] a[data-part="company-link"]');
    expect(link.text()).toBe('Acme');
    expect(link.attributes('href')).toBe('/companies/c1');
    expect(link.attributes('aria-label')).toBe(es.tickets.detail.openCompanyOf.replace('{name}', 'Acme'));
  });

  it('links no company when the ticket has none, or one the directory cannot name, and keeps the way to link one', () => {
    const none = header({ contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: null } }, { canLinkCompany: true });
    expect(none.find('[data-part="company-link"]').exists()).toBe(false);
    expect(none.find('[data-part="link-company"]').exists()).toBe(true);
    const unknown = header({ contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: 'gone' } });
    expect(unknown.find('[data-part="company-link"]').exists()).toBe(false);
    expect(unknown.get('[data-part="contact"]').text()).toBe('Jane Customer · —');
  });

  it('puts nothing but the id of the contact in the address of the link', () => {
    const link = header().get('[data-part="contact-link"]');
    expect(link.attributes('href')).not.toMatch(/@|Jane/);
  });
});

// ADR-0191 §4: every erased ticket has the same contact, so a link by its id would lead to the tickets of others.
describe('a ticket whose personal data was erased', () => {
  it('says so in the place of the subject and of the customer, and links to nobody', () => {
    const wrapper = header({ ...erasedTicket() }, { canEdit: false });
    expect(wrapper.get('h2').text()).toBe('Datos eliminados');
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Persona eliminada');
    expect(wrapper.find('[data-part="customer-subject"]').exists()).toBe(false);
    expect(wrapper.findAll('a')).toHaveLength(0);
  });
});

// ADR-0147: an internal request keeps the agent who opened it as its contact; the header names the customer it is about, and the agent on a row of their own.
describe('the customer an internal request is about', () => {
  const request = { source: 'INTERNAL', contact: { contactId: 'ct-ada', displayName: 'Ada Agent', companyId: null } };

  it('names the original customer and their company as the contact, and who opened the request apart', () => {
    const wrapper = header({ ...request, originCustomer: { displayName: 'Jane Customer', companyId: 'c1', contactId: 'ct1' } });
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer · Acme');
    expect(wrapper.get('[data-part="contact-link"]').attributes('href')).toBe('/contacts/ct1');
    expect(wrapper.get('[data-part="company-link"]').attributes('href')).toBe('/companies/c1');
    expect(wrapper.find('[data-part="customer-history"]').exists()).toBe(false); // the inbox of this product, where that customer has no tickets
    expect(wrapper.get('[data-part="requested-by"]').text()).toBe('Solicitada porAda Agent');
  });

  it('does not link their page when the agent may not open it', () => {
    const wrapper = header({ ...request, originCustomer: { displayName: 'Jane Customer', companyId: 'c1', contactId: null } });
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer · Acme');
    expect(wrapper.find('[data-part="contact-link"]').exists()).toBe(false);
  });

  it('keeps the stored contact when the original customer is not known, and says nothing of who requested any other ticket', () => {
    const unknown = header(request);
    expect(unknown.get('[data-part="contact"]').text()).toBe('Ada Agent');
    expect(unknown.find('[data-part="requested-by"]').exists()).toBe(false);
    expect(unknown.find('[data-part="customer-history"]').exists()).toBe(true);
    expect(header().find('[data-part="requested-by"]').exists()).toBe(false);
  });
});

describe('linking the customer to a company from the header', () => {
  it('offers it by the contact when the agent may, naming the customer for a screen reader, and asks the page to open it', async () => {
    const wrapper = header({}, { canLinkCompany: true });
    const button = wrapper.get('[data-part="link-company"]');
    expect(button.text()).toBe(es.tickets.detail.changeCompany);
    expect(button.attributes('aria-label')).toBe('Cambiar la empresa de Jane Customer');
    await button.trigger('click');
    expect(wrapper.emitted('link-company')).toHaveLength(1);
  });

  it('says "link" instead of "change" when the customer has no company', () => {
    const wrapper = header({ contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: null } }, { canLinkCompany: true });
    expect(wrapper.get('[data-part="link-company"]').text()).toBe(es.tickets.detail.linkCompany);
  });

  it('is not offered to who may not', () => {
    expect(header({}, { canLinkCompany: false }).find('[data-part="link-company"]').exists()).toBe(false);
    expect(header().find('[data-part="link-company"]').exists()).toBe(false);
  });
});

describe('the other tickets of the customer (ADR-0032, updated)', () => {
  it('links to the inbox filtered by the customer, by id: the address of the page never carries a name or an e-mail', () => {
    const link = header().get('[data-part="customer-history"]');
    expect(link.text()).toBe(es.tickets.detail.customerHistory);
    expect(link.attributes('href')).toBe('/inbox?customer=ct1');
  });

  it('is offered to whoever reads the ticket, not only to who may edit it or link a company', () => {
    expect(header({}, { canEdit: false, canLinkCompany: false }).find('[data-part="customer-history"]').exists()).toBe(true);
  });
});

describe('the header of a ticket', () => {
  it('carries the priority tape beside the number', () => {
    const wrapper = header();
    expect(wrapper.get('[data-part="code"]').text()).toBe('ALTA');
    expect(wrapper.get('[data-part="wait"]').text()).toBe('1h');
  });

  it('shows the number, the subject and who it is about, by name', () => {
    const wrapper = header();
    expect(wrapper.get('[data-part="number"]').text()).toBe('IBU-1042');
    expect(wrapper.get('h2').text()).toBe('No puedo entrar al panel');
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer · Acme');
    expect(wrapper.get('[data-part="status"]').text()).toBe('Nuevo');
  });

  // Where the ticket came from: an icon and its word beside the number, next to the Zendesk number of an imported ticket.
  it('shows the source of the ticket in words, beside the Zendesk number of an imported one', () => {
    expect(header({ source: 'WEB' }).get('[data-part="source"]').text()).toBe('Widget');
    expect(header({ source: 'INTERNAL' }).get('[data-part="source"]').text()).toBe('Solicitud interna'); // ADR-0110 §2
    const imported = header({ source: 'EMAIL', importedFrom: 'ZENDESK', externalNumber: '12345' });
    expect(imported.get('[data-part="source"]').text()).toBe('Correo');
    expect(imported.get('[data-part="source"] svg').attributes('aria-hidden')).toBe('true');
    expect(imported.get('[data-part="imported"]').text()).toBe('Zendesk #12345');
  });

  // When the ticket was created, in the agent's zone, right after where it came from: the identity of the ticket in one line.
  describe('the moment the ticket was created', () => {
    afterEach(() => setDisplayTimeZone(null));

    it('says the date and minute after the source, in the agent’s time zone', () => {
      setDisplayTimeZone('Europe/Madrid');
      const wrapper = header({ createdAt: '2026-10-08T08:00:00.000Z' });
      const created = wrapper.get('.head__line [data-part="created"]');
      expect(created.text()).toBe('Creado el 8 oct 2026, 10:00');
      expect(wrapper.get('[data-part="source"]').element.nextElementSibling).toBe(created.element);
    });

    it('carries the exact instant for the browser and assistive technology', () => {
      const created = header({ createdAt: '2026-10-08T08:00:00.000Z' }).get('[data-part="created"]');
      expect(created.element.tagName).toBe('TIME');
      expect(created.attributes('datetime')).toBe('2026-10-08T08:00:00.000Z');
    });
  });

  // ADR-0078 §5: an imported ticket shows the number it had in Zendesk beside its own; any other ticket shows nothing of it.
  it('shows the Zendesk number of an imported ticket beside its own number', () => {
    expect(header({ source: 'EMAIL', importedFrom: 'ZENDESK', externalNumber: '12345' }).get('[data-part="imported"]').text()).toBe('Zendesk #12345');
    expect(header().find('[data-part="imported"]').exists()).toBe(false);
  });

  // T7: the facts of the ticket (topic, team, priority, assignee, status) are the page's own block, given to the header to hold: the header keeps no copy of them.
  it('lays out the contact row, the history link, then the facts it is given, and no facts of its own', () => {
    const wrapper = mount(TicketHeader, {
      props: { ticket: ticket(), lookup, now: NOW, canEdit: true, saving: false, canLinkCompany: true },
      slots: { default: '<div data-part="facts">facts</div>' },
      global: { stubs: { NuxtLink } },
    });
    const contactRow = wrapper.get('.head__contact');
    expect(contactRow.find('[data-part="contact"]').exists()).toBe(true);
    expect(contactRow.find('[data-part="link-company"]').exists()).toBe(true);
    expect(contactRow.find('[data-part="customer-history"]').exists()).toBe(false);
    expect(wrapper.find('.head__wide [data-part="customer-history"]').exists()).toBe(true);
    // under both columns, so they start at the edge of the header and not beside the seal
    expect(wrapper.get('header.head > .head__facts [data-part="facts"]').text()).toBe('facts');
    expect(wrapper.find('.head__main [data-part="facts"]').exists()).toBe(false);
    for (const part of ['topic', 'team', 'assignee', 'priority', 'change-topic']) expect(wrapper.find(`[data-part="${part}"]`).exists()).toBe(false);
  });

  it('keeps no row for facts it is not given', () => {
    expect(header().find('.head__facts').exists()).toBe(false);
  });

  it('stamps the big hanko of the current status, named by its word and titled by its category', () => {
    const wrapper = header({ statusId: 's-prog', statusCategory: 'OPEN' });
    expect(wrapper.get('.head__seal.seal--large .seal__kanji').text()).toBe('進');
    expect(wrapper.get('.head__seal [data-part="status"]').text()).toBe('En progreso');
    expect(wrapper.get('.head__seal').attributes('title')).toBe('Abierto');
    expect(wrapper.get('.head__seal [data-part="category"]').text()).toBe('Abierto'); // in sight, for touch and for screen readers: the status is not called like its category
    expect(wrapper.get('.head__seal [data-part="seal"]').attributes('aria-hidden')).toBe('true');
  });

  it('puts the start of the first message in the place of a subject that is not there', () => {
    expect(header({ subject: null }).get('h2').text()).toBe('Hola, desde ayer no puedo iniciar sesión');
  });

  // ADR-0043: the customer reads the subject in their own words; whoever answers must know it when the help desk's differs.
  it('says what the customer reads as the subject when the help desk rewrote it', () => {
    const line = header({ subject: 'Acceso: SSO caído', originalSubject: 'No puedo entrar al panel' }).get('[data-part="customer-subject"]');
    expect(line.text()).toBe(`${es.tickets.detail.customerSubject} No puedo entrar al panel`);
  });

  it('says it is the start of the first message when the customer opened the ticket without a subject and the help desk wrote one', () => {
    expect(header({ subject: 'Acceso: SSO caído', originalSubject: null }).get('[data-part="customer-subject"]').text()).toContain('Hola, desde ayer no puedo iniciar sesión');
  });

  it.each([
    ['the subject is the one the customer wrote', { subject: 'No puedo entrar al panel', originalSubject: 'No puedo entrar al panel' }],
    ['neither has a subject: both read the start of the first message', { subject: null, originalSubject: null }],
  ])('says nothing more when %s', (_, overrides) => {
    expect(header(overrides).find('[data-part="customer-subject"]').exists()).toBe(false);
  });

  // F58, F59: an id nobody can name is a dash.
  it('shows a dash for a company and a status the directory does not know', () => {
    const wrapper = header({ statusId: 'ghost', contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: 'ghost' } });
    expect(wrapper.get('[data-part="contact"]').text()).toBe('Jane Customer · —');
    expect(wrapper.get('[data-part="status"]').text()).toBe('—');
    expect(wrapper.text()).not.toContain('ghost');
  });

  it('shows the discard stamp when the ticket is discarded', () => {
    const wrapper = header({ discard: { reason: 'AUTOMATED', discardedAt: '2026-10-01T09:00:00.000Z' } });
    expect(wrapper.get('[data-part="stamp"]').text()).toBe('Descartado');
  });
});

describe('editing the subject', () => {
  it('is offered only to those who can edit', () => {
    expect(header().find('[data-part="edit-subject"]').exists()).toBe(true);
    expect(header({}, { canEdit: false }).find('[data-part="edit-subject"]').exists()).toBe(false);
  });

  it('opens a field with the current subject and saves what is typed, on Enter or the button', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    const input = wrapper.get('input');
    expect((input.element as HTMLInputElement).value).toBe('No puedo entrar al panel');
    await input.setValue('  Error al iniciar sesión ');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('change-subject')).toEqual([['Error al iniciar sesión']]);
  });

  // F66: the editor is closed by the result, not by the click, so a refusal does not lose what was typed.
  it('stays open with the draft after Save, until it is told the result', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Nuevo asunto');
    await wrapper.get('form').trigger('submit');
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Nuevo asunto');
    (wrapper.vm as unknown as { settle: (code?: string) => void }).settle();
    await nextTick();
    expect(wrapper.find('input').exists()).toBe(false);
  });

  it('keeps the draft and says why in words when the save is refused', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Nuevo asunto');
    await wrapper.get('form').trigger('submit');
    (wrapper.vm as unknown as { settle: (code?: string) => void }).settle('SUBJECT_CHANGE_NOT_ALLOWED');
    await nextTick();
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Nuevo asunto');
    expect(wrapper.get('[data-part="subject-error"]').attributes('role')).toBe('alert');
    expect(wrapper.get('[data-part="subject-error"]').text()).toBe(es.errors.SUBJECT_CHANGE_NOT_ALLOWED);
    await wrapper.get('form').trigger('submit'); // and it can be tried again; the old reason goes while it is
    expect(wrapper.find('[data-part="subject-error"]').exists()).toBe(false);
    expect(wrapper.emitted('change-subject')).toHaveLength(2);
  });

  it('does not send a second time while the first save is on its way', async () => {
    const wrapper = header({}, { saving: true });
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Nuevo asunto');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('change-subject')).toBeUndefined();
  });

  it('clears the subject when it is saved empty, so the start of the message shows again', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('   ');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('change-subject')).toEqual([[null]]);
  });

  it('leaves the subject alone on Escape and on Cancel', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('otra cosa');
    await wrapper.get('input').trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('change-subject')).toBeUndefined();
    expect(wrapper.find('input').exists()).toBe(false);
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('[data-part="cancel-subject"]').trigger('click');
    expect(wrapper.find('input').exists()).toBe(false);
  });

  it('does not send a subject that has not changed', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('change-subject')).toBeUndefined();
  });

  // Product decision (2026-10-09): the API counts characters; a browser's maxlength counts UTF-16 units and would stop 200 characters outside the BMP at 100.
  it('leaves the 200 characters to the API, with no maxlength that counts UTF-16 units', async () => {
    const wrapper = header();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    expect(wrapper.get('input').attributes('maxlength')).toBeUndefined();
  });
});

// ADR-0058 §4: the open ticket says where its SLA stands next to its number, a target met included.
describe('the SLA of the open ticket', () => {
  const due = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString();
  it('shows the badge of the most urgent clock on the line of the number', () => {
    const wrapper = header({
      sla: {
        firstResponse: { state: 'RUNNING', standing: 'AT_RISK', dueAt: due(50), breachedAt: null, metAt: null },
        resolution: { state: 'RUNNING', standing: 'ON_TIME', dueAt: due(900), breachedAt: null, metAt: null },
      },
    });
    expect(wrapper.get('.head__line [data-part="sla-badge"] [data-part="sla-text"]').text()).toBe('En riesgo · vence en 50 min');
  });

  // ADR-0135 §4: a ticket without a live first-response clock (`null`) shows the resolution clock alone, with the product's hour of its due moment.
  it('shows only the resolution clock when the first-response clock is null', () => {
    const wrapper = header({ sla: { firstResponse: null, resolution: { state: 'RUNNING', standing: 'ON_TIME', dueAt: due(900), breachedAt: null, metAt: null } } });
    const badge = wrapper.get('.head__line [data-part="sla-badge"]');
    expect(badge.attributes('data-tone')).toBe('onTime');
    expect(badge.get('.sr-only').text()).toBe('Resolución:');
  });

  it('says a target was met, which a row of the inbox leaves out, and nothing without clocks', () => {
    const met = { state: 'MET', standing: 'MET', dueAt: due(60), breachedAt: null, metAt: due(-30) } as const;
    expect(header({ sla: { firstResponse: met, resolution: met } }).get('[data-part="sla-text"]').text()).toBe('Cumplido');
    expect(header().find('[data-part="sla-badge"]').exists()).toBe(false);
  });

  // ADR-0060 §8.6: next to the badge, the policy whose targets the clocks kept, or that it was deleted since; nothing without clocks.
  it('names the SLA policy next to the badge, says when it was deleted, and nothing without clocks', () => {
    const running = { state: 'RUNNING', standing: 'ON_TIME', dueAt: due(900), breachedAt: null, metAt: null } as const;
    const named = header({ sla: { firstResponse: running, resolution: running, policyId: 'p1', policyName: 'Premium', policyDeleted: false } });
    expect(named.get('.head__line [data-part="sla-applied-policy"]').text()).toBe('Política: Premium');
    const deleted = header({ sla: { firstResponse: running, resolution: running, policyId: 'p1', policyName: null, policyDeleted: true } });
    expect(deleted.get('.head__line [data-part="sla-applied-policy"]').text()).toBe(es.tickets.sla.policy.deleted);
    expect(header().find('[data-part="sla-applied-policy"]').exists()).toBe(false);
  });
  // ADR-0102 §5.4: the clocks keep the product's calendar, so where the agent's zone reads a due moment differently the header also says it in the product's zone.
  describe('in the agent’s time zone', () => {
    afterEach(() => setDisplayTimeZone(null));
    const running = { state: 'RUNNING', standing: 'ON_TIME', dueAt: due(50), breachedAt: null, metAt: null } as const;

    it('adds the due moment in the product’s zone when it differs from the agent’s', () => {
      setDisplayTimeZone('Europe/Madrid');
      const wrapper = header({ sla: { firstResponse: running, resolution: running } }, { productZone: 'America/Santiago' });
      expect(wrapper.get('.head__line [data-part="sla-product-time"]').text()).toBe('09:50 en Santiago');
    });

    it('keeps the due moment in the product’s zone with the badge it reads, so the line never wraps one away from the other', () => {
      setDisplayTimeZone('Europe/Madrid');
      const due = header({ sla: { firstResponse: running, resolution: running } }, { productZone: 'America/Santiago' }).get('[data-part="sla-due"]');
      expect(due.find('[data-part="sla-badge"]').exists()).toBe(true);
      expect(due.find('[data-part="sla-product-time"]').exists()).toBe(true);
    });

    it('leaves that unit empty, so it takes no place on the line, when no clock gives a badge', () => {
      const stopped = { state: 'STOPPED', standing: 'STOPPED', dueAt: null, breachedAt: null, metAt: null } as const;
      const due = header({ sla: { firstResponse: stopped, resolution: stopped } }, { productZone: 'America/Santiago' }).get('[data-part="sla-due"]');
      expect(due.element.matches(':empty')).toBe(true);
    });

    it('says a product in UTC by its offset after the time, not as a place', () => {
      setDisplayTimeZone('Europe/Madrid');
      const wrapper = header({ sla: { firstResponse: running, resolution: running } }, { productZone: 'UTC' });
      expect(wrapper.get('[data-part="sla-product-time"]').text()).toBe('12:50 UTC');
    });

    it('adds nothing when both zones read it alike, or the product’s zone is not known', () => {
      setDisplayTimeZone('America/Santiago');
      expect(header({ sla: { firstResponse: running, resolution: running } }, { productZone: 'America/Santiago' }).find('[data-part="sla-product-time"]').exists()).toBe(false);
      setDisplayTimeZone('Europe/Madrid');
      expect(header({ sla: { firstResponse: running, resolution: running } }).find('[data-part="sla-product-time"]').exists()).toBe(false);
    });

    it('adds nothing for a met or a paused clock, which have no due moment to read', () => {
      setDisplayTimeZone('Europe/Madrid');
      const met = { state: 'MET', standing: 'MET', dueAt: due(50), breachedAt: null, metAt: due(-30) } as const;
      const paused = { state: 'PAUSED', standing: 'ON_TIME', dueAt: due(50), breachedAt: null, metAt: null } as const;
      expect(header({ sla: { firstResponse: met, resolution: met } }, { productZone: 'America/Santiago' }).find('[data-part="sla-product-time"]').exists()).toBe(false);
      expect(header({ sla: { firstResponse: paused, resolution: paused } }, { productZone: 'America/Santiago' }).find('[data-part="sla-product-time"]').exists()).toBe(false);
    });

    it('adds nothing for a paused clock even when its badge names a moment, which the header leaves out on its own', () => {
      setDisplayTimeZone('Europe/Madrid');
      vi.mocked(slaBadge).mockReturnValue({ tone: 'paused', clock: 'resolution', at: due(50) });
      const paused = { state: 'PAUSED', standing: 'ON_TIME', dueAt: due(50), breachedAt: null, metAt: null } as const;
      try {
        expect(header({ sla: { firstResponse: paused, resolution: paused } }, { productZone: 'America/Santiago' }).find('[data-part="sla-product-time"]').exists()).toBe(false);
      } finally {
        vi.mocked(slaBadge).mockRestore(); // back to the real badge for the next tests
      }
    });

    it('still says when a breached clock was due in the product’s zone', () => {
      setDisplayTimeZone('Europe/Madrid');
      const breached = { state: 'RUNNING', standing: 'BREACHED', dueAt: due(-10), breachedAt: due(-10), metAt: null } as const;
      expect(header({ sla: { firstResponse: breached, resolution: breached } }, { productZone: 'America/Santiago' }).find('[data-part="sla-product-time"]').exists()).toBe(true);
    });
  });
});

// ADR-0095 section 5, ADR-0035 section 5: the ticket this one came from, and where a moved one went, by number; a ticket the agent cannot read is its number, with no link.
describe('the tickets this one is linked to', () => {
  it('links the ticket it was moved from and the one it was moved to', () => {
    const wrapper = header({ origin: { kind: 'MOVE', number: 'ABC-77', ticketId: 'tk3' }, movedTo: { number: 'XYZ-12', ticketId: 'tk7' } });
    const links = wrapper.findAll('[data-part="ticket-links"] [data-part="ticket-link"]');
    expect(links.map((link) => link.text())).toEqual(['Movido desde ABC-77', 'Movido a XYZ-12']);
    expect(links.map((link) => link.find('a').attributes('href'))).toEqual(['/inbox/tk3', '/inbox/tk7']);
  });

  it('names a follow-up and a split by kind, and shows a ticket the agent cannot open as its number alone', () => {
    expect(header({ origin: { kind: 'FOLLOW_UP', number: 'IBU-1', ticketId: 'tk1' } }).get('[data-part="ticket-link"]').text()).toBe('Seguimiento de IBU-1');
    const split = header({ origin: { kind: 'SPLIT', number: 'IBU-2', ticketId: null } }).get('[data-part="ticket-link"]');
    expect(split.text()).toBe('Dividido desde IBU-2');
    expect(split.find('a').exists()).toBe(false);
  });

  it('shows nothing for a ticket linked to no other', () => {
    expect(header().find('[data-part="ticket-links"]').exists()).toBe(false);
  });
});

// ADR-0127 §1, §3: who every reply goes in copy to, under «Contacto»; the addresses only when the API sent them (the owner help desk).
describe('the people in copy', () => {
  const person = (n: number) => ({ address: `person${n}@acme.example.com` });
  const helpDesk = { count: 5, participants: [{ address: 'bob@acme.example.com', contactId: 'ct2', displayName: 'Bob Stone' }, person(2), person(3), person(4), person(5)] };

  it('shows no row while they are unknown or when there are none', () => {
    expect(header().find('[data-part="in-copy"]').exists()).toBe(false);
    expect(header({}, { participants: { count: 0, participants: [] } }).find('[data-part="in-copy"]').exists()).toBe(false);
    expect(header({}, { participants: { count: 0 } }).find('[data-part="in-copy"]').exists()).toBe(false);
  });

  it('lists the first three under «En copia», one per line, a contact by name linked to their page with the address beside it', () => {
    const row = header({}, { participants: helpDesk }).get('[data-part="in-copy"]');
    expect(row.get('dt').text()).toBe(es.tickets.detail.inCopy);
    const lines = row.findAll('[data-part="in-copy-person"]');
    expect(lines.map((line) => line.text())).toEqual(['Bob Stone bob@acme.example.com', 'person2@acme.example.com', 'person3@acme.example.com']);
    const link = lines[0]?.get('[data-part="in-copy-contact"]');
    expect(link?.attributes('href')).toBe('/contacts/ct2');
    expect(link?.attributes('aria-label')).toBe(es.tickets.detail.openContactOf.replace('{name}', 'Bob Stone'));
    expect(lines[1]?.find('a').exists()).toBe(false);
  });

  it('unfolds the rest in the same list and folds it back, saying so to a screen reader', async () => {
    const row = header({}, { participants: helpDesk }).get('[data-part="in-copy"]');
    const toggle = row.get('[data-part="in-copy-toggle"]');
    const list = row.get('[data-part="in-copy-list"]');
    expect(toggle.text()).toBe(es.tickets.detail.inCopyMore.replace('{count}', '2'));
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(toggle.attributes('aria-controls')).toBe(list.attributes('id'));
    await toggle.trigger('click');
    expect(row.findAll('[data-part="in-copy-person"]')).toHaveLength(5);
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(toggle.text()).toBe(es.tickets.detail.inCopyLess);
    await toggle.trigger('click');
    expect(row.findAll('[data-part="in-copy-person"]')).toHaveLength(3);
  });

  it('offers no toggle for three people or fewer', () => {
    const row = header({}, { participants: { count: 2, participants: [person(1), person(2)] } }).get('[data-part="in-copy"]');
    expect(row.findAll('[data-part="in-copy-person"]')).toHaveLength(2);
    expect(row.find('[data-part="in-copy-toggle"]').exists()).toBe(false);
  });

  it('gives anyone else how many, and why without names, and no address or list at all', () => {
    const row = header({}, { participants: { count: 3 } }).get('[data-part="in-copy"]');
    expect(row.get('[data-part="in-copy-count"]').text()).toBe('3 personas');
    expect(row.get('[data-part="in-copy-hidden"]').text()).toBe(es.tickets.detail.inCopyHidden);
    expect(row.find('[data-part="in-copy-list"]').exists()).toBe(false);
    expect(row.text()).not.toContain('@');
    expect(header({}, { participants: { count: 1 } }).get('[data-part="in-copy-count"]').text()).toBe('1 persona');
  });
});

// ADR-0141 §4: the owner help desk takes people out of the copy and adds others from the «En copia» row of an e-mail ticket; the change is immediate, and removing asks first.
describe('changing the people in copy from the row (ADR-0141 §4)', () => {
  const bob = { address: 'bob@acme.example.com', contactId: 'ct2', displayName: 'Bob Stone' };
  const carol = { address: 'carol@supplier.example.org' };
  const mail = { source: 'EMAIL' };
  const row = (participants: unknown, overrides: Record<string, unknown> = mail) => header(overrides, { participants });

  it('shows the row of an e-mail ticket without people to the help desk, with only the action to add', () => {
    const wrapper = row({ count: 0, participants: [] });
    const part = wrapper.get('[data-part="in-copy"]');
    expect(part.find('[data-part="in-copy-list"]').exists()).toBe(false);
    expect(part.get('[data-part="in-copy-add"]').text()).toBe('Agregar a la copia');
    expect(part.find('[data-part="in-copy-remove"]').exists()).toBe(false);
  });

  it('keeps today’s rules for everyone else: no row without people, and no controls for a reader who sees only the count or for a ticket that is not e-mail', () => {
    expect(row({ count: 0 }).find('[data-part="in-copy"]').exists()).toBe(false);
    expect(row({ count: 2 }).find('[data-part="in-copy-add"]').exists()).toBe(false);
    expect(row({ count: 2 }).find('[data-part="in-copy-remove"]').exists()).toBe(false);
    expect(row({ count: 0, participants: [] }, { source: 'WEB' }).find('[data-part="in-copy"]').exists()).toBe(false);
    const web = row({ count: 1, participants: [bob] }, { source: 'WEB' });
    expect(web.find('[data-part="in-copy-remove"]').exists()).toBe(false);
    expect(web.find('[data-part="in-copy-add"]').exists()).toBe(false);
  });

  it('puts a button to take each person out, named by what it does and the address', () => {
    const buttons = row({ count: 2, participants: [bob, carol] }).findAll('[data-part="in-copy-remove"]');
    expect(buttons.map((button) => button.attributes('aria-label'))).toEqual(['Quitar de la copia: bob@acme.example.com', 'Quitar de la copia: carol@supplier.example.org']);
  });

  it('asks before taking someone out, with the words of the decision, and asks the parent only when confirmed', async () => {
    const wrapper = row({ count: 2, participants: [bob, carol] });
    await wrapper.findAll('[data-part="in-copy-remove"]')[1]?.trigger('click');
    expect(wrapper.get('[data-part="in-copy-remove-confirm"]').text()).toBe('¿Quitar a carol@supplier.example.org de la copia? Ya no recibirá las respuestas y, si escribe, su correo abrirá un ticket nuevo.');
    expect(wrapper.emitted('remove-copy')).toBeUndefined();
    await wrapper.get('[data-part="cancel"]').trigger('click');
    expect(wrapper.emitted('remove-copy')).toBeUndefined();
    await wrapper.findAll('[data-part="in-copy-remove"]')[1]?.trigger('click');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('remove-copy')).toEqual([['carol@supplier.example.org']]);
  });

  it('opens a field from «Agregar a la copia» and asks the parent to add what was typed, one or several, immediately', async () => {
    const wrapper = row({ count: 1, participants: [bob] });
    const toggle = wrapper.get('[data-part="in-copy-add"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[data-part="copy-field"]').exists()).toBe(false);
    await toggle.trigger('click');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    await wrapper.get('[data-part="copy-field"] input').setValue('ana@acme.example.com, dave@acme.example.com');
    await wrapper.get('[data-part="copy-add"]').trigger('click');
    expect(wrapper.emitted('add-copy')).toEqual([[['ana@acme.example.com', 'dave@acme.example.com']]]);
  });

  it('closes and empties the field when the parent says the API accepted the change, and keeps it when it refused', async () => {
    const wrapper = row({ count: 0, participants: [] });
    await wrapper.get('[data-part="in-copy-add"]').trigger('click');
    await wrapper.get('[data-part="copy-field"] input').setValue('ana@acme.example.com');
    await wrapper.get('[data-part="copy-add"]').trigger('click');
    (wrapper.vm as unknown as { settleCopy: (code?: string) => void }).settleCopy('PARTICIPANT_IS_CONTACT');
    await nextTick();
    expect(wrapper.get('[data-part="copy-field"] [data-part="error"]').text()).toBe(es.errors.PARTICIPANT_IS_CONTACT);
    expect((wrapper.get('[data-part="copy-field"] input').element as HTMLInputElement).value).toBe('ana@acme.example.com');
    (wrapper.vm as unknown as { settleCopy: (code?: string) => void }).settleCopy();
    await nextTick();
    expect(wrapper.find('[data-part="copy-field"]').exists()).toBe(false);
  });
});
