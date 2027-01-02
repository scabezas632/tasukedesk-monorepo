// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Completer, CompleterList as Page, IssuedCertificate } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { toasts } from '../../../utils/toasts';
import CompleterList from '../CompleterList.vue';

/** ADR-0170 §9: who completed an article, or a course, for whoever publishes them. */
const copy = es.dojo.completers;
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const person = (contactId: string, name: string, company: string | null = null, certificate: IssuedCertificate | null = null): Completer => ({ contactId, name, company, completedAt: '2026-12-24T12:00:00.000Z', certificate });
let pages: Record<string, Page | Error>;
let annul: (url: string, body: unknown) => Promise<IssuedCertificate>;
let api: ReturnType<typeof vi.fn>;
beforeEach(() => {
  pages = {};
  toasts.value = [];
  annul = (url) => Promise.reject(new Error(`unexpected ${url}`));
  api = vi.fn((url: string, options?: { method: string; body: unknown }) => (options?.method === 'POST' ? annul(url, options.body) : pages[url] instanceof Error ? Promise.reject(pages[url]) : pages[url] === undefined ? Promise.reject(new Error(`unexpected ${url}`)) : Promise.resolve(pages[url])));
  vi.stubGlobal('useApi', () => api);
});
let mounted: Array<{ unmount: () => void }> = [];
afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount();
  mounted = [];
  vi.unstubAllGlobals();
});

const FIRST = '/api/knowledge/articles/x1/completions?limit=20';
const NEXT = `${FIRST}&cursor=abc`;
async function make(props: { kind?: 'article' | 'course'; id?: string; exam?: boolean; contacts?: boolean } = {}) {
  const wrapper = mount(CompleterList, { props: { kind: 'article', id: 'x1', ...props }, global: { stubs: { NuxtLink } }, attachTo: document.body });
  mounted.push(wrapper);
  await flushPromises();
  return wrapper;
}
const names = (wrapper: Awaited<ReturnType<typeof make>>): string[] => wrapper.findAll('[data-part="completer-name"]').map((name) => name.text());

describe('who completed it', () => {
  it('counts them all and names the last ones, with their company and the day, and the next ones when asked', async () => {
    pages[FIRST] = { total: 3, items: [person('c1', 'Ana Rojas', 'Constructora Sur'), person('c2', 'Beto')], nextCursor: 'abc' };
    pages[NEXT] = { total: 3, items: [person('c3', 'Carla')], nextCursor: null };
    const wrapper = await make();
    expect(wrapper.get('h2').text()).toBe(copy.article.title);
    expect(wrapper.get('[data-part="completers-count"]').text()).toBe('3 personas lo completaron.');
    expect(wrapper.findAll('[data-part="completer"]').map((row) => row.text())).toEqual([expect.stringMatching(/^Ana Rojas\s*Constructora Sur, 24 dic 2026$/), expect.stringMatching(/^Beto\s*24 dic 2026$/)]);
    await wrapper.get('[data-part="completers-more"]').trigger('click');
    await flushPromises();
    expect(names(wrapper)).toEqual(['Ana Rojas', 'Beto', 'Carla']);
    expect(wrapper.find('[data-part="completers-more"]').exists()).toBe(false);
  });

  it('takes to the contact only whoever has a role in Desk', async () => {
    pages[FIRST] = { total: 1, items: [person('c1', 'Ana Rojas')], nextCursor: null };
    expect((await make()).find('a').exists()).toBe(false);
    expect((await make({ contacts: true })).get('a').attributes('href')).toBe('/contacts/c1');
  });

  it('says that the data of somebody are frozen in the place of their name (ADR-0191 §5)', async () => {
    pages[FIRST] = { total: 1, items: [{ ...person('c1', 'Frozen data'), frozenAt: '2026-12-25T10:00:00.000Z', contentWithheld: true }], nextCursor: null };
    expect(names(await make({ contacts: true }))).toEqual(['Datos congelados']);
  });

  it('says that nobody did yet, and speaks of a course as one', async () => {
    pages['/api/knowledge/courses/r1/completions?limit=20'] = { total: 0, items: [], nextCursor: null };
    const wrapper = await make({ kind: 'course', id: 'r1' });
    expect(wrapper.get('h2').text()).toBe(copy.course.title);
    expect(wrapper.text()).toContain(copy.course.none);
  });

  it.each(['article', 'course'] as const)('says who passed the exam of an %s, in words of its own (ADR-0170 §6)', async (kind) => {
    const url = `/api/knowledge/exams/${kind}/x1/passes?limit=20`;
    pages[url] = { total: 0, items: [], nextCursor: null };
    expect((await make({ kind, exam: true })).text()).toContain(copy.exam.none);
    pages[url] = { total: 2, items: [person('c1', 'Ana Rojas')], nextCursor: null };
    const wrapper = await make({ kind, exam: true });
    expect([wrapper.get('h2').text(), wrapper.get('[data-part="completers-count"]').text(), names(wrapper)]).toEqual([copy.exam.title, '2 personas lo aprobaron.', ['Ana Rojas']]);
  });

  it('counts whoever the contacts no longer name, though the page says nothing of them', async () => {
    pages[FIRST] = { total: 1, items: [], nextCursor: null };
    const wrapper = await make();
    expect(wrapper.get('[data-part="completers-count"]').text()).toBe('1 persona lo completó.');
    expect(wrapper.text()).not.toContain(copy.article.none);
  });

  it('says why they could not be read and reads them again, and keeps those on screen when only the next ones fail', async () => {
    pages[FIRST] = Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } });
    const wrapper = await make();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.API_UNREACHABLE);
    pages[FIRST] = { total: 2, items: [person('c1', 'Ana Rojas')], nextCursor: 'abc' };
    pages[NEXT] = Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } });
    await wrapper.get('[data-part="completers-retry"]').trigger('click');
    await flushPromises();
    await wrapper.get('[data-part="completers-more"]').trigger('click');
    await flushPromises();
    expect(names(wrapper)).toEqual(['Ana Rojas']);
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.find('[data-part="completers-more"]').exists()).toBe(true);
  });

  it('reads those of another article when the page goes on to it', async () => {
    pages[FIRST] = { total: 1, items: [person('c1', 'Ana Rojas')], nextCursor: null };
    pages['/api/knowledge/articles/x2/completions?limit=20'] = { total: 0, items: [], nextCursor: null };
    const wrapper = await make();
    await wrapper.setProps({ id: 'x2' });
    await flushPromises();
    expect(wrapper.text()).toContain(copy.article.none);
  });
});

// ADR-0170 §7, §9: whoever publishes in the product sees the certificate of each one, and annuls it for good, with a reason only the team reads.
describe('the certificate of each one', () => {
  type W = Awaited<ReturnType<typeof make>>;
  const words = copy.certificate;
  const certificate = (id: string, annulment: IssuedCertificate['annulment'] = null): IssuedCertificate => ({ id, issuedAt: '2026-12-24T15:00:00.000Z', annulment });
  const ANNULLED = { at: '2026-12-25T15:00:00.000Z', reason: 'No era su cuenta' };
  const refusal = (code: string, more: object = {}) => Object.assign(new Error(code), { data: { data: { code, ...more } } });
  const said = (wrapper: W): string[] => wrapper.findAll('[data-part="completer-certificate"]').map((line) => line.text());
  const buttons = (wrapper: W) => wrapper.findAll('[data-part="completer-annul"]');
  const reason = (wrapper: W) => wrapper.get<HTMLTextAreaElement>('[data-part="annulment-reason"] textarea');
  const annulments = (): unknown[] => api.mock.calls.filter(([, options]) => options !== undefined);
  const confirm = async (wrapper: W): Promise<void> => {
    await wrapper.get('dialog[open] form').trigger('submit');
    await flushPromises();
  };
  beforeEach(() => {
    pages[FIRST] = { total: 3, items: [person('c1', 'Ana Rojas', null, certificate('k1')), person('c2', 'Beto', null, certificate('k2', ANNULLED)), person('c3', 'Carla')], nextCursor: null };
  });

  it('says when it was issued, or that it was annulled and why, and nothing of whoever has not opened theirs', async () => {
    const wrapper = await make();
    expect(said(wrapper)).toEqual(['Certificado emitido el 24 dic 2026.', 'Certificado anulado el 25 dic 2026. Motivo: No era su cuenta']);
    expect(buttons(wrapper).map((button) => [button.text(), button.attributes('aria-label')])).toEqual([[words.annul, 'Anular el certificado de Ana Rojas']]);
  });

  it('annuls nothing until it is confirmed with a reason, and says that it is for good', async () => {
    const wrapper = await make();
    await buttons(wrapper)[0]!.trigger('click');
    expect(wrapper.get('dialog[open]').text()).toContain('Anular el certificado de Ana Rojas');
    expect(wrapper.get('dialog[open]').text()).toContain(words.dialog.text);
    expect(wrapper.get('dialog[open]').text()).toContain(words.dialog.reasonHint);
    await reason(wrapper).setValue('  ');
    await confirm(wrapper);
    expect(wrapper.get('[data-part="annulment-reason"]').text()).toContain(es.dojo.article.reasons.REQUIRED);
    expect(document.activeElement).toBe(reason(wrapper).element);
    await wrapper.get('dialog [data-part="cancel"]').trigger('click');
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(annulments()).toEqual([]);
    await buttons(wrapper)[0]!.trigger('click');
    expect(wrapper.get('[data-part="annulment-reason"]').text()).not.toContain(es.dojo.article.reasons.REQUIRED);
  });

  it('annuls it with the reason in one line, says so in its place, and stays there', async () => {
    annul = () => Promise.resolve(certificate('k1', { ...ANNULLED, reason: 'Lo pidió ella' }));
    const wrapper = await make();
    await buttons(wrapper)[0]!.trigger('click');
    await reason(wrapper).setValue(' Lo pidió\nella ');
    await confirm(wrapper);
    expect(annulments()).toEqual([['/api/knowledge/certificates/k1/annulment', { method: 'POST', body: { reason: 'Lo pidió ella' } }]]);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(toasts.value.map(({ kind, message }) => [kind, message])).toEqual([['success', words.done]]);
    expect(said(wrapper)[0]).toBe('Certificado anulado el 25 dic 2026. Motivo: Lo pidió ella');
    expect(names(wrapper)).toEqual(['Ana Rojas', 'Beto', 'Carla']);
    expect(buttons(wrapper)).toHaveLength(0);
    expect(document.activeElement).toBe(wrapper.findAll('[data-part="completer-certificate"]')[0]!.element);
  });

  it('says beside the reason, or under it, what the API refuses, and keeps what was written', async () => {
    annul = () => Promise.reject(refusal('INVALID_ANNULMENT', { field: 'reason', reason: 'INVALID' }));
    const wrapper = await make();
    await buttons(wrapper)[0]!.trigger('click');
    await reason(wrapper).setValue('Raro');
    await confirm(wrapper);
    expect(wrapper.get('[data-part="annulment-reason"]').text()).toContain(es.dojo.article.reasons.INVALID);
    annul = () => Promise.reject(refusal('API_UNREACHABLE'));
    await confirm(wrapper);
    expect(wrapper.get('dialog [data-part="error"]').text()).toBe(es.errors.API_UNREACHABLE);
    expect(reason(wrapper).element.value).toBe('Raro');
    expect(buttons(wrapper)).toHaveLength(1);
  });

  it('reads the list again when somebody annulled it, or it was erased, meanwhile', async () => {
    const wrapper = await make();
    await buttons(wrapper)[0]!.trigger('click');
    await reason(wrapper).setValue('Lo pidió ella');
    pages[FIRST] = { total: 1, items: [person('c1', 'Ana Rojas', null, certificate('k1', ANNULLED))], nextCursor: null };
    annul = () => Promise.reject(refusal('CERTIFICATE_ANNULLED'));
    await confirm(wrapper);
    expect(wrapper.get('dialog [data-part="error"]').text()).toBe(es.errors.CERTIFICATE_ANNULLED);
    expect(said(wrapper)).toEqual(['Certificado anulado el 25 dic 2026. Motivo: No era su cuenta']);
    await wrapper.get('dialog [data-part="cancel"]').trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('[data-part="completer-certificate"]').element);
  });
});
