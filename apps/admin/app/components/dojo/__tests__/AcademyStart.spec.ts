// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { KnowledgeSettings } from '@tasuke/sdk';
import AcademyStart from '../AcademyStart.vue';

const NOTHING: KnowledgeSettings = { suggestsArticles: false, academyName: null, academyUrl: null, portal: null, sharesCertificates: false, showsCompanyProgress: false, certificate: { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' }, signature: null }, certificateBrand: { logo: null, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' }, certificateAddress: { url: 'https://desk.example.com', forCustomers: false } };
const READY: KnowledgeSettings = { ...NOTHING, suggestsArticles: true, academyUrl: 'https://app.obralia.example/ayuda', certificateAddress: { url: 'https://academia.example.com', forCustomers: true } };
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const render = (props: { published?: number; settings?: KnowledgeSettings; selfHosted?: boolean }) =>
  mount(AcademyStart, { props: { settings: NOTHING, selfHosted: true, published: 0, ...props }, global: { stubs: { NuxtLink } } });
const steps = (wrapper: ReturnType<typeof render>) =>
  wrapper.findAll('ol > li').map((item) => [item.get('[data-part="step-title"]').text(), item.get('[data-part="step-state"]').text(), item.get('[data-part="step-detail"]').text()]);

// ADR-0170 §8: what is missing for the academy to work, in the order it is done.
describe('the steps to open the academy', () => {
  it('lists the four, each with its state in words and what there is', () => {
    const wrapper = render({});
    expect(wrapper.get('h2').text()).toBe('Puesta en marcha');
    expect(wrapper.text()).toContain('0 de 4 pasos listos');
    expect(steps(wrapper)).toEqual([
      ['Publica artículos', 'Pendiente', 'Ninguno publicado todavía'],
      ['Enciende las sugerencias', 'Pendiente', 'El widget todavía no las ofrece'],
      ['Abre la academia', 'Pendiente', 'Falta su dirección'],
      ['Da una dirección a los certificados', 'Pendiente', 'La configura quien opera Tasuke Desk'],
    ]);
  });

  it('says what is done, with the address of the academy without its scheme', () => {
    const wrapper = render({ published: 8, settings: { ...READY, certificateAddress: NOTHING.certificateAddress } });
    expect(wrapper.text()).toContain('3 de 4 pasos listos');
    expect(steps(wrapper).map(([, state, detail]) => [state, detail])).toEqual([
      ['Listo', '8 publicados'],
      ['Listo', 'El widget ya las ofrece'],
      ['Listo', 'app.obralia.example/ayuda'],
      ['Pendiente', 'La configura quien opera Tasuke Desk'],
    ]);
  });

  it('is open with a portal too, where no other address is saved (ADR-0176 §1)', () => {
    const portal = { url: 'https://academia.example.com', ofGroup: false };
    expect(steps(render({ settings: { ...NOTHING, portal } }))[2]).toEqual(['Abre la academia', 'Listo', 'academia.example.com']);
    expect(steps(render({ settings: { ...READY, portal } }))[2]?.[2]).toBe('app.obralia.example/ayuda');
  });

  it('presses only what is pending and can be done here: the articles, the suggestions and the academy', async () => {
    const wrapper = render({});
    expect(wrapper.get('[data-part="start-step-publish"]').attributes('href')).toBe('/dojo');
    expect(wrapper.findAll('button')).toHaveLength(2);
    await wrapper.get('button[data-part="start-step-suggestions"]').trigger('click');
    await wrapper.get('button[data-part="start-step-academy"]').trigger('click');
    expect(wrapper.emitted('open')).toEqual([['suggestions'], ['academy']]);
    const done = render({ published: 1, settings: { ...READY, certificateAddress: NOTHING.certificateAddress } });
    expect(done.findAll('a, button')).toHaveLength(0);
  });

  it('has three steps where nobody there can give the certificates an address', () => {
    const wrapper = render({ selfHosted: false });
    expect(wrapper.text()).toContain('0 de 3 pasos listos');
    expect(wrapper.findAll('ol > li')).toHaveLength(3);
  });

  it('is gone once every step is done, and while the articles are not known', () => {
    expect(render({ published: 1, settings: READY }).find('section').exists()).toBe(false);
    expect(render({ published: 1, settings: { ...READY, certificateAddress: NOTHING.certificateAddress }, selfHosted: false }).find('section').exists()).toBe(false);
    expect(render({ published: undefined }).find('section').exists()).toBe(false);
  });
});
