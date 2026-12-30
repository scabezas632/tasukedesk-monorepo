// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AcademyPortal } from '@tasuke/sdk';
import es from '../../../../../i18n/locales/es.json';
import type { PortalOwner } from '../../../../utils/academy-portal';
import type { ConfigOutcome } from '../../../../utils/config-actions';
import PortalPanel from '../PortalPanel.vue';

const [DOMAIN, OTHER] = ['academia.example.com', 'aprende.example.com'];
const NOTHING = { es: '', en: '' };
const domainOf = (name: string, taken = false) => ({ name, url: `https://${name}`, returnUrl: `https://${name}/sign-in/return`, taken });
const OFF: AcademyPortal = {
  on: false, name: null, title: 'Academia Obra Pro', domain: null, url: null, accountName: null, signInUrl: null, language: 'es', welcome: { title: NOTHING, text: NOTHING }, links: [], headerColor: null, inheritedHeaderColor: '#2494ff', identified: true,
  domains: [domainOf(DOMAIN), domainOf(OTHER, true)],
};
const READY: Partial<AcademyPortal> = { domain: DOMAIN, url: `https://${DOMAIN}`, accountName: 'Obra Pro', signInUrl: 'https://app.example.com/entrar' };
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const words = es.dojo.portal;

let sent: Array<{ owner: PortalOwner; changes: Record<string, unknown> }>;
let outcome: ConfigOutcome;
let drawn: Array<Record<string, unknown>>;
let draw: (request: Record<string, unknown>) => Promise<string>;
let wrapper: ReturnType<typeof render>;
beforeEach(() => {
  vi.useFakeTimers();
  [sent, drawn, outcome] = [[], [], { ok: true }];
  draw = (request) => (drawn.push(request), Promise.resolve(`<h1>${drawn.length}</h1>`));
});
afterEach(() => {
  wrapper.unmount();
  vi.useRealTimers();
});
function render(portal: Partial<AcademyPortal> = {}, props: { owner?: PortalOwner; selfHosted?: boolean; lookTo?: string } = {}) {
  return mount(PortalPanel, {
    props: {
      owner: { productId: 'p1' },
      portal: { ...OFF, ...portal },
      identityTo: '/product/identity',
      nameTo: '/dojo/settings',
      lookTo: '/product/public-pages',
      selfHosted: true,
      draw: (request: object) => draw(request as Record<string, unknown>),
      submit: vi.fn((action: unknown) => (sent.push(action as (typeof sent)[number]), Promise.resolve(outcome))),
      ...props,
    },
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
}
const part = (name: string) => wrapper.find(`[data-part="${name}"]`);
const field = (name: string) => wrapper.get<HTMLInputElement>(`[data-part="${name}"] :is(input, textarea, select)`);
const errorOf = (name: string) => wrapper.find(`[data-part="${name}"] [data-part="error"]`);
const press = async (name: string): Promise<void> => {
  await wrapper.get(`[data-part="${name}"]`).trigger('click');
  await flushPromises();
};
/** The dialogs are drawn outside of the panel. */
const dialog = () => [...document.querySelectorAll<HTMLElement>('dialog, [role="dialog"]')].find((each) => each.hasAttribute('open') || each.getAttribute('role') === 'dialog');
const accept = async (): Promise<void> => {
  document.querySelector<HTMLFormElement>('.cfg-form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
};

// ADR-0176 §1-§3: the portal of an academy, written in a draft that the preview follows.
describe('the portal of an academy', () => {
  it('opens on what is saved, with nothing to save, and draws it', async () => {
    wrapper = render(READY);
    await flushPromises();
    expect(wrapper.findAll('section h2').map((heading) => heading.text())).toEqual([words.state.title, words.entry.title, words.welcome.title, words.header.title, words.preview.title]);
    expect([part('portal-unsaved').exists(), wrapper.get<HTMLButtonElement>('[data-part="portal-save"]').element.disabled]).toEqual([false, true]);
    expect([field('portal-domain').element.value, field('portal-account').element.value, field('portal-sign-in').element.value]).toEqual([DOMAIN, 'Obra Pro', 'https://app.example.com/entrar']);
    expect(wrapper.get('iframe').attributes('srcdoc')).toBe('<h1>1</h1>');
  });

  it('holds the drawing where nothing of it runs nor is pressed', async () => {
    wrapper = render();
    await flushPromises();
    expect(wrapper.get('iframe').attributes('sandbox')).toBe('allow-same-origin'); // without scripts, forms or windows
    expect(wrapper.get('iframe').element.closest('[inert]')).not.toBeNull();
  });

  it('saves only what changed', async () => {
    wrapper = render(READY);
    await field('portal-account').setValue('iBuilder');
    expect(part('portal-unsaved').exists()).toBe(true);
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([true]);
    await press('portal-save');
    expect(sent).toEqual([{ kind: 'dojo.portal', owner: { productId: 'p1' }, changes: { accountName: 'iBuilder' } }]);
    await wrapper.setProps({ portal: { ...OFF, ...READY, accountName: 'iBuilder' } });
    expect(part('portal-unsaved').exists()).toBe(false);
  });

  it('keeps what was typed when the portal is read again, or when it is refused', async () => {
    wrapper = render(READY);
    await field('portal-account').setValue('iBuilder');
    outcome = { ok: false, code: 'INVALID_ACADEMY_PORTAL' };
    await press('portal-save');
    expect(wrapper.text()).toContain(es.errors.INVALID_ACADEMY_PORTAL);
    await wrapper.setProps({ portal: { ...OFF, ...READY, language: 'en' } });
    expect(field('portal-account').element.value).toBe('iBuilder');
  });

  describe('what it needs to be on', () => {
    it('is said while it is off, also who signs its customers, which is not written here', async () => {
      wrapper = render({ identified: false });
      expect(part('portal-missing').text()).toBe('Para encenderlo falta: un dominio, el nombre de la cuenta, la página de ingreso y la identidad de los clientes.');
      expect(part('portal-identity').attributes('href')).toBe('/product/identity');
      await field('portal-domain').setValue(DOMAIN);
      await field('portal-account').setValue('iBuilder');
      expect(part('portal-missing').text()).toBe('Para encenderlo falta: la página de ingreso y la identidad de los clientes.');
    });

    it('is asked for at each field when it is turned on without it, and nothing is sent', async () => {
      wrapper = render();
      await press('portal-turn-on');
      expect([errorOf('portal-domain').text(), errorOf('portal-account').text(), errorOf('portal-sign-in').text()]).toEqual([words.errors.domain, words.errors.accountName, words.errors.signInUrl]);
      expect(document.activeElement).toBe(field('portal-domain').element);
      expect(dialog()).toBeUndefined();
      expect(sent).toEqual([]);
    });

    it('leads to who signs its customers when only that is missing', async () => {
      wrapper = render({ ...READY, identified: false });
      await press('portal-turn-on');
      expect(document.activeElement).toBe(part('portal-identity').element);
      expect(dialog()).toBeUndefined();
    });

    it('is not asked for to save it off', async () => {
      wrapper = render();
      await field('portal-title').setValue('Bienvenido');
      await press('portal-save');
      expect(sent[0]?.changes).toEqual({ welcome: { title: { es: 'Bienvenido', en: '' }, text: NOTHING } });
    });
  });

  it('asks before it is turned on, and takes with it what was not saved', async () => {
    wrapper = render(READY);
    await field('portal-account').setValue('iBuilder');
    await press('portal-turn-on');
    expect(dialog()?.textContent).toContain(`https://${DOMAIN}`);
    expect(sent).toEqual([]);
    await accept();
    expect(sent[0]?.changes).toEqual({ on: true, accountName: 'iBuilder' });
    expect(dialog()).toBeUndefined();
  });

  it('stays asking, and says why, when another portal took the domain', async () => {
    wrapper = render(READY);
    await press('portal-turn-on');
    outcome = { ok: false, code: 'ACADEMY_PORTAL_DOMAIN_TAKEN' };
    await accept();
    expect(dialog()?.textContent).toContain(es.errors.ACADEMY_PORTAL_DOMAIN_TAKEN);
  });

  it('says where it is while it is on, and is turned off without what is being written', async () => {
    wrapper = render({ ...READY, on: true });
    expect(wrapper.get<HTMLInputElement>('[data-part="portal-address"] input').element.value).toBe(`https://${DOMAIN}`);
    expect(part('portal-open').attributes()).toMatchObject({ href: `https://${DOMAIN}`, target: '_blank', rel: 'noopener' });
    await field('portal-account').setValue('iBuilder');
    await press('portal-turn-off');
    expect(dialog()?.textContent).toContain(words.turnOff.text);
    await accept();
    expect(sent[0]?.changes).toEqual({ on: false });
    await wrapper.setProps({ portal: { ...OFF, ...READY } });
    expect(field('portal-account').element.value).toBe('iBuilder');
  });

  it('says that nobody enters when the installation no longer has its domain', () => {
    wrapper = render({ ...READY, on: true, domain: 'vieja.example.com', url: null });
    expect(part('portal-lost').text()).toContain('vieja.example.com');
    expect(part('portal-open').exists()).toBe(false);
    expect(field('portal-domain').element.value).toBe('');
  });

  it('can still be changed while the installation no longer has its domain', async () => {
    wrapper = render({ ...READY, on: true, domain: 'vieja.example.com', url: null, domains: [] });
    await field('portal-account').setValue('iBuilder');
    await press('portal-save');
    expect(sent.map(({ changes }) => changes)).toEqual([{ accountName: 'iBuilder' }]);
  });

  it('goes to why there is no domain to choose, when it is turned on in an installation without one', async () => {
    wrapper = render({ ...READY, domain: null, url: null, domains: [] });
    await press('portal-turn-on');
    expect([sent, dialog()]).toEqual([[], undefined]);
    expect(document.activeElement).toBe(part('portal-no-domains').element);
  });

  it('offers the domains of the installation, and not one where another portal is', () => {
    wrapper = render();
    expect(wrapper.findAll('[data-part="portal-domain"] option').map((option) => [option.text(), (option.element as HTMLOptionElement).disabled])).toEqual([
      [words.entry.chooseDomain, false], [DOMAIN, false], [`${OTHER} (lo usa otro portal)`, true],
    ]);
  });

  it.each([[true, words.entry.noDomains], [false, words.entry.noDomainsHosted]])('without domains says who adds them (own installation: %s)', (selfHosted, text) => {
    wrapper = render({ domains: [] }, { selfHosted });
    expect(part('portal-no-domains').text()).toBe(text);
    expect(part('portal-domain').exists()).toBe(false);
  });

  it('gives the address where the product hands the customer back, of the domain chosen', async () => {
    wrapper = render();
    expect(part('portal-return').exists()).toBe(false);
    await field('portal-domain').setValue(DOMAIN);
    expect(field('portal-return').element.value).toBe(`https://${DOMAIN}/sign-in/return`);
  });

  it('is written in its language, and in both with that of the browser', async () => {
    wrapper = render({ welcome: { title: { es: 'Bienvenido', en: 'Welcome' }, text: NOTHING } });
    expect([wrapper.find('[role="tab"]').exists(), field('portal-title').element.value]).toEqual([false, 'Bienvenido']);
    await field('portal-language').setValue('en');
    expect([wrapper.find('[role="tab"]').exists(), field('portal-title').element.value]).toEqual([false, 'Welcome']);
    await field('portal-language').setValue('browser');
    expect(wrapper.findAll('[role="tab"]').map((tab) => [tab.text(), tab.attributes('aria-selected')])).toEqual([['Español', 'true'], ['Inglés', 'false']]);
    await wrapper.findAll('[role="tab"]')[1]?.trigger('click');
    expect(field('portal-title').element.value).toBe('Welcome');
    await vi.advanceTimersByTimeAsync(500);
    expect(drawn.at(-1)).toMatchObject({ locale: 'en' });
  });

  it('has up to three links, each with its text and its address', async () => {
    wrapper = render();
    for (const index of [0, 1, 2]) {
      await press('portal-add-link');
      expect(document.activeElement).toBe(field(`portal-link-label-${index}`).element);
    }
    expect(part('portal-add-link').exists()).toBe(false);
    await field('portal-link-label-0').setValue('Ayuda');
    await field('portal-link-url-0').setValue('example.com');
    await press('portal-save');
    expect([errorOf('portal-link-url-0').text(), errorOf('portal-link-label-1').text(), errorOf('portal-link-url-1').text()]).toEqual([words.errors.address, words.errors.linkLabel, words.errors.linkUrl]);
    expect(sent).toEqual([]);
    await press('portal-remove-link-2');
    await press('portal-remove-link-1');
    expect(document.activeElement).toBe(part('portal-add-link').element);
    await field('portal-link-url-0').setValue('https://example.com/ayuda');
    await press('portal-save');
    expect(sent[0]?.changes).toEqual({ links: [{ label: { es: 'Ayuda', en: '' }, url: 'https://example.com/ayuda' }] });
  });

  it('opens the language where something is wrong', async () => {
    wrapper = render({ language: 'browser', welcome: { title: { es: '', en: 'x'.repeat(101) }, text: NOTHING } });
    await field('portal-account').setValue('iBuilder');
    await press('portal-save');
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe('Inglés');
    expect(errorOf('portal-title').text()).toBe('Usa 100 caracteres como máximo.');
    expect(sent).toEqual([]);
  });

  it('shows the other language while something typed there cannot be saved', async () => {
    wrapper = render({ language: 'browser' });
    await wrapper.findAll('[role="tab"]')[1]?.trigger('click');
    await field('portal-title').setValue('x'.repeat(101));
    await field('portal-language').setValue('es');
    expect(wrapper.findAll('[role="tab"]')).toHaveLength(2);
    await field('portal-title').setValue('Welcome');
    expect(wrapper.find('[role="tab"]').exists()).toBe(false);
  });

  it('is named by the academy of a product, and here for a group', async () => {
    wrapper = render();
    expect(part('portal-named').text()).toContain('Academia Obra Pro');
    expect(part('portal-named').get('a').attributes('href')).toBe('/dojo/settings');
    expect(part('portal-name').exists()).toBe(false);
    wrapper.unmount();
    wrapper = render({ name: 'Aprende' }, { owner: { groupId: 'g1' } });
    expect(part('portal-named').exists()).toBe(false);
    await field('portal-name').setValue('Academia');
    await vi.advanceTimersByTimeAsync(500);
    expect(drawn.at(-1)).toMatchObject({ name: 'Academia' });
    await press('portal-save');
    expect(sent[0]).toMatchObject({ owner: { groupId: 'g1' }, changes: { name: 'Academia' } });
  });

  describe('the colour of its header (ADR-0183)', () => {
    const option = () => wrapper.get('[data-option="headerColor"]');
    const typed = () => wrapper.get<HTMLInputElement>('[data-option="headerColor"] [data-part="color-text"]');

    it('is that of the brand until somebody chooses another, which the preview follows', async () => {
      wrapper = render(READY);
      expect([option().attributes('data-state'), option().text()]).toEqual(['inherited', expect.stringContaining('#2494ff · De la marca')]);
      await press('customize');
      expect([typed().element.value, document.activeElement]).toEqual(['#2494ff', typed().element]);
      await typed().setValue('#1E3A8A');
      await vi.advanceTimersByTimeAsync(500);
      expect(drawn.at(-1)).toMatchObject({ headerColor: '#1e3a8a' });
      await press('portal-save');
      expect(sent.map(({ changes }) => changes)).toEqual([{ headerColor: '#1e3a8a' }]);
    });

    it('goes back to that of the brand', async () => {
      wrapper = render({ ...READY, headerColor: '#1e3a8a' });
      expect(typed().element.value).toBe('#1e3a8a');
      await press('inherit');
      expect(option().text()).toContain('#2494ff');
      await press('portal-save');
      expect(sent.map(({ changes }) => changes)).toEqual([{ headerColor: null }]);
    });

    it('is not saved while it is no colour', async () => {
      wrapper = render({ ...READY, headerColor: '#1e3a8a' });
      await typed().setValue('azul');
      await press('portal-save');
      expect([sent, document.activeElement]).toEqual([[], typed().element]);
      expect(option().get('[data-part="error"]').text()).toBe(es.common.colorField.invalid);
    });
  });

  it('leads to its look only who may change it', () => {
    wrapper = render();
    expect(part('portal-look').attributes('href')).toBe('/product/public-pages');
    wrapper.unmount();
    wrapper = render({}, { lookTo: undefined });
    expect(part('portal-look').exists()).toBe(false);
  });

  describe('its preview', () => {
    it('follows what is written once it stops, and only the last answer', async () => {
      wrapper = render();
      await flushPromises();
      const answers: Array<(html: string) => void> = [];
      draw = (request) => (drawn.push(request), new Promise((resolve) => void answers.push(resolve)));
      await field('portal-title').setValue('Hola');
      await field('portal-title').setValue('Bienvenido');
      expect(drawn).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(500);
      await field('portal-text').setValue('Aprende');
      await vi.advanceTimersByTimeAsync(500);
      expect(drawn).toHaveLength(3);
      expect(drawn[1]).toMatchObject({ welcome: { title: { es: 'Bienvenido' } } });
      answers[1]?.('<h1>last</h1>');
      answers[0]?.('<h1>late</h1>');
      await flushPromises();
      expect(wrapper.get('iframe').attributes('srcdoc')).toBe('<h1>last</h1>');
    });

    it('says that it could not be drawn, and keeps the one before', async () => {
      wrapper = render();
      await flushPromises();
      draw = () => Promise.reject(new Error('down'));
      await field('portal-title').setValue('Hola');
      await vi.advanceTimersByTimeAsync(500);
      expect(part('portal-preview-failed').text()).toContain(words.preview.failed);
      expect(wrapper.get('iframe').attributes('srcdoc')).toBe('<h1>1</h1>');
      draw = () => Promise.resolve('<h1>again</h1>');
      await part('portal-preview-failed').get('button').trigger('click');
      await flushPromises();
      expect([part('portal-preview-failed').exists(), wrapper.get('iframe').attributes('srcdoc')]).toEqual([false, '<h1>again</h1>']);
    });

    it('is seen as in a computer or a phone', async () => {
      wrapper = render();
      await flushPromises();
      const wide = wrapper.get('iframe').attributes('style');
      await wrapper.findAll('button').find((button) => button.text() === 'Teléfono')?.trigger('click');
      expect(wrapper.get('iframe').attributes('style')).toContain('width: 390px');
      expect(wide).toContain('width: 1280px');
    });
  });
});
