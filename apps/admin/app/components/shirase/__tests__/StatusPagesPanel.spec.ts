// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusPages } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { browserTimeZone } from '../../../utils/products';
import { toasts } from '../../../utils/toasts';
import StatusPagesPanel from '../status/StatusPagesPanel.vue';
import { BASE, pages, summary } from './status-page-fixtures';

const copy = es.shirase.statusPage;
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const actions = { turn: vi.fn(), move: vi.fn(), configure: vi.fn() };
const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  toasts.value = [];
  for (const action of Object.values(actions)) action.mockReset().mockResolvedValue(undefined);
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const refusal = (code: string) => ({ data: { data: { code } } });
const make = (given: StatusPages = pages(), administers = true) => mount(StatusPagesPanel, { props: { pages: given, administers, actions }, attachTo: document.body, global: { stubs: { NuxtLink } } });
type W = ReturnType<typeof make>;
const rows = (wrapper: W) => wrapper.findAll('[data-part="page"]');
const row = (wrapper: W, name: string) => rows(wrapper).find((found) => found.get('[data-part="page-name"]').text() === name)!;
const line = (wrapper: W, name: string) => row(wrapper, name).get('[data-part="page-line"]').text();
const toggle = (wrapper: W, name: string) => row(wrapper, name).get('[role="switch"]');
const dialog = (wrapper: W) => wrapper.findAll('dialog').find((found) => (found.element as HTMLDialogElement).open);
const press = async (target: { trigger: (event: string) => Promise<unknown> }) => {
  await target.trigger('click');
  await flushPromises();
};
const send = async (wrapper: W) => {
  await dialog(wrapper)!.get('form').trigger('submit');
  await flushPromises();
};

describe('the list of the public status pages', () => {
  it('shows the general page, each system and the components without one: what each has and whether it is on, in words', () => {
    const wrapper = make();
    expect(rows(wrapper).map((found) => [found.get('[data-part="page-name"]').text(), found.get('[data-part="switch-state"]').text(), found.get('[role="switch"]').attributes('aria-label')])).toEqual([
      ['General', 'Apagada', 'Página general'],
      ['iBuilder', 'Encendida', 'Página de iBuilder'],
      ['IConstruye', 'Apagada', 'Página de IConstruye'],
      ['Agilice', 'Apagada', 'Página de Agilice'],
      ['Componentes sin grupo', 'Apagados', 'Componentes sin grupo en la página general'],
    ]);
    expect(line(wrapper, 'General')).toBe('Todos los sistemas encendidos, en una sola página.');
    expect(line(wrapper, 'iBuilder')).toBe('3 componentes · 1 comunicado abierto');
    expect(line(wrapper, 'IConstruye')).toBe('2 componentes');
    expect(line(wrapper, 'Componentes sin grupo')).toBe('Sitio web. Solo salen en la página general.');
    expect(row(wrapper, 'iBuilder').get('[data-part="impact"]').text()).toBe('Caído');
    expect(row(wrapper, 'IConstruye').find('[data-part="impact"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('Estas páginas viven en esta misma instalación. Si se cae todo Tasuke Desk, también se caen: sirven para fallas parciales.');
  });

  it('leaves out the components without a group when there are none', () => {
    expect(rows(make(pages({ ungrouped: { shown: false, components: [] } })))).toHaveLength(4);
  });

  it('gives the address of a page that is on, to open it and to copy it', async () => {
    const wrapper = make();
    expect(row(wrapper, 'IConstruye').find('[data-part="address"]').exists()).toBe(false);
    expect(row(wrapper, 'iBuilder').get('[data-part="address"]').text()).toBe('desk.example.test/v1/public/status/ibuilder');
    const open = row(wrapper, 'iBuilder').get('[data-part="open"]');
    expect([open.attributes('href'), open.attributes('target'), open.attributes('rel')]).toEqual([`${BASE}ibuilder`, '_blank', 'noopener']);
    await press(row(wrapper, 'iBuilder').get('[data-part="copy"]'));
    expect(writeText).toHaveBeenCalledWith(`${BASE}ibuilder`);
    expect(toasts.value.map(({ kind, message }) => [kind, message])).toEqual([['success', 'Enlace copiado']]);
  });

  it('says to copy by hand where the browser refuses it', async () => {
    writeText.mockRejectedValue(new Error('denied'));
    await press(row(make(), 'iBuilder').get('[data-part="copy"]'));
    expect(toasts.value.map(({ kind, message }) => [kind, message])).toEqual([['error', copy.copyFailed]]);
  });

  it('only shows the same to who does not administer the organization', () => {
    const wrapper = make(pages({ timeZone: 'America/Santiago' }), false);
    expect(wrapper.get('[data-part="read-only"]').text()).toBe('Solo quien administra la organización puede cambiar las páginas.');
    expect(wrapper.findAll('[role="switch"], select, [data-part="change"], [data-part="brand"]')).toEqual([]);
    expect(rows(wrapper).map((found) => found.get('[data-part="state-tag"]').text())).toEqual(['Apagada', 'Encendida', 'Apagada', 'Apagada', 'Apagados']);
    expect(row(wrapper, 'iBuilder').find('[data-part="copy"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="zone"]').text()).toContain('America/Santiago');
    const shared = make(pages({ history: 'BARS', monitored: true }), false).get('[data-part="history"]').text();
    expect(shared).toContain('Una barra por día');
    expect(shared).not.toMatch(/recomendada|conviene/); // advice for who chooses
  });

  it('leads to the components when there is none, which is when no page has anything to show', () => {
    const none = pages({ general: summary({ components: [] }), groups: [], ungrouped: { shown: false, components: [] } });
    const wrapper = make(none);
    expect(rows(wrapper)).toEqual([]);
    expect(wrapper.get('[data-part="first-use"] a').attributes('href')).toBe('/shirase/components');
    expect(make(none, false).find('[data-part="first-use"] a').exists()).toBe(false);
  });
});

describe('a page with nothing to show', () => {
  const quiet = (over: Partial<StatusPages> = {}) => pages({ general: summary({ slug: 'general', components: [] }), ...over });

  it('cannot be turned on, and says what it lacks', () => {
    const wrapper = make(quiet());
    expect(line(wrapper, 'Agilice')).toBe('Sin componentes: agrégale uno para poder encenderla.');
    expect(line(wrapper, 'General')).toBe('Todos los sistemas encendidos, en una sola página. Enciende antes la página de un sistema.');
    expect(['General', 'Agilice', 'IConstruye'].map((name) => toggle(wrapper, name).attributes('disabled') !== undefined)).toEqual([true, true, false]);
    expect(line(make(quiet({ groups: [] })), 'General')).toBe('Todos los sistemas encendidos, en una sola página. Enciende antes los componentes sin grupo.');
  });

  it('says that nobody sees it when it was on, and can be turned off', () => {
    const wrapper = make(quiet({ general: summary({ slug: 'general', on: true, components: [] }), groups: [{ id: 'g3', name: 'Agilice', ...summary({ on: true, components: [] }) }] }));
    expect(row(wrapper, 'General').get('[data-part="unseen"]').text()).toBe('Nadie la ve: no hay ningún sistema encendido.');
    expect(row(wrapper, 'Agilice').get('[data-part="unseen"]').text()).toBe('Nadie la ve: este grupo no tiene componentes.');
    expect(toggle(wrapper, 'Agilice').attributes('disabled')).toBeUndefined();
    expect(row(make(), 'iBuilder').find('[data-part="unseen"]').exists()).toBe(false);
  });
});

describe('turning a page on', () => {
  const ask = async (name: string, given?: StatusPages) => {
    const wrapper = make(given);
    await press(toggle(wrapper, name));
    return wrapper;
  };

  it('asks first, saying what becomes public, who sees it and what does not come out', async () => {
    const wrapper = await ask('IConstruye', pages({ groups: [{ id: 'g2', name: 'IConstruye', ...summary({ slug: 'iconstruye', openCount: 1, closedCount: 4 }) }] }));
    expect(actions.turn).not.toHaveBeenCalled();
    const asked = dialog(wrapper)!;
    expect(asked.get('h2').text()).toBe('¿Encender la página de IConstruye?');
    expect(asked.get('[data-part="where"]').text()).toContain('Quedará en desk.example.test/v1/public/status/iconstruye');
    expect(asked.get('[data-part="public"]').text()).toContain('Ingreso, Asistencia y App Onsite, con su estado. También 1 comunicado abierto y 4 cerrados de los últimos 90 días: verlos.');
    expect(asked.get('[data-part="who"]').text()).toContain('Cualquiera con el enlace, sin iniciar sesión. No aparece en los buscadores.');
    expect(asked.get('[data-part="hidden"]').text()).toContain('Los comunicados para algunas empresas y los demás sistemas, que ni se nombran.');
    expect(asked.text()).toContain('Vive en esta misma instalación: si se cae todo Tasuke Desk, también se cae esta página.');
    for (const part of ['see', 'preview']) {
      const link = asked.get(`[data-part="${part}"]`);
      expect([link.attributes('href'), link.attributes('target'), link.attributes('rel')]).toEqual(['/api/status-pages/g2/preview', '_blank', 'noopener']);
    }

    await send(wrapper);
    expect(actions.turn.mock.calls).toEqual([['g2', true]]);
    expect(dialog(wrapper)).toBeUndefined();
    expect(toasts.value.map(({ message }) => message)).toEqual(['La página de IConstruye ya es pública']);
  });

  it.each([
    [{ openCount: 0, closedCount: 0 }, 'con su estado.'],
    [{ openCount: 1, closedCount: 0 }, 'con su estado. También 1 comunicado abierto: verlo.'],
    [{ openCount: 0, closedCount: 1 }, 'con su estado. También 1 comunicado cerrado de los últimos 90 días: verlo.'],
    [{ openCount: 2, closedCount: 1 }, 'con su estado. También 2 comunicados abiertos y 1 cerrado de los últimos 90 días: verlos.'],
  ])('says the bulletins it takes with it, only those there are: %o', async (counts, words) => {
    const wrapper = await ask('IConstruye', pages({ groups: [{ id: 'g2', name: 'IConstruye', ...summary(counts) }] }));
    expect(dialog(wrapper)!.get('[data-part="public"]').text().endsWith(words)).toBe(true);
  });

  it('says of the general page that it is made of the systems that are on', async () => {
    const wrapper = await ask('General');
    expect(dialog(wrapper)!.get('h2').text()).toBe('¿Encender la página general?');
    expect(dialog(wrapper)!.get('[data-part="hidden"]').text()).toContain('Los comunicados para algunas empresas y los sistemas apagados, que ni se nombran.');
    await send(wrapper);
    expect(actions.turn.mock.calls).toEqual([['general', true]]);
    expect(toasts.value.map(({ message }) => message)).toEqual(['La página general ya es pública']);
  });

  it('changes nothing when it is left, and stays open saying why when it is refused', async () => {
    const wrapper = await ask('IConstruye');
    await press(dialog(wrapper)!.get('[data-part="cancel"]'));
    expect([dialog(wrapper), actions.turn.mock.calls]).toEqual([undefined, []]);

    actions.turn.mockRejectedValue(refusal('CONCURRENT_MODIFICATION'));
    await press(toggle(wrapper, 'IConstruye'));
    await send(wrapper);
    expect(dialog(wrapper)!.get('[data-part="error"]').text()).toBe(es.errors.CONCURRENT_MODIFICATION);
    expect(toggle(wrapper, 'IConstruye').attributes('aria-checked')).toBe('false');
    await press(dialog(wrapper)!.get('[data-part="cancel"]'));
    await press(toggle(wrapper, 'IConstruye'));
    expect(dialog(wrapper)!.find('[data-part="error"]').exists()).toBe(false);
  });

  it('closes with the reason above the list when the system is gone meanwhile', async () => {
    const wrapper = await ask('IConstruye');
    actions.turn.mockImplementation(async () => {
      await wrapper.setProps({ pages: pages({ groups: [] }) });
      throw refusal('COMPONENT_GROUP_NOT_FOUND') as unknown as Error;
    });
    await send(wrapper);
    expect(dialog(wrapper)).toBeUndefined();
    expect(wrapper.get('[data-part="notice"]').text()).toBe(es.errors.COMPONENT_GROUP_NOT_FOUND);
  });

  it('turns one off without asking, and says above the list why it could not', async () => {
    const wrapper = make();
    await press(toggle(wrapper, 'iBuilder'));
    expect([dialog(wrapper), actions.turn.mock.calls]).toEqual([undefined, [['g1', false]]]);

    actions.turn.mockRejectedValue(refusal('SERVICE_CATALOG_NOT_ALLOWED'));
    await press(toggle(wrapper, 'iBuilder'));
    expect(wrapper.get('[data-part="notice"]').text()).toBe(es.errors.SERVICE_CATALOG_NOT_ALLOWED);
    expect(toggle(wrapper, 'iBuilder').attributes('aria-checked')).toBe('true');
  });

  it('waits for the answer in the row that asked, and takes no other press meanwhile', async () => {
    let answer = (): void => undefined;
    actions.turn.mockReturnValue(new Promise<void>((resolve) => (answer = resolve)));
    const wrapper = make();
    await toggle(wrapper, 'iBuilder').trigger('click');
    expect([toggle(wrapper, 'iBuilder').attributes('aria-busy'), toggle(wrapper, 'IConstruye').attributes('aria-busy')]).toEqual(['true', undefined]);
    await press(toggle(wrapper, 'Componentes sin grupo'));
    expect(actions.configure).not.toHaveBeenCalled();
    answer();
    await flushPromises();
    expect(toggle(wrapper, 'iBuilder').attributes('aria-busy')).toBeUndefined();
  });
});

describe('the address of a page', () => {
  const field = (wrapper: W) => dialog(wrapper)!.get('input');

  it('is changed from its row: only what it ends in, after what all of them begin with', async () => {
    const wrapper = make();
    await press(row(wrapper, 'iBuilder').get('[data-part="change"]'));
    expect(dialog(wrapper)!.get('h2').text()).toBe('Dirección de la página de iBuilder');
    expect(dialog(wrapper)!.get('[data-part="prefix"]').text()).toBe('desk.example.test/v1/public/status/');
    expect((field(wrapper).element as HTMLInputElement).value).toBe('ibuilder');
    expect(dialog(wrapper)!.get('[data-part="kept"]').text()).toBe('Si la cambias, la dirección anterior lleva a la nueva.');
    await field(wrapper).setValue(' iBuilder-Chile ');
    await send(wrapper);
    expect(actions.move.mock.calls).toEqual([['g1', 'ibuilder-chile']]);
    expect(dialog(wrapper)).toBeUndefined();
    expect(toasts.value.map(({ message }) => message)).toEqual(['Dirección guardada']);
  });

  it('asks nothing of the API for the same address nor for one that cannot be', async () => {
    const wrapper = make();
    await press(row(wrapper, 'iBuilder').get('[data-part="change"]'));
    await field(wrapper).setValue('mis obras');
    await send(wrapper);
    expect(dialog(wrapper)!.get('[data-part="error"]').text()).toBe('Usa solo letras minúsculas, números y guiones, sin guion al principio ni al final.');
    await field(wrapper).setValue('ibuilder');
    await send(wrapper);
    expect([dialog(wrapper), actions.move.mock.calls, toasts.value]).toEqual([undefined, [], []]);
  });

  it.each([
    ['STATUS_PAGE_ADDRESS_TAKEN', es.errors.STATUS_PAGE_ADDRESS_TAKEN],
    ['INVALID_STATUS_PAGE_DATA', copy.address.invalid],
  ])('says the refusal %s at the field, which keeps what was typed', async (code, words) => {
    actions.move.mockRejectedValue(refusal(code));
    const wrapper = make();
    await press(row(wrapper, 'iBuilder').get('[data-part="change"]'));
    await field(wrapper).setValue('iconstruye');
    await send(wrapper);
    expect(dialog(wrapper)!.findAll('[data-part="error"]').map((error) => error.text())).toEqual([words]);
    expect(field(wrapper).attributes('aria-invalid')).toBe('true');
    expect((field(wrapper).element as HTMLInputElement).value).toBe('iconstruye');
  });

  it('is changed on the way to turning the page on, and comes back there with the new one', async () => {
    const wrapper = make();
    await press(toggle(wrapper, 'IConstruye'));
    await press(dialog(wrapper)!.get('[data-part="change"]'));
    expect(dialog(wrapper)!.get('h2').text()).toBe('Dirección de la página de IConstruye');
    expect(dialog(wrapper)!.find('[data-part="kept"]').exists()).toBe(false);
    await press(dialog(wrapper)!.get('[data-part="cancel"]'));
    expect(dialog(wrapper)!.get('h2').text()).toBe('¿Encender la página de IConstruye?');

    actions.move.mockImplementation(async () => {
      await wrapper.setProps({ pages: pages({ groups: [{ id: 'g2', name: 'IConstruye', ...summary({ slug: 'compras' }) }] }) });
    });
    await press(dialog(wrapper)!.get('[data-part="change"]'));
    await field(wrapper).setValue('compras');
    await send(wrapper);
    expect(dialog(wrapper)!.get('[data-part="where"]').text()).toContain('desk.example.test/v1/public/status/compras');
    expect(actions.turn).not.toHaveBeenCalled();
  });

  it('leaves the rest of the list working when its system is gone meanwhile', async () => {
    const wrapper = make();
    await press(row(wrapper, 'iBuilder').get('[data-part="change"]'));
    actions.move.mockImplementation(async () => {
      await wrapper.setProps({ pages: pages({ groups: pages().groups.slice(1) }) });
      throw refusal('COMPONENT_GROUP_NOT_FOUND') as unknown as Error;
    });
    await field(wrapper).setValue('otra');
    await send(wrapper);
    expect([dialog(wrapper), wrapper.get('[data-part="notice"]').text()]).toEqual([undefined, es.errors.COMPONENT_GROUP_NOT_FOUND]);
    await press(toggle(wrapper, 'IConstruye'));
    expect(dialog(wrapper)!.text()).toContain('¿Encender la página de IConstruye?');
    expect(wrapper.find('[data-part="notice"]').exists()).toBe(false);
  });
});

describe('what all the pages share', () => {
  it('shows the components without a group in the general page, or not', async () => {
    const wrapper = make();
    await press(toggle(wrapper, 'Componentes sin grupo'));
    expect(actions.configure.mock.calls).toEqual([[{ showsUngrouped: true }]]);
    expect(dialog(wrapper)).toBeUndefined();
    const shown = make(pages({ ungrouped: { shown: true, components: ['Sitio web'] } }));
    await press(toggle(shown, 'Componentes sin grupo'));
    expect(actions.configure).toHaveBeenLastCalledWith({ showsUngrouped: false });
  });

  it('chooses the zone of their hours, and says how the pages will say it', async () => {
    const wrapper = make();
    const zone = wrapper.get('[data-part="zone"]');
    expect(zone.text()).toContain('Las páginas dirán «hora de Chile».');
    expect((zone.get('select').element as HTMLSelectElement).value).toBe('America/Santiago');
    await zone.get('select').setValue('America/Bogota');
    await flushPromises();
    expect(actions.configure.mock.calls).toEqual([[{ timeZone: 'America/Bogota' }]]);
    expect(toasts.value.map(({ message }) => message)).toEqual(['Hora guardada']);
  });

  it('goes back to the zone the pages have when another is refused', async () => {
    actions.configure.mockRejectedValue(refusal('INVALID_STATUS_PAGE_DATA'));
    const wrapper = make();
    const select = wrapper.get('[data-part="zone"] select');
    await select.setValue('America/Bogota');
    await flushPromises();
    expect((select.element as HTMLSelectElement).value).toBe('America/Santiago');
    expect(wrapper.get('[data-part="notice"]').text()).toBe(es.errors.INVALID_STATUS_PAGE_DATA);
  });

  it('proposes the zone of the browser until a page is on, and says UTC when one is and nobody chose', () => {
    const chosen = (given: StatusPages): string => (make(given).get('[data-part="zone"] select').element as HTMLSelectElement).value;
    const off = pages().groups.filter(({ on }) => !on);
    expect(chosen(pages({ timeZone: null, groups: off }))).toBe(browserTimeZone());
    expect(chosen(pages({ timeZone: null }))).toBe('UTC');
  });

  describe('how the last 90 days are told', () => {
    const history = (wrapper: W) => wrapper.get('[data-part="history"]');
    const choices = (wrapper: W): string[] => history(wrapper).findAll('option').map((option) => option.text());
    const chosen = (wrapper: W): string => (history(wrapper).get('select').element as HTMLSelectElement).value;

    it('is a list or the bars, and each says so once it is chosen', async () => {
      const wrapper = make();
      expect([chosen(wrapper), choices(wrapper)]).toEqual(['LIST', ['Una barra por día', 'Una lista por mes']]);
      expect(history(wrapper).text()).toContain('La barra marca los días con comunicados y deja la lista debajo, plegada.');
      await history(wrapper).get('select').setValue('BARS');
      await flushPromises();
      expect(actions.configure.mock.calls).toEqual([[{ history: 'BARS' }]]);
      const other = make(pages({ history: 'BARS' }));
      await history(other).get('select').setValue('LIST');
      await flushPromises();
      expect(actions.configure).toHaveBeenLastCalledWith({ history: 'LIST' });
      expect(toasts.value.map(({ message }) => message)).toEqual(['Las páginas ya muestran una barra por día', 'Las páginas ya muestran una lista por mes']);
    });

    it('recommends the bars while a monitoring is connected, whichever is chosen', () => {
      for (const given of ['LIST', 'BARS'] as const) {
        const wrapper = make(pages({ history: given, monitored: true }));
        expect([chosen(wrapper), choices(wrapper)]).toEqual([given, ['Una barra por día (recomendada)', 'Una lista por mes']]);
        expect(history(wrapper).text()).toContain('Con el monitoreo conectado conviene la barra.');
      }
    });

    it('goes back to what the pages have when it is refused', async () => {
      actions.configure.mockRejectedValue(refusal('SERVICE_CATALOG_NOT_ALLOWED'));
      const wrapper = make();
      await history(wrapper).get('select').setValue('BARS');
      await flushPromises();
      expect([chosen(wrapper), toasts.value]).toEqual(['LIST', []]);
      expect(wrapper.get('[data-part="notice"]').text()).toBe(es.errors.SERVICE_CATALOG_NOT_ALLOWED);
    });
  });
});
