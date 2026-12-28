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

  it('names every component that becomes public, however many they are', async () => {
    const components = Array.from({ length: 12 }, (_, n) => `Módulo ${n + 1}`);
    const wrapper = await ask('IConstruye', pages({ groups: [{ id: 'g2', name: 'IConstruye', ...summary({ components }) }] }));
    expect(dialog(wrapper)!.get('[data-part="public"]').text()).toContain('Módulo 1, Módulo 2, Módulo 3, Módulo 4, Módulo 5, Módulo 6, Módulo 7, Módulo 8, Módulo 9, Módulo 10, Módulo 11 y Módulo 12, con su estado.');
  });

  it('says that the system joins the general page too, only while that one is on', async () => {
    const who = async (given?: StatusPages) => dialog(await ask('IConstruye', given))!.get('[data-part="who"]').text();
    expect(await who(pages({ general: summary({ slug: 'general', on: true }) }))).toContain('También saldrá en la página general, que está encendida.');
    expect(await who()).not.toContain('página general');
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

  it('is not asked any more once somebody else turned it on, nor again by itself once it is off', async () => {
    const iconstruye = (on: boolean) => pages({ groups: [{ id: 'g2', name: 'IConstruye', ...summary({ on, slug: 'iconstruye' }) }] });
    const wrapper = await ask('IConstruye', iconstruye(false));
    actions.turn.mockImplementation(async () => {
      await wrapper.setProps({ pages: iconstruye(true) });
      throw refusal('CONCURRENT_MODIFICATION') as unknown as Error;
    });
    await send(wrapper);
    expect([dialog(wrapper), wrapper.get('[data-part="notice"]').text()]).toEqual([undefined, es.errors.CONCURRENT_MODIFICATION]);
    await wrapper.setProps({ pages: iconstruye(false) });
    expect(dialog(wrapper)).toBeUndefined();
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
  const field = (wrapper: W) => dialog(wrapper)!.get('input:not([type="radio"])');
  const hint = (wrapper: W) => dialog(wrapper)!.get('.field__hint').text();
  /** The dialog of a page that is off is reached from the question of turning it on. */
  const askFrom = async (wrapper: W, name: string) => {
    await press(toggle(wrapper, name));
    await press(dialog(wrapper)!.get('[data-part="change"]'));
  };

  it('is changed from its row: only what it ends in, after what all of them begin with, while the installation has no domains', async () => {
    const wrapper = make();
    await press(row(wrapper, 'iBuilder').get('[data-part="change"]'));
    expect(dialog(wrapper)!.get('h2').text()).toBe('Dirección de la página de iBuilder');
    expect(dialog(wrapper)!.get('[data-part="prefix"]').text()).toBe('desk.example.test/v1/public/status/');
    expect((field(wrapper).element as HTMLInputElement).value).toBe('ibuilder');
    expect(hint(wrapper)).toBe('Letras minúsculas, números y guiones. Si la cambias, la dirección anterior lleva a la nueva.');
    expect(dialog(wrapper)!.findAll('select, input[type="radio"], [data-part="kept"]')).toEqual([]);
    expect(dialog(wrapper)!.get('[data-part="no-domains"]').text()).toBe(
      'Esta instalación no tiene dominios para las páginas de estado. Conviene que quien opera Tasuke Desk los agregue antes de compartir el enlace. Si después le das uno a esta página, este enlace lleva a él.',
    );
    await field(wrapper).setValue(' iBuilder-Chile ');
    await send(wrapper);
    expect(actions.move.mock.calls).toEqual([['g1', { domain: null, slug: 'ibuilder-chile' }]]);
    expect(dialog(wrapper)).toBeUndefined();
    expect(toasts.value.map(({ message }) => message)).toEqual(['Dirección guardada']);
  });

  it('is changed for the general page too, whose ending comes from no group', async () => {
    const wrapper = make();
    await askFrom(wrapper, 'General');
    expect([dialog(wrapper)!.get('h2').text(), hint(wrapper)]).toEqual(['Dirección de la página general', 'Letras minúsculas, números y guiones.']);
  });

  it('asks nothing of the API for the same address nor for one that cannot be', async () => {
    const wrapper = make();
    await press(row(wrapper, 'iBuilder').get('[data-part="change"]'));
    await field(wrapper).setValue('mis obras');
    await send(wrapper);
    expect(dialog(wrapper)!.get('[data-part="error"]').text()).toBe('Usa solo letras minúsculas, números y guiones, sin guion al principio ni al final.');
    await field(wrapper).setValue('ibuilder');
    expect(dialog(wrapper)!.find('[data-part="error"]').exists()).toBe(false); // it was of what is not there any more
    await send(wrapper);
    expect([dialog(wrapper), actions.move.mock.calls, toasts.value]).toEqual([undefined, [], []]);
  });

  it.each([
    ['STATUS_PAGE_ADDRESS_TAKEN', 'at the field', 'true'],
    ['INVALID_STATUS_PAGE_DATA', 'under the form, because it may be of the domain too', undefined],
  ] as const)('says the refusal %s once, %s, and keeps what was typed', async (code, _, invalid) => {
    actions.move.mockRejectedValue(refusal(code));
    const wrapper = make();
    await press(row(wrapper, 'iBuilder').get('[data-part="change"]'));
    await field(wrapper).setValue('iconstruye');
    await send(wrapper);
    expect(dialog(wrapper)!.findAll('[data-part="error"]').map((error) => error.text())).toEqual([es.errors[code]]);
    expect(field(wrapper).attributes('aria-invalid')).toBe(invalid);
    expect((field(wrapper).element as HTMLInputElement).value).toBe('iconstruye');
  });

  // An ending is of one page only, whatever its domain: without saying whose it is, it looks taken by nobody.
  it.each([
    ['a system', 'iconstruye', 'La página de IConstruye ya usa ese final.'],
    ['the general page', 'general', 'La página general ya usa ese final.'],
    ['a page that is off, which would have let it go', 'agilice', es.errors.STATUS_PAGE_ADDRESS_TAKEN],
    ['a page that shows only its domain', 'obras', es.errors.STATUS_PAGE_ADDRESS_TAKEN],
  ])('says which page has the ending that is refused: %s', async (_, typed, words) => {
    actions.move.mockRejectedValue(refusal('STATUS_PAGE_ADDRESS_TAKEN'));
    const given = pages();
    const [iBuilder, iConstruye, agilice] = given.groups;
    const onsite = { id: 'g4', name: 'Onsite', ...summary({ on: true, slug: 'obras', domain: 'status.onsite.test', alone: true }) };
    const wrapper = make({ ...given, general: { ...given.general, on: true }, groups: [iBuilder!, { ...iConstruye!, on: true, domain: 'status.iconstruye.test' }, agilice!, onsite] });
    await press(row(wrapper, 'iBuilder').get('[data-part="change"]'));
    await field(wrapper).setValue(typed);
    await send(wrapper);
    expect(dialog(wrapper)!.findAll('[data-part="error"]').map((error) => error.text())).toEqual([words]);
    await field(wrapper).setValue('otra');
    expect(dialog(wrapper)!.find('[data-part="error"]').exists()).toBe(false);
  });

  it('is changed on the way to turning the page on, and comes back there with the new one', async () => {
    const wrapper = make();
    await askFrom(wrapper, 'IConstruye');
    expect(dialog(wrapper)!.get('h2').text()).toBe('Dirección de la página de IConstruye');
    expect(hint(wrapper)).toBe('Letras minúsculas, números y guiones. Se propone a partir del nombre del grupo.');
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

describe('the address of a page where the installation has domains', () => {
  const [SHARED, OWN] = ['status.ibuilder.test', 'status.iconstruye.test'];
  const iBuilder = (over = {}) => ({ id: 'g1', name: 'iBuilder', ...summary({ on: true, domain: SHARED, alone: true, ...over }) });
  const iConstruye = (over = {}) => ({ id: 'g2', name: 'IConstruye', ...summary({ on: true, slug: 'iconstruye', domain: SHARED, ...over }) });
  /** iBuilder has the first domain for itself, and IConstruye an ending there. */
  const there = (over: Partial<StatusPages> = {}) => pages({ domains: [SHARED, OWN], general: summary({ slug: 'general', domain: OWN, alone: true }), groups: [iBuilder(), iConstruye()], ...over });
  const openOf = async (name: string, given = there()) => {
    const wrapper = make(given);
    await press(row(wrapper, name).get('[data-part="change"]'));
    return wrapper;
  };
  const select = (wrapper: W) => dialog(wrapper)!.get('select');
  /** Each way as it is offered: its words, and whether it is chosen or cannot be. */
  const ways = (wrapper: W) =>
    dialog(wrapper)!.findAll('label:has(input[type="radio"])').map((way) => {
      const { checked, disabled } = way.get('input').element as HTMLInputElement;
      return [way.findAll('span > span').map((words) => words.text()).join(' | '), disabled ? 'disabled' : checked ? 'chosen' : 'free'];
    });
  const choose = (wrapper: W, value: 'ALONE' | 'ENDING') => dialog(wrapper)!.get(`input[value="${value}"]`).setValue(true);

  it('says a domain alone by its name, in the list and before the page is on', async () => {
    const wrapper = make(there({ groups: [iBuilder(), iConstruye({ on: false, domain: OWN, alone: true })] }));
    expect(row(wrapper, 'iBuilder').get('[data-part="address"]').text()).toBe('status.ibuilder.test');
    await press(toggle(wrapper, 'IConstruye'));
    expect(dialog(wrapper)!.get('[data-part="where"]').text()).toContain('Quedará en status.iconstruye.test');
    await press(dialog(wrapper)!.get('[data-part="change"]'));
    expect(ways(wrapper)[0]).toEqual([`El dominio solo | ${OWN}`, 'chosen']);
    expect(dialog(wrapper)!.find('[data-part="kept"]').exists()).toBe(false); // nobody has its address yet
  });

  it('offers the domains of the installation, and in one that another page has for itself only an ending', async () => {
    const wrapper = await openOf('IConstruye');
    expect(select(wrapper).findAll('option').map((option) => option.text())).toEqual([SHARED, OWN, 'Sin dominio']);
    expect((select(wrapper).element as HTMLSelectElement).value).toBe(SHARED);
    const described = select(wrapper).attributes('aria-describedby')!;
    expect(dialog(wrapper)!.get(`[id="${described}"]`).text()).toBe('Los agrega quien opera Tasuke Desk, con su registro DNS y su certificado.');
    expect(ways(wrapper)).toEqual([['El dominio solo | Ya lo usa la página de iBuilder.', 'disabled'], ['Con un final', 'chosen']]);
    expect([dialog(wrapper)!.get('legend').text(), dialog(wrapper)!.get('legend').classes()]).toEqual(['Dirección', ['sr-only']]);
    expect([dialog(wrapper)!.get('[data-part="prefix"]').text(), (dialog(wrapper)!.get('input:not([type="radio"])').element as HTMLInputElement).value]).toEqual([`${SHARED}/`, 'iconstruye']);
    expect(dialog(wrapper)!.get('[data-part="kept"]').text()).toBe('Si la cambias, la dirección anterior lleva a la nueva.');
    expect(dialog(wrapper)!.find('[data-part="no-domains"]').exists()).toBe(false);
  });

  it('proposes a domain that nobody has for itself alone, and gives it to the page', async () => {
    const wrapper = await openOf('IConstruye');
    await select(wrapper).setValue(OWN);
    expect(ways(wrapper)).toEqual([[`El dominio solo | ${OWN}`, 'chosen'], [`Con un final | ${OWN}/iconstruye`, 'free']]); // the general page is off: it does not have it yet
    expect(dialog(wrapper)!.find('[data-part="prefix"]').exists()).toBe(false);
    await send(wrapper);
    expect(actions.move.mock.calls).toEqual([['g2', { domain: OWN, slug: null }]]);
    expect([dialog(wrapper), toasts.value.map(({ message }) => message)]).toEqual([undefined, ['Dirección guardada']]);
  });

  it('gives an ending to one that had a domain for itself, which stays free for it', async () => {
    const wrapper = await openOf('iBuilder');
    expect(ways(wrapper)).toEqual([[`El dominio solo | ${SHARED}`, 'chosen'], [`Con un final | ${SHARED}/ibuilder`, 'free']]);
    await choose(wrapper, 'ENDING');
    expect(ways(wrapper)[1]).toEqual(['Con un final', 'chosen']);
    await send(wrapper);
    expect(actions.move.mock.calls).toEqual([['g1', { domain: SHARED, slug: 'ibuilder' }]]);
  });

  it('comes back to what the page has with its domain, also when it could have it alone', async () => {
    const wrapper = await openOf('IConstruye', there({ groups: [iBuilder(), iConstruye({ domain: OWN })] }));
    await select(wrapper).setValue(SHARED);
    await select(wrapper).setValue(OWN);
    expect(ways(wrapper)).toEqual([[`El dominio solo | ${OWN}`, 'free'], ['Con un final', 'chosen']]);
  });

  it('says that the general page has it, and asks nothing for the address that the page has', async () => {
    const wrapper = await openOf('iBuilder', there({ general: summary({ slug: 'general', on: true, domain: OWN, alone: true }) }));
    await select(wrapper).setValue(OWN);
    expect(ways(wrapper)).toEqual([['El dominio solo | Ya lo usa la página general.', 'disabled'], ['Con un final', 'chosen']]);
    await select(wrapper).setValue(SHARED);
    expect(ways(wrapper)[0]).toEqual([`El dominio solo | ${SHARED}`, 'chosen']);
    await send(wrapper);
    expect([dialog(wrapper), actions.move.mock.calls, toasts.value]).toEqual([undefined, [], []]); // the same address: nothing to ask
  });

  it('leaves a page without a domain, at the address that every one of them has', async () => {
    const wrapper = await openOf('IConstruye');
    await select(wrapper).setValue('');
    expect(dialog(wrapper)!.findAll('input[type="radio"]')).toEqual([]);
    expect(dialog(wrapper)!.get('[data-part="prefix"]').text()).toBe('desk.example.test/v1/public/status/');
    await send(wrapper);
    expect(actions.move.mock.calls).toEqual([['g2', { domain: null, slug: 'iconstruye' }]]);
  });

  // The ending of a page alone in its domain is free, but the address without a domain that ends in it opens that page: whoever got that link would land in another system.
  it('says, before it is saved, whose page the address opens today and that it passes to this one', async () => {
    const takes = (wrapper: W) => dialog(wrapper)!.findAll('[data-part="takes"]').map((notice) => [notice.attributes('role'), notice.text()]);
    const wrapper = await openOf('IConstruye');
    const ending = () => dialog(wrapper)!.get('input:not([type="radio"])');
    expect(takes(wrapper)).toEqual([]);
    await ending().setValue(' iBuilder ');
    const words = ['status', 'Hoy desk.example.test/v1/public/status/ibuilder abre la página de iBuilder. Si guardas, esa dirección pasa a esta página.'];
    expect(takes(wrapper)).toEqual([words]);
    await select(wrapper).setValue(''); // without a domain it is that very address
    expect(takes(wrapper)).toEqual([words]);
    await select(wrapper).setValue(OWN); // alone in a domain it takes no ending
    expect(takes(wrapper)).toEqual([]);
    await choose(wrapper, 'ENDING');
    expect(takes(wrapper)).toEqual([words]);
    await send(wrapper);
    expect(actions.move.mock.calls).toEqual([['g2', { domain: OWN, slug: 'ibuilder' }]]);
  });

  it.each([
    ['the general page', { general: summary({ slug: 'general', on: true, domain: OWN, alone: true }) }, 'general', ['Hoy desk.example.test/v1/public/status/general abre la página general. Si guardas, esa dirección pasa a esta página.']],
    ['a page that is off, whose links open nothing', {}, 'general', []],
    ['its own ending, which it has alone in a domain', { groups: [iConstruye({ domain: OWN, alone: true })] }, 'iconstruye', []],
    ['one that a page shows, which is refused', { groups: [iBuilder({ alone: false }), iConstruye()] }, 'ibuilder', []],
  ])('says so only of what another page is opened by today: %s', async (_, given, typed, words) => {
    const wrapper = await openOf('IConstruye', there(given));
    await choose(wrapper, 'ENDING');
    await dialog(wrapper)!.get('input:not([type="radio"])').setValue(typed);
    expect(dialog(wrapper)!.findAll('[data-part="takes"]').map((notice) => notice.text())).toEqual(words);
  });

  it('says once, where it was chosen, that another page took it meanwhile, until something else is chosen', async () => {
    const said = (wrapper: W) => dialog(wrapper)!.findAll('[data-part="choice-error"], [data-part="error"]').map((error) => [error.attributes('data-part'), error.text()]);
    actions.move.mockRejectedValue(refusal('STATUS_PAGE_ADDRESS_TAKEN'));
    const wrapper = await openOf('IConstruye');
    await dialog(wrapper)!.get('input:not([type="radio"])').setValue('compras');
    await send(wrapper);
    expect(said(wrapper)).toEqual([['error', 'Otra página ya tiene esa dirección.']]);

    await dialog(wrapper)!.get('input:not([type="radio"])').setValue('con espacios');
    await select(wrapper).setValue(OWN); // alone: what was typed is of the other way
    expect(said(wrapper)).toEqual([]);
    await send(wrapper);
    expect(said(wrapper)).toEqual([['choice-error', 'Otra página ya tiene esa dirección.']]);
    await choose(wrapper, 'ENDING');
    expect(said(wrapper)).toEqual([]);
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

  describe('the components without a group while the general page is on, which whoever has its link reads', () => {
    const general = summary({ slug: 'general', on: true });
    const without = (shown = false) => make(pages({ general, ungrouped: { shown, components: ['Sitio web', 'Correo'] } }));
    const ask = (wrapper: W) => press(toggle(wrapper, 'Componentes sin grupo'));

    it('are asked first, saying which ones become public and to whom', async () => {
      const wrapper = without();
      await ask(wrapper);
      expect(actions.configure).not.toHaveBeenCalled();
      expect(dialog(wrapper)!.get('h2').text()).toBe('¿Mostrar los componentes sin grupo en la página general?');
      expect(dialog(wrapper)!.get('[data-part="joining"]').text()).toBe('La página general está encendida: cualquiera con su enlace verá Sitio web y Correo, con su estado y los comunicados que son para todas las empresas.');
      await send(wrapper);
      expect(actions.configure.mock.calls).toEqual([[{ showsUngrouped: true }]]);
      expect([dialog(wrapper), toasts.value.map(({ message }) => message)]).toEqual([undefined, ['Los componentes sin grupo ya son públicos']]);
    });

    it('change nothing when it is left, and stay asked, saying why, when it is refused', async () => {
      const wrapper = without();
      await ask(wrapper);
      await press(dialog(wrapper)!.get('[data-part="cancel"]'));
      expect([dialog(wrapper), actions.configure.mock.calls]).toEqual([undefined, []]);
      actions.configure.mockRejectedValue(refusal('CONCURRENT_MODIFICATION'));
      await ask(wrapper);
      await send(wrapper);
      expect(dialog(wrapper)!.get('[data-part="error"]').text()).toBe(es.errors.CONCURRENT_MODIFICATION);
      expect([wrapper.find('[data-part="notice"]').exists(), toasts.value]).toEqual([false, []]);
      await press(dialog(wrapper)!.get('[data-part="cancel"]'));
      await ask(wrapper);
      expect(dialog(wrapper)!.find('[data-part="error"]').exists()).toBe(false);
    });

    it('leave it without asking', async () => {
      const wrapper = without(true);
      await ask(wrapper);
      expect([dialog(wrapper), actions.configure.mock.calls]).toEqual([undefined, [[{ showsUngrouped: false }]]]);
    });

    it('are not asked any more once somebody else showed them, gave them a group or turned that page off, nor again by itself', async () => {
      const wrapper = without();
      const meanwhile = [{ ungrouped: { shown: true, components: ['Sitio web'] } }, { ungrouped: { shown: false, components: [] } }, { general: summary({ slug: 'general' }) }];
      for (const over of meanwhile) {
        await ask(wrapper);
        expect(dialog(wrapper)).toBeDefined();
        await wrapper.setProps({ pages: pages({ general, ...over }) });
        expect(dialog(wrapper), JSON.stringify(over)).toBeUndefined();
        await wrapper.setProps({ pages: pages({ general }) });
        expect(dialog(wrapper), JSON.stringify(over)).toBeUndefined();
      }
    });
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
