import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { logoOf, renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import type { PublicPageColors } from '../../../shared/infrastructure/http/public-page.js';
import { PUBLIC_PAGE_HEADERS } from '../../../shared/infrastructure/http/public-page-headers.js';
import { mix, parseHexColor, relativeLuminance } from '../../../shared/kernel/color-contrast.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';
import { PublicPageBackground, PublicPageHeader } from '../../../shared/kernel/public-page-options.js';
import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import type { ResolvedWidgetColors } from '../../../shared/kernel/widget-appearance.js';
import type { AcademyPortalPage } from '../../application/show-academy-portal.js';
import { PORTAL_DRAWING } from './academy-portal-page.drawing.js';
import { BRAND_FONT_FACE } from './academy-portal-page.font.js';
import { ACADEMY_PORTAL_SCRIPT, ACADEMY_PORTAL_SCRIPT_SOURCE } from './academy-portal-page.script.js';
import { ACADEMY_PORTAL_STYLES } from './academy-portal-page.styles.js';

/** The query of a link to an article, the one that `<tasuke-academy>` reads, and the field that takes it through signing in. */
export const PORTAL_ARTICLE = 'tasuke-article';

interface Copy {
  readonly welcome: string;
  readonly signIn: (account: string) => string;
  readonly signOut: string;
  readonly links: string;
  readonly refused: string;
  readonly ended: string;
  readonly opening: string;
  readonly failed: string;
  readonly failedText: string;
  readonly retry: string;
  readonly noScript: string;
}

const COPY: Readonly<Record<CustomerLanguage, Copy>> = {
  es: {
    welcome: 'Entra con tu cuenta para ver los artículos y seguir tu avance.',
    signIn: (account) => `Entrar con ${account}`,
    signOut: 'Salir',
    links: 'Enlaces',
    refused: 'No pudimos completar el ingreso. Vuelve a intentarlo.',
    ended: 'Tu sesión terminó. Vuelve a entrar para seguir y guardar tu avance.',
    opening: 'Abriendo la academia…',
    failed: 'No pudimos abrir la academia',
    failedText: 'Vuelve a intentarlo en unos minutos.',
    retry: 'Reintentar',
    noScript: 'Para ver la academia, activa JavaScript en tu navegador.',
  },
  en: {
    welcome: 'Sign in with your account to read the articles and keep track of your progress.',
    signIn: (account) => `Sign in with ${account}`,
    signOut: 'Sign out',
    links: 'Links',
    refused: 'We could not sign you in. Please try again.',
    ended: 'Your session has ended. Sign in again to continue and save your progress.',
    opening: 'Opening the academy…',
    failed: 'We could not open the academy',
    failedText: 'Please try again in a few minutes.',
    retry: 'Try again',
    noScript: 'To see the academy, turn on JavaScript in your browser.',
  },
};

const BLACK = parseHexColor('#000000').unwrap();

/** The foot of the welcome, as that of the academy (`--_lead` of the widget): the ink of a light theme, and in a dark one what is darker than its surface. */
const leadOf = ({ ink, surface }: PublicPageColors) =>
  relativeLuminance(ink) < relativeLuminance(surface) ? { lead: ink, 'on-lead': surface } : { lead: mix(BLACK, surface, 0.45), 'on-lead': ink };

/** What the drawing of the portal paints in the highlight of the brand (ADR-0182 §1): the seal, its check and the way that leads to it. Without one, in the two colours of the header. */
const highlightOf = ({ header, 'header-ink': ink }: PublicPageColors, { highlight, highlightInk }: ResolvedWidgetColors) =>
  highlight === undefined || highlightInk === undefined ? { highlight: ink, 'on-highlight': header, trail: mix(ink, header, 0.6) } : { highlight, 'on-highlight': highlightInk, trail: highlight };

/** ADR-0183: the academy takes its colours from its owner, as its widget does; from the page, only the header that is of the portal alone. */
const OWN_HEADER = '\n    tasuke-academy { --tasuke-header-bg: var(--header); --tasuke-header-ink: var(--header-ink); }';

/** Who opened it: somebody with a session, or somebody who has to enter, maybe again because it did not work. */
export type AcademyPortalVisitor = { readonly signedIn: true } | { readonly signedIn: false; readonly refused: boolean; readonly articleId: string | undefined };

/**
 * ADR-0176 §3, §5: the page of a portal. Without a session it is the welcome that the administrator wrote and the button that leads to the product: nobody is sent there without pressing it. With
 * one it is the academy, whole. Every text is escaped: an administrator writes words here, never HTML.
 */
export function renderAcademyPortal(page: AcademyPortalPage, visitor: AcademyPortalVisitor): string {
  const { locale, title, appearance } = page;
  // Both have a part in the colour of the brand already: what is read beside it is on the surface.
  const look = appearance.background === PublicPageBackground.BRAND ? { ...appearance, background: PublicPageBackground.SURFACE } : appearance;
  const [main, styles] = visitor.signedIn ? [academyOf(page), ACADEMY_PORTAL_STYLES + (page.ownHeader ? OWN_HEADER : '')] : [welcomeOf(page, visitor), BRAND_FONT_FACE + ACADEMY_PORTAL_STYLES];
  return renderPublicPage({ locale, title, productName: '', appearance: look, open: true, styles, colors: (colors, chosen) => ({ ...leadOf(colors), ...highlightOf(colors, chosen) }) }, main);
}

/** For a fault, and for too many requests from one address. In nobody's look: whose it is was not read. */
export function renderFailedAcademyPortal(locale: CustomerLanguage): string {
  const { failed, failedText } = COPY[locale];
  return renderPublicPage(
    { locale, title: failed, productName: '', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, open: true, styles: ACADEMY_PORTAL_STYLES },
    `<section class="card"><h1>${escapeHtml(failed)}</h1><p class="words">${escapeHtml(failedText)}</p></section>`,
  );
}

/** Whose the portal is, as the public pages show it: the logo, the name or both. Where the name is already the title of the page (`named: false`) only the logo is left, which may be nothing. */
function whoseOf({ title, appearance }: AcademyPortalPage, { over, named }: { readonly over: 'surface' | 'header'; readonly named: boolean }): string {
  const { header } = appearance;
  const drawLogo = over === 'header' ? plateOf : logoOf;
  const alone = header === PublicPageHeader.LOGO && named;
  const logo = header === PublicPageHeader.NAME ? '' : drawLogo(appearance, alone ? title : '');
  return !named || (alone && logo !== '') ? logo : `${logo}<span>${escapeHtml(title)}</span>`;
}

/** Over the colour of the header a logo may not be seen: it goes on a plate of the tone it was drawn for, which is a light one when there are both. */
function plateOf({ logo: { light, dark } }: PublicPageAppearance, says: string): string {
  const shown = light ?? dark;
  return shown === null ? '' : `<span class="plate${light === null ? ' night' : ''}"><img src="${escapeHtml(shown)}" alt="${escapeHtml(says)}"></span>`;
}

function linksOf({ locale, links }: AcademyPortalPage, slot = ''): string {
  return links.length === 0 ? '' : `<nav${slot} aria-label="${escapeHtml(COPY[locale].links)}">${anchorsOf(links)}</nav>`;
}

const anchorsOf = (links: AcademyPortalPage['links'], slot = ''): string => links.map(({ label, url }) => `<a${slot} href="${escapeHtml(url)}">${escapeHtml(label)}</a>`).join('');

const signInForm = ({ locale, accountName }: AcademyPortalPage, articleId = ''): string =>
  `<form method="post" action="/sign-in"><input type="hidden" name="${PORTAL_ARTICLE}" value="${escapeHtml(articleId)}"><button>${escapeHtml(COPY[locale].signIn(accountName))}</button></form>`;

function welcomeOf(page: AcademyPortalPage, { refused, articleId }: Extract<AcademyPortalVisitor, { signedIn: false }>): string {
  const { locale, title, welcome } = page;
  const copy = COPY[locale];
  const whose = whoseOf(page, { over: 'surface', named: welcome.title !== '' && welcome.title !== title });
  return `<div class="welcome">
    ${whose === '' ? '' : `<p class="whose">${whose}</p>`}
    <div class="art">${PORTAL_DRAWING}<h1>${escapeHtml(welcome.title || title)}</h1></div>
    <div class="way">
      <p class="words">${escapeHtml(welcome.text || copy.welcome)}</p>
      ${refused ? `<p class="message alert" role="alert">${escapeHtml(copy.refused)}</p>` : ''}
      ${signInForm(page, articleId)}
    </div>
    ${linksOf(page)}
  </div>`;
}

/**
 * The academy with its cover (`layout="cover"`), which puts each slot in its place. The notice is empty until the session ends: a reader says what appears in it. What has no slot is seen only until
 * the file of the academy loads.
 */
function academyOf(page: AcademyPortalPage): string {
  const { locale, url, owner, welcome } = page;
  const copy = COPY[locale];
  const key = owner.productId === undefined ? `group-key="${escapeHtml(owner.groupId)}"` : `product-key="${escapeHtml(owner.productId)}"`;
  const motto = welcome.title === '' ? '' : `<p class="motto">${escapeHtml(welcome.title)}</p>`;
  return `<div role="alert" data-notice></div>
  <tasuke-academy layout="cover" api-url="${escapeHtml(url)}" ${key} lang="${escapeHtml(locale)}">
    <h1 slot="brand" class="whose">${whoseOf(page, { over: 'header', named: true })}</h1>
    <form slot="actions" method="post" action="/sign-out"><button>${escapeHtml(copy.signOut)}</button></form>
    <div slot="cover">${PORTAL_DRAWING}${motto}</div>
    ${linksOf(page, ' slot="links"')}
    ${anchorsOf(page.links, ' slot="elsewhere"')}
    <p class="opening">${escapeHtml(copy.opening)}</p>
  </tasuke-academy>
  <noscript><p class="opening">${escapeHtml(copy.noScript)}</p></noscript>
  <template data-ended><div class="ended"><p>${escapeHtml(copy.ended)}</p>${signInForm(page)}</div></template>
  <template data-failed><section class="card" role="alert"><h1>${escapeHtml(copy.failed)}</h1><p class="words">${escapeHtml(copy.failedText)}</p><form action="/"><input type="hidden" name="${PORTAL_ARTICLE}"><button>${escapeHtml(copy.retry)}</button></form></section></template>
  <script>${ACADEMY_PORTAL_SCRIPT}</script>`;
}

/**
 * ADR-0176 §5: nobody keeps it nor frames it, and it loads what is of its own address, except the videos, which the browser takes from the store of the installation (`videoOrigin`). Two things
 * are wider than in the other public pages. `same-origin`: with `no-referrer` a browser says that its forms come from nowhere, and the portal takes them only from its own page. `https:` in the
 * forms: that rule also holds for wherever the product leads to while its customer signs in, and which sites those are is not known here.
 */
export const academyPortalHeaders = (videoOrigin: string | undefined): Readonly<Record<string, string>> => ({
  ...PUBLIC_PAGE_HEADERS,
  'Content-Type': 'text/html; charset=utf-8',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': [
    "default-src 'none'",
    `script-src 'self' ${ACADEMY_PORTAL_SCRIPT_SOURCE}`,
    "connect-src 'self'",
    "img-src 'self' data: blob:",
    `media-src blob:${videoOrigin === undefined ? '' : ` ${videoOrigin}`}`,
    "style-src 'unsafe-inline'",
    'font-src data:',
    "form-action 'self' https:",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; '),
});
