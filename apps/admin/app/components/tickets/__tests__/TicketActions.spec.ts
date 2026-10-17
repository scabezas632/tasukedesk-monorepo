// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { capabilitiesOf } from '../../../utils/ticket-capabilities';
import TicketActions from '../TicketActions.vue';
import en from '../../../../i18n/locales/en.json';
import { setLocale } from '../../../test-support/setup';
import { NOW, ticket } from './fixtures';

const me = { kind: 'AGENT' as const, id: 'a1', displayName: 'Ada Agent', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' as const }], teamIds: ['team1'], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' } };
const moves = [
  { statusId: 's-prog', name: 'En progreso', category: 'OPEN' },
  { statusId: 's-wait', name: 'Esperando cliente', category: 'WAITING_CUSTOMER' },
];

function actions(ticketOverrides: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
  const t = ticket(ticketOverrides);
  return mount(TicketActions, {
    props: { ticket: t, now: NOW, capabilities: capabilitiesOf(me, t), moves, blocked: {}, assignTargets: [{ id: 'a1', displayName: 'Ada Agent', active: true }], busy: false, ...props },
    attachTo: document.body,
  });
}

describe('the priority', () => {
  it('is a select with the four priorities, the current one chosen, that asks to change when it does', async () => {
    const wrapper = actions();
    const select = wrapper.get('#ticket-priority');
    expect(select.findAll('option').map((o) => o.text())).toEqual(['Urgente', 'Alta', 'Normal', 'Baja']);
    expect((select.element as HTMLSelectElement).value).toBe('HIGH');
    await select.setValue('URGENT');
    expect(wrapper.emitted('change-priority')).toEqual([['URGENT']]);
    wrapper.unmount();
  });

  it('is only read, not changed, by someone who cannot edit the ticket', () => {
    const wrapper = actions({}, { capabilities: { ...capabilitiesOf(me, ticket()), edit: false } });
    expect(wrapper.find('#ticket-priority').exists()).toBe(false);
    expect(wrapper.get('[data-part="priority-read"]').text()).toContain('Alta');
    wrapper.unmount();
  });
});

describe('the moves from the workflow of the ticket', () => {
  it('are buttons named by where they go, with their category, that ask for the move when pressed', async () => {
    const wrapper = actions();
    const buttons = wrapper.findAll('[data-part="move"]');
    expect(buttons.map((b) => b.text())).toEqual(['En progreso', 'Esperando cliente']);
    await buttons[1]!.trigger('click');
    expect(wrapper.emitted('transition')).toEqual([['s-wait']]);
    wrapper.unmount();
  });

  it('show a refused move blocked, hatched, with the reason in words, and do not ask for it again', async () => {
    const wrapper = actions({}, { blocked: { 's-wait': { code: 'TRANSITION_NOT_ALLOWED', reason: undefined } } });
    const blocked = wrapper.findAll('[data-part="move"]')[1]!;
    expect(blocked.classes()).toContain('btn--blocked');
    expect(blocked.attributes('aria-disabled')).toBe('true');
    expect(blocked.text()).toContain('No puedes hacer este cambio');
    await blocked.trigger('click');
    expect(wrapper.emitted('transition')).toBeUndefined();
    wrapper.unmount();
  });

  // ADR-0064 §4: the API names the validator that refused the move, so the words follow its `reason`, not the category of the target nor a count the client knows.
  it('say a move refused by the NO_OPEN_ESCALATIONS validator is because of the open escalations (golden rule 6)', () => {
    const toSolved = [...moves, { statusId: 's-done', name: 'Resuelto', category: 'SOLVED' }];
    const wrapper = actions({}, { moves: toSolved, blocked: { 's-done': { code: 'TRANSITION_VALIDATION_FAILED', reason: 'NO_OPEN_ESCALATIONS' } } });
    expect(wrapper.findAll('[data-part="move"]')[2]!.text()).toContain('el ticket tiene derivaciones abiertas');
    wrapper.unmount();
  });

  it('keep the reason of the workflow for a validator refusal that does not name the open escalations, even to SOLVED', () => {
    const toSolved = [...moves, { statusId: 's-done', name: 'Resuelto', category: 'SOLVED' }];
    const wrapper = actions({}, { moves: toSolved, blocked: { 's-done': { code: 'TRANSITION_VALIDATION_FAILED', reason: undefined } } });
    expect(wrapper.findAll('[data-part="move"]')[2]!.text()).toContain('no se cumple una condición del flujo');
    expect(wrapper.findAll('[data-part="move"]')[2]!.text()).not.toContain('No se puede resolver');
    wrapper.unmount();
  });

  it('say so when the status has no way out', () => {
    const wrapper = actions({}, { moves: [] });
    expect(wrapper.find('[data-part="move"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Este estado no tiene cambios disponibles');
    wrapper.unmount();
  });

  it('are not offered on a ticket that cannot be changed', () => {
    const wrapper = actions({}, { capabilities: { ...capabilitiesOf(me, ticket()), transition: false } });
    expect(wrapper.find('[data-part="move"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the assignee', () => {
  it('is taken with one button when the agent can only take it for themselves', async () => {
    const wrapper = actions({ assigneeId: null });
    expect(wrapper.find('#ticket-assignee').exists()).toBe(false);
    await wrapper.get('[data-part="take"]').trigger('click');
    expect(wrapper.emitted('assign')).toEqual([['a1']]);
    wrapper.unmount();
  });

  it('is not offered again to who already has the ticket', () => {
    const wrapper = actions({ assigneeId: 'a1' });
    expect(wrapper.find('[data-part="take"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is chosen from the members when the agent can give the ticket to anyone', async () => {
    const wrapper = actions({ assigneeId: 'a2' }, { assignTargets: [{ id: 'a1', displayName: 'Ada Agent', active: true }, { id: 'a2', displayName: 'Bruno Baja', active: true }] });
    const select = wrapper.get('#ticket-assignee');
    expect(select.findAll('option').map((o) => o.text())).toEqual(['Ada Agent', 'Bruno Baja']);
    await select.setValue('a1');
    expect(wrapper.emitted('assign')).toEqual([['a1']]);
    wrapper.unmount();
  });

  it('offers nothing when the agent cannot give the ticket to anyone', () => {
    const wrapper = actions({ assigneeId: 'a2' }, { assignTargets: [] });
    expect(wrapper.find('[data-part="take"]').exists()).toBe(false);
    expect(wrapper.find('#ticket-assignee').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the end row of the actions (discard and restore)', () => {
  it('is not rendered when the agent can neither discard, restore nor escalate, so it takes no cell and no gap on a phone', () => {
    const open = ticket({ statusCategory: 'OPEN' }); // an OPEN ticket is not discardable and is not discarded; outside the help desk it is not escalated either
    const wrapper = actions({ statusCategory: 'OPEN' }, { capabilities: capabilitiesOf({ ...me, teamIds: ['tech'] }, open) });
    expect(wrapper.find('[data-part="discard"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="restore"]').exists()).toBe(false);
    expect(wrapper.find('.actions__row--end').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is rendered with the discard button when the ticket can be discarded', () => {
    const wrapper = actions({ statusCategory: 'NEW' });
    expect(wrapper.get('.actions__row--end').find('[data-part="discard"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('discarding', () => {
  const discardable = { statusCategory: 'NEW' as const };

  it('asks for a reason and confirms before it discards, saying the customer is not told', async () => {
    const wrapper = actions(discardable);
    await wrapper.get('[data-part="discard"]').trigger('click');
    const dialog = wrapper.get('dialog');
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    expect(dialog.text()).toContain('El cliente no recibe aviso');
    await dialog.get('select').setValue('SPAM');
    await dialog.get('[data-part="confirm-discard"]').trigger('click');
    expect(wrapper.emitted('discard')).toEqual([['SPAM']]);
    wrapper.unmount();
  });

  it('can be thought over: cancelling discards nothing', async () => {
    const wrapper = actions(discardable);
    await wrapper.get('[data-part="discard"]').trigger('click');
    await wrapper.get('dialog [data-part="cancel-discard"]').trigger('click');
    expect(wrapper.emitted('discard')).toBeUndefined();
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('is not offered on a ticket that is already past new', () => {
    const wrapper = actions({ statusCategory: 'OPEN' });
    expect(wrapper.find('[data-part="discard"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('restoring', () => {
  const discarded = (discardedAt: string) => ({ discard: { reason: 'SPAM' as const, discardedAt } });

  it('is offered on a discarded ticket inside its 30 days, and is all that is offered', async () => {
    const wrapper = actions(discarded('2026-10-01T09:00:00.000Z'));
    await wrapper.get('[data-part="restore"]').trigger('click');
    expect(wrapper.emitted('restore')).toHaveLength(1);
    expect(wrapper.find('#ticket-priority').exists()).toBe(false);
    expect(wrapper.find('[data-part="move"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is not offered once the window is over: the API would refuse it', () => {
    const wrapper = actions(discarded('2026-08-01T09:00:00.000Z'));
    expect(wrapper.find('[data-part="restore"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the discard reasons', () => {
  afterEach(() => setLocale('es'));

  it('follow the language when it changes while the actions are on screen', async () => {
    const wrapper = actions({ statusCategory: 'NEW' });
    await wrapper.get('[data-part="discard"]').trigger('click');
    const labels = () => wrapper.findAll('dialog select option').map((o) => o.text());
    const spanish = labels();
    setLocale('en');
    await nextTick();
    expect(labels()).not.toEqual(spanish);
    expect(labels()).toEqual(expect.arrayContaining(Object.values(en.tickets.discard.reason)));
    wrapper.unmount();
  });
});

describe('«Derivar» (ADR-0055 §1, §8)', () => {
  it('is offered to the help desk that owns the ticket, and asks to escalate', async () => {
    const wrapper = actions({ statusCategory: 'OPEN' });
    await wrapper.get('[data-part="escalate"]').trigger('click');
    expect(wrapper.emitted('escalate')).toHaveLength(1);
    expect(wrapper.find('[data-part="escalate-blocked"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['discarded', { statusCategory: 'NEW', discard: { reason: 'SPAM', discardedAt: '2026-10-08T09:00:00.000Z' } }, 'Un ticket descartado no se puede derivar.'],
    ['solved', { statusCategory: 'SOLVED' }, 'Un ticket resuelto no se puede derivar: reábrelo antes.'],
    ['closed', { statusCategory: 'CLOSED' }, 'Un ticket cerrado no se puede derivar.'],
  ] as const)('is disabled on a %s ticket, and says why', (_label, overrides, why) => {
    const wrapper = actions(overrides);
    const button = wrapper.get('[data-part="escalate"]');
    expect(button.attributes('disabled')).toBeDefined();
    const reason = wrapper.get('[data-part="escalate-blocked"]');
    expect(reason.text()).toBe(why);
    expect(button.attributes('aria-describedby')).toBe(reason.attributes('id'));
    wrapper.unmount();
  });

  it('is not offered outside the help desk, nor on a ticket seen through an escalation', () => {
    const outsider = actions({}, { capabilities: capabilitiesOf({ ...me, teamIds: ['tech'] }, ticket()) });
    const through = actions({ escalationAccess: true });
    expect(outsider.find('[data-part="escalate"]').exists()).toBe(false);
    expect(through.find('[data-part="escalate"]').exists()).toBe(false);
  });
});
