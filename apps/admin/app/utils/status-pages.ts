import type { ChangeStatusPageAddressRequest, StatusPages } from '@tasuke/sdk';

/** The public status pages of the organization (ADR-0173 §8) as the panel reads and asks them. The API decides; nothing here mounts anything. */
export type StatusPageSummary = StatusPages['general'];
/** Where a page answers: at one of the domains of the installation, for itself (`slug: null`) or with an ending, or at none of them. */
export type StatusPageAddress = ChangeStatusPageAddressRequest;

/** The general page, by the name the API gives it; every other one goes by the id of its group. */
export const GENERAL_PAGE = 'general';

export interface StatusPageRow {
  readonly key: string;
  /** Of its system; `null`, the general page. */
  readonly name: string | null;
  readonly page: StatusPageSummary;
}

export const statusPageRows = ({ general, groups }: StatusPages): StatusPageRow[] => [{ key: GENERAL_PAGE, name: null, page: general }, ...groups.map((group) => ({ key: group.id, name: group.name, page: group }))];

/** «Página de estado de iBuilder», wherever it is named among the widgets. `null`: the general one. */
export const statusPageName = (name: string | null, t: (key: string, named: Record<string, unknown>) => string): string => t(`shirase.statusPage.named.${name === null ? 'general' : 'group'}`, { name });

/** How a page looks, on or not: a document of the BFF, for a tab of its own. */
export const previewPath = (key: string): string => `/api/status-pages/${encodeURIComponent(key)}/preview`;

export const addressOf = ({ domain, alone, slug }: StatusPageSummary): StatusPageAddress => ({ domain, slug: alone ? null : slug });

/** An address as it is said, without its protocol, nor the slash after a domain alone. */
export const shownAddress = (url: string): string => url.replace(/^https?:\/\//, '').replace(/^([^/]+)\/$/, '$1');

const MAX_SLUG = 60;
const SLUG = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
/** The ending of an address, from what somebody typed; `undefined` when it cannot be. Which ones are free or kept is the API's to say. */
export function cleanSlug(typed: string): string | undefined {
  const slug = typed.trim().toLowerCase();
  return slug.length <= MAX_SLUG && SLUG.test(slug) ? slug : undefined;
}

type Translate = (key: string, named: Record<string, unknown>, choice: number) => string;

/** «3 componentes · 1 comunicado abierto». */
export function countsLine({ components, openCount }: Pick<StatusPageSummary, 'components' | 'openCount'>, t: Translate): string {
  const counted = (key: string, count: number): string => t(`shirase.statusPage.count.${key}`, { count }, count);
  return [counted('components', components.length), ...(openCount === 0 ? [] : [counted('open', openCount)])].join(' · ');
}

/** «Ingreso, Asistencia y App Onsite»: every one, for who is about to make them public. */
export const allComponentsWords = (names: readonly string[], locale: string): string => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);

const NAMES_SHOWN = 6;
/** The same in a line of the list: of many, the first ones and how many more. */
export function componentsWords(names: readonly string[], locale: string, t: Translate): string {
  const shown = names.length > NAMES_SHOWN + 1 ? names.slice(0, NAMES_SHOWN) : names;
  const rest = names.length - shown.length;
  return allComponentsWords(rest === 0 ? shown : [...shown, t('shirase.statusPage.count.more', { count: rest }, rest)], locale);
}

/** «hora de Chile», as the pages say it: the words of `statusPageTimes` in the API, which writes them. */
export function zoneWords(timeZone: string, locale: string): string {
  try {
    const parts = new Intl.DateTimeFormat(locale === 'es' ? 'es-CL' : 'en-US', { timeZone, timeZoneName: 'longGeneric' }).formatToParts();
    const zone = parts.find(({ type }) => type === 'timeZoneName')?.value ?? timeZone;
    return zone === 'GMT+00:00' ? 'UTC' : zone.replace(/ estándar| Standard/, '');
  } catch {
    return timeZone;
  }
}
