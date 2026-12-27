// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import { capabilitiesOf } from '../../../utils/ticket-capabilities';
import TicketActions from '../TicketActions.vue';
import en from '../../../../i18n/locales/en.json';
import es from '../../../../i18n/locales/es.json';
import { setLocale } from '../../../test-support/setup';
import { NOW, ticket } from './fixtures';

const me = { kind: 'AGENT' as const, id: 'a1', displayName: 'Ada Agent', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' as const }], teamIds: ['team1'], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' } };

function actions(ticketOverrides: Record<string, unknown> = {}, props: Record<string, unknown> = {}) {
  const t = ticket(ticketOverrides);
  return mount(TicketActions, {
    props: { ticket: t, now: NOW, capabilities: capabilitiesOf(me, t), busy: false, ...props },
    attachTo: document.body,
  });
}

/** Isolate link/relate/reply tests: open owner-team tickets always get survey suppress in «Más acciones». */
function capsWithoutSurveySuppress(ticketOverrides: Record<string, unknown> = {}) {
  const t = ticket(ticketOverrides);
  return { ...capabilitiesOf(me, t), surveySuppress: false };
}
const more = (wrapper: ReturnType<typeof actions>) => wrapper.get('[data-part="more-actions"]');
async function openMore(wrapper: ReturnType<typeof actions>): Promise<void> {
  await more(wrapper).trigger('click');
}

// T7: the ticket's actions sit in the top bar of the detail: «Derivar» in sight, the rare ones behind «Más acciones».
describe('the actions of the ticket in the top bar', () => {
  it('are a group named «Acciones del ticket», with only the fields of the ticket left to the header', () => {
    const wrapper = actions({ statusCategory: 'NEW' });
    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe(es.tickets.actions.label);
    for (const id of ['#ticket-priority', '#ticket-assignee', '#ticket-status']) expect(wrapper.find(id).exists()).toBe(false);
    wrapper.unmount();
  });

  it('keep the rare actions behind a «Más acciones» menu, closed until asked', async () => {
    const wrapper = actions({ statusCategory: 'NEW' });
    expect(more(wrapper).attributes('aria-label')).toBe(es.tickets.actions.more);
    expect(more(wrapper).attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[data-part="discard"]').exists()).toBe(false);
    await openMore(wrapper);
    expect(more(wrapper).attributes('aria-expanded')).toBe('true');
    expect(wrapper.get('[data-part="menu-panel"] [data-part="discard"]').text()).toBe(es.tickets.actions.discard);
    wrapper.unmount();
  });

  it('put satisfaction survey suppress behind «Más acciones» on an open ticket, so the bar still has escalate in sight', async () => {
    const open = ticket({ statusCategory: 'OPEN' });
    const wrapper = actions({ statusCategory: 'OPEN' }, { capabilities: capabilitiesOf(me, open) });
    expect(wrapper.find('[data-part="more-actions"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="escalate"]').exists()).toBe(true);
    await openMore(wrapper);
    expect(wrapper.find('[data-part="menu-panel"] [data-part="survey-suppress"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('render nothing for who can neither escalate, discard nor restore', () => {
    const open = ticket({ statusCategory: 'OPEN' });
    const wrapper = actions({ statusCategory: 'OPEN' }, { capabilities: capabilitiesOf({ ...me, teamIds: ['tech'] }, open) });
    expect(wrapper.find('[data-part="escalate"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="more-actions"]').exists()).toBe(false);
    expect(wrapper.find('[role="group"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('discarding', () => {
  const discardable = { statusCategory: 'NEW' as const };

  it('asks for a reason and confirms before it discards, saying the customer is not told, and closes the menu', async () => {
    const wrapper = actions(discardable);
    await openMore(wrapper);
    await wrapper.get('[data-part="discard"]').trigger('click');
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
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
    await openMore(wrapper);
    await wrapper.get('[data-part="discard"]').trigger('click');
    await wrapper.get('dialog [data-part="cancel-discard"]').trigger('click');
    expect(wrapper.emitted('discard')).toBeUndefined();
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('cannot be asked while a change is on its way', async () => {
    const wrapper = actions(discardable, { busy: true });
    await openMore(wrapper);
    expect(wrapper.get('[data-part="discard"]').attributes('disabled')).toBeDefined();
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

  it('is offered in the menu on a discarded ticket inside its 30 days', async () => {
    const wrapper = actions(discarded('2026-10-01T09:00:00.000Z'));
    await openMore(wrapper);
    expect(wrapper.find('[data-part="discard"]').exists()).toBe(false);
    await wrapper.get('[data-part="menu-panel"] [data-part="restore"]').trigger('click');
    expect(wrapper.emitted('restore')).toHaveLength(1);
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is not offered once the window is over: the API would refuse it', () => {
    const wrapper = actions(discarded('2026-08-01T09:00:00.000Z'));
    expect(wrapper.find('[data-part="more-actions"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="restore"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the discard reasons', () => {
  afterEach(() => setLocale('es'));

  it('follow the language when it changes while the actions are on screen', async () => {
    const wrapper = actions({ statusCategory: 'NEW' });
    await openMore(wrapper);
    await wrapper.get('[data-part="discard"]').trigger('click');
    const labels = () => wrapper.findAll('dialog select option').map((o) => o.text());
    const spanish = labels();
    setLocale('en');
    await nextTick();
    expect(labels()).not.toEqual(spanish);
    const { SPAM, AUTOMATED, NOT_SUPPORT, MOVED } = en.tickets.discard.reason;
    expect(labels()).toEqual(expect.arrayContaining([SPAM, AUTOMATED, NOT_SUPPORT]));
    expect(labels()).not.toContain(MOVED); // ADR-0095 §3: only a move to another product discards as MOVED
    wrapper.unmount();
  });
});

describe('«Derivar» (ADR-0055 §1, §8)', () => {
  it('is offered in sight to the help desk that owns the ticket, and asks to escalate', async () => {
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

// ADR-0066 §7: «Vincular a una derivación abierta» is a rarer action than «Derivar», so it waits behind «Más acciones», for the help desk that owns a ticket that takes escalations
// (the parent decides: `canLink`). It adds no width to the bar, which a phone shares with the way back and the arrows.
describe('«Vincular a una derivación abierta» behind «Más acciones»', () => {
  it('is in the menu, not on the bar, when the agent may link the ticket, and asks the parent', async () => {
    const wrapper = actions({ statusCategory: 'OPEN' }, { canLink: true });
    expect(wrapper.find('[data-part="link-escalation"]').exists()).toBe(false);
    await openMore(wrapper);
    const link = wrapper.get('[data-part="menu-panel"] [data-part="link-escalation"]');
    expect(link.text()).toBe(es.escalations.link.action);
    await link.trigger('click');
    expect(wrapper.emitted('link')).toHaveLength(1);
    wrapper.unmount();
  });

  it('is not offered when the agent may not link the ticket, and an OPEN ticket then has no menu', () => {
    const wrapper = actions(
      { statusCategory: 'OPEN' },
      { capabilities: capsWithoutSurveySuppress({ statusCategory: 'OPEN' }) },
    );
    expect(wrapper.find('[data-part="more-actions"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="link-escalation"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0076 §8: «Relacionar con otro ticket» behind «Más acciones», for the owner help desk on a ticket that takes relations (the parent decides: `canRelate`).
describe('relating the ticket with another one', () => {
  it('is offered behind «Más acciones» and asks the parent to open its dialog', async () => {
    const wrapper = actions({ statusCategory: 'OPEN' }, { canRelate: true });
    expect(wrapper.find('[data-part="relate-ticket"]').exists()).toBe(false);
    await openMore(wrapper);
    const relate = wrapper.get('[data-part="menu-panel"] [data-part="relate-ticket"]');
    expect(relate.text()).toBe(es.tickets.related.relate.action);
    await relate.trigger('click');
    expect(wrapper.emitted('relate')).toHaveLength(1);
    wrapper.unmount();
  });

  it('is not offered when the parent says the ticket cannot be related', () => {
    const wrapper = actions(
      { statusCategory: 'OPEN' },
      { canRelate: false, capabilities: capsWithoutSurveySuppress({ statusCategory: 'OPEN' }) },
    );
    expect(wrapper.find('[data-part="more-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0076 §8: «Responder a los relacionados» behind «Más acciones», when the ticket has related tickets the owner help desk can reply to (the parent decides).
describe('replying to the related tickets', () => {
  it('is offered behind «Más acciones» and asks the parent to open the common reply', async () => {
    const wrapper = actions({ statusCategory: 'OPEN' }, { canReplyRelated: true });
    await openMore(wrapper);
    const reply = wrapper.get('[data-part="menu-panel"] [data-part="reply-related"]');
    expect(reply.text()).toBe(es.tickets.related.replyAll);
    await reply.trigger('click');
    expect(wrapper.emitted('reply-related')).toHaveLength(1);
    wrapper.unmount();
  });

  it('is not offered without related tickets', () => {
    const wrapper = actions(
      { statusCategory: 'OPEN' },
      { canReplyRelated: false, capabilities: capsWithoutSurveySuppress({ statusCategory: 'OPEN' }) },
    );
    expect(wrapper.find('[data-part="more-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0110 §2: «Abrir solicitud a otro producto» behind «Más acciones», where the parent allows it (not on a closed or discarded ticket).
describe('opening a request to another product', () => {
  it('is offered behind «Más acciones» and asks the parent to open its dialog', async () => {
    const wrapper = actions({ statusCategory: 'OPEN' }, { canOpenInternalRequest: true });
    await openMore(wrapper);
    const open = wrapper.get('[data-part="menu-panel"] [data-part="open-internal-request"]');
    expect(open.text()).toBe(es.internalRequests.action);
    await open.trigger('click');
    expect(wrapper.emitted('open-internal-request')).toHaveLength(1);
    wrapper.unmount();
  });

  it('is not offered where the parent does not allow it', () => {
    const wrapper = actions({ statusCategory: 'CLOSED' }, { canOpenInternalRequest: false, capabilities: capsWithoutSurveySuppress({ statusCategory: 'CLOSED' }) });
    expect(wrapper.find('[data-part="open-internal-request"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0095 section 9: «Mover a otro producto» behind «Más acciones», where the parent allows it (the owner help desk, on a ticket still being worked).
describe('moving the ticket to another product', () => {
  it('is offered behind «Más acciones» and asks the parent to open its dialog', async () => {
    const wrapper = actions({ statusCategory: 'OPEN' }, { canMove: true });
    await openMore(wrapper);
    const move = wrapper.get('[data-part="menu-panel"] [data-part="move-to-product"]');
    expect(move.text()).toBe(es.tickets.actions.move);
    await move.trigger('click');
    expect(wrapper.emitted('move')).toHaveLength(1);
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is not offered where the parent does not allow it', async () => {
    const wrapper = actions({ statusCategory: 'OPEN' });
    await openMore(wrapper);
    expect(wrapper.find('[data-part="move-to-product"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers no restore on a ticket moved to another product, which is never restored (ADR-0095 section 3)', () => {
    const wrapper = actions({ discard: { reason: 'MOVED', discardedAt: '2026-10-07T09:00:00.000Z' } });
    expect(wrapper.find('[data-part="restore"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="more-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0173 §5: linking with a bulletin is of the owner help desk; taking the link away, while there is one.
describe('the bulletin of the ticket in the menu', () => {
  const parts = async (overrides: Record<string, unknown>, props: Record<string, unknown>) => {
    const wrapper = actions(overrides, { capabilities: capsWithoutSurveySuppress(overrides), ...props });
    await openMore(wrapper);
    return wrapper;
  };

  it('offers to link a ticket with none', async () => {
    const wrapper = await parts({}, { canLinkBulletin: true, canUnlinkBulletin: false });
    expect(wrapper.get('[data-part="link-bulletin"]').text()).toBe('Vincular a un comunicado');
    expect(wrapper.find('[data-part="unlink-bulletin"]').exists()).toBe(false);
    await wrapper.get('[data-part="link-bulletin"]').trigger('click');
    expect(wrapper.emitted('link-bulletin')).toHaveLength(1);
    wrapper.unmount();
  });

  it('offers another one and to take it away from a linked one', async () => {
    const wrapper = await parts({ bulletinId: 'b1' }, { canLinkBulletin: true, canUnlinkBulletin: true });
    expect(wrapper.get('[data-part="link-bulletin"]').text()).toBe('Vincular a otro comunicado');
    expect(wrapper.get('[data-part="unlink-bulletin"]').text()).toBe('Quitar del comunicado');
    await wrapper.get('[data-part="unlink-bulletin"]').trigger('click');
    expect(wrapper.emitted('unlink-bulletin')).toHaveLength(1);
    expect(wrapper.find('[data-part="reply-linked"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers to answer the ones linked to it where the parent says so', async () => {
    const wrapper = await parts({ bulletinId: 'b1' }, { canReplyLinked: true });
    expect(wrapper.get('[data-part="reply-linked"]').text()).toBe('Responder a los vinculados al comunicado');
    await wrapper.get('[data-part="reply-linked"]').trigger('click');
    expect(wrapper.emitted('reply-linked')).toHaveLength(1);
    wrapper.unmount();
  });
});
