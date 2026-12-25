import { render } from 'lit';
import { describe, expect, it } from 'vitest';
import { renderCertificateSheet, type CertificateSheet } from '../certificate-sheet.js';

const sheet = (overrides: Partial<CertificateSheet> = {}): Element => {
  const at = document.createElement('div');
  render(renderCertificateSheet({ logo: undefined, brand: 'Academia', kind: 'Certificado', name: 'Tu nombre', title: 'Primeros pasos', date: 'La fecha en que apruebes', ...overrides }), at);
  return at.querySelector('[part="certificate-sheet"]') as Element;
};
const words = (element: Element): string => (element.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the small certificate', () => {
  it('is a picture: hidden from a screen reader, which is told of it in words beside it', () => {
    expect(sheet().getAttribute('aria-hidden')).toBe('true');
  });

  it('says what a certificate says, and draws its medal without a picture to download', () => {
    const drawn = sheet();
    expect(words(drawn)).toBe('Academia Certificado Tu nombre Primeros pasos La fecha en que apruebes');
    expect([drawn.querySelector('svg path') === null, drawn.querySelector('img')]).toEqual([false, null]);
  });

  it('leaves out a name that is not known', () => {
    expect(words(sheet({ name: undefined, date: '3 ene 2027' }))).toBe('Academia Certificado Primeros pasos 3 ene 2027');
  });

  it('puts the logo of the brand in its band, one per theme when they differ', () => {
    const one = sheet({ logo: { light: 'a.png', dark: 'a.png' }, brand: 'iBuilder' });
    expect([...one.querySelectorAll('img')].map((image) => image.getAttribute('src'))).toEqual(['a.png']);
    const two = sheet({ logo: { light: 'a.png', dark: 'b.png' }, brand: undefined });
    expect([...two.querySelectorAll('img')].map((image) => `${image.className} ${image.getAttribute('src')}`)).toEqual(['logo-light a.png', 'logo-dark b.png']);
  });
});
