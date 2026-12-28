// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CertificateSettings, KnowledgeSettings } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { ConfigOutcome } from '../../../utils/config-actions';
import CertificateDesignPanel from '../CertificateDesignPanel.vue';

const DESIGN: CertificateSettings = { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' }, signature: null };
const SETTINGS: KnowledgeSettings = { suggestsArticles: false, academyName: 'Academia Obra Pro', academyUrl: null, portal: null, sharesCertificates: false, showsCompanyProgress: false, certificate: DESIGN, certificateBrand: { logo: 'https://desk.example.com/logo.png', header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' }, certificateAddress: { url: 'https://academia.example.com', forCustomers: true } };
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const words = es.dojo.certificateDesign;

let sent: unknown[];
let outcome: ConfigOutcome;
beforeEach(() => {
  sent = [];
  outcome = { ok: true };
});
let wrapper: ReturnType<typeof render>;
function render(settings: Partial<KnowledgeSettings> = {}, managesBrand = true) {
  return mount(CertificateDesignPanel, {
    props: {
      productId: 'p1',
      productName: 'Obra Pro',
      settings: { ...SETTINGS, ...settings },
      managesBrand,
      submit: vi.fn((action: unknown) => {
        sent.push(action);
        return Promise.resolve(outcome);
      }),
    },
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });
}
const part = (name: string) => wrapper.find(`[data-part="${name}"]`);
const sheet = () => part('sheet');
const saveButton = () => wrapper.get<HTMLButtonElement>('[data-part="certificate-save"]');
const unsaved = () => part('certificate-unsaved').exists();
const press = async (text: string): Promise<void> => {
  await wrapper.findAll('button').find((button) => button.text() === text)?.trigger('click');
};
const choose = async (name: string, value: string): Promise<void> => {
  await wrapper.get(`input[name="${name}"][value="${value}"]`).setValue(true);
};
const field = (name: 'title' | 'name' | 'role') => wrapper.get<HTMLInputElement>(`[data-part="certificate-${name}"] input`);
const errorOf = (name: 'title' | 'name' | 'role') => wrapper.find(`[data-part="certificate-${name}"] [data-part="error"]`);
const save = async (): Promise<void> => {
  await saveButton().trigger('click');
  await flushPromises();
};

// ADR-0170 §7: how the certificates of a product look, chosen in a draft that the preview follows.
describe('the design of a certificate', () => {
  it('opens on what is saved, with nothing to save', () => {
    wrapper = render();
    expect(wrapper.findAll('h2').map((heading) => heading.text())).toEqual(['Logotipo', 'Estilo', 'Textos', 'Vista previa']);
    expect([unsaved(), saveButton().element.disabled]).toEqual([false, true]);
    expect([field('title').element.value, field('name').element.value, field('role').element.value]).toEqual(['Certificado', '', '']);
    expect(sheet().text()).toContain('Beto Díaz');
  });

  it('draws each choice at once and says that it is not saved', async () => {
    wrapper = render();
    await choose('certificate-header', 'name');
    await choose('certificate-frame', 'plain');
    await wrapper.get('[role="switch"]').trigger('click');
    await field('title').setValue('Diploma');
    await field('name').setValue('Elena Prado');
    expect(sheet().classes()).toEqual(expect.arrayContaining(['sheet--plain', 'sheet--named']));
    expect(part('sheet-medal').exists()).toBe(false);
    expect(sheet().text()).toContain('Diploma');
    expect(sheet().text()).toContain('Elena Prado');
    expect([unsaved(), saveButton().element.disabled]).toEqual([true, false]);
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([true]);
  });

  it('saves the whole design, a blank title as blank and a blank signature as none', async () => {
    wrapper = render({ certificate: { ...DESIGN, signature: { name: 'Ana', role: '' } } });
    await choose('certificate-frame', 'none');
    await field('title').setValue('  ');
    await field('name').setValue('');
    expect(sheet().text()).toContain('Certificado');
    await save();
    expect(sent).toEqual([{ kind: 'dojo.certificateDesign', productId: 'p1', certificate: { header: 'band', frame: 'none', medal: true, title: { es: '', en: 'Certificate' }, signature: null } }]);
  });

  it('says at the name that a role cannot sign by itself, and sends nothing', async () => {
    wrapper = render();
    await field('role').setValue('Dirección');
    await save();
    expect(errorOf('name').text()).toBe(words.errors.roleWithoutName);
    expect(sent).toEqual([]);
    expect(document.activeElement).toBe(field('name').element);
  });

  it('says a passed limit at its field without cutting what was written', async () => {
    wrapper = render();
    await field('title').setValue('x'.repeat(41));
    expect(errorOf('title').text()).toBe('Usa 40 caracteres como máximo.');
    expect(field('title').element.value).toHaveLength(41);
    await field('name').setValue('x'.repeat(81));
    await field('role').setValue('x'.repeat(81));
    expect([errorOf('name').text(), errorOf('role').text()]).toEqual(['Usa 80 caracteres como máximo.', 'Usa 80 caracteres como máximo.']);
  });

  it('opens the tab of a title that cannot be saved', async () => {
    wrapper = render();
    await press('Inglés');
    await field('title').setValue('x'.repeat(41));
    await press('Español');
    await save();
    expect(wrapper.get('[role="tab"][aria-selected="true"]').text()).toBe('Inglés');
    expect(errorOf('title').exists()).toBe(true);
    expect(sent).toEqual([]);
  });

  it('has one title per language, says what a blank one reads, and the preview speaks that of the open tab', async () => {
    wrapper = render();
    expect(part('certificate-title').text()).toContain('Si lo dejas en blanco, dice «Certificado».');
    await press('Inglés');
    expect(field('title').element.value).toBe('Certificate');
    expect(part('certificate-title').text()).toContain('«Certificate»');
    expect([sheet().attributes('lang'), sheet().text().includes('Beto Díaz')]).toEqual(['en', true]);
  });

  it('shows the certificate annulled, and as a phone does', async () => {
    wrapper = render();
    await press('Anulado');
    await press('Teléfono');
    expect(sheet().text()).toContain('Anulado');
    expect(sheet().attributes('data-device')).toBe('phone');
    expect(wrapper.findAll('[aria-pressed="true"]').map((button) => button.text())).toEqual(['Anulado', 'Teléfono']);
    expect(unsaved()).toBe(false);
  });

  it('opens on a phone with the narrow sheet, the one whose words are read there', async () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined } as unknown as MediaQueryList);
    wrapper = render();
    await flushPromises();
    expect(sheet().attributes('data-device')).toBe('phone');
    await press('Computador');
    expect(sheet().attributes('data-device')).toBe('desktop');
    vi.restoreAllMocks();
  });

  it('says why the API refused it, and keeps what was chosen', async () => {
    wrapper = render();
    outcome = { ok: false, code: 'INVALID_KNOWLEDGE_SETTINGS' };
    await choose('certificate-frame', 'none');
    await save();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.INVALID_KNOWLEDGE_SETTINGS);
    expect([unsaved(), sheet().classes().includes('sheet--none')]).toEqual([true, true]);
  });

  it('keeps what was not saved when the same product is read again, and follows it otherwise', async () => {
    wrapper = render();
    await wrapper.setProps({ settings: { ...SETTINGS, certificate: { ...DESIGN, frame: 'plain' } } });
    expect(sheet().classes()).toContain('sheet--plain');
    await field('title').setValue('Diploma');
    await wrapper.setProps({ settings: { ...SETTINGS, certificate: { ...DESIGN, frame: 'none' } } });
    expect([field('title').element.value, unsaved()]).toEqual(['Diploma', true]);
  });

  it('has nothing unsaved once what was sent is what is read back', async () => {
    wrapper = render();
    await field('title').setValue('');
    await field('name').setValue(' Ana ');
    await save();
    await wrapper.setProps({ settings: { ...SETTINGS, certificate: { ...DESIGN, signature: { name: 'Ana', role: '' } } } });
    expect([unsaved(), field('title').element.value, field('name').element.value]).toEqual([false, 'Certificado', 'Ana']);
  });

  it('shows the logo of the brand, and takes whoever administers the product in Desk to change it', () => {
    wrapper = render();
    expect(part('certificate-logo').get('img').attributes('alt')).toBe('Logotipo de Obra Pro');
    expect(wrapper.get('[data-part="certificate-brand-link"]').attributes('href')).toBe('/product/brand?product=p1');
  });

  it('says who changes the logo to whoever does not administer the product in Desk', () => {
    wrapper = render({}, false);
    expect(part('certificate-brand-link').exists()).toBe(false);
    expect(part('certificate-logo').text()).toContain('Lo cambia quien administra Obra Pro en Desk.');
  });

  it('says that there is no logo, with the name of the academy that the sheet writes instead', () => {
    wrapper = render({ certificateBrand: { ...SETTINGS.certificateBrand, logo: null } });
    expect(part('certificate-logo').text()).toContain(words.logo.none);
    expect(part('certificate-logo').text()).toContain('Academia Obra Pro');
    expect(part('certificate-logo').find('img').exists()).toBe(false);
  });

  it('says without a name of the academy that there are no certificates yet, and still saves the design', async () => {
    wrapper = render({ academyName: null });
    expect(part('certificate-no-name').text()).toContain(words.noName);
    expect(part('certificate-no-name').get('a').attributes('href')).toBe('/dojo/settings');
    await choose('certificate-frame', 'plain');
    await save();
    expect(sent).toHaveLength(1);
  });
});
