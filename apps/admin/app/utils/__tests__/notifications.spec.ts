import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AccountNotice, AgentNotification } from '@tasuke/sdk';
import { i18n, setLocale } from '../../test-support/setup';
import { setDisplayTimeZone } from '../format';
import { accountBellItems, accountPathOf, alsoAlertsOnPanel, badgeText, bellItems, bellText, grewFrom, mergeBellItems, newUnread, popupOf, ticketPathOf, totalUnread } from '../notifications';

const language = (): string => i18n.global.locale.value;

const notice = (over: Partial<AgentNotification> = {}): AgentNotification => ({
  id: 'n1',
  kind: 'TICKET_ASSIGNED',
  ticketId: 't1',
  ticketNumber: 'IBU-4',
  productId: 'p1',
  createdAt: '2026-10-13T10:00:00.000Z',
  readAt: null,
  ...over,
});

describe('the bell', () => {
  it.each([
    [null, ''],
    [0, ''],
    [7, '7'],
    [99, '99'],
    [100, '99+'],
  ])('shows %s unread as "%s" on its badge', (count, text) => {
    expect(badgeText(count)).toBe(text);
  });

  it('names each notice\'s product from the products of the agent, and says whether it was read', () => {
    const items = bellItems([notice(), notice({ id: 'n2', productId: 'p2', readAt: '2026-10-13T10:05:00.000Z', kind: 'CUSTOMER_MESSAGE' })], [{ id: 'p1', name: 'iBuilder' }]);
    expect(items).toEqual([
      { id: 'n1', kind: 'TICKET_ASSIGNED', ticketNumber: 'IBU-4', productName: 'iBuilder', createdAt: '2026-10-13T10:00:00.000Z', read: false },
      { id: 'n2', kind: 'CUSTOMER_MESSAGE', ticketNumber: 'IBU-4', productName: '', createdAt: '2026-10-13T10:00:00.000Z', read: true },
    ]);
  });

  // ADR-0058 §5: an SLA notice keeps the target it is about, so the bell can name it.
  it('keeps the target of an SLA notice, and adds nothing to the other kinds', () => {
    const [sla, other] = bellItems([notice({ kind: 'SLA_BREACHED', slaClock: 'RESOLUTION' }), notice({ id: 'n2', slaClock: null })], []);
    expect(sla).toMatchObject({ kind: 'SLA_BREACHED', slaClock: 'RESOLUTION' });
    expect(other).not.toHaveProperty('slaClock');
    expect(bellItems([notice({ kind: 'ESCALATION_SLA_AT_RISK', slaClock: 'TAKE' })], [])[0]).toMatchObject({ kind: 'ESCALATION_SLA_AT_RISK', slaClock: 'TAKE' });
  });

  // ADR-0086 §7: a low-rating notice keeps its rating and the scale it was given on, so the bell says «Mal», not «0».
  it('keeps the rating and the scale of a low-rating notice, and adds neither to the other kinds', () => {
    const [low, other] = bellItems([notice({ kind: 'SATISFACTION_LOW_RATING', satisfactionRating: 0, satisfactionScale: 'THUMBS' }), notice({ id: 'n2', satisfactionRating: null, satisfactionScale: null })], []);
    expect(low).toMatchObject({ kind: 'SATISFACTION_LOW_RATING', satisfactionRating: 0, satisfactionScale: 'THUMBS' });
    expect(other).not.toHaveProperty('satisfactionScale');
  });

  // ADR-0061 §7: a bounce notice keeps its code, so the bell can say why.
  it('keeps the code of a bounce notice, and adds none to the other kinds', () => {
    const [bounced, other] = bellItems([notice({ kind: 'REPLY_BOUNCED', bounceCode: 'MAILBOX_FULL' }), notice({ id: 'n2', bounceCode: null })], []);
    expect(bounced).toMatchObject({ kind: 'REPLY_BOUNCED', bounceCode: 'MAILBOX_FULL' });
    // ADR-0085 §3: a rule's notice carries its rule's name and its admin's text; no other kind carries a text.
    const automation = { ruleId: '00000000-0000-7000-8000-0000000000d1', ruleName: 'Urgentes', text: 'Revisar hoy' };
    const [ruled] = bellItems([notice({ kind: 'AUTOMATION_NOTICE', automation })], []);
    expect(ruled).toMatchObject({ kind: 'AUTOMATION_NOTICE', automation: { ruleName: 'Urgentes', text: 'Revisar hoy' } });
    expect(other).not.toHaveProperty('automation');
    expect(other).not.toHaveProperty('bounceCode');
  });

  it('opens the ticket of a notice in the inbox', () => {
    expect(ticketPathOf(notice())).toBe('/inbox/t1');
  });

  it.each(['ESCALATION_OPENED', 'ESCALATION_INFORMATION_REQUESTED', 'ESCALATION_RESOLVED', 'ESCALATION_RETURNED', 'ESCALATION_SLA_AT_RISK', 'ESCALATION_SLA_BREACHED', 'ESCALATION_ASSIGNED', 'ESCALATION_UNASSIGNED', 'ESCALATION_RELEASED'] as const)('opens the ticket of %s with its escalations in view (ADR-0055, ADR-0056, ADR-0058 §6)', (kind) => {
    expect(ticketPathOf(notice({ kind }))).toBe('/inbox/t1#escalations');
  });

  it.each([
    [null, 2, false],
    [2, 2, false],
    [3, 2, false],
    [2, 3, true],
  ])('announces a count that went from %s to %s: %s (only news, never the first read)', (before, after, expected) => {
    expect(grewFrom(before, after)).toBe(expected);
  });
});

const account = (over: Partial<AccountNotice> = {}): AccountNotice => ({ id: 'a1', kind: 'AGENT_RENAMED', createdAt: '2026-10-13T11:00:00.000Z', readAt: null, rename: { provider: 'workspace' }, ...over });

describe('the notices about the agent themself (ADR-0102 §3.6)', () => {
  const providers = [{ name: 'workspace', label: 'Google Workspace' }];

  it('word a rename with the agent’s current name and the provider it came from, by its label', () => {
    expect(accountBellItems([account()], { name: 'Ada Lovelace', providers })).toEqual([
      { id: 'a1', kind: 'AGENT_RENAMED', source: 'account', ticketNumber: '', productName: '', createdAt: '2026-10-13T11:00:00.000Z', read: false, rename: { name: 'Ada Lovelace', provider: 'Google Workspace' } },
    ]);
  });

  it('say a rename by an administrator without a provider, and a provider it cannot label by its slug', () => {
    expect(accountBellItems([account({ rename: { provider: null } })], { name: 'Ada', providers })[0]?.rename).toEqual({ name: 'Ada' });
    expect(accountBellItems([account({ rename: { provider: 'okta' } })], { name: 'Ada', providers })[0]?.rename).toEqual({ name: 'Ada', provider: 'okta' });
    expect(accountBellItems([account({ kind: 'TICKET_ASSIGNED', rename: null })], { name: 'Ada', providers })[0]).not.toHaveProperty('rename');
  });

  // ADR-0102 §2.10: an administrator removed the agent's image; the notice says why, never who.
  it('keep the reason an administrator removed the agent’s image for, and nothing of a rename', () => {
    const removed = account({ id: 'a2', kind: 'AGENT_AVATAR_REMOVED', rename: null, avatarRemoval: { reason: 'IMPERSONATION' } });
    expect(accountBellItems([removed], { name: 'Ada', providers })).toEqual([
      { id: 'a2', kind: 'AGENT_AVATAR_REMOVED', source: 'account', ticketNumber: '', productName: '', createdAt: '2026-10-13T11:00:00.000Z', read: false, avatarRemoval: { reason: 'IMPERSONATION' } },
    ]);
    expect(accountBellItems([account({ avatarRemoval: null })], { name: 'Ada', providers })[0]).not.toHaveProperty('avatarRemoval');
  });

  it('join the ticket notices in one list, newest first', () => {
    const tickets = bellItems([notice({ id: 'n1', createdAt: '2026-10-13T12:00:00.000Z' }), notice({ id: 'n2', createdAt: '2026-10-13T10:00:00.000Z' })], []);
    const mine = accountBellItems([account()], { name: 'Ada', providers });
    expect(mergeBellItems(tickets, mine).map((item) => item.id)).toEqual(['n1', 'a1', 'n2']);
  });

  it.each([
    [null, null, null],
    [3, null, 3],
    [null, 2, 2],
    [3, 2, 5],
  ])('make one badge of %s ticket and %s account notices unread: %s', (tickets, mine, total) => {
    expect(totalUnread(tickets, mine)).toBe(total);
  });
});

describe('what also sounds and pops up (ADR-0102 §6.3, §6.4)', () => {
  it('follows the agent’s choice on PANEL, and everything a choice does not turn off', () => {
    const prefs = { CUSTOMER_MESSAGE: { PANEL: false }, ESCALATION_OPENED: { PANEL: true } };
    expect(alsoAlertsOnPanel('CUSTOMER_MESSAGE', prefs)).toBe(false);
    expect(alsoAlertsOnPanel('ESCALATION_OPENED', prefs)).toBe(true);
    expect(alsoAlertsOnPanel('REPLY_BOUNCED', prefs)).toBe(true);
    expect(alsoAlertsOnPanel('REPLY_BOUNCED', undefined)).toBe(true);
  });

  it.each(['SLA_BREACHED', 'TICKET_ASSIGNED'])('always alerts %s, whatever a stored choice says', (kind) => {
    expect(alsoAlertsOnPanel(kind, { [kind]: { PANEL: false } })).toBe(true);
  });

  it('alerts only the unread notices it had not seen, and none on the first look (the page load is not news)', () => {
    const items = [...bellItems([notice({ id: 'n1' }), notice({ id: 'n2', readAt: '2026-10-13T10:05:00.000Z' })], []), ...accountBellItems([account({ id: 'a1' })], { name: 'Ada', providers: [] })];
    expect(newUnread(null, items)).toEqual([]);
    expect(newUnread(new Set(['n1']), items).map((item) => item.id)).toEqual(['a1']);
  });
});

// ADR-0173 §2: a maintenance does not move by itself; when its hour comes, the bell tells who published it what it waits for.
describe('the notice of a maintenance', () => {
  const t = (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {});
  const due = (moment: 'START' | 'END'): AccountNotice => ({ id: 'a3', kind: 'MAINTENANCE_DUE', maintenance: { bulletinId: 'b1', title: 'Mantención de documentos', moment }, createdAt: '2026-10-13T11:00:00.000Z', readAt: null });
  const itemOf = (from: AccountNotice) => accountBellItems([from], { name: 'Ada', providers: [] })[0]!;

  it.each([
    ['START', 'Llegó la hora de «Mantención de documentos»: pásala a «En curso» cuando empiece', 'It is time for “Mantención de documentos”: move it to “In progress” when it starts'],
    ['END', 'Llegó la hora de terminar «Mantención de documentos»: pásala a «Terminada» o cambia su horario', 'It is time to finish “Mantención de documentos”: move it to “Finished” or change its schedule'],
  ] as const)('says at its %s what to do with it, by its title', (moment, spanish, english) => {
    const item = itemOf(due(moment));
    expect(item).toEqual({ id: 'a3', kind: 'MAINTENANCE_DUE', source: 'account', ticketNumber: '', productName: '', createdAt: '2026-10-13T11:00:00.000Z', read: false, maintenance: { title: 'Mantención de documentos', moment } });
    expect(bellText(item, t, language())).toBe(spanish);
    setLocale('en');
    try {
      expect(bellText(item, t, language())).toBe(english);
    } finally {
      setLocale('es');
    }
  });

  it('has words of its own when the API does not say which one', () => {
    expect(bellText(itemOf(account({ kind: 'MAINTENANCE_DUE', rename: null })), t, language())).toBe('Llegó la hora de una mantención');
  });

  it('opens its bulletin in Shirase; the notices about the agent open the profile', () => {
    expect(accountPathOf(due('END'))).toBe('/shirase/bulletins/b1');
    expect(accountPathOf(account())).toBe('/profile');
  });
});

// ADR-0191 §1: the bell reminds who is responsible for privacy, and never says who asked.
describe('the notice of a request about personal data that is about to be due', () => {
  const t = (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {});
  const due: AccountNotice = { id: 'a5', kind: 'PERSONAL_DATA_REQUEST_DUE', personalDataRequest: { requestId: 'r1', number: 'PRI-12', dueOn: '2027-04-09' }, createdAt: '2027-04-02T12:00:00.000Z', readAt: null };
  const itemOf = (from: AccountNotice) => accountBellItems([from], { name: 'Ada', providers: [] })[0]!;
  afterEach(() => {
    setDisplayTimeZone(undefined);
    setLocale('es');
  });

  it('says which one and its last day, the same wherever the agent is', () => {
    setDisplayTimeZone('Pacific/Pago_Pago');
    expect(bellText(itemOf(due), t, language())).toBe('La solicitud PRI-12 sobre datos personales vence el 9 abr 2027');
    setLocale('en');
    expect(bellText(itemOf(due), t, language())).toBe('Request PRI-12 about personal data is due on Apr 9, 2027');
  });

  it('opens the request, as the notice of its erasure does', () => {
    expect(accountPathOf(due)).toBe('/platform/privacy/r1');
    expect(accountPathOf(account({ kind: 'PERSONAL_DATA_ERASURE', rename: null, personalDataErasure: { requestId: 'r2', number: 'PRI-12', outcome: 'STOPPED' } }))).toBe('/platform/privacy/r2');
  });

  it('has words of its own when the API does not say which one', () => {
    expect(bellText(itemOf(account({ kind: 'PERSONAL_DATA_REQUEST_DUE', rename: null })), t, language())).toBe('Una solicitud sobre datos personales está por vencer');
  });
});

// ADR-0191 §4: an erasure goes on by itself, and the bell says when somebody has to go on.
describe('the notice of an erasure', () => {
  const t = (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {});
  const said = (personalDataErasure: unknown) => bellText(accountBellItems([account({ kind: 'PERSONAL_DATA_ERASURE', rename: null, personalDataErasure } as Partial<AccountNotice>)], { name: 'Ada', providers: [] })[0]!, t, language());

  it.each([
    ['BLOCKED', 'El borrado de la solicitud PRI-12 no comenzó: hay un ticket abierto'],
    ['STOPPED', 'El borrado de la solicitud PRI-12 se detuvo'],
    ['FINISHED', 'El borrado de la solicitud PRI-12 terminó: falta avisar a la persona'],
  ])('says that it is %s, and never whose it is', (outcome, words) => {
    expect(said({ requestId: 'r1', number: 'PRI-12', outcome })).toBe(words);
  });

  it('has words of its own for one it does not know', () => {
    for (const unknown of [undefined, { requestId: 'r1', number: 'PRI-12', outcome: 'LATER' }]) expect(said(unknown)).toBe('Hay novedades de un borrado de datos personales');
  });
});

// ADR-0173 §6: an alert left a draft that no customer sees yet, and the bell tells who publishes.
describe('the notice of a possible incident', () => {
  const t = (key: string, params?: Record<string, unknown>, choice?: number) => i18n.global.t(key, params ?? {}, choice ?? 1);
  const few = (names: string[] = [], more = 0) => ({ names, more });
  const drafted = (components = few(['Ingreso', 'App Onsite']), groups = few(['iBuilder']), since = '2026-12-27T09:12:00.000Z'): AccountNotice => ({
    ...{ id: 'a4', kind: 'INCIDENT_DRAFTED', incident: { bulletinId: 'b1', components, groups, since }, createdAt: '2026-12-27T09:12:01.000Z', readAt: null },
  });
  const itemOf = (from: AccountNotice) => accountBellItems([from], { name: 'Ada', providers: [] })[0]!;
  const popup = (from: AccountNotice) => popupOf(itemOf(from), { t, locale: language(), now: Date.parse('2026-12-27T09:16:00.000Z') });
  beforeEach(() => setDisplayTimeZone('UTC'));
  afterEach(() => {
    setDisplayTimeZone(undefined);
    setLocale('es');
  });

  it('keeps what it affects and since when, which the bell says without the text of the draft', () => {
    expect(itemOf(drafted())).toEqual({
      ...{ id: 'a4', kind: 'INCIDENT_DRAFTED', source: 'account', ticketNumber: '', productName: '', createdAt: '2026-12-27T09:12:01.000Z', read: false },
      incident: { components: few(['Ingreso', 'App Onsite']), groups: few(['iBuilder']), since: '2026-12-27T09:12:00.000Z' },
    });
  });

  it.each([
    ['its components and their group', drafted(), 'Posible incidente en Ingreso y App Onsite, de iBuilder: revisa el borrador', 'Possible incident in Ingreso and App Onsite, part of iBuilder: review the draft'],
    [
      ...['several groups, and only the first components of many', drafted(few(['Ingreso', 'Compras', 'Informes'], 4), few(['iBuilder', 'IConstruye']))] as const,
      ...['Posible incidente en Ingreso, Compras, Informes y 4 más, de iBuilder e IConstruye: revisa el borrador', 'Possible incident in Ingreso, Compras, Informes, and 4 more, part of iBuilder and IConstruye: review the draft'] as const,
    ],
    ['a component without a group', drafted(few(['Ingreso']), few()), 'Posible incidente en Ingreso: revisa el borrador', 'Possible incident in Ingreso: review the draft'],
    ['no component', drafted(few(), few()), 'Posible incidente, sin componente todavía: revisa el borrador', 'Possible incident, no component yet: review the draft'],
    ['nothing of it, when the API does not say', account({ kind: 'INCIDENT_DRAFTED', rename: null }), 'Posible incidente: revisa el borrador', 'Possible incident: review the draft'],
  ])('says in the bell %s', (_what, from, spanish, english) => {
    expect(bellText(itemOf(from), t, language())).toBe(spanish);
    setLocale('en');
    expect(bellText(itemOf(from), t, language())).toBe(english);
  });

  it.each([
    ['where and since when', drafted(), ['Posible incidente en iBuilder', 'Ingreso y App Onsite, desde las 09:12. Revisa el borrador.'], ['Possible incident in iBuilder', 'Ingreso and App Onsite, since 09:12. Review the draft.']],
    ['a component without a group', drafted(few(['Ingreso']), few()), ['Posible incidente', 'Ingreso, desde las 09:12. Revisa el borrador.'], ['Possible incident', 'Ingreso, since 09:12. Review the draft.']],
    ['no component', drafted(few(), few()), ['Posible incidente', 'Sin componente todavía, desde las 09:12. Revisa el borrador.'], ['Possible incident', 'No component yet, since 09:12. Review the draft.']],
    [
      ...['the date, of an alert of another day', drafted(few(['Ingreso']), few(['iBuilder']), '2026-12-26T22:05:00.000Z')] as const,
      ...[['Posible incidente en iBuilder', 'Ingreso, desde el 26 dic 2026, 22:05. Revisa el borrador.'], ['Possible incident in iBuilder', 'Ingreso, since Dec 26, 2026, 22:05. Review the draft.']] as const,
    ],
  ])('pops up with a title and says %s', (_what, from, spanish, english) => {
    expect(popup(from)).toEqual({ title: spanish[0], message: spanish[1] });
    setLocale('en');
    expect(popup(from)).toEqual({ title: english[0], message: english[1] });
  });

  it('leaves the pop-up of any other notice in the one line of the bell', () => {
    expect(popup(account({ kind: 'INCIDENT_DRAFTED', rename: null }))).toEqual({ message: 'Posible incidente: revisa el borrador' });
    expect(popup(account({ kind: 'MAINTENANCE_DUE', rename: null }))).toEqual({ message: 'Llegó la hora de una mantención' });
  });

  it('opens the draft in Shirase', () => {
    expect(accountPathOf(drafted())).toBe('/shirase/bulletins/b1');
  });
});

// ADR-0110 §3, §5: the notices of an internal request open the ORIGIN ticket and are worded by their kind, with its number; never the text of a reply.
describe('the notices of an internal request', () => {
  it.each([
    ['INTERNAL_REQUEST_RESOLVED', 'Se resolvió una solicitud interna de IBU-4', 'An internal request of IBU-4 was resolved'],
    ['INTERNAL_REQUEST_REPLIED', 'Respondieron una solicitud interna de IBU-4', 'An internal request of IBU-4 got a reply'],
  ] as const)('words %s in Spanish and English and opens its ticket', (kind, spanish, english) => {
    const [item] = bellItems([notice({ kind })], []);
    if (item === undefined) throw new Error('no item');
    const t = (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {});
    expect(bellText(item, t, language())).toBe(spanish);
    setLocale('en');
    try {
      expect(bellText(item, t, language())).toBe(english);
    } finally {
      setLocale('es');
    }
    expect(ticketPathOf({ ticketId: 't1', kind })).toBe('/inbox/t1#internal-requests');
  });

  // ADR-0154 §2, ADR-0140 §4: the same words as the Slack direct message, with the number of the REQUEST's ticket; it opens that ticket, not its requests.
  it('words INTERNAL_REQUEST_ORIGIN_ENDED as the Slack message does and opens the request ticket', () => {
    const [item] = bellItems([notice({ kind: 'INTERNAL_REQUEST_ORIGIN_ENDED', ticketNumber: 'TI-7', originEnded: { ticketNumber: 'IBU-9', productId: 'p2', state: 'SOLVED' } })], []);
    if (item === undefined) throw new Error('no item');
    const t = (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {});
    expect(bellText(item, t, language())).toBe('Terminó el ticket de origen de la solicitud TI-7');
    setLocale('en');
    try {
      expect(bellText(item, t, language())).toBe('The origin ticket of request TI-7 ended');
    } finally {
      setLocale('es');
    }
    expect(ticketPathOf({ ticketId: 't1', kind: 'INTERNAL_REQUEST_ORIGIN_ENDED' })).toBe('/inbox/t1');
  });
});

// ADR-0118 §10: the customer changed the custom fields of a ticket; the assignee is told by kind and number, never the values.
describe('the notice of custom fields changed by the customer', () => {
  it('words it in Spanish and English and opens its ticket', () => {
    const [item] = bellItems([notice({ kind: 'CUSTOMER_FIELDS_CHANGED' })], []);
    if (item === undefined) throw new Error('no item');
    const t = (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {});
    expect(bellText(item, t, language())).toBe('El cliente cambió los campos de IBU-4');
    setLocale('en');
    try {
      expect(bellText(item, t, language())).toBe('The customer changed the fields of IBU-4');
    } finally {
      setLocale('es');
    }
    expect(ticketPathOf({ ticketId: 't1', kind: 'CUSTOMER_FIELDS_CHANGED' })).toBe('/inbox/t1');
  });
});

// ADR-0140 §2: a ticket of a followed contact or company opened, or was linked to a followed company; the bell names what the agent follows.
describe('the notice of what the agent follows', () => {
  const t = (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {});
  const followed = (reason: 'OPENED' | 'LINKED', name: string | null) =>
    notice({ kind: 'SUBSCRIPTION_TICKET', subscription: { target: 'COMPANY', targetId: '0193b9a2-7c00-7000-8000-000000000001', reason, name } });

  it('says a new ticket of what is followed, by its name, in Spanish and English, and opens the ticket', () => {
    const [item] = bellItems([followed('OPENED', 'ACME')], []);
    if (item === undefined) throw new Error('no item');
    expect(bellText(item, t, language())).toBe('Nuevo ticket de ACME');
    setLocale('en');
    try {
      expect(bellText(item, t, language())).toBe('New ticket from ACME');
    } finally {
      setLocale('es');
    }
    expect(ticketPathOf({ ticketId: 't1', kind: 'SUBSCRIPTION_TICKET' })).toBe('/inbox/t1');
  });

  it('says a ticket linked to what is followed', () => {
    const [item] = bellItems([followed('LINKED', 'ACME')], []);
    if (item === undefined) throw new Error('no item');
    expect(bellText(item, t, language())).toBe('Ticket vinculado a ACME');
    setLocale('en');
    try {
      expect(bellText(item, t, language())).toBe('Ticket linked to ACME');
    } finally {
      setLocale('es');
    }
  });

  it('says the ticket number when the agent can no longer read what they follow', () => {
    const [item] = bellItems([followed('OPENED', null)], []);
    if (item === undefined) throw new Error('no item');
    expect(bellText(item, t, language())).toBe('Ticket IBU-4 de lo que sigues');
  });

  it('keeps the words of every other kind', () => {
    const [item] = bellItems([notice({ kind: 'TICKET_ASSIGNED', subscription: null })], []);
    if (item === undefined) throw new Error('no item');
    expect(item.subscription).toBeUndefined();
    expect(bellText(item, t, language())).toBe('Te asignaron IBU-4');
  });
});
