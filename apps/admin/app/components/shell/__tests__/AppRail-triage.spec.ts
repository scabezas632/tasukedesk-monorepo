// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import AppRail from '../AppRail.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const base = { products: [{ id: 'p1', name: 'iBuilder', prefix: 'IBU' }], productId: 'p1', view: undefined, agentName: 'Ada Agent', navigation: { work: null, product: null, platform: null, directory: null } };
const mountRail = (props: Record<string, unknown>) => mount(AppRail, { props: { ...base, ...props } as never, global: { stubs: { NuxtLink } } });

/** ADR-0018, ADR-0051: the triage queue in the rail, for the agents who work it (any agent with a team), with the count the API gives them. */
describe('the triage queue in the rail', () => {
  it('links the queue for an agent who works it, with the tickets waiting', () => {
    const wrapper = mountRail({ triage: { member: true, pending: 3 }, triageActive: true });
    const link = wrapper.get('[data-part="triage-link"]');
    expect(link.attributes('href')).toBe('/triage');
    expect(link.attributes('aria-current')).toBe('page');
    expect(wrapper.get('[data-part="triage-badge"]').text()).toBe('3');
    expect(wrapper.get('[data-part="triage-badge"]').attributes('aria-label')).toBe('3 por clasificar');
  });

  it('shows no badge when nothing waits, and no link at all for who does not work the queue', () => {
    expect(mountRail({ triage: { member: true, pending: 0 } }).find('[data-part="triage-badge"]').exists()).toBe(false);
    expect(mountRail({ triage: { member: false, pending: null } }).find('[data-part="triage-link"]').exists()).toBe(false);
    expect(mountRail({}).find('[data-part="triage-link"]').exists()).toBe(false);
  });
});

/** ADR-0055: the escalation queue in the rail, for the agents who have one (the layout decides it from the teams of the product). */
describe('the escalation queue in the rail', () => {
  it('links the queue for an agent who has one, and marks it while it is open', () => {
    const link = mountRail({ escalations: true, escalationsActive: true }).get('[data-part="escalations-link"]');
    expect(link.attributes('href')).toBe('/escalations');
    expect(link.attributes('aria-current')).toBe('page');
    expect(link.text()).toBe('Derivaciones');
  });

  it('shows no link to an agent without a queue', () => {
    expect(mountRail({}).find('[data-part="escalations-link"]').exists()).toBe(false);
  });

  it('links «Mis derivaciones» for a help desk agent, and marks it while it is open (ADR-0056 §5)', () => {
    const link = mountRail({ myEscalations: true, myEscalationsActive: true }).get('[data-part="my-escalations-link"]');
    expect(link.attributes('href')).toBe('/my-escalations');
    expect(link.attributes('aria-current')).toBe('page');
    expect(link.text()).toBe('Mis derivaciones');
    expect(mountRail({}).find('[data-part="my-escalations-link"]').exists()).toBe(false);
  });

  it('links «Mis derivaciones» where the layout says, the queue filtered to what a specialist holds (ADR-0134 §2)', () => {
    const link = mountRail({ myEscalations: true, myEscalationsTo: '/escalations?assignee=me' }).get('[data-part="my-escalations-link"]');
    expect(link.attributes('href')).toBe('/escalations?assignee=me');
    expect(link.text()).toBe('Mis derivaciones');
  });
});

/** Two links with one icon read as one place: each queue of the rail draws its own. */
describe('the icons of the queues in the rail', () => {
  const wrapper = () => mountRail({ view: 'inbox', triage: { member: true, pending: 0 }, escalations: true, myEscalations: true });
  const drawing = (link: ReturnType<ReturnType<typeof wrapper>['get']>): string | undefined => link.get('svg path').attributes('d');

  it('draws Triage apart from Bandeja', () => {
    const rail = wrapper();
    const inbox = rail.findAll('nav a').find((link) => link.attributes('href') === '/inbox')!;
    expect(drawing(rail.get('[data-part="triage-link"]'))).not.toBe(drawing(inbox));
  });

  it('draws «Mis derivaciones» apart from «Derivaciones»', () => {
    const rail = wrapper();
    expect(drawing(rail.get('[data-part="my-escalations-link"]'))).not.toBe(drawing(rail.get('[data-part="escalations-link"]')));
  });

  it('gives no two queue links the same icon', () => {
    const drawings = wrapper().findAll('nav a').map((link) => link.get('svg path').attributes('d'));
    expect(new Set(drawings).size).toBe(drawings.length);
  });
});
