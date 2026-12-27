// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bulletin, BulletinSummary } from '@tasuke/sdk';
import TicketBulletinDialog from '../TicketBulletinDialog.vue';
import TicketBulletinTag from '../TicketBulletinTag.vue';
import UiIcon from '../../ui/UiIcon.vue';
import { bulletin, maintenance, maintenanceBulletin, summary } from '../../shirase/__tests__/bulletin-fixtures';
import { setDisplayTimeZone } from '../../../utils/format';

/** ADR-0173 §5: the bulletin of a ticket: the tag of its header and the dialog that links it. */
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const NOW = Date.parse('2026-12-26T10:55:00.000Z');

let answers: Record<string, unknown>;
const api = vi.fn((url: string) => (answers[url] === undefined ? Promise.reject(new Error(`unexpected ${url}`)) : Promise.resolve(answers[url])));
beforeAll(() => setDisplayTimeZone('UTC'));
beforeEach(() => {
  answers = {};
  api.mockClear();
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('the tag of the header', () => {
  const make = async (read?: Bulletin) => {
    if (read !== undefined) answers['/api/bulletins/b1'] = read;
    const wrapper = mount(TicketBulletinTag, { props: { bulletinId: 'b1' }, global: { stubs: { NuxtLink } } });
    await flushPromises();
    return wrapper;
  };

  it.each([
    ['an open incident by its worst impact', bulletin(), 'octagon-x'],
    ['a maintenance by the wrench', maintenanceBulletin(), 'wrench'],
    ['a closed one by the check', bulletin({ closedAt: '2026-12-26T10:30:00.000Z' }), 'check'],
  ])('is a link to the bulletin, %s', async (_, read, icon) => {
    const wrapper = await make(read);
    const link = wrapper.get('a');
    expect(link.attributes('href')).toBe('/shirase/bulletins/b1');
    expect(link.text()).toContain(read.title);
    expect(link.attributes('aria-label')).toBe(`Comunicado del ticket: ${read.title}`);
    expect(wrapper.findAllComponents(UiIcon).map((found) => (found.props() as { name: string }).name)).toContain(icon);
  });

  it('says «Comunicado» and still opens it when it cannot be read', async () => {
    const wrapper = await make();
    expect(wrapper.get('a').text()).toBe('Comunicado');
    expect(wrapper.get('a').attributes('href')).toBe('/shirase/bulletins/b1');
  });

  it('reads the other one when the ticket changes it', async () => {
    const wrapper = await make(bulletin());
    answers['/api/bulletins/b2'] = bulletin({ id: 'b2', title: 'Otro' });
    await wrapper.setProps({ bulletinId: 'b2' });
    await flushPromises();
    expect(wrapper.text()).toContain('Otro');
  });
});

describe('the dialog that links the ticket', () => {
  const board = (open: BulletinSummary[]) => ({ open, drafts: [], closedCount: 0 });
  const make = async (bulletinId: string | null = null, props: Record<string, unknown> = {}) => {
    const wrapper = mount(TicketBulletinDialog, { props: { open: true, bulletinId, now: NOW, ...props }, attachTo: document.body });
    await flushPromises();
    return wrapper;
  };
  const choices = (wrapper: Awaited<ReturnType<typeof make>>) => wrapper.findAll('[data-part="bulletin-choice"]').map((row) => row.text());

  it('offers the open ones with what they affect, since when and their state, and needs a choice', async () => {
    answers['/api/bulletins'] = board([summary(), maintenance()]);
    const wrapper = await make();
    expect(wrapper.text()).toContain('Vincular a un comunicado');
    expect(wrapper.text()).toContain('Solo aparecen los que están abiertos.');
    expect(wrapper.text()).toContain('El cliente no recibe nada por vincularlo.');
    expect(choices(wrapper)[0]).toContain('iBuilder · Ingreso. Desde las 09:12');
    expect(choices(wrapper)[0]).toContain('Caído');
    expect(choices(wrapper)[1]).toMatch(/Agilice · Documentos\. Sábado 2 de enero, 22:00 a 23:30/);
    const submit = wrapper.get('[data-part="submit"]');
    expect(submit.text()).toBe('Vincular');
    expect(submit.attributes('disabled')).toBeDefined();
    await wrapper.get('input[type="radio"][value="b1"]').setValue();
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['b1']]);
  });

  it('leaves out the one the ticket has', async () => {
    answers['/api/bulletins'] = board([summary(), maintenance()]);
    const wrapper = await make('b1');
    expect(wrapper.text()).toContain('Vincular a otro comunicado');
    expect(choices(wrapper)).toHaveLength(1);
  });

  it.each([
    [null, [], 'No hay comunicados abiertos.'],
    ['b1', [summary()], 'No hay otro comunicado abierto.'],
  ])('says there is none to choose (%s)', async (current, open, words) => {
    answers['/api/bulletins'] = board(open);
    expect((await make(current)).text()).toContain(words);
  });

  it('says a refusal in words, and why the bulletins could not be read', async () => {
    answers['/api/bulletins'] = board([summary()]);
    const wrapper = await make(null, { error: 'BULLETIN_NOT_AVAILABLE' });
    expect(wrapper.find('[data-part="error"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('BULLETIN_NOT_AVAILABLE');
    answers = {};
    expect((await make()).find('.ui-state, [role="alert"]').exists()).toBe(true);
  });
});
