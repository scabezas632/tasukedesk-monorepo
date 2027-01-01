// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { PersonalDataRequest } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { found, NOW, preview, request, run, steps } from '../../components/privacy/__tests__/privacy-fixtures';
import { setDisplayTimeZone } from '../../utils/format';
import { toasts } from '../../utils/toasts';
import ListPage from '../platform/privacy/index.vue';
import RequestPage from '../platform/privacy/[id].vue';

/** ADR-0191 in the panel, outside Nuxt: what each page asks of the BFF, what it shows, and what it never puts in an address or a title. */
const copy = es.privacy;
const base = '/api/privacy/requests/r1';
const NuxtLink = { props: ['to'], template: '<a :href="typeof to === \'string\' ? to : to.path"><slot /></a>' };
const problem = (code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(code), { statusCode: 409, data: { data: { code, ...extra } } });

let me: { id: string; platformAdmin: boolean; privacyOfficer: boolean; memberships: { productId: string; role: string }[] };
let answers: Record<string, unknown>;
let api = vi.fn<(url: string, options?: { method?: string; body?: unknown }) => Promise<unknown>>();
let titles: string[];
let query: Record<string, string>;
const push = vi.fn();
const replace = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  setDisplayTimeZone('UTC');
  toasts.value = [];
  me = { id: 'a1', platformAdmin: false, privacyOfficer: true, memberships: [] };
  query = {};
  titles = [];
  push.mockReset();
  replace.mockReset();
  answers = { [`GET ${base}`]: request(), [`GET ${base}/erasure`]: preview(), [`POST ${base}/person-search`]: found() };
  api = vi.fn((url, options) => {
    const answer = answers[`${options?.method ?? 'GET'} ${url}`];
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: ({ title }: { title: () => string }) => titles.push(title()),
    useWorkspace: () => ({ me: { error: ref(undefined), status: ref('success'), refresh: vi.fn() }, agent: ref(me) }),
    useRoute: () => ({ params: { id: 'r1' }, query }),
    useRouter: () => ({ push, replace }),
  });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const open = async (page: object): Promise<VueWrapper> => {
  const wrapper = mount(page as never, { global: { stubs: { NuxtLink } }, attachTo: document.body });
  await flushPromises();
  return wrapper;
};
const part = (name: string): string => `[data-part="${name}"]`;
const dialog = (wrapper: VueWrapper): DOMWrapper<Element> => wrapper.findAll('dialog').find((one) => (one.element as HTMLDialogElement).open)!;
const field = (wrapper: Pick<DOMWrapper<Element>, 'findAll' | 'get'>, label: string) => {
  const id = wrapper.findAll('label').find((one) => one.text().startsWith(label))!.attributes('for')!;
  return wrapper.get(`[id="${id}"]`);
};
const sent = (method: string, url: string) => api.mock.calls.filter(([asked, options]) => asked === url && options?.method === method).map(([, options]) => options?.body);
const list = (state: string): string => `GET /api/privacy/requests?limit=30&state=${state}`;

describe('the list of requests', () => {
  beforeEach(() => {
    answers[list('OPEN')] = { items: [request({ dueOn: '2027-01-21' }), request({ id: 'r2', number: 'PRI-13', kind: 'ACCESS', person: { name: null, email: 'leo@cliente.test' }, identityCheck: null })], nextCursor: null };
    answers[list('CLOSED')] = {
      items: [request({ id: 'r3', number: 'PRI-3', person: null, outcome: { result: 'REJECTED', reason: 'NOT_OURS', at: '2027-01-10T12:00:00.000Z', by: { agentId: 'a1', displayName: 'Grace' } } })],
      nextCursor: null,
    };
  });

  it('shows the open ones with who asked, what is left and how long there is', async () => {
    const wrapper = await open(ListPage);
    const rows = wrapper.findAll(part('request-row'));
    expect(rows.map((row) => row.get('a').attributes('href'))).toEqual(['/platform/privacy/r1', '/platform/privacy/r2']);
    expect(rows[0]!.text()).toContain('PRI-12');
    expect(rows[0]!.text()).toContain('Eliminar sus datos');
    expect(rows[0]!.text()).toContain('Ana Rojas');
    expect(rows[0]!.get(part('progress')).text()).toBe(copy.progress.CONFIRM);
    expect(rows[0]!.get(part('due')).text()).toContain('Vence mañana');
    expect(rows[0]!.get(part('due')).attributes('data-presses')).toBe('true');
    expect(rows[1]!.text()).toContain('leo@cliente.test');
    expect(rows[1]!.get(part('due')).attributes('data-presses')).toBe('false');
    expect(titles).toEqual([copy.title]);
  });

  it('shows the closed ones, which say how they ended and no longer who asked', async () => {
    query = { tab: 'closed' };
    const wrapper = await open(ListPage);
    const row = wrapper.get(part('request-row'));
    expect(row.text()).toContain('PRI-3');
    expect(row.text()).toContain('Rechazada: Otra empresa decide sobre esos datos');
    expect(row.text()).toContain('10 ene 2027');
    expect(wrapper.text()).toContain(copy.none.closed);
    expect(wrapper.findAll('thead th').map((cell) => cell.text())).not.toContain(copy.columns.person);
  });

  it('goes from a tab to the other through the address', async () => {
    const wrapper = await open(ListPage);
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click');
    expect(replace).toHaveBeenCalledWith({ path: '/platform/privacy', query: { tab: 'closed' } });
  });

  it('says that there is none', async () => {
    answers[list('OPEN')] = { items: [], nextCursor: null };
    expect((await open(ListPage)).text()).toContain(copy.none.openTitle);
  });

  it('is not for who is not a privacy officer, not even for who administers the organization', async () => {
    me = { ...me, privacyOfficer: false, platformAdmin: true };
    const wrapper = await open(ListPage);
    expect(wrapper.text()).toContain(copy.forbidden.title);
    expect(api).not.toHaveBeenCalled();
    expect(wrapper.find(part('register-request')).exists()).toBe(false);
  });

  it('registers one with the day it was asked and opens it', async () => {
    answers['POST /api/privacy/requests'] = { id: 'r9', number: 'PRI-14' };
    const wrapper = await open(ListPage);
    await wrapper.get(part('register-request')).trigger('click');
    const form = dialog(wrapper);
    expect(form.get(part('submit')).attributes('disabled')).toBeDefined();
    await field(form, copy.opened.kind).setValue('ERASURE');
    expect(form.text()).toContain(copy.opened.kindHint.ERASURE);
    await field(form, copy.opened.email).setValue(' ana@cliente.test ');
    await field(form, copy.opened.name).setValue('Ana Rojas');
    expect((field(form, copy.opened.askedOn).element as HTMLInputElement).value).toBe('2027-01-20');
    await field(form, copy.opened.askedOn).setValue('2027-01-04');
    await field(form, copy.opened.ticket).setValue('ibu-9');
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', '/api/privacy/requests')).toEqual([{ kind: 'ERASURE', email: 'ana@cliente.test', name: 'Ana Rojas', askedOn: '2027-01-04', ticketNumber: 'IBU-9' }]);
    expect(push).toHaveBeenCalledWith('/platform/privacy/r9');
    expect(toasts.value.map(({ message }) => message)).toEqual(['Solicitud PRI-14 registrada.']);
  });

  it('says at its field what the API refused, and keeps what was typed', async () => {
    answers['POST /api/privacy/requests'] = problem('INVALID_PERSONAL_DATA_REQUEST', { field: 'ticketNumber' });
    const wrapper = await open(ListPage);
    await wrapper.get(part('register-request')).trigger('click');
    const form = dialog(wrapper);
    await field(form, copy.opened.kind).setValue('ACCESS');
    await field(form, copy.opened.email).setValue('ana@cliente.test');
    await field(form, copy.opened.ticket).setValue('IBU-99');
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(form.text()).toContain(copy.fieldErrors.ticketNumber);
    expect((field(form, copy.opened.email).element as HTMLInputElement).value).toBe('ana@cliente.test');
    expect(push).not.toHaveBeenCalled();
  });
});

describe('the page of a request', () => {
  it('names the request in the title of the page, never the person', async () => {
    const wrapper = await open(RequestPage);
    expect(wrapper.get('h1').text()).toBe('PRI-12: eliminar sus datos');
    expect(titles.join()).not.toContain('Ana');
    expect(wrapper.get(part('request-facts')).text()).toContain('Ana Rojas, ana@cliente.test');
    expect(wrapper.get(part('request-facts')).text()).toContain('3 feb 2027. Vence en 14 días');
  });

  it('asks nothing for who is not a privacy officer', async () => {
    me = { ...me, privacyOfficer: false };
    expect((await open(RequestPage)).text()).toContain(copy.forbidden.title);
    expect(api).not.toHaveBeenCalled();
  });

  it('links the ticket only for who may read tickets', async () => {
    expect((await open(RequestPage)).get(part('request-ticket')).find('a').exists()).toBe(false);
    me = { ...me, memberships: [{ productId: 'p1', role: 'AGENT' }] };
    expect((await open(RequestPage)).get(part('request-ticket')).get('a').attributes('href')).toBe('/inbox/t9');
  });

  it('says what an erasure would take: the tickets, the copies and what others wrote', async () => {
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('erasure-counts')).text()).toBe('2 tickets, con 7 mensajes y un archivo.');
    expect(wrapper.findAll(part('erasure-ticket'))).toHaveLength(2);
    expect(wrapper.text()).toContain('Participó en un ticket de otra persona, o alguien siguió ahí uno suyo: IBU-5');
    expect(wrapper.get(part('mention')).text()).toContain('hablé con Ana Rojas');
    expect(wrapper.get(part('external')).text()).toContain('Slack');
    expect(wrapper.get(part('external')).text()).toContain('2 copias');
    expect(wrapper.get(part('external')).text()).not.toContain('Linear 0');
    expect(wrapper.get(part('impossible')).text()).toContain(copy.external.impossible.ai);
  });

  it('looks for who asked by itself while nobody is marked, and marks a contact', async () => {
    answers[`GET ${base}/erasure`] = preview({ contacts: [], tickets: [], inCopy: [], mentions: [], counts: { tickets: 0, messages: 0, files: 0 } });
    const wrapper = await open(RequestPage);
    expect(sent('POST', `${base}/person-search`)).toEqual([{}]);
    const rows = wrapper.findAll(part('found'));
    expect(rows.map((row) => row.text())).toEqual(['Ana Rojas, ana@cliente.testConstructora Andes, 2 tickets', 'Ana M. Rojas, ana.rojas@otro.testNingún ticket', 'ana@cliente.test, solo en copiaEn copia en un ticket de otra persona']);
    expect(wrapper.get(part('missing')).text()).toContain('marcar quién es');
    expect(wrapper.get(part('confirm-erasure')).attributes('disabled')).toBeDefined();
    answers[`GET ${base}/erasure`] = preview();
    await rows[0]!.get('input').setValue(true);
    await flushPromises();
    expect(sent('PUT', `${base}/person`)).toEqual([{ contactIds: ['c1'], copyAddresses: [] }]);
    expect(wrapper.find(part('missing')).exists()).toBe(false);
  });

  it('does not search by itself once somebody is marked, and unmarks them', async () => {
    const wrapper = await open(RequestPage);
    expect(sent('POST', `${base}/person-search`)).toEqual([]);
    await wrapper.get(part('found')).get('input').setValue(false);
    await flushPromises();
    expect(sent('PUT', `${base}/person`)).toEqual([{ contactIds: [], copyAddresses: [] }]);
  });

  it('searches for another address in the body of the request, and never in an address', async () => {
    const wrapper = await open(RequestPage);
    await field(wrapper.get(part('person')), copy.person.search).setValue('ana@otro.test');
    await wrapper.get(part('person')).get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/person-search`)).toEqual([{ text: 'ana@otro.test' }]);
    expect(api.mock.calls.map(([url]) => url).join()).not.toContain('otro.test');
    expect(replace).not.toHaveBeenCalled();
  });

  it('keeps two marks made one right after the other', async () => {
    const wrapper = await open(RequestPage);
    await wrapper.get(part('person')).get('form').trigger('submit');
    await flushPromises();
    const boxes = wrapper.findAll(part('found')).map((row) => row.get('input'));
    void boxes[1]!.setValue(true);
    void boxes[2]!.setValue(true);
    await flushPromises();
    expect(sent('PUT', `${base}/person`)).toEqual([{ contactIds: ['c1', 'c2'], copyAddresses: [] }, { contactIds: ['c1', 'c2'], copyAddresses: ['ana@cliente.test'] }]);
  });

  it('takes back a mark that the API refused, and says why', async () => {
    answers[`PUT ${base}/person`] = problem('PERSONAL_DATA_ERASURE_CONFIRMED');
    const wrapper = await open(RequestPage);
    const box = wrapper.get(part('found')).get('input');
    await box.setValue(false);
    await flushPromises();
    expect((box.element as HTMLInputElement).checked).toBe(true);
    expect(toasts.value.map(({ message }) => message)).toEqual([es.errors.PERSONAL_DATA_ERASURE_CONFIRMED]);
  });

  it('keeps one ticket with a reason, and takes it in again', async () => {
    const [first, second] = preview().tickets;
    answers[`GET ${base}/erasure`] = preview({ tickets: [first!, { ...second!, kept: 'LEGAL_CLAIMS' }] });
    const wrapper = await open(RequestPage);
    const rows = wrapper.findAll(part('erasure-ticket'));
    await rows[0]!.get(part('keep-ticket')).trigger('click');
    const form = dialog(wrapper);
    expect(form.text()).toContain('Conservar IBU-2');
    await field(form, copy.dialogs.keep.label).setValue('LEGAL_DUTY');
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(sent('PUT', `${base}/kept-tickets/t2`)).toEqual([{ reason: 'LEGAL_DUTY' }]);
    expect(rows[1]!.text()).toContain('Se conserva: Se necesita para un reclamo');
    await rows[1]!.get(part('include-ticket')).trigger('click');
    await flushPromises();
    expect(sent('DELETE', `${base}/kept-tickets/t1`)).toHaveLength(1);
  });

  it('says what each text of somebody else is: a note, a message or the subject of a ticket', async () => {
    const [note] = preview().mentions;
    answers[`GET ${base}/erasure`] = preview({ mentions: [note!, { ...note!, textId: 'm2', kind: 'MESSAGE' }, { ...note!, textId: 't5', kind: 'SUBJECT', around: 'Acceso de Ana Rojas' }] });
    const wrapper = await open(RequestPage);
    const texts = wrapper.findAll(part('mention'));
    expect(texts.map((text, i) => text.text().includes(['Nota interna', 'Mensaje', 'Asunto del ticket'][i]!))).toEqual([true, true, true]);
    await texts[2]!.get('input').setValue(true);
    await flushPromises();
    expect(sent('PUT', `${base}/chosen-texts/t5`)).toHaveLength(1);
  });

  it('chooses a text of somebody else', async () => {
    const wrapper = await open(RequestPage);
    await wrapper.get(part('mention')).get('input').setValue(true);
    await flushPromises();
    expect(sent('PUT', `${base}/chosen-texts/m1`)).toHaveLength(1);
  });

  it('does not let an erasure be confirmed while a ticket is open, and names it', async () => {
    const [first, second] = preview().tickets;
    answers[`GET ${base}/erasure`] = preview({ blocked: true, tickets: [first!, { ...second!, open: true }] });
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('erasure-blocked')).text()).toContain('IBU-1');
    expect(wrapper.get(part('erasure-blocked')).text()).not.toContain('IBU-2');
    expect(wrapper.get(part('missing')).text()).toContain('resolver o cerrar un ticket abierto');
    expect(wrapper.get(part('confirm-erasure')).attributes('disabled')).toBeDefined();
  });

  it('confirms an erasure only with the number of the request typed by hand', async () => {
    const wrapper = await open(RequestPage);
    await wrapper.get(part('confirm-erasure')).trigger('click');
    const form = dialog(wrapper);
    expect(form.text()).toContain('2 tickets, con 7 mensajes y un archivo.');
    const typed = field(form, 'Escribe PRI-12 para confirmar');
    for (const wrong of ['', 'PRI-1', 'PRI-123']) {
      await typed.setValue(wrong);
      expect(form.get(part('submit')).attributes('disabled')).toBeDefined();
    }
    await typed.setValue(' pri-12 ');
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/erasure/confirmation`)).toEqual([{ number: 'PRI-12' }]);
  });

  it('freezes what was chosen once it is confirmed, and cancels it until it starts', async () => {
    answers[`GET ${base}`] = request({ run: run() });
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('run')).text()).toContain('Comienza el 21 ene 2027, 14:00');
    for (const gone of ['keep-ticket', 'confirm-erasure', 'reject', 'answer', 'retry-erasure']) expect(wrapper.find(part(gone)).exists()).toBe(false);
    expect(wrapper.get(part('person')).find('input').exists()).toBe(false);
    expect(wrapper.get(part('mention')).find('input').exists()).toBe(false);
    await wrapper.get(part('cancel-erasure')).trigger('click');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(sent('DELETE', `${base}/erasure/confirmation`)).toHaveLength(1);
  });

  it('shows each part of an erasure under way, what is left of one that failed, and tries it again', async () => {
    const failed = steps('DONE').map((step) => (step.context === 'knowledge' ? { ...step, state: 'FAILED' as const, remaining: 3 } : step));
    answers[`GET ${base}`] = request({ run: run({ startedAt: '2027-01-19T14:00:00.000Z', counts: { tickets: 2, inCopy: 1, texts: 0 }, steps: failed }) });
    const wrapper = await open(RequestPage);
    expect(api.mock.calls.map(([url]) => url)).not.toContain(`${base}/erasure`);
    const rows = wrapper.findAll(part('run-step'));
    expect(rows.map((row) => row.attributes('data-state'))).toEqual(['DONE', 'DONE', 'DONE', 'FAILED', 'DONE', 'DONE']);
    expect(rows[3]!.text()).toContain('Quedan 3 documentos');
    expect(wrapper.find(part('cancel-erasure')).exists()).toBe(false);
    await wrapper.get(part('retry-erasure')).trigger('click');
    await flushPromises();
    expect(sent('POST', `${base}/erasure/retry`)).toHaveLength(1);
  });

  it('does not close a request while a copy outside is left, and says where each one is', async () => {
    const slack = { destination: 'SLACK' as const, count: 2, copies: [{ ticketId: 't2', ticketNumber: 'IBU-2', place: '#soporte', url: 'https://slack.example/1' }, { ticketId: 't1', ticketNumber: 'IBU-1', place: null, url: null }], doneAt: null, doneBy: null };
    const over = { startedAt: '2027-01-19T14:00:00.000Z', finishedAt: '2027-01-19T14:05:00.000Z', steps: steps('DONE') };
    answers[`GET ${base}`] = request({ run: run({ ...over, external: [slack] }) });
    const wrapper = await open(RequestPage);
    const copies = wrapper.findAll(part('external-copy'));
    expect(copies[0]!.text()).toContain('IBU-2, en #soporte');
    expect(copies[0]!.get('a').attributes()).toMatchObject({ href: 'https://slack.example/1', target: '_blank', rel: 'noopener noreferrer' });
    expect(copies[1]!.find('a').exists()).toBe(false);
    expect(wrapper.get(part('answer')).attributes('disabled')).toBeDefined();
    answers[`GET ${base}`] = request({ run: run({ ...over, external: [{ ...slack, doneAt: '2027-01-20T10:00:00.000Z', doneBy: { agentId: 'a1', displayName: 'Grace Hopper' } }] }) });
    await wrapper.get(part('erased-outside')).trigger('click');
    await flushPromises();
    expect(sent('PUT', `${base}/external-copies/SLACK`)).toHaveLength(1);
    expect(wrapper.get(part('external')).text()).toContain('Eliminadas el 20 ene 2027 por Grace Hopper');
    await wrapper.get(part('answer')).trigger('click');
    expect(dialog(wrapper).text()).toContain(copy.dialogs.answer.text);
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/answer`)).toHaveLength(1);
  });

  it('rejects one with a reason, reminding what to tell the person', async () => {
    const wrapper = await open(RequestPage);
    await wrapper.get(part('reject')).trigger('click');
    const form = dialog(wrapper);
    expect(form.text()).toContain('reclamar ante la autoridad de protección de datos');
    expect(form.get(part('submit')).attributes('disabled')).toBeDefined();
    await field(form, copy.dialogs.reject.label).setValue('NOT_OURS');
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/rejection`)).toEqual([{ reason: 'NOT_OURS' }]);
  });

  it('says in the dialog why the API refused, and stays open', async () => {
    answers[`POST ${base}/extension`] = problem('PERSONAL_DATA_REQUEST_NOT_EXTENDABLE', { reason: 'EXPIRED' });
    const wrapper = await open(RequestPage);
    await wrapper.get(part('extend')).trigger('click');
    await field(dialog(wrapper), copy.dialogs.extend.label).setValue('COMPLEX');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(dialog(wrapper).get(part('error')).text()).toBe(es.errors.PERSONAL_DATA_REQUEST_NOT_EXTENDABLE);
  });

  it('writes how the identity was checked, which is needed to close another kind', async () => {
    answers[`GET ${base}`] = request({ kind: 'ACCESS', identityCheck: null });
    const wrapper = await open(RequestPage);
    expect(api.mock.calls.map(([url]) => url)).not.toContain(`${base}/erasure`);
    expect(wrapper.text()).toContain(copy.byHand);
    expect(wrapper.find(part('erasure')).exists()).toBe(false);
    expect(wrapper.find(part('external')).exists()).toBe(false);
    expect(wrapper.get(part('person')).find('input[type="checkbox"]').exists()).toBe(false);
    expect(wrapper.get(part('answer')).attributes('disabled')).toBeDefined();
    await wrapper.get(part('check-identity')).trigger('click');
    await field(dialog(wrapper), copy.dialogs.identity.label).setValue('PRODUCT_SIGN_IN');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(sent('PUT', `${base}/identity-check`)).toEqual([{ identityCheck: 'PRODUCT_SIGN_IN' }]);
  });

  it('leaves only the proof of a closed one', async () => {
    const closed: PersonalDataRequest = request({
      person: null,
      run: run({ startedAt: '2027-01-19T14:00:00.000Z', finishedAt: '2027-01-19T14:05:00.000Z', steps: steps('DONE'), counts: { tickets: 2, inCopy: 1, texts: 0 }, external: [{ destination: 'SLACK', count: 2, copies: [], doneAt: '2027-01-20T10:00:00.000Z', doneBy: { agentId: 'a2', displayName: null } }] }),
      outcome: { result: 'ANSWERED', reason: null, at: '2027-01-20T12:00:00.000Z', by: { agentId: 'a1', displayName: 'Grace Hopper' } },
    });
    answers[`GET ${base}`] = closed;
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('request-facts')).text()).toContain('Respondida, el 20 ene 2027 por Grace Hopper');
    expect(wrapper.get(part('request-facts')).text()).toContain(copy.forgotten);
    expect(wrapper.get(part('external')).text()).toContain(`Eliminadas el 20 ene 2027 por ${copy.someone}`);
    expect(wrapper.find(part('person')).exists()).toBe(false);
    for (const gone of ['reject', 'answer', 'extend', 'check-identity', 'pending-outside', 'retry-erasure']) expect(wrapper.find(part(gone)).exists()).toBe(false);
  });

  it('says why a request could not be read', async () => {
    answers[`GET ${base}`] = problem('PERSONAL_DATA_REQUEST_NOT_FOUND');
    expect((await open(RequestPage)).text()).toContain(es.errors.PERSONAL_DATA_REQUEST_NOT_FOUND);
  });

  it('says that what is erased could not be read, and lets nobody confirm it blind', async () => {
    answers[`GET ${base}/erasure`] = problem('UNKNOWN');
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('erasure')).find('[role="alert"]').exists()).toBe(true);
    expect(wrapper.get(part('confirm-erasure')).attributes('disabled')).toBeDefined();
  });
});
