import type { AcademyPortal, AcademyPortalText, ChangeGroupAcademyPortalRequest, PreviewGroupAcademyPortalRequest } from '@tasuke/sdk';
import { MAX_ACADEMY_NAME, isAcademyUrl } from './articles';

/** ADR-0176 §3: the bounds of what is written of a portal, those of the API, which judges it again. */
export const MAX_PORTAL_LINKS = 3;
export const MAX_PORTAL_ACCOUNT_NAME = 40;
export const MAX_PORTAL_LINK_LABEL = 40;
export const MAX_PORTAL_TITLE = 100;
export const MAX_PORTAL_TEXT = 500;
export const MAX_PORTAL_URL = 500;

/** Whose the portal is: of a product or of a group of them (ADR-0176 §1). */
export type PortalOwner = { readonly productId: string; readonly groupId?: never } | { readonly groupId: string; readonly productId?: never };
export type PortalLanguage = AcademyPortal['language'];
/** A language that a portal is written in. */
export type PortalLocale = 'es' | 'en';

export interface PortalLinkDraft {
  /** Only of the panel: which one it is while others are added and removed. */
  readonly id: number;
  readonly label: AcademyPortalText;
  readonly url: string;
}

/** What is written of a portal while it is not saved; `''` is nothing. */
export interface PortalDraft {
  /** Only of a group: a product is named by its academy. */
  readonly name: string;
  readonly domain: string;
  readonly accountName: string;
  readonly signInUrl: string;
  readonly language: PortalLanguage;
  readonly title: AcademyPortalText;
  readonly text: AcademyPortalText;
  readonly links: readonly PortalLinkDraft[];
  /** ADR-0183: what is written in its field; `null` has that of the brand. */
  readonly headerColor: string | null;
}

export type PortalProblem = 'REQUIRED' | 'INVALID' | 'TOO_LONG';
export type PortalField = 'name' | 'domain' | 'accountName' | 'signInUrl' | 'headerColor' | `title.${PortalLocale}` | `text.${PortalLocale}` | `links.${number}.label.${PortalLocale}` | `links.${number}.url`;
export type PortalErrors = Partial<Record<PortalField, PortalProblem>>;
export type PortalChanges = ChangeGroupAcademyPortalRequest;

export const portalPath = ({ productId, groupId }: PortalOwner): string =>
  productId === undefined ? `/api/knowledge/product-groups/${encodeURIComponent(groupId)}/portal` : `/api/knowledge/products/${encodeURIComponent(productId)}/portal`;

/** The languages of its texts: with that of the browser it may be read in either (ADR-0176 §3). */
export const portalWrittenIn = (language: PortalLanguage): readonly PortalLocale[] => (language === 'browser' ? ['es', 'en'] : [language]);

/** One that the installation no longer has is no domain: nothing answers there, and another has to be chosen. */
export const portalDraftOf = ({ name, domain, url, accountName, signInUrl, language, welcome, links, headerColor }: AcademyPortal): PortalDraft => ({
  name: name ?? '',
  domain: url === null ? '' : (domain ?? ''),
  accountName: accountName ?? '',
  signInUrl: signInUrl ?? '',
  language,
  title: { ...welcome.title },
  text: { ...welcome.text },
  links: links.map(({ label, url: to }, id) => ({ id, label: { ...label }, url: to })),
  headerColor,
});

/** As the API keeps it: trimmed and in one Unicode form. */
const clean = (text: string): string => text.trim().normalize('NFC');
const orNull = (text: string): string | null => clean(text) || null;
const both = ({ es, en }: AcademyPortalText, each: (text: string) => string = clean): AcademyPortalText => ({ es: each(es), en: each(en) });

/** `#rrggbb`, in lower case as the API keeps it. */
const colorOf = (text: string): string => clean(text).toLowerCase();
const isColor = (text: string): boolean => /^#[0-9a-f]{6}$/.test(colorOf(text));

const requestOf = ({ name, domain, accountName, signInUrl, language, title, text, links, headerColor }: PortalDraft) =>
  ({
    name: orNull(name),
    domain: orNull(domain),
    accountName: orNull(accountName),
    signInUrl: orNull(signInUrl),
    language,
    welcome: { title: both(title), text: both(text) },
    links: links.map(({ label, url }) => ({ label: both(label), url: clean(url) })),
    headerColor: headerColor === null ? null : colorOf(headerColor),
  }) satisfies PortalChanges;

/** What `PATCH` takes: only what is not as it is saved. Nothing is not saved while it is empty. */
export function portalChangesOf(draft: PortalDraft, saved: AcademyPortal): PortalChanges {
  const [written, before] = [requestOf(draft), requestOf(portalDraftOf(saved))];
  return Object.fromEntries(Object.entries(written).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key as keyof typeof before])));
}

const lengthOf = (text: string): number => [...clean(text)].length;

/**
 * What is wrong at each field. `on`: it is on, or is being turned on, so it also needs what it cannot be on without; that its customers are identified is not written here. `lost`: it is on and the
 * installation no longer has its domain, which the API does not ask for again to change the rest.
 */
export function portalErrors(draft: PortalDraft, on: boolean, lost = false): PortalErrors {
  const errors: PortalErrors = {};
  const measure = (field: PortalField, text: string, max: number): void => void (lengthOf(text) > max && (errors[field] = 'TOO_LONG'));
  const address = (field: PortalField, text: string, required: boolean): void => {
    if (clean(text) === '') {
      if (required) errors[field] = 'REQUIRED';
    } else if (!isAcademyUrl(clean(text))) errors[field] = 'INVALID';
    else measure(field, text, MAX_PORTAL_URL);
  };

  if (on && !lost && draft.domain === '') errors.domain = 'REQUIRED';
  if (on && clean(draft.accountName) === '') errors.accountName = 'REQUIRED';
  measure('name', draft.name, MAX_ACADEMY_NAME);
  measure('accountName', draft.accountName, MAX_PORTAL_ACCOUNT_NAME);
  address('signInUrl', draft.signInUrl, on);
  if (draft.headerColor !== null && !isColor(draft.headerColor)) errors.headerColor = 'INVALID';
  for (const locale of ['es', 'en'] as const) {
    measure(`title.${locale}`, draft.title[locale], MAX_PORTAL_TITLE);
    measure(`text.${locale}`, draft.text[locale], MAX_PORTAL_TEXT);
  }
  const [first = 'es'] = portalWrittenIn(draft.language);
  for (const [index, { label, url }] of draft.links.entries()) {
    if (clean(label.es) === '' && clean(label.en) === '') errors[`links.${index}.label.${first}`] = 'REQUIRED';
    for (const locale of ['es', 'en'] as const) measure(`links.${index}.label.${locale}`, label[locale], MAX_PORTAL_LINK_LABEL);
    address(`links.${index}.url`, url, true);
  }
  return errors;
}

/** A link of the preview leads nowhere: its own address may not be whole yet, and nobody presses it. */
const NOWHERE = 'https://example.com/';

/** What the preview is asked with, which the API always takes: a text too long is cut, and a link without words or a colour that is not whole yet is left out. */
export function portalPreviewOf(draft: PortalDraft, locale: PortalLocale, ofGroup: boolean): PreviewGroupAcademyPortalRequest {
  const cut = (max: number) => (text: string): string => [...clean(text)].slice(0, max).join('').trim();
  return {
    locale,
    ...(ofGroup ? { name: cut(MAX_ACADEMY_NAME)(draft.name) || null } : {}),
    accountName: cut(MAX_PORTAL_ACCOUNT_NAME)(draft.accountName) || null,
    welcome: { title: both(draft.title, cut(MAX_PORTAL_TITLE)), text: both(draft.text, cut(MAX_PORTAL_TEXT)) },
    links: draft.links.map(({ label }) => ({ label: both(label, cut(MAX_PORTAL_LINK_LABEL)), url: NOWHERE })).filter(({ label }) => label.es !== '' || label.en !== ''),
    ...(draft.headerColor === null ? { headerColor: null } : isColor(draft.headerColor) ? { headerColor: colorOf(draft.headerColor) } : {}),
  };
}
