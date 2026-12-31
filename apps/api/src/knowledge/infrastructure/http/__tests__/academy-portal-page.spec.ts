import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../../shared/kernel/public-page-appearance.js';
import { contrastRatio, mix, parseHexColor, relativeLuminance } from '../../../../shared/kernel/color-contrast.js';
import type { HexColor } from '../../../../shared/kernel/color-contrast.js';
import { withHeader } from '../../../../shared/kernel/widget-appearance.js';
import type { AcademyPortalPage } from '../../../application/show-academy-portal.js';
import { academyPortalHeaders, renderAcademyPortal, renderFailedAcademyPortal } from '../academy-portal-page.js';
import type { AcademyPortalVisitor } from '../academy-portal-page.js';

const [PRODUCT, GROUP, ARTICLE] = ['aa', 'ba', 'f1'].map((end) => `00000000-0000-7000-8000-0000000000${end}`) as [string, string, string];
const LOGO = 'https://academia.example.com/v1/widget/logos/p/sun';
const page = (over: Partial<AcademyPortalPage> = {}, look: Partial<PublicPageAppearance> = {}): AcademyPortalPage => ({
  owner: { productId: PRODUCT }, url: 'https://academia.example.com', locale: 'es', title: 'Academia iBuilder', accountName: 'iBuilder', welcome: { title: '', text: '' }, links: [], ownHeader: false, inside: { courses: false, videos: false, certificates: false },
  appearance: { ...DEFAULT_PUBLIC_PAGE_APPEARANCE, ...look }, ...over,
});
const outside = (over: Partial<Extract<AcademyPortalVisitor, { signedIn: false }>> = {}): AcademyPortalVisitor => ({ signedIn: false, refused: false, ...over });
const INSIDE: AcademyPortalVisitor = { signedIn: true };
const bodyOf = (html: string): string => /<body[\s\S]*<\/body>/.exec(html)?.[0] ?? '';
/** Whose it is, as a visitor sees it. */
const whoseOf = (html: string): string => /<(p|h1)[^>]* class="whose">([\s\S]*?)<\/\1>/.exec(html)?.[2] ?? '';
/** What a person reads of it, in order. */
const read = (html: string): string => bodyOf(html).replace(/<(script|template|noscript)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

const ANSWERS = 'Respuestas para seguir trabajando Busca lo que necesitas hacer y sigue los pasos.';
const ACCOUNT = 'Usa la misma cuenta con la que entras al sistema.';

/** ADR-0176 §3, §5: the welcome of who has not entered, and the academy of who has, in the look of its owner. */
describe('the page of a portal', () => {
  it('welcomes with what the administrator wrote, or with words of its own, and takes nobody to the product by itself', () => {
    const written = page({ welcome: { title: 'Bienvenido', text: 'Aprende a usar iBuilder' }, links: [{ label: 'Ayuda', url: 'https://www.example.com/ayuda' }] });
    expect(read(renderAcademyPortal(written, outside()))).toBe(`Academia iBuilder Bienvenido Aprende a usar iBuilder ${ANSWERS} Entrar con iBuilder ${ACCOUNT} Ayuda`);
    expect(read(renderAcademyPortal(page(), outside()))).toBe(`Academia iBuilder ${ANSWERS} Entrar con iBuilder ${ACCOUNT}`);
    expect(read(renderAcademyPortal(page({ locale: 'en' }), outside()))).toContain('Sign in with iBuilder');
    const html = renderAcademyPortal(written, outside());
    expect(html).toContain('<nav aria-label="Enlaces"><a href="https://www.example.com/ayuda">Ayuda</a></nav>');
    expect(html).not.toMatch(/<script|<tasuke-academy|http-equiv|\/sign-out/);
    expect(html).toContain('<html lang="es"');
  });

  it('says what is inside, and nothing that this academy does not have (ADR-0186)', () => {
    const items = (inside: Partial<AcademyPortalPage['inside']>, locale: AcademyPortalPage['locale'] = 'es') => {
      const html = renderAcademyPortal(page({ locale, inside: { courses: false, videos: false, certificates: false, ...inside } }), outside());
      return [...(/<ul class="inside" role="list">([\s\S]*?)<\/ul>/.exec(html)?.[1] ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, item = '']) => read(`<body>${item}</body>`));
    };
    const certificate = 'Un certificado a tu nombre Al terminar los cursos que lo entregan.';
    expect(items({})).toEqual([ANSWERS]);
    expect(items({ courses: true })).toEqual([ANSWERS, 'Cursos cortos Los dejas cuando quieras y sigues donde ibas.']);
    expect(items({ courses: true, videos: true, certificates: true })).toEqual([ANSWERS, 'Cursos cortos, con video y texto Los dejas cuando quieras y sigues donde ibas.', certificate]);
    expect(items({ courses: true, videos: true, certificates: true }, 'en')).toEqual([
      'Answers to keep working Search for what you need to do and follow the steps.', 'Short courses, with video and text Leave them whenever you want and go on where you were.', 'A certificate in your name When you finish the courses that give one.',
    ]);
    expect(renderAcademyPortal(page({ inside: { courses: true, videos: true, certificates: true } }), INSIDE)).not.toContain('class="inside"');
  });

  it.each([['#2494ff', '#ffffff'], ['#ffc53d', '#ffffff'], ['#1e3a8a', '#ffffff'], ['#0b1220', '#111827']])('writes its buttons where they are read: %s under %s', (accent, accentInk) => {
    const colors = { ...DEFAULT_PUBLIC_PAGE_APPEARANCE.colors.light, accent: parseHexColor(accent).unwrap(), accentInk: parseHexColor(accentInk).unwrap() };
    for (const visitor of [outside(), INSIDE]) {
      const html = renderAcademyPortal(page({}, { theme: 'light', colors: { light: colors, dark: colors } }), visitor);
      const go = parseHexColor(/--go: (#\w+);/.exec(html)?.[1] ?? '').unwrap();
      expect(contrastRatio(go, colors.accentInk)).toBeGreaterThanOrEqual(4.5);
      if (contrastRatio(colors.accent, colors.accentInk) >= 4.5) expect(go).toBe(accent); // the one of the brand, whenever it can be read
      expect(html).toContain('main form button { overflow-wrap: anywhere; background: var(--go); }');
    }
  });

  it('takes the page of the link through signing in, and says when it did not work', () => {
    const html = renderAcademyPortal(page(), outside({ place: [['tasuke-course', GROUP], ['tasuke-article', ARTICLE]], refused: true }));
    expect(html).toContain(`<form method="post" action="/sign-in" data-place><input type="hidden" name="tasuke-course" value="${GROUP}"><input type="hidden" name="tasuke-article" value="${ARTICLE}"><button>Entrar con iBuilder<svg class="next" viewBox="0 0 20 20" aria-hidden="true"><path d="M8 5l5 5-5 5"/></svg></button></form>`);
    expect(html).toContain('<p class="message alert" role="alert">No pudimos completar el ingreso. Vuelve a intentarlo.</p>');
    expect(renderAcademyPortal(page(), outside())).not.toContain('role="alert"');
  });

  it('is the academy of its product or its group for who entered, as the whole page and in the language of the portal', () => {
    const html = renderAcademyPortal(page(), INSIDE);
    expect(html).toContain(`<tasuke-academy layout="cover" api-url="https://academia.example.com" product-key="${PRODUCT}" lang="es">`);
    expect(renderAcademyPortal(page({ owner: { groupId: GROUP }, locale: 'en' }), INSIDE)).toContain(`<tasuke-academy layout="cover" api-url="https://academia.example.com" group-key="${GROUP}" lang="en">`);
    expect(html.replace(/<template[\s\S]*?<\/template>/g, '').match(/<h1/g)).toHaveLength(1);
    expect(read(html)).toBe('Academia iBuilder Salir Abriendo la academia…');
    expect(html).toContain('<noscript><p class="opening">Para ver la academia, activa JavaScript en tu navegador.</p></noscript>');
    expect(/<template data-ended>([\s\S]*?)<\/template>/.exec(html)?.[1]).toMatch(/Tu sesión terminó\. .*action="\/sign-in" data-place><button>/);
  });

  it('fills what the academy leaves to it: the name, the way out, the links and what is said while there is no path to follow', () => {
    const slotOf = (html: string, name: string): string => new RegExp(`<(\\w+) slot="${name}"[^>]*>([\\s\\S]*?)</\\1>`).exec(html)?.[2] ?? '';
    const html = renderAcademyPortal(page({ welcome: { title: 'Aprende a usar iBuilder', text: 'Con tu cuenta' }, links: [{ label: 'Ayuda', url: 'https://www.example.com/ayuda' }] }), INSIDE);
    expect(html).toContain('<h1 slot="brand" class="whose"><span>Academia iBuilder</span></h1>');
    expect(slotOf(html, 'actions')).toBe('<button>Salir</button>');
    expect(html).toContain('<form slot="actions" method="post" action="/sign-out">');
    expect(html).toContain('<nav slot="links" aria-label="Enlaces"><a href="https://www.example.com/ayuda">Ayuda</a></nav>');
    expect(slotOf(html, 'cover')).toMatch(/^<svg [\s\S]*<\/svg><p class="motto">Aprende a usar iBuilder<\/p>$/);
    // The academy has them in its foot, which is not of the colour of the page: they take the colour of what is around them.
    expect(html).toContain('[slot=links] a { color: inherit; }');
    // And again where a search finds nothing (ADR-0186), each on its own: the academy draws them as buttons.
    expect(html).toContain('<a slot="elsewhere" href="https://www.example.com/ayuda">Ayuda</a>');
    const bare = renderAcademyPortal(page(), INSIDE);
    expect(bare).not.toContain('slot="elsewhere"');
    expect([bare.includes('slot="links"'), bare.includes('class="motto"'), slotOf(bare, 'cover').startsWith('<svg')]).toEqual([false, false, true]);
  });

  it('shows the brand as the public pages do, and says the name once', () => {
    const logo = { light: LOGO, dark: null };
    const welcomed = { welcome: { title: 'Bienvenido', text: '' } };
    const whose = (look: Partial<PublicPageAppearance>, over: Partial<AcademyPortalPage> = welcomed) => whoseOf(renderAcademyPortal(page(over, look), outside()));
    expect(whose({ header: 'band', logo })).toBe(`<img src="${LOGO}" alt=""><span>Academia iBuilder</span>`);
    expect(whose({ header: 'logo', logo })).toBe(`<img src="${LOGO}" alt="Academia iBuilder">`);
    expect(whose({ header: 'name', logo })).toBe('<span>Academia iBuilder</span>');
    expect(whose({ header: 'logo' })).toBe('<span>Academia iBuilder</span>');
    // Without a title of its own the welcome is titled with the name, so only the logo goes beside it.
    expect(whose({ header: 'band', logo }, {})).toBe(`<img src="${LOGO}" alt="">`);
    expect(renderAcademyPortal(page({}, { header: 'name', logo }), outside())).not.toContain('class="whose"');
  });

  it('frames the logo over the colour of the header, in the tone it was drawn for', () => {
    const inside = (light: string | null, dark: string | null) => whoseOf(renderAcademyPortal(page({}, { header: 'band', logo: { light, dark } }), INSIDE));
    expect(inside(LOGO, null)).toBe(`<span class="plate"><img src="${LOGO}" alt=""></span><span>Academia iBuilder</span>`);
    expect(inside(LOGO, `${LOGO}-dark`)).toContain(`<span class="plate"><img src="${LOGO}" alt=""></span>`);
    expect(inside(null, `${LOGO}-dark`)).toContain(`<span class="plate night"><img src="${LOGO}-dark" alt=""></span>`);
  });

  it('writes its welcome in the font of the academy, which brings its own', () => {
    const [welcome, academy] = [outside(), INSIDE].map((visitor) => renderAcademyPortal(page(), visitor)) as [string, string];
    const file = readFileSync(new URL('../../../../../../../packages/widget/src/brand/plus-jakarta-sans-latin.woff2', import.meta.url));
    const served = /src: url\(data:font\/woff2;base64,([^)]+)\)/.exec(welcome)?.[1] ?? '';
    expect(Buffer.from(served, 'base64').equals(file)).toBe(true);
    expect(academy).not.toContain('@font-face');
    for (const html of [welcome, academy]) expect(html).toContain("font-family: 'Tasuke Sans', system-ui, sans-serif");
  });

  it('has the background that was chosen, but never writes over the colour of the brand', () => {
    const on = (background: PublicPageAppearance['background'], visitor: AcademyPortalVisitor) => /<body class="([^"]*)"/.exec(renderAcademyPortal(page({}, { background }), visitor))?.[1];
    expect([on('brand', outside()), on('brand', INSIDE), on('tint', INSIDE)]).toEqual(['on-surface', 'on-surface', 'on-tint']);
  });

  it('has the foot of its welcome in the ink, as the academy has its own: darker than the page in both themes', () => {
    const palettes = [...renderAcademyPortal(page({}, { theme: 'auto' }), outside()).matchAll(/:root \{([^}]*)\}/g)].map(([, rules = '']) => Object.fromEntries([...rules.matchAll(/--([\w-]+): (#\w+);/g)].map(([, name, color]) => [name, color])) as Record<string, HexColor>);
    expect(palettes).toHaveLength(2);
    const [light, dark] = palettes as [Record<string, HexColor>, Record<string, HexColor>];
    expect([light['lead'], light['on-lead']]).toEqual([light['ink'], light['surface']]);
    expect(dark['on-lead']).toBe(dark['ink']);
    for (const { lead, surface, 'on-lead': over } of palettes as Array<Record<'lead' | 'surface' | 'on-lead', HexColor>>) {
      expect(relativeLuminance(lead)).toBeLessThan(relativeLuminance(surface));
      expect(contrastRatio(over, lead)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('paints the seal and the way of its drawing in the highlight of the brand, in the theme that has one, and in the colours of the header without it (ADR-0182 §1)', () => {
    const { light, dark } = DEFAULT_PUBLIC_PAGE_APPEARANCE.colors;
    const highlighted = { ...light, highlight: '#ffc53d', highlightInk: '#111827' } as typeof light;
    const html = (colors: PublicPageAppearance['colors'], visitor: AcademyPortalVisitor) => renderAcademyPortal(page({}, { theme: 'auto', colors }), visitor);
    const drawnIn = (palette: string) => ['highlight', 'on-highlight', 'trail'].map((name) => new RegExp(`--${name}: (#\\w+);`).exec(palette)?.[1]);
    for (const visitor of [outside(), INSIDE]) {
      const [first = '', second = ''] = html({ light: highlighted, dark }, visitor).match(/:root \{[^}]*\}/g) ?? [];
      expect(drawnIn(first)).toEqual(['#ffc53d', '#111827', '#ffc53d']);
      expect(drawnIn(second)).toEqual([dark.headerInk, dark.headerBackground, mix(dark.headerInk, dark.headerBackground, 0.6)]);
      const drawing = /<svg class="drawing"[\s\S]*?<\/svg>/.exec(html({ light, dark }, visitor))?.[0] ?? '';
      expect([...drawing.matchAll(/var\(--(highlight|on-highlight|trail)\)/g)].map(([, name]) => name)).toEqual(['trail', 'highlight', 'on-highlight']);
    }
  });

  it('hands the academy the colour of its header only when it has one of its own (ADR-0183)', () => {
    const header = parseHexColor('#1e3a8a').unwrap();
    const { light, dark } = DEFAULT_PUBLIC_PAGE_APPEARANCE.colors;
    const own = renderAcademyPortal(page({ ownHeader: true }, { colors: { light: withHeader(light, header), dark } }), INSIDE);
    expect(own).toContain('--header: #1e3a8a; --header-ink: #ffffff;');
    expect(own).toContain('tasuke-academy { --tasuke-header-bg: var(--header); --tasuke-header-ink: var(--header-ink); }');
    expect(renderAcademyPortal(page(), INSIDE)).not.toContain('--tasuke-header');
  });

  it('escapes every text of the administrator', () => {
    const evil = '"><script>alert(1)</script>';
    const texts = { title: evil, accountName: evil, welcome: { title: evil, text: evil }, links: [{ label: evil, url: `https://example.com/?a=${evil}` }] };
    for (const visitor of [outside({ place: [['tasuke-article', ARTICLE]] }), INSIDE]) expect(renderAcademyPortal(page(texts), visitor)).not.toContain('<script>alert');
  });

  it('says that it could not be opened in nobody\'s look', () => {
    expect(read(renderFailedAcademyPortal('es'))).toBe('No pudimos abrir la academia Vuelve a intentarlo en unos minutos.');
    expect(read(renderFailedAcademyPortal('en'))).toBe('We could not open the academy Please try again in a few minutes.');
    expect(renderFailedAcademyPortal('es')).not.toContain('@font-face'); // the policy of a failure lets no font in
  });

  it('lets in only what is of its own address, its one script, and the videos of the store', () => {
    const html = renderAcademyPortal(page(), INSIDE);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, text = '']) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`);
    expect(scripts).toHaveLength(1);
    const policyOf = (origin?: string) => academyPortalHeaders(origin)['Content-Security-Policy'];
    expect(policyOf('https://videos.example.com')).toBe(
      `default-src 'none'; script-src 'self' ${scripts[0] ?? ''}; connect-src 'self'; img-src 'self' data: blob:; media-src blob: https://videos.example.com; style-src 'unsafe-inline'; font-src data:; form-action 'self' https:; frame-ancestors 'none'; base-uri 'none'`,
    );
    expect(policyOf()).toContain('media-src blob:;');
    expect(academyPortalHeaders(undefined)).toMatchObject({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' });
  });
});
