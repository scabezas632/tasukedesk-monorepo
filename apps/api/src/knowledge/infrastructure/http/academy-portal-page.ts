import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { logoOf, renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import type { PublicPageColors } from '../../../shared/infrastructure/http/public-page.js';
import { PUBLIC_PAGE_HEADERS } from '../../../shared/infrastructure/http/public-page-headers.js';
import { closestPassingColor, mix, parseHexColor, relativeLuminance } from '../../../shared/kernel/color-contrast.js';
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
import type { PortalPlace } from './academy-portal-place.js';

type Item = readonly [title: string, text: string];

interface Copy {
  /** What there is for whoever enters, each a line and what it means for them. `courses` depends on whether one has a video. */
  readonly inside: { readonly answers: Item; readonly courses: (videos: boolean) => Item; readonly certificates: Item };
  readonly account: string;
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
    inside: {
      answers: ['Respuestas para seguir trabajando', 'Busca lo que necesitas hacer y sigue los pasos.'],
      courses: (videos) => [videos ? 'Cursos cortos, con video y texto' : 'Cursos cortos', 'Los dejas cuando quieras y sigues donde ibas.'],
      certificates: ['Un certificado a tu nombre', 'Al terminar los cursos que lo entregan.'],
    },
    account: 'Usa la misma cuenta con la que entras al sistema.',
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
    inside: {
      answers: ['Answers to keep working', 'Search for what you need to do and follow the steps.'],
      courses: (videos) => [videos ? 'Short courses, with video and text' : 'Short courses', 'Leave them whenever you want and go on where you were.'],
      certificates: ['A certificate in your name', 'When you finish the courses that give one.'],
    },
    account: 'Use the same account you sign in to the system with.',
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

/** WCAG AA for text. */
const READABLE = 4.5;
/** Its buttons are the way in, so what they say is always read: the accent of the brand, or the closest one to it where its ink can be. */
const goOf = ({ accent, 'accent-ink': ink }: PublicPageColors) => ({ go: closestPassingColor(accent, ink, READABLE) });

/** ADR-0183: the academy takes its colours from its owner, as its widget does; from the page, only the header that is of the portal alone. */
const OWN_HEADER = '\n    tasuke-academy { --tasuke-header-bg: var(--header); --tasuke-header-ink: var(--header-ink); }';

/** Who opened it: somebody with a session, or somebody who has to enter, maybe again because it did not work. */
export type AcademyPortalVisitor = { readonly signedIn: true } | { readonly signedIn: false; readonly refused: boolean; readonly place?: PortalPlace };

/**
 * ADR-0176 §3, §5: the page of a portal. Without a session it is the welcome that the administrator wrote and the button that leads to the product: nobody is sent there without pressing it. With
 * one it is the academy, whole. Every text is escaped: an administrator writes words here, never HTML.
 */
export function renderAcademyPortal(page: AcademyPortalPage, visitor: AcademyPortalVisitor): string {
  const { locale, title, appearance } = page;
  // Both have a part in the colour of the brand already: what is read beside it is on the surface.
  const look = appearance.background === PublicPageBackground.BRAND ? { ...appearance, background: PublicPageBackground.SURFACE } : appearance;
  const [main, styles] = visitor.signedIn ? [academyOf(page), ACADEMY_PORTAL_STYLES + (page.ownHeader ? OWN_HEADER : '')] : [welcomeOf(page, visitor), BRAND_FONT_FACE + ACADEMY_PORTAL_STYLES];
  return renderPublicPage({ locale, title, productName: '', appearance: look, open: true, styles, colors: (colors, chosen) => ({ ...goOf(colors), ...leadOf(colors), ...highlightOf(colors, chosen) }) }, main);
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

/** Those of the academy (`packages/widget/src/elements/icons.ts`). */
const iconOf = (name: string, paths: string): string => `<svg class="${name}" viewBox="0 0 20 20" aria-hidden="true">${paths}</svg>`;
const ICONS = {
  answers: '<circle cx="8.75" cy="8.75" r="5.25"/><path d="M12.6 12.6l4.15 4.15"/>',
  courses: '<rect x="2.75" y="4" width="14.5" height="12" rx="2"/><path d="M8.5 7.5v5L12.5 10z" fill="currentColor"/>',
  certificates: '<circle cx="10" cy="7.5" r="4.75"/><path d="M7.1 11.4L6 17.25l4-2.25 4 2.25-1.1-5.85"/>',
};

/** ADR-0186: what there is for whoever enters, and nothing that this academy does not have. */
function insideOf({ locale, inside: { courses, videos, certificates } }: AcademyPortalPage): string {
  const copy = COPY[locale].inside;
  const items: ReadonlyArray<readonly [icon: string, item: Item]> = [
    [ICONS.answers, copy.answers],
    ...(courses ? [[ICONS.courses, copy.courses(videos)] as const] : []),
    ...(certificates ? [[ICONS.certificates, copy.certificates] as const] : []),
  ];
  return `<ul class="inside" role="list">${items.map(([paths, [title, text]]) => `<li>${iconOf('of', paths)}<p><strong>${title}</strong> ${text}</p></li>`).join('')}</ul>`;
}

/** With `data-place`, the page that is open goes in the form: the fields say it here, and the script once the academy is on screen. */
const signInForm = ({ locale, accountName }: AcademyPortalPage, place: PortalPlace = []): string =>
  `<form method="post" action="/sign-in" data-place>${place.map(([name, value]) => `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`).join('')}<button>${escapeHtml(COPY[locale].signIn(accountName))}${iconOf('next', '<path d="M8 5l5 5-5 5"/>')}</button></form>`;

function welcomeOf(page: AcademyPortalPage, { refused, place }: Extract<AcademyPortalVisitor, { signedIn: false }>): string {
  const { locale, title, welcome } = page;
  const copy = COPY[locale];
  const whose = whoseOf(page, { over: 'surface', named: welcome.title !== '' && welcome.title !== title });
  return `<div class="welcome">
    ${whose === '' ? '' : `<p class="whose">${whose}</p>`}
    <div class="art">${PORTAL_DRAWING}<h1>${escapeHtml(welcome.title || title)}</h1></div>
    <div class="way">
      ${welcome.text === '' ? '' : `<p class="words">${escapeHtml(welcome.text)}</p>`}
      ${insideOf(page)}
      ${refused ? `<p class="message alert" role="alert">${escapeHtml(copy.refused)}</p>` : ''}
      ${signInForm(page, place)}
      <p class="account">${escapeHtml(copy.account)}</p>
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
  <template data-failed><section class="card" role="alert"><h1>${escapeHtml(copy.failed)}</h1><p class="words">${escapeHtml(copy.failedText)}</p><form action="/" data-place><button>${escapeHtml(copy.retry)}</button></form></section></template>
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
