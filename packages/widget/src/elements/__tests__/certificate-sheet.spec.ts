import type { CustomerCertificate } from '@tasuke/sdk';
import { render } from 'lit';
import { describe, expect, it } from 'vitest';
import { translateAcademy } from '../../i18n/academy-messages.js';
import type { Locale } from '../../i18n/messages.js';
import type { AcademyHost } from '../academy-courses.js';
import { renderBigSheet, renderSmallSheet, type SmallSheet } from '../certificate-sheet.js';

const hostIn = (language: Locale): AcademyHost => ({ language, t: (key, values) => translateAcademy(language, key, values) }) as AcademyHost;
const LOGO = 'https://desk.example.test/v1/widget/logos/a/1';
const design = { header: 'band', frame: 'classic', medal: true, title: { es: 'Constancia', en: 'Record' } } as const;
const brand = { logo: null as string | null, header: '#fde047', headerInk: '#111827', accent: '#7a6500', ink: '#111827', soft: '#585d68' };
const certificate = (overrides: Partial<CustomerCertificate> = {}): CustomerCertificate => ({
  id: 'a',
  kind: 'COURSE',
  title: 'Primeros pasos',
  academyName: 'Academia Obralia',
  examNumber: null,
  earnedOn: '2026-12-25',
  annulledAt: null,
  name: 'Ana Pérez',
  currentName: 'Ana Pérez',
  issuedAt: '2026-12-25T12:00:00.000Z',
  publicLink: null,
  qr: null,
  design,
  brand,
  signature: null,
  ...overrides,
});

const drawn = (content: unknown): HTMLElement => {
  const at = document.createElement('div');
  render(content, at);
  return at;
};
const words = (element: Element | null): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
const big = (overrides: Partial<CustomerCertificate> = {}, language: Locale = 'es'): HTMLElement => drawn(renderBigSheet(hostIn(language), certificate(overrides))).querySelector('[part="certificate"]') as HTMLElement;
/** What it says, in the order it is heard. */
const said = (sheet: Element): string[] =>
  [...sheet.querySelectorAll('.sheet-academy, img, p, dt, dd, a')].filter((element) => !(element as HTMLElement).hidden && element.closest('[hidden]') === null).map((element) => element.getAttribute('alt') ?? words(element));

describe('the big certificate', () => {
  it('says all of it, in this order, with the title its product chose and the day written whole', () => {
    expect(said(big())).toEqual(['Academia Obralia', 'Constancia', 'Se certifica que', 'Ana Pérez', 'completó', 'Primeros pasos', 'Fecha', '25 de diciembre de 2026', 'Emisor', 'Academia Obralia']);
    expect(said(big({ examNumber: 3 }, 'en')).slice(1, 8)).toEqual(['Record', 'This certifies that', 'Ana Pérez', 'passed', 'Primeros pasos', 'Version 3 of the exam', 'Date']);
    expect(said(big({}, 'en'))).toContain('December 25, 2026');
  });

  it('has the logo in place of the name of the academy, and the name when it does not load', () => {
    const sheet = big({ brand: { ...brand, logo: LOGO } });
    expect(said(sheet).slice(0, 2)).toEqual(['Academia Obralia', 'Constancia']);
    const image = sheet.querySelector('img') as HTMLImageElement;
    expect([image.getAttribute('src'), image.alt]).toEqual([LOGO, 'Academia Obralia']);
    image.dispatchEvent(new Event('error'));
    expect([sheet.querySelector<HTMLElement>('[part="certificate-logo"]')?.hidden, sheet.querySelector<HTMLElement>('.sheet-academy')?.hidden]).toEqual([true, false]);
    image.dispatchEvent(new Event('load'));
    expect(sheet.querySelector<HTMLElement>('.sheet-academy')?.hidden).toBe(true);
  });

  it('never shows the logo with «Solo el nombre»', () => {
    const sheet = big({ brand: { ...brand, logo: LOGO }, design: { ...design, header: 'name' } });
    expect([sheet.querySelector('img'), words(sheet.querySelector('.sheet-academy'))]).toEqual([null, 'Academia Obralia']);
  });

  it.each([
    ['band', 'classic', 'sheet-band', 8],
    ['band', 'plain', 'sheet-band lined', 0],
    ['band', 'none', 'sheet-band edged', 0],
    ['logo', 'classic', 'sheet-crest', 8],
    ['logo', 'none', 'sheet-crest', 0],
    ['name', 'plain', 'sheet-crest', 0],
  ] as const)('draws the header «%s» with the frame «%s»', (header, frame, classes, corners) => {
    const sheet = big({ design: { ...design, header, frame } });
    expect(sheet.querySelector('[part="certificate-brand"]')?.className).toBe(classes);
    expect(sheet.querySelectorAll('.corner')).toHaveLength(corners);
    expect(sheet.querySelector('.sheet-frame.strip') !== null).toBe(frame === 'none' && header !== 'band');
  });

  it('takes the colours of the brand through the CSSOM', () => {
    const sheet = big();
    expect(['header', 'header-ink', 'brand', 'ink', 'soft'].map((name) => sheet.style.getPropertyValue(`--_sheet-${name}`))).toEqual(['#fde047', '#111827', '#7a6500', '#111827', '#585d68']);
  });

  it('has the medal its product chose, and who signs in the place of the issuer', () => {
    expect(big().querySelector('.sheet-medal')).not.toBeNull();
    expect(big({ design: { ...design, medal: false } }).querySelector('.sheet-medal')).toBeNull();
    const signed = big({ signature: { name: 'Elena Prado', role: 'Capacitación' } });
    expect(said(signed).slice(-2)).toEqual(['CapacitaciónAcademia Obralia', 'Elena Prado']);
    expect(said(big({ signature: { name: 'Elena Prado', role: '' } })).slice(-2)).toEqual(['Academia Obralia', 'Elena Prado']);
  });

  it('has the code and its words as one link to the public page, only while it is public', () => {
    const url = 'https://academia.example.com/v1/public/certificates/abc';
    const open = { publicLink: { shared: true, url }, qr: { size: 21, path: 'M0 0h7v1h-7z' } };
    const link = big(open).querySelector('a') as HTMLAnchorElement;
    expect([words(link), link.getAttribute('href'), link.target, link.rel]).toEqual(['Comprueba que es auténtico en academia.example.com', url, '_blank', 'noopener noreferrer']);
    expect(link.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(big({ ...open, publicLink: { shared: false, url: null } }).querySelector('a')).toBeNull();
    expect(big({ ...open, annulledAt: '2027-01-05T12:00:00.000Z' }).querySelector('a')).toBeNull();
  });

  it('once annulled says that it is, without name, medal nor signature', () => {
    const sheet = big({ annulledAt: '2027-01-05T12:00:00.000Z', signature: { name: 'Elena Prado', role: '' } });
    expect(said(sheet)).toEqual(['Academia Obralia', 'Constancia', 'Primeros pasos', 'Fecha', '25 de diciembre de 2026', 'Anulado', 'Emisor', 'Academia Obralia']);
    expect([sheet.querySelector('.sheet-medal'), sheet.classList.contains('annulled'), sheet.style.getPropertyValue('--_sheet-brand')]).toEqual([null, true, '']);
  });
});

const small = (overrides: Partial<SmallSheet> = {}): HTMLElement =>
  drawn(renderSmallSheet(hostIn('es'), { design, brand, academyName: 'Academia', name: 'Tu nombre', title: 'Primeros pasos', date: 'La fecha en que apruebes', ...overrides })).querySelector('[part="certificate-sheet"]') as HTMLElement;

describe('the small certificate', () => {
  it('is a picture: hidden from a screen reader, which is told of it in words beside it', () => {
    expect(small().getAttribute('aria-hidden')).toBe('true');
  });

  it('says what a certificate says, and draws its medal without a picture to download', () => {
    const sheet = small();
    expect(words(sheet)).toBe('Academia Constancia Tu nombre Primeros pasos La fecha en que apruebes');
    expect([sheet.querySelector('svg path') === null, sheet.querySelector('img')]).toEqual([false, null]);
  });

  it('leaves out a name that is not known', () => {
    expect(words(small({ name: undefined, date: '3 ene 2027' }))).toBe('Academia Constancia Primeros pasos 3 ene 2027');
  });

  it('once annulled has the stamp, and neither name nor medal', () => {
    const sheet = small({ annulled: true });
    expect(words(sheet)).toBe('Academia Constancia Primeros pasos La fecha en que apruebes Anulado');
    expect(sheet.querySelector('.sheet-medal')).toBeNull();
  });

  it('has the logo of the brand, which says nothing to whoever does not see it', () => {
    const image = small({ brand: { ...brand, logo: LOGO } }).querySelector('img');
    expect([image?.getAttribute('src'), image?.getAttribute('alt')]).toEqual([LOGO, '']);
  });
});
