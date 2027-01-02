// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { DOMWrapper, VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { PersonalDataRequest } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { correction, dataFile, disclosure, found, freeze, FROZEN, NOW, officer, outside, preview, request, run, steps } from '../../components/privacy/__tests__/privacy-fixtures';
import { setDisplayTimeZone } from '../../utils/format';
import { toasts } from '../../utils/toasts';
import ListPage from '../platform/privacy/index.vue';
import RequestPage from '../platform/privacy/[id].vue';

/** ADR-0191 in the panel, outside Nuxt: what each page asks of the BFF, what it shows, and what it never puts in an address or a title. */
const copy = es.privacy;
const base = '/api/privacy/requests/r1';
let leaving: ((to: { path: string }) => boolean | Promise<boolean>) | undefined;
vi.mock('vue-router', () => ({ onBeforeRouteLeave: (guard: typeof leaving) => void (leaving = guard), onBeforeRouteUpdate: () => undefined }));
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

  describe('the copies outside (ADR-0191 §7)', () => {
    const over = { startedAt: '2027-01-19T14:00:00.000Z', finishedAt: '2027-01-19T14:05:00.000Z', steps: steps('DONE') };
    const slack = { destination: 'SLACK' as const, count: 2, copies: [outside(), outside({ ticketId: 't1', ticketNumber: 'IBU-1', place: null, url: null })], doneAt: null, doneBy: null };
    const slackOf = (wrapper: VueWrapper) => wrapper.get(part('outside-SLACK'));

    it('does not close a request while one is left, says where each one is and why, and lets somebody say that they erased them', async () => {
      answers[`GET ${base}`] = request({ run: run({ ...over, external: [slack] }) });
      const wrapper = await open(RequestPage);
      expect(slackOf(wrapper).text()).toContain('Falta eliminar 2 a mano');
      expect(slackOf(wrapper).get(part('outside-reason')).text()).toContain('Slack está desconectado. Vuelve a conectarlo y reintenta, o elimínalas a mano.');
      const copies = wrapper.findAll(part('external-copy'));
      expect(copies[0]!.text()).toContain('IBU-2, en #soporte');
      expect(copies[0]!.get('a').attributes()).toMatchObject({ href: 'https://slack.example/1', target: '_blank', rel: 'noopener noreferrer' });
      expect(copies[1]!.text()).toBe('IBU-1, en mensajes directos');
      expect(copies[1]!.find('a').exists()).toBe(false);
      expect(wrapper.get(part('answer')).attributes('disabled')).toBeDefined();
      answers[`GET ${base}`] = request({ run: run({ ...over, external: [{ ...slack, copies: [], doneAt: '2027-01-20T10:00:00.000Z', doneBy: { agentId: 'a1', displayName: 'Grace Hopper' } }] }) });
      await wrapper.get(part('erased-outside')).trigger('click');
      await flushPromises();
      expect(sent('PUT', `${base}/external-copies/SLACK`)).toHaveLength(1);
      expect(slackOf(wrapper).text()).toContain('Eliminadas el 20 ene 2027 por Grace Hopper');
      await wrapper.get(part('answer')).trigger('click');
      expect(dialog(wrapper).text()).toContain(copy.dialogs.answer.text);
      await dialog(wrapper).get('form').trigger('submit');
      await flushPromises();
      expect(sent('POST', `${base}/answer`)).toHaveLength(1);
    });

    it('says what Tasuke Desk erased by itself, which somebody may still deny', async () => {
      answers[`GET ${base}`] = request({ run: run({ ...over, external: [{ ...slack, copies: [], doneAt: '2027-01-20T10:00:00.000Z' }] }) });
      const wrapper = await open(RequestPage);
      expect(slackOf(wrapper).text()).toContain('Las eliminó Tasuke Desk el 20 ene 2027');
      await wrapper.get(part('pending-outside')).trigger('click');
      await flushPromises();
      expect(sent('DELETE', `${base}/external-copies/SLACK`)).toHaveLength(1);
    });

    it('asks nothing of anybody while they are being erased', async () => {
      const going = { ...slack, copies: [outside({ state: 'PENDING', reason: null }), outside({ state: 'REMOVED', reason: null })] };
      answers[`GET ${base}`] = request({ run: run({ ...over, external: [going] }) });
      const wrapper = await open(RequestPage);
      expect(slackOf(wrapper).text()).toContain(copy.external.working);
      for (const gone of ['external-copy', 'erased-outside', 'retry-outside', 'pending-outside']) expect(wrapper.find(part(gone)).exists()).toBe(false);
      answers[`GET ${base}`] = request({ run: run({ startedAt: over.startedAt, external: [going] }) });
      expect(slackOf(await open(RequestPage)).text()).toContain(copy.external.waiting);
    });

    it('tries again what stopped, and lists only what is for a person, by its reason', async () => {
      const copies = [outside({ state: 'REMOVED', reason: null }), outside({ state: 'PENDING', reason: null }), outside({ reason: 'PEOPLE_WROTE' }), outside({ ticketId: 't5', ticketNumber: 'IBU-5', reason: 'SOMEBODY_ELSES' })];
      answers[`GET ${base}`] = request({ run: run({ ...over, external: [{ ...slack, count: 4, copies }] }) });
      const wrapper = await open(RequestPage);
      expect(wrapper.findAll(part('external-copy'))).toHaveLength(2);
      expect(wrapper.findAll(part('outside-reason')).map((group) => group.get('p').text())).toEqual([copy.external.reasons.PEOPLE_WROTE, copy.external.reasons.SOMEBODY_ELSES]);
      expect(wrapper.get(part('outside-rest')).text()).toBe('Una ya no está. Tasuke Desk está eliminando una. Después podrás decir que ya eliminaste las demás.');
      expect(wrapper.find(part('erased-outside')).exists()).toBe(false); // it would settle the one on its way too
      await wrapper.get(part('retry-outside')).trigger('click');
      await flushPromises();
      expect(sent('POST', `${base}/external-copies/SLACK/retry`)).toHaveLength(1);
      expect(toasts.value.map(({ message }) => message)).toEqual([copy.toast.retryOutside]);
    });

    it('says what it will remove while the erasure is not over, and lets nobody settle it before', async () => {
      const copies = [outside({ state: 'PENDING', reason: null }), outside({ reason: 'SOMEBODY_ELSES' })];
      answers[`GET ${base}`] = request({ run: run({ startedAt: over.startedAt, external: [{ ...slack, copies }] }) });
      const wrapper = await open(RequestPage);
      expect(wrapper.get(part('outside-rest')).text()).toBe('Tasuke Desk eliminará una al terminar el borrado. Después podrás decir que ya eliminaste las demás.');
      for (const gone of ['erased-outside', 'retry-outside']) expect(wrapper.find(part(gone)).exists()).toBe(false);
    });

    it.each(['NOT_KNOWN', 'SOMEBODY_ELSES', null] as const)('offers no other try for %s', async (reason) => {
      answers[`GET ${base}`] = request({ run: run({ ...over, external: [{ ...slack, copies: [outside({ reason })] }] }) });
      const wrapper = await open(RequestPage);
      expect(wrapper.find(part('retry-outside')).exists()).toBe(false);
      expect(wrapper.find(part('erased-outside')).exists()).toBe(true);
      expect(wrapper.get(part('outside-reason')).text()).toContain(copy.external.reasons[reason ?? 'SAID']);
    });

    it('asks whether the issues of Linear are emptied or deleted only when there is one, and says what Linear keeps', async () => {
      const plain = await open(RequestPage);
      await plain.get(part('confirm-erasure')).trigger('click');
      expect(dialog(plain).find(part('issue-ending')).exists()).toBe(false);
      plain.unmount();

      answers[`GET ${base}/erasure`] = preview({ external: [{ destination: 'LINEAR', copies: 1 }] });
      const wrapper = await open(RequestPage);
      await wrapper.get(part('confirm-erasure')).trigger('click');
      const form = dialog(wrapper);
      const choices = form.findAll<HTMLInputElement>('input[type="radio"]');
      expect(choices.map(({ element }) => [element.value, element.checked])).toEqual([['EMPTY', true], ['DELETE', false]]);
      expect(form.text()).toContain('Linear guarda las versiones anteriores de la descripción, y quien lee el issue puede abrirlas.');
      await choices[1]!.trigger('change');
      await field(form, 'Escribe PRI-12 para confirmar').setValue('PRI-12');
      await form.get('form').trigger('submit');
      await flushPromises();
      expect(sent('POST', `${base}/erasure/confirmation`)).toEqual([{ number: 'PRI-12', issues: 'DELETE' }]);
    });

    it('lets nobody confirm while it is not known whether there is one: they would be emptied without a word', async () => {
      delete answers[`GET ${base}/erasure`];
      const wrapper = await open(RequestPage);
      expect(wrapper.get(part('confirm-erasure')).attributes('disabled')).toBeDefined();
    });

    it('never says that there is none while it is not known', async () => {
      delete answers[`GET ${base}/erasure`];
      answers[`GET ${base}`] = request({ run: run() });
      const wrapper = await open(RequestPage);
      expect(wrapper.get(part('external')).text()).toContain(copy.external.unread);
      expect(wrapper.get(part('external')).text()).not.toContain(copy.external.none);
    });

    it('says what was chosen for the issues while the erasure waits for its hour', async () => {
      answers[`GET ${base}/erasure`] = preview({ external: [{ destination: 'LINEAR', copies: 1 }] });
      answers[`GET ${base}`] = request({ run: run({ issues: 'DELETE' }) });
      expect((await open(RequestPage)).get(part('external')).text()).toContain(copy.external.issues.DELETE);
    });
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
    answers[`GET ${base}`] = request({ kind: 'OBJECTION', identityCheck: null });
    const wrapper = await open(RequestPage);
    expect(api.mock.calls.map(([url]) => url)).not.toContain(`${base}/erasure`);
    expect(api.mock.calls.map(([url]) => url)).not.toContain(`${base}/disclosure`);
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

describe('the page of a request to see the data, or to take them away', () => {
  const internal = { items: [{ kind: 'NOTE', label: null, writtenAt: '2026-12-02T12:00:00.000Z', text: 'Llamó dos veces.\nEstá molesta.' }, { kind: 'FIELD', label: 'Plan', writtenAt: null, text: 'Gratis' }] };
  beforeEach(() => {
    answers = { [`GET ${base}`]: request({ kind: 'ACCESS' }), [`GET ${base}/disclosure`]: disclosure(), [`GET ${base}/internal-texts/t2`]: internal, [`POST ${base}/person-search`]: found() };
  });
  const extractOf = (wrapper: VueWrapper) => wrapper.get(part('internal')).get('textarea');

  it('says what the file tells by itself, and nothing of an erasure', async () => {
    const wrapper = await open(RequestPage);
    expect(wrapper.get('h1').text()).toBe('PRI-12: ver sus datos');
    expect(wrapper.text()).not.toContain(copy.byHand);
    for (const gone of ['erasure', 'external', 'confirm-erasure', 'missing']) expect(wrapper.find(part(gone)).exists()).toBe(false);
    expect(api.mock.calls.map(([url]) => url)).not.toContain(`${base}/erasure`);
    expect(wrapper.get(part('disclosure-count')).text()).toBe('Abrió 2 tickets.');
    expect(wrapper.findAll(part('disclosed-ticket')).map((row) => row.text())).toEqual(['IBU-2No puedo ingresar1 dic 2026', 'IBU-1Sin asunto1 nov 2026']);
    expect(wrapper.get(part('disclosure')).text()).toContain('Escribió en un ticket de otra persona: IBU-5. De ahí va solo lo que escribió.');
  });

  it('marks who the person is, and says what is missing for the file', async () => {
    answers[`GET ${base}`] = request({ kind: 'ACCESS', identityCheck: null });
    answers[`GET ${base}/disclosure`] = disclosure({ contacts: [], tickets: [], takenPart: [], mentions: [], withheld: 0 });
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('missing')).text()).toBe('Antes de preparar el archivo falta: comprobar su identidad y marcar quién es.');
    expect(wrapper.get(part('prepare-file')).attributes('disabled')).toBeDefined();
    expect(wrapper.find(part('internal')).exists()).toBe(false);
    expect(wrapper.get(part('person')).text()).toContain(copy.person.filePurpose);
    await wrapper.get(part('found')).get('input').setValue(true);
    await flushPromises();
    expect(sent('PUT', `${base}/person`)).toEqual([{ contactIds: ['c1'], copyAddresses: [] }]);
  });

  it('shows the internal texts of a ticket only when they are asked for, whole, and hides them', async () => {
    const wrapper = await open(RequestPage);
    const rows = wrapper.findAll(part('internal-ticket'));
    expect(rows.map((row) => row.get('p').text())).toEqual(['IBU-2 2 textos']);
    expect(api.mock.calls.map(([url]) => url).join()).not.toContain('internal-texts');
    const button = rows[0]!.get(part('read-internal'));
    expect(button.attributes('aria-expanded')).toBe('false');
    await button.trigger('click');
    await flushPromises();
    const texts = wrapper.findAll(part('internal-text'));
    expect(texts.map((text) => text.get('p').text())).toEqual(['Nota interna, 2 dic 2026', 'Campo que la persona no ve: Plan']);
    expect(texts[0]!.get('blockquote').text()).toBe('Llamó dos veces.\nEstá molesta.');
    expect(button.attributes('aria-expanded')).toBe('true');
    await button.trigger('click');
    expect(wrapper.find(part('internal-text')).exists()).toBe(false);
  });

  it('says why the texts of a ticket could not be read', async () => {
    answers[`GET ${base}/internal-texts/t2`] = problem('PERSONAL_DATA_NOT_ALLOWED');
    const wrapper = await open(RequestPage);
    await wrapper.get(part('read-internal')).trigger('click');
    await flushPromises();
    expect(wrapper.get(part('internal-ticket')).text()).toContain(es.errors.PERSONAL_DATA_NOT_ALLOWED);
  });

  it('shows what others wrote of the person in tickets that are not theirs', async () => {
    const mention = (await open(RequestPage)).get(part('mention'));
    expect(mention.text()).toContain('IBU-5, 3 dic 2026');
    expect(mention.text()).toContain('hablé con Ana Rojas');
    expect(mention.find('input').exists()).toBe(false);
  });

  it('keeps what the person is told of those texts', async () => {
    const wrapper = await open(RequestPage);
    const save = wrapper.get(part('save-extract'));
    expect(save.attributes('disabled')).toBeDefined();
    await extractOf(wrapper).setValue('Anotamos que llamaste dos veces.');
    answers[`GET ${base}/disclosure`] = disclosure({ extract: 'Anotamos que llamaste dos veces.' });
    await wrapper.get(part('internal')).get('form').trigger('submit');
    await flushPromises();
    expect(sent('PUT', `${base}/extract`)).toEqual([{ text: 'Anotamos que llamaste dos veces.' }]);
    expect(save.attributes('disabled')).toBeDefined();
  });

  it('forgets what was told, and what was being typed, when one of them is not the person after all', async () => {
    const both = [...disclosure().contacts, { ...disclosure().contacts[0]!, contactId: 'c2', displayName: 'Ana Soto' }];
    answers[`GET ${base}/disclosure`] = disclosure({ contacts: both, extract: 'Anotamos que llamó Ana Soto.' });
    const wrapper = await open(RequestPage);
    await extractOf(wrapper).setValue('Anotamos que llamó Ana Soto, dos veces.');
    answers[`GET ${base}/disclosure`] = disclosure({ extract: '' });
    await wrapper.get(part('found')).get('input').setValue(false);
    await flushPromises();
    expect((extractOf(wrapper).element as HTMLTextAreaElement).value).toBe('');
  });

  it('never loses what was typed: not when something else is read again, nor by leaving without asking', async () => {
    const wrapper = await open(RequestPage);
    expect(await leaving!({ path: '/platform/privacy' })).toBe(true);
    await extractOf(wrapper).setValue('A medio escribir');
    answers[`GET ${base}/disclosure`] = disclosure({ extract: 'Lo que otra persona guardó' });
    await wrapper.get(part('found')).get('input').setValue(false);
    await flushPromises();
    expect((extractOf(wrapper).element as HTMLTextAreaElement).value).toBe('A medio escribir');
    const asked = leaving!({ path: '/platform/privacy' });
    await flushPromises();
    expect(dialog(wrapper).text()).toContain(es.config.unsavedChanges.text);
    await dialog(wrapper).get(part('keep-editing')).trigger('click');
    expect(await asked).toBe(false);
  });

  it('asks for the file in a language, with what was typed kept first', async () => {
    const wrapper = await open(RequestPage);
    await extractOf(wrapper).setValue('Nada más que contar.');
    await wrapper.get(part('prepare-file')).trigger('click');
    expect((field(dialog(wrapper), copy.dialogs.file.label).element as HTMLSelectElement).value).toBe('es');
    await field(dialog(wrapper), copy.dialogs.file.label).setValue('en');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    const writes = api.mock.calls.filter(([, options]) => options?.method === 'PUT' || options?.method === 'POST').map(([url, options]) => [url, options?.body]);
    expect(writes).toEqual([[`${base}/extract`, { text: 'Nada más que contar.' }], [`${base}/file`, { language: 'en' }]]);
  });

  it('does not ask for the file when what was typed could not be kept', async () => {
    answers[`PUT ${base}/extract`] = problem('CONCURRENT_MODIFICATION');
    const wrapper = await open(RequestPage);
    await extractOf(wrapper).setValue('Algo');
    await wrapper.get(part('prepare-file')).trigger('click');
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/file`)).toEqual([]);
    expect(dialog(wrapper).get(part('error')).text()).toBe(es.errors.CONCURRENT_MODIFICATION);
    expect((extractOf(wrapper).element as HTMLTextAreaElement).value).toBe('Algo');
  });

  it('offers a file that is ready, with what nobody checked in it and until when it is kept', async () => {
    answers[`GET ${base}`] = request({ kind: 'PORTABILITY', file: dataFile() });
    const file = (await open(RequestPage)).get(part('file'));
    expect(file.text()).toContain('Listo desde el 20 ene 2027, 14:01. Se elimina el 27 ene 2027, 14:01.');
    expect(file.text()).toContain('2 tickets, con 7 mensajes y un archivo. Pesa 2,3 MB. Dice que 3 textos quedaron fuera.');
    expect(file.text()).toContain('Nadie lo descargó todavía.');
    expect(file.get(part('check-file')).text()).toContain(copy.file.check);
    const download = file.get(part('download-file'));
    expect(download.attributes('href')).toBe(`${base}/file`);
    expect(download.attributes('download')).toBeDefined();
    expect(file.find(part('prepare-again')).exists()).toBe(true);
  });

  it.each([
    ['one that is being written', dataFile({ state: 'PREPARING', endedAt: null, expiresAt: null, size: null, counts: null }), copy.file.preparing, false],
    ['one that failed', dataFile({ state: 'FAILED', expiresAt: null, size: null, counts: null }), copy.file.failed, true],
    ['one that was deleted', dataFile({ state: 'DELETED', downloads: 1 }), copy.file.deleted, true],
  ])('offers no way to take %s', async (_label, asked, words, again) => {
    answers[`GET ${base}`] = request({ kind: 'ACCESS', file: asked });
    const file = (await open(RequestPage)).get(part('file'));
    expect(file.text()).toContain(words);
    expect(file.find(part('download-file')).exists()).toBe(false);
    expect(file.find(part('prepare-again')).exists()).toBe(again);
  });

  it('warns, before closing, that the file goes too and that nobody took it', async () => {
    answers[`GET ${base}`] = request({ kind: 'ACCESS', file: dataFile() });
    const wrapper = await open(RequestPage);
    await wrapper.get(part('answer')).trigger('click');
    await flushPromises();
    expect(dialog(wrapper).text()).toContain(copy.dialogs.answer.fileText);
    expect(dialog(wrapper).get(part('not-taken')).text()).toContain(copy.dialogs.answer.notTaken);
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/answer`)).toHaveLength(1);
  });

  it('asks again whether somebody took the file before closing', async () => {
    answers[`GET ${base}`] = request({ kind: 'ACCESS', file: dataFile() });
    const wrapper = await open(RequestPage);
    answers[`GET ${base}`] = request({ kind: 'ACCESS', file: dataFile({ downloads: 1 }) });
    await wrapper.get(part('answer')).trigger('click');
    await flushPromises();
    expect(dialog(wrapper).find(part('not-taken')).exists()).toBe(false);
  });

  it('leaves of a closed one only the proof that there was a file', async () => {
    answers[`GET ${base}`] = request({ kind: 'ACCESS', person: null, file: dataFile({ state: 'DELETED', downloads: 2 }), outcome: { result: 'ANSWERED', reason: null, at: '2027-01-21T12:00:00.000Z', by: { agentId: 'a1', displayName: 'Grace Hopper' } } });
    const wrapper = await open(RequestPage);
    expect(api.mock.calls.map(([url]) => url)).toEqual([base]);
    expect(wrapper.get(part('file')).text()).toContain('Lo pidió Grace Hopper el 20 ene 2027, 14:00. Ya se eliminó.');
    expect(wrapper.get(part('file')).text()).toContain('Se descargó 2 veces.');
    for (const gone of ['person', 'disclosure', 'internal', 'prepare-file', 'prepare-again', 'download-file', 'check-file']) expect(wrapper.find(part(gone)).exists()).toBe(false);
  });
});

describe('the page of a request to freeze the data (ADR-0191 §5)', () => {
  const asked = (over: Partial<PersonalDataRequest> = {}) => request({ kind: 'RESTRICTION', ...over });
  beforeEach(() => {
    answers[`GET ${base}`] = asked();
    answers[`GET ${base}/freeze`] = freeze();
  });

  it('says what is frozen, and nothing of an erasure nor of a file', async () => {
    const wrapper = await open(RequestPage);
    const card = wrapper.get(part('freeze'));
    expect(card.get(part('freeze-counts')).text()).toBe('Se congelan 3 tickets.');
    expect(card.text()).toContain('IBU-7');
    expect(card.text()).toContain('El informe no carga');
    expect(wrapper.find(part('erasure')).exists()).toBe(false);
    expect(wrapper.find(part('disclosure')).exists()).toBe(false);
    expect(wrapper.text()).not.toContain(copy.byHand);
    expect(wrapper.find(part('answer')).exists()).toBe(false); // not before they are frozen
  });

  it('marks only contacts: where they were only in copy, the ticket is of somebody else', async () => {
    answers[`GET ${base}/freeze`] = freeze({ contacts: [], open: [], counts: { tickets: 0, goingOn: 0 } });
    answers[`PUT ${base}/person`] = undefined;
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('missing')).text()).toBe('Antes de congelar falta: marcar quién es.');
    expect(wrapper.get(part('freeze-data')).attributes('disabled')).toBeDefined();
    const boxes = wrapper.findAll(part('found'));
    expect(boxes.map((box) => box.text()).join()).not.toContain('solo en copia');
    expect(boxes).toHaveLength(2);
    await boxes[0]!.get('input').setValue(true);
    await flushPromises();
    expect(sent('PUT', `${base}/person`)).toEqual([{ contactIds: ['c1'], copyAddresses: [] }]);
  });

  it('writes that the person accepts that an open ticket goes on, and takes it back', async () => {
    answers[`PUT ${base}/accepted-tickets/t7`] = undefined;
    answers[`DELETE ${base}/accepted-tickets/t7`] = undefined;
    const wrapper = await open(RequestPage);
    const box = () => wrapper.get(part('open-ticket')).get('input');
    expect(wrapper.get(part('open-ticket')).get('label').text()).toBe('Acepta que IBU-7 siga');
    answers[`GET ${base}/freeze`] = freeze({ open: [{ ...freeze().open[0]!, accepted: true }], counts: { tickets: 2, goingOn: 1 } });
    await box().setValue(true);
    await flushPromises();
    expect(sent('PUT', `${base}/accepted-tickets/t7`)).toHaveLength(1);
    expect(wrapper.get(part('freeze-counts')).text()).toBe('Se congelan 2 tickets. Uno sigue hasta que termine, y entonces se congela.');
    await box().setValue(false);
    await flushPromises();
    expect(sent('DELETE', `${base}/accepted-tickets/t7`)).toHaveLength(1);
    expect(toasts.value).toEqual([]); // the box says it by itself
  });

  it('freezes after saying what it does, and then lets it be closed and not rejected', async () => {
    answers[`POST ${base}/freeze`] = undefined;
    const wrapper = await open(RequestPage);
    expect(wrapper.find(part('reject')).exists()).toBe(true);
    await wrapper.get(part('freeze-data')).trigger('click');
    expect(dialog(wrapper).text()).toContain(copy.dialogs.freeze.text);
    answers[`GET ${base}`] = asked({ frozen: FROZEN });
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/freeze`)).toHaveLength(1);
    expect(wrapper.find(part('freeze-data')).exists()).toBe(false);
    expect(wrapper.find(part('reject')).exists()).toBe(false);
    expect(wrapper.get(part('answer')).attributes('disabled')).toBeUndefined();
    const done = wrapper.get(part('frozen-proof')).text();
    for (const words of ['20 ene 2027', 'Grace Hopper', 'Se congelaron 3 tickets.', 'Uno abierto siguió']) expect(done).toContain(words);
    expect(wrapper.findAll(`${part('person')} input[type="checkbox"]`)).toHaveLength(0);
    expect(wrapper.get(part('freeze')).text()).toContain(copy.freeze.openAfter); // and no longer that they will be frozen
    expect(wrapper.get(part('freeze')).text()).not.toContain(copy.freeze.open);
  });

  it('leaves of a closed one only the proof', async () => {
    answers[`GET ${base}`] = asked({ person: null, frozen: FROZEN, outcome: { result: 'ANSWERED', reason: null, at: '2027-01-20T15:00:00.000Z', by: officer } });
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('frozen-proof')).text()).toContain('Se congelaron 3 tickets.');
    expect(wrapper.find(part('person')).exists()).toBe(false);
    expect(wrapper.find(part('open-ticket')).exists()).toBe(false);
    expect(api).not.toHaveBeenCalledWith(`${base}/freeze`);
  });
});

describe('the page of a request to correct the data (ADR-0191 §5)', () => {
  beforeEach(() => {
    answers[`GET ${base}`] = request({ kind: 'RECTIFICATION' });
    answers[`GET ${base}/correction`] = correction();
    answers[`POST ${base}/correction`] = undefined;
  });
  const correcting = async (wrapper: VueWrapper) => {
    await wrapper.get(part('correct')).trigger('click');
    return dialog(wrapper);
  };

  it('says what we have of the person, and where else it has to be corrected', async () => {
    const wrapper = await open(RequestPage);
    const card = wrapper.get(part('correction')).text();
    for (const words of ['Ana Rojas', 'ana@cliente.test', 'Constructora Andes, 3 tickets', 'Corrígelo también en IBIS y Lex']) expect(card).toContain(words);
    expect(wrapper.find(part('answer')).exists()).toBe(true); // it may have been attended by hand
    expect(wrapper.text()).not.toContain(copy.byHand);
  });

  it('sends only what changed', async () => {
    const wrapper = await open(RequestPage);
    const form = await correcting(wrapper);
    expect((field(form, copy.correct.name).element as HTMLInputElement).value).toBe('Ana Rojas');
    await field(form, copy.correct.email).setValue(' ana@nuevo.test ');
    answers[`GET ${base}`] = request({ kind: 'RECTIFICATION', corrected: [{ at: '2027-01-20T14:00:00.000Z', by: officer, fields: ['NAME', 'EMAIL'], tickets: 3 }, { at: '2027-01-20T14:30:00.000Z', by: officer, fields: ['EMAIL'], tickets: 0 }] });
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/correction`)).toEqual([{ contactId: 'c1', email: 'ana@nuevo.test' }]);
    const proof = wrapper.findAll(part('corrected')).map((one) => one.text());
    expect(proof[0]).toContain('Nombre y correo, también en 3 tickets');
    expect(proof[0]).toContain('Grace Hopper');
    expect(proof[1]).toContain('Correo, en ningún ticket');
  });

  it('corrects the copy of the tickets when the contact is right already', async () => {
    const form = await correcting(await open(RequestPage));
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', `${base}/correction`)).toEqual([{ contactId: 'c1', name: 'Ana Rojas', email: 'ana@cliente.test' }]);
  });

  it('says in the dialog that somebody else has the address, and keeps what was typed', async () => {
    answers[`POST ${base}/correction`] = problem('PERSONAL_DATA_ADDRESS_TAKEN');
    const wrapper = await open(RequestPage);
    const form = await correcting(wrapper);
    await field(form, copy.correct.email).setValue('eva@cliente.test');
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(dialog(wrapper).text()).toContain(es.errors.PERSONAL_DATA_ADDRESS_TAKEN);
    expect((field(dialog(wrapper), copy.correct.email).element as HTMLInputElement).value).toBe('eva@cliente.test');
  });

  it('corrects nobody before their identity is checked', async () => {
    answers[`GET ${base}`] = request({ kind: 'RECTIFICATION', identityCheck: null });
    const wrapper = await open(RequestPage);
    expect(wrapper.get(part('missing')).text()).toBe('Antes de corregir falta: comprobar su identidad.');
    expect(wrapper.get(part('correct')).attributes('disabled')).toBeDefined();
  });
});

describe('who has their data frozen (ADR-0191 §5)', () => {
  const frozenList = 'GET /api/privacy/frozen-contacts?limit=30';
  beforeEach(() => {
    query = { tab: 'frozen' };
    answers[frozenList] = { items: [{ ...preview().contacts[0]!, frozenAt: '2027-01-18T14:00:00.000Z' }], nextCursor: null };
    answers['POST /api/privacy/frozen-contacts/c1/unfreeze'] = undefined;
  });

  it('lists them, and unfreezes one only once the person was told', async () => {
    const wrapper = await open(ListPage);
    const row = wrapper.get(part('frozen-row'));
    for (const words of ['Ana Rojas', 'ana@cliente.test', 'Constructora Andes', '18 ene 2027']) expect(row.text()).toContain(words);
    await row.get(part('unfreeze')).trigger('click');
    const form = dialog(wrapper);
    expect(form.get(part('submit')).attributes('disabled')).toBeDefined();
    await form.get('input[type="checkbox"]').setValue(true);
    answers[frozenList] = { items: [], nextCursor: null };
    await form.get('form').trigger('submit');
    await flushPromises();
    expect(sent('POST', '/api/privacy/frozen-contacts/c1/unfreeze')).toEqual([{ personTold: true }]);
    expect(wrapper.text()).toContain(copy.none.frozenTitle);
    expect(toasts.value.map(({ message }) => message)).toEqual([copy.toast.unfreeze]);
  });

  it('says in the dialog why it could not be', async () => {
    answers['POST /api/privacy/frozen-contacts/c1/unfreeze'] = problem('FROZEN_CONTACT_NOT_FOUND');
    const wrapper = await open(ListPage);
    await wrapper.get(part('unfreeze')).trigger('click');
    await dialog(wrapper).get('input[type="checkbox"]').setValue(true);
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(dialog(wrapper).text()).toContain(es.errors.FROZEN_CONTACT_NOT_FOUND);
  });
});
