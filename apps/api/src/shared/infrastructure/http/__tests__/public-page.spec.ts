import { describe, expect, it } from 'vitest';
import { contrastRatio, parseHexColor } from '../../../kernel/color-contrast.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../kernel/public-page-appearance.js';
import { publicPageDay, publicPageMoment } from '../public-page-moment.js';
import { renderConfirmation, renderPublicPage } from '../public-page.js';

const LOGO = { light: 'https://desk.example.com/light', dark: 'https://desk.example.com/dark' };
const render = (look: Partial<PublicPageAppearance> = {}, frame: { readonly productName?: string; readonly locale?: 'es' | 'en' } = {}): string =>
  renderPublicPage({ locale: 'es', title: 'Título', productName: 'iBuilder', ...frame, appearance: { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, ...look } }, '<h1>Hola</h1>');
const bodyOf = (html: string): string => /<body[\s\S]*<\/body>/.exec(html)?.[0] ?? '';

/** ADR-0163 §5, §6: the frame every public page shares. */
describe('the frame of the public pages', () => {
  describe('its header', () => {
    it('is a band with the logo beside the name', () => {
      expect(render({ logo: LOGO })).toContain(`<header><img src="${LOGO.light}" alt=""><span>iBuilder</span></header>`);
    });

    it('is the logo alone, which says the name of the product to a screen reader', () => {
      expect(render({ header: 'logo', logo: LOGO })).toContain(`<header class="plain centred"><img src="${LOGO.light}" alt="iBuilder"></header>`);
      expect(render({ header: 'logo', logo: LOGO, theme: 'auto' })).toContain(`srcset="${LOGO.dark}"><img src="${LOGO.light}" alt="iBuilder"></picture></header>`);
    });

    it('is the name alone, also when the logo was chosen and there is none', () => {
      const name = '<header class="plain"><span>iBuilder</span></header>';
      expect(render({ header: 'name', logo: LOGO })).toContain(name);
      expect(render({ header: 'logo' })).toContain(name);
    });

    it('is left out when there is no product to name, and so is the footer', () => {
      const html = render({ header: 'logo', logo: LOGO }, { productName: '' });
      expect(html).not.toContain('<header');
      expect(html).not.toContain('<footer');
    });

    it('escapes the name also as the text of the logo', () => {
      expect(render({ header: 'logo', logo: LOGO }, { productName: '"><script>' })).not.toContain('<script>');
    });
  });

  it.each(['tint', 'surface', 'brand'] as const)('has the background %s', (background) => {
    const html = render({ background });
    expect(html).toContain(`<body class="on-${background}">`);
    expect(html).toMatch(new RegExp(`\\.on-${background} \\{ background: var\\(--${background === 'brand' ? 'accent' : background}\\)`));
  });

  it('ends with the footer of the language of the page, escaped', () => {
    const texts = { es: { ...DEFAULT_PUBLIC_PAGE_APPEARANCE.texts.es, footer: 'Escribe a <b>soporte</b>' }, en: DEFAULT_PUBLIC_PAGE_APPEARANCE.texts.en };
    expect(render({ texts })).toContain('<footer>Escribe a &lt;b&gt;soporte&lt;/b&gt;</footer>');
    expect(render({ texts }, { locale: 'en' })).toContain('<footer>If you have any questions, reply to the e-mail you received.</footer>');
  });

  it('has no footer when its page leaves it out, and keeps its header', () => {
    const html = renderPublicPage({ locale: 'es', title: 'Título', productName: 'iBuilder', footer: false, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE }, '<h1>Hola</h1>');
    expect([html.includes('<header'), html.includes('<footer')]).toEqual([true, false]);
  });

  describe('what other sites show of a link to it', () => {
    const preview = { title: 'Certificado: «Entrar» & más', description: 'Aprobó "Entrar"', url: 'https://academia.example/v1/x', siteName: 'Academia <b>', image: 'https://academia.example/logo' };
    const headOf = (html: string): string => /<head>[\s\S]*<\/head>/.exec(html)?.[0] ?? '';
    const sharing = (image: string | null): string => renderPublicPage({ locale: 'es', title: 'Título', productName: 'iBuilder', preview: { ...preview, image }, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE }, '<h1>Hola</h1>');

    it('is in its head, escaped, with the logo when there is one', () => {
      const head = headOf(sharing(preview.image));
      expect([...head.matchAll(/<meta property="([^"]+)" content="([^"]*)">/g)].map(([, name, content]) => [name, content])).toEqual([
        ['og:type', 'website'],
        ['og:title', 'Certificado: «Entrar» &amp; más'],
        ['og:description', 'Aprobó &quot;Entrar&quot;'],
        ['og:url', preview.url],
        ['og:site_name', 'Academia &lt;b&gt;'],
        ['og:image', preview.image],
      ]);
      expect(headOf(sharing(null))).not.toContain('og:image');
    });

    it('is nothing for a page nobody shares', () => {
      expect(render({ logo: LOGO })).not.toContain('og:');
    });
  });

  it('has no script', () => {
    expect(render({ logo: LOGO, theme: 'auto' })).not.toMatch(/<script|javascript:|\son\w+=/i);
  });

  describe('its confirmation', () => {
    it('is a green mark, a title that says it and what comes next', () => {
      const html = renderConfirmation('Listo <1>', '<p>Ya está.</p>');
      expect(html).toMatch(/^<div class="finish"><svg class="tick"[^>]*aria-hidden="true">/);
      expect(html).toContain('<h1>Listo &lt;1&gt;</h1><p>Ya está.</p></div>');
      expect(render()).toMatch(/\.tick \{[^}]*color: var\(--done\)/);
    });

    it('shows its mark over any surface', () => {
      const surface = parseHexColor('#14110f').unwrap();
      const colors = { light: { ...DEFAULT_PUBLIC_PAGE_APPEARANCE.colors.light, surface }, dark: DEFAULT_PUBLIC_PAGE_APPEARANCE.colors.dark };
      const done = parseHexColor(/--done: (#[0-9a-f]{6})/.exec(render({ colors }))?.[1] ?? '').unwrap();
      expect(contrastRatio(done, surface)).toBeGreaterThanOrEqual(3);
    });
  });

  it('keeps the card inside the screen of a phone, with the brand around it when it is the background', () => {
    const phone = /@media \(max-width: 30rem\) \{([\s\S]*?)\n {4}\}/.exec(render())?.[1] ?? '';
    expect(phone).toMatch(/\.on-brand \{ padding: [^}]+\}/);
    expect(bodyOf(render())).toContain('<div class="card">');
  });
});

/** ADR-0163 §8: a date of a page, where the product works. */
describe('publicPageMoment', () => {
  const at = new Date('2027-01-05T17:32:00.000Z');

  it('writes the day and the hour in the zone of the product, in the language of the page', () => {
    expect(publicPageMoment(at, 'es', 'America/Santiago')).toBe('5 de enero a las 14:32');
    expect(publicPageMoment(at, 'en', 'America/Santiago')).toBe('January 5 at 2:32 PM');
  });

  it('is the day it is there, not in UTC', () => {
    expect(publicPageMoment(new Date('2027-01-06T01:05:00.000Z'), 'es', 'America/Santiago')).toBe('5 de enero a las 22:05');
  });

  it('writes a day that stays with its year, the one it is there', () => {
    const late = new Date('2027-01-01T01:30:00.000Z');
    expect([publicPageDay(late, 'es', 'America/Santiago'), publicPageDay(late, 'en', 'UTC')]).toEqual(['31 de diciembre de 2026', 'January 1, 2027']);
  });

  it('writes the zone of a product without a calendar', () => {
    expect(publicPageMoment(at, 'es', 'UTC')).toBe('5 de enero a las 17:32 (UTC)');
    expect(publicPageMoment(at, 'en', 'UTC')).toBe('January 5 at 5:32 PM (UTC)');
  });
});
