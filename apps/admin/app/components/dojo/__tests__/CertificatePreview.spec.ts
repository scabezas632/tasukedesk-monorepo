// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CertificateBrand, CertificateSettings } from '@tasuke/sdk';
import CertificatePreview from '../CertificatePreview.vue';

const DESIGN: CertificateSettings = { header: 'band', frame: 'classic', medal: true, title: { es: 'Diploma', en: 'Diploma of honour' }, signature: null };
const BRAND: CertificateBrand = { logo: 'https://desk.example.com/logo.png', header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' };

beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-25T15:00:00Z') }));
afterEach(() => vi.useRealTimers());

const render = (props: Partial<InstanceType<typeof CertificatePreview>['$props']> = {}, design: Partial<CertificateSettings> = {}) =>
  mount(CertificatePreview, { props: { design: { ...DESIGN, ...design }, brand: BRAND, academyName: 'Academia Obra Pro', address: 'https://academia.example.com', language: 'es', annulled: false, device: 'desktop', ...props } });
const part = (wrapper: ReturnType<typeof render>, name: string) => wrapper.find(`[data-part="${name}"]`);

// ADR-0170 §7: the drawing of the sheet the API serves, with the choices not yet saved.
describe('the preview of a certificate', () => {
  it('writes the sample sheet in Spanish with today, the brand and the issuing academy, as a picture with a sentence that says what it shows', () => {
    const wrapper = render();
    const sheet = part(wrapper, 'sheet');
    for (const text of ['Diploma', 'Se certifica que', 'Beto Díaz', 'aprobó', 'Primeros pasos', 'Versión 1 del examen', '25 de diciembre de 2026', 'Fecha', 'Academia Obra Pro', 'Emisor', 'Comprueba que es auténtico', 'academia.example.com']) expect(sheet.text()).toContain(text);
    expect(sheet.get('img').attributes('src')).toBe(BRAND.logo);
    expect([sheet.attributes('lang'), sheet.attributes('aria-hidden'), sheet.attributes('inert')]).toEqual(['es', 'true', '']);
    expect(sheet.attributes('style')).toContain('--sheet-header: #1e3a8a');
    expect(part(wrapper, 'sheet-summary').text()).toContain('«Diploma»');
  });

  it('speaks the language of the open tab', () => {
    const sheet = part(render({ language: 'en' }), 'sheet');
    for (const text of ['Diploma of honour', 'This certifies that', 'passed', 'First steps', 'December 25, 2026', 'Issued by']) expect(sheet.text()).toContain(text);
    expect(sheet.attributes('lang')).toBe('en');
  });

  it('has each header: the band and the centred one with the logo, and the name alone without it', () => {
    expect(part(render({}, { header: 'band' }), 'sheet-band').find('img').exists()).toBe(true);
    expect(part(render({}, { header: 'logo' }), 'sheet-crest').find('img').exists()).toBe(true);
    const named = part(render({}, { header: 'name' }), 'sheet-crest');
    expect([named.find('img').exists(), named.text()]).toEqual([false, 'Academia Obra Pro']);
  });

  it('shows the name of the academy where the logo goes when there is none', () => {
    for (const header of ['band', 'logo'] as const) {
      const wrapper = render({ brand: { ...BRAND, logo: null } }, { header });
      expect(wrapper.find('img').exists()).toBe(false);
      expect(part(wrapper, header === 'band' ? 'sheet-band' : 'sheet-crest').text()).toBe('Academia Obra Pro');
    }
  });

  it('names a neutral academy while the product has none', () => {
    expect(part(render({ academyName: null, language: 'en' }), 'sheet').text()).toContain('Academy');
  });

  it('draws the classic double line with its corners, one plain line, or only a strip at the top, which the band already is', () => {
    const lines = (design: Partial<CertificateSettings>) => render({}, design).findAll('[data-part="sheet-line"]').map((line) => line.attributes('data-line'));
    expect(lines({ frame: 'classic' })).toEqual(['thin', 'thick']);
    expect(render({}, { frame: 'classic' }).findAll('[data-part="sheet-corner"]')).toHaveLength(8);
    expect(lines({ frame: 'plain' })).toEqual(['plain']);
    expect(lines({ frame: 'none', header: 'logo' })).toEqual(['strip']);
    expect(lines({ frame: 'none', header: 'band' })).toEqual([]);
  });

  it('has the medal or three columns without it', () => {
    expect(part(render(), 'sheet-medal').exists()).toBe(true);
    const bare = render({}, { medal: false });
    expect([part(bare, 'sheet-medal').exists(), part(bare, 'sheet-foot').classes()]).toEqual([false, expect.arrayContaining(['foot--bare'])]);
  });

  it('gives the signature the place of the issuer, with the role and the academy under the name', () => {
    const issuer = part(render({}, { signature: { name: 'Elena Prado', role: 'Dirección de capacitación' } }), 'sheet-issuer');
    expect(issuer.get('dd').text()).toBe('Elena Prado');
    expect(issuer.findAll('dt span').map((line) => line.text())).toEqual(['Dirección de capacitación', 'Academia Obra Pro']);
    expect(part(render({}, { signature: { name: 'Elena Prado', role: '' } }), 'sheet-issuer').findAll('dt span')).toHaveLength(1);
  });

  it('once annulled is grey, stamped, and has no name, medal, code nor signature', () => {
    const wrapper = render({ annulled: true }, { signature: { name: 'Elena Prado', role: '' } });
    const sheet = part(wrapper, 'sheet');
    expect(sheet.text()).toContain('Anulado');
    for (const gone of ['Beto Díaz', 'Se certifica que', 'Elena Prado']) expect(sheet.text()).not.toContain(gone);
    for (const name of ['sheet-medal', 'sheet-code']) expect(part(wrapper, name).exists()).toBe(false);
    expect(part(wrapper, 'sheet-issuer').text()).toContain('Emisor');
    expect(sheet.attributes('style')).toContain('--sheet-header: #6b7280');
  });

  it('is the wide sheet or the narrow one of a phone', () => {
    expect(part(render({ device: 'desktop' }), 'sheet').attributes('data-device')).toBe('desktop');
    expect(part(render({ device: 'phone' }), 'sheet').attributes('data-device')).toBe('phone');
  });
});
