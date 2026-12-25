import { describe, expect, it } from 'vitest';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../../shared/kernel/public-page-appearance.js';
import type { CertificatePageView, PublicCertificate } from '../../../application/get-certificate-page.js';
import { renderCertificatePage } from '../certificate-page.js';

const LOGO = 'https://academia.example/v1/widget/logos/p/sun';
const certificate: PublicCertificate = {
  kind: 'ARTICLE', title: 'Entrar a la obra', academyName: 'Academia Libro de Obra', examNumber: 2, earnedOn: '2027-01-03', name: 'Ana Pérez', annulledAt: null, url: 'https://academia.example/v1/public/certificates/abc',
};
const look = (over: Partial<PublicPageAppearance> = {}): PublicPageAppearance => ({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, timeZone: 'America/Santiago', ...over });
const page = (over: Partial<PublicCertificate> | null = {}, view: Partial<CertificatePageView> = {}): string =>
  renderCertificatePage({ locale: 'es', appearance: look(), certificate: over === null ? null : { ...certificate, ...over }, ...view });
/** What a person reads of it, in order. */
const read = (html: string): string => (/<body[\s\S]*<\/body>/.exec(html)?.[0] ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const headOf = (html: string): string => (/<head>[\s\S]*<\/head>/.exec(html)?.[0] ?? '').replace(/<style>[\s\S]*<\/style>/, '');

/** ADR-0170 §7: the page shows the same as the certificate, and lets anybody check that it is true. */
describe('the page of a certificate', () => {
  it('says whose it is, what they did, when and in which academy, and that it is authentic', () => {
    expect(read(page())).toBe('Academia Libro de Obra Certificado Ana Pérez Aprobó Entrar a la obra 3 de enero de 2027 · Versión 2 del examen Es auténtico y sigue vigente. Lo emitió Academia Libro de Obra.');
    expect(read(page({}, { locale: 'en' }))).toBe('Academia Libro de Obra Certificate Ana Pérez Passed Entrar a la obra January 3, 2027 · Version 2 of the exam It is authentic and still valid. Issued by Academia Libro de Obra.');
  });

  it('says of a path without an exam that they completed it', () => {
    expect(read(page({ kind: 'PATH', title: 'Primeros pasos', examNumber: null }))).toContain('Ana Pérez Completó Primeros pasos 3 de enero de 2027 Es auténtico');
    expect(read(page({ examNumber: null }, { locale: 'en' }))).toContain('Ana Pérez Completed Entrar a la obra January 3, 2027 It is');
  });

  it('says that it was annulled, the day it was where the product is, and no longer whose it was', () => {
    const html = page({ name: null, annulledAt: new Date('2027-01-06T01:30:00.000Z') });
    expect(read(html)).toBe('Academia Libro de Obra Certificado anulado Entrar a la obra 3 de enero de 2027 · Versión 2 del examen Se anuló el 5 de enero de 2027 y ya no es válido.');
    expect(html).not.toMatch(/Ana|auténtico/);
    expect(read(page({ name: null, annulledAt: new Date('2027-01-06T01:30:00.000Z') }, { locale: 'en' }))).toContain('Annulled certificate Entrar a la obra January 3, 2027 · Version 2 of the exam It was annulled on January 5, 2027 and is no longer valid.');
  });

  it('says there is none, and nobody\'s name nor why, for a link that does not answer', () => {
    expect(read(page(null, { appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE }))).toBe('Este certificado no está disponible Revisa que el enlace esté completo. También puede que ya no sea público: pregúntale a quien te lo compartió.');
    expect(read(page(null, { locale: 'en', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE }))).toContain('This certificate is not available Check that the link is complete.');
    expect(headOf(page(null))).not.toContain('og:');
  });

  it('has the look of the product, under the name of its academy, and no footer that speaks of an e-mail', () => {
    const html = page({}, { appearance: look({ background: 'brand', logo: { light: LOGO, dark: null } }) });
    expect(html).toContain('<body class="on-brand">');
    expect(html).toContain(`<header><img src="${LOGO}" alt=""><span>Academia Libro de Obra</span></header>`);
    expect(html).not.toContain('<footer');
  });

  describe('gives LinkedIn, which keeps its own copy, what it shows of the link', () => {
    const preview = (html: string): Record<string, string> =>
      Object.fromEntries([...headOf(html).matchAll(/<meta property="og:(\w+)" content="([^"]*)">/g)].map(([, name = '', content = '']): [string, string] => [name, content]));

    it('that is what was achieved, where and when, and never whose it is', () => {
      const html = page({}, { appearance: look({ logo: { light: null, dark: LOGO } }) });
      expect(preview(html)).toEqual({ type: 'website', title: 'Certificado: Entrar a la obra', description: 'Academia Libro de Obra · 3 de enero de 2027 · Versión 2 del examen', url: certificate.url, site_name: 'Academia Libro de Obra', image: LOGO });
      expect(headOf(html)).not.toContain('Ana');
      expect(headOf(html)).toContain('<title>Certificado: Entrar a la obra</title>');
    });

    it('and that it was annulled', () => {
      expect(preview(page({ name: null, annulledAt: new Date('2027-01-06T01:30:00.000Z') }))).toMatchObject({ title: 'Certificado anulado: Entrar a la obra', description: 'Se anuló el 5 de enero de 2027 y ya no es válido.' });
    });
  });

  it('escapes all that somebody wrote', () => {
    const attack = '"><script>alert(1)</script>';
    for (const html of [page({ name: attack, title: attack, academyName: attack, url: `https://academia.example/${attack}` }), page({ name: null, title: attack, academyName: attack, annulledAt: new Date() })]) expect(html).not.toContain('<script');
  });
});
