import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHexColor } from '../../../../shared/kernel/color-contrast.js';
import { renderPublicPage } from '../../../../shared/infrastructure/http/public-page.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../../shared/kernel/public-page-appearance.js';
import type { CertificatePageView, PublicCertificate } from '../../../application/get-certificate-page.js';
import { qrCodeOf } from '../../qr-code.js';
import { renderCertificatePage } from '../certificate-page.js';

const LOGO = 'https://academia.example/v1/widget/logos/p/sun';
const certificate: PublicCertificate = {
  kind: 'ARTICLE', title: 'Entrar a la obra', academyName: 'Academia Libro de Obra', examNumber: 2, earnedOn: '2027-01-03', name: 'Ana Pérez', annulledAt: null, url: 'https://academia.example/v1/public/certificates/abc',
};
const look = (over: Partial<PublicPageAppearance> = {}): PublicPageAppearance => ({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, timeZone: 'America/Santiago', ...over });
const page = (over: Partial<PublicCertificate> | null = {}, view: Partial<CertificatePageView> = {}): string =>
  renderCertificatePage({ locale: 'es', appearance: look(), certificate: over === null ? null : { ...certificate, ...over }, ...view });
/** What a person reads of it, in order. */
const read = (html: string): string => (/<body[\s\S]*<\/body>/.exec(html)?.[0] ?? '').replaceAll('<wbr>', '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const headOf = (html: string): string => (/<head>[\s\S]*<\/head>/.exec(html)?.[0] ?? '').replace(/<style>[\s\S]*<\/style>/, '');

/** ADR-0170 §7: the page shows the same as the certificate, and lets anybody check that it is true. */
describe('the page of a certificate', () => {
  const VALID = 'Es auténtico y sigue vigente Lo emitió Academia Libro de Obra. Academia Libro de Obra Certificado Se certifica que Ana Pérez aprobó Entrar a la obra Versión 2 del examen Fecha 3 de enero de 2027 Emisor Academia Libro de Obra Comprueba que es auténtico en academia.example';
  const ANNULLED = { name: null, annulledAt: new Date('2027-01-06T01:30:00.000Z') };
  const bodyOf = (html: string): string => /<body[\s\S]*<\/body>/.exec(html)?.[0] ?? '';
  const styleOf = (html: string): string => /<style>([\s\S]*)<\/style>/.exec(html)?.[1] ?? '';
  const sheetColors = (html: string): Record<string, string> => Object.fromEntries([...(/\.sheet \{ (--[^}]*)\}/.exec(styleOf(html))?.[1] ?? '').matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name = '', color = '']) => [name, color]));
  const ratioOnWhite = (color: string | undefined): number => contrastRatio(parseHexColor(color ?? '').unwrap(), parseHexColor('#ffffff').unwrap());

  it('says first that it is authentic and who issued it, and then shows the sheet with all it says', () => {
    expect(read(page())).toBe(VALID);
    expect(page()).toContain('<h1>Es auténtico y sigue vigente</h1>');
    expect(page()).toContain('<h2 class="heading">Certificado</h2>');
    expect(read(page({}, { locale: 'en' }))).toBe('It is authentic and still valid Issued by Academia Libro de Obra. Academia Libro de Obra Certificate This certifies that Ana Pérez passed Entrar a la obra Version 2 of the exam Date January 3, 2027 Issued by Academia Libro de Obra Check that it is authentic at academia.example');
  });

  it('says of a path without an exam that they completed it, and of no version', () => {
    expect(read(page({ kind: 'PATH', title: 'Primeros pasos', examNumber: null }))).toContain('Ana Pérez completó Primeros pasos Fecha');
    expect(read(page({ examNumber: null }, { locale: 'en' }))).toContain('Ana Pérez completed Entrar a la obra Date');
  });

  it('says that it was annulled, since the day it was where the product is, with no name, medal or code, and not that somebody passed', () => {
    const html = page(ANNULLED);
    expect(read(html)).toBe('Este certificado fue anulado Desde el 5 de enero de 2027 ya no es válido. Academia Libro de Obra Certificado Entrar a la obra Versión 2 del examen Fecha 3 de enero de 2027 Anulado Emisor Academia Libro de Obra');
    expect(html).not.toMatch(/Ana|auténtico|aprobó|class="medal"|class="qr"/);
    expect(bodyOf(html)).toContain('<div class="sheet annulled">');
    expect(styleOf(html)).toContain('filter: grayscale(1)');
    expect(read(page(ANNULLED, { locale: 'en' }))).toContain('This certificate was annulled It has not been valid since January 5, 2027. Academia Libro de Obra Certificate Entrar a la obra Version 2 of the exam Date January 3, 2027 Annulled');
  });

  it('shows in the band the logo, that of the light theme or the other when it is the only one, named after the academy; without a logo, the name', () => {
    const band = (logo: PublicPageAppearance['logo'], theme: PublicPageAppearance['theme'] = 'auto') => /<div class="band">([\s\S]*?)<\/div>/.exec(page({}, { appearance: look({ logo, theme }) }))?.[1];
    expect(band({ light: LOGO, dark: 'https://academia.example/moon' }, 'dark')).toBe(`<img src="${LOGO}" alt="Academia Libro de Obra">`);
    expect(band({ light: null, dark: LOGO })).toBe(`<img src="${LOGO}" alt="Academia Libro de Obra">`);
    expect(band({ light: null, dark: null })).toBe('<span>Academia Libro de Obra</span>');
    expect(styleOf(page())).toContain('max-height: 64px; max-width: min(320px, 100%)');
  });

  it('draws its frame and medal as markup and SVG, with no script, font or picture but the logo', () => {
    const html = page({}, { appearance: look({ logo: { light: LOGO, dark: null } }) });
    expect(bodyOf(html)).toContain('<div class="frame" aria-hidden="true">');
    expect(bodyOf(html)).toMatch(/<svg class="medal"[^>]*aria-hidden="true"/);
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).not.toMatch(/<script|@font-face|@import|url\(|<picture|<image/);
    expect(styleOf(html)).toContain("Georgia, 'Times New Roman', serif");
  });

  it('is white paper also when the page is dark, with every ink on it readable', () => {
    const colors = DEFAULT_PUBLIC_PAGE_APPEARANCE.colors;
    const pale = parseHexColor('#fde047').unwrap();
    const appearance = look({ theme: 'dark', colors: { dark: colors.dark, light: { ...colors.light, headerBackground: pale, headerInk: parseHexColor('#111827').unwrap(), ink: parseHexColor('#d1d5db').unwrap() } } });
    const sheet = sheetColors(page({}, { appearance }));
    expect(sheet['sheet-header']).toBe(pale);
    for (const ink of ['sheet-ink', 'sheet-soft', 'sheet-brand', 'sheet-problem']) expect([ink, ratioOnWhite(sheet[ink]) >= 4.5]).toEqual([ink, true]);
    expect(styleOf(page())).toMatch(/\.sheet \{[^}]*color-scheme: light;[^}]*background: #ffffff/);
  });

  it('carries the code of its own address, which with its words is one link to it', () => {
    const html = page();
    const links = [...bodyOf(html).matchAll(/<a [\s\S]*?<\/a>/g)].map(([link]) => link);
    expect(links).toHaveLength(1);
    const [link = ''] = links;
    const { size, path } = qrCodeOf(certificate.url);
    expect(link).toContain(`<a class="qr" href="${certificate.url}">`);
    const drawn = String((size + 8) * 2); // two whole pixels a module: fewer, or a part of one, and a phone does not read it off an ordinary screen
    expect(link).toContain(`<svg width="${drawn}" height="${drawn}" viewBox="-4 -4 ${String(size + 8)} ${String(size + 8)}" shape-rendering="crispEdges" aria-hidden="true"`);
    expect(link).toContain(`<rect x="-4" y="-4" width="${String(size + 8)}" height="${String(size + 8)}" fill="#ffffff"/>`);
    expect(link).toContain(`<path d="${path}" fill="#111827"/>`);
    expect(read(`<body>${link}</body>`)).toBe('Comprueba que es auténtico en academia.example');
  });

  it('breaks a long address of the academy at its dots', () => {
    expect(page({ url: 'https://academia.obra.example/v1/public/certificates/abc' })).toContain('en academia.<wbr>obra.<wbr>example');
  });

  it('says there is none, in two steps and nobody\'s name nor why, for a link that does not answer, with no brand', () => {
    const html = page(null, { appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE });
    expect(read(html)).toBe('Este certificado no está disponible Revisa que el enlace esté completo. Si está bien, pregúntale a quien te lo compartió: puede que ya no sea público.');
    expect(html).toMatch(/<ol class="steps">\s*<li>[^<]+<\/li>\s*<li>[^<]+<\/li>\s*<\/ol>/);
    expect(bodyOf(html)).not.toMatch(/sheet|<header|<img|<a /);
    expect(read(page(null, { locale: 'en', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE }))).toBe('This certificate is not available Check that the link is complete. If it is, ask whoever shared it with you: it may no longer be public.');
    expect(headOf(html)).not.toContain('og:');
  });

  it('prints only the sheet, landscape, with its colours, on one page', () => {
    const print = /@media print \{([\s\S]*)/.exec(styleOf(page()))?.[1] ?? '';
    expect(print).toContain('@page { size: A4 landscape;');
    expect(print).toContain('.verdict { display: none; }');
    expect(print).toContain('print-color-adjust: exact');
    expect(print).toContain('box-shadow: none');
    expect(print).toContain('break-inside: avoid');
    expect(styleOf(page())).toContain('@media screen and (max-width: 34rem)'); // the narrow layout is never that of the paper
  });

  it('has the look of the product, under the name of its academy, and no footer that speaks of an e-mail', () => {
    const html = page({}, { appearance: look({ background: 'brand' }) });
    expect(html).toContain('<body class="on-brand">');
    expect(bodyOf(html)).not.toMatch(/<header|<footer/);
  });

  it('keeps its styles to itself', () => {
    const other = renderPublicPage({ locale: 'es', title: 't', productName: 'p', appearance: look() }, '<p>x</p>');
    expect(other).not.toMatch(/\.sheet|\.certificate|\.verdict/);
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
