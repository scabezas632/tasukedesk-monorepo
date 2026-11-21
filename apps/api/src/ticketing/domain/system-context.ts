import { normalizeOrigin } from '../../shared/kernel/origin.js';

/** ADR-0118 §8: the longest address of a source page the ticket keeps, and the longest title. */
export const MAX_SOURCE_PAGE_URL = 2000;
export const MAX_SOURCE_PAGE_TITLE = 200;
/** The other texts are short summaries the widget writes («Chrome 131», «Windows», `es-CL`, `0.11.0`): bounded so a request cannot fill the store. */
const MAX_BROWSER = 60;
const MAX_OS = 60;
const MAX_LANGUAGE = 35;
const MAX_WIDGET_VERSION = 40;
const MAX_VIEWPORT_SIDE = 100_000;
/** Control characters and line or paragraph separators: a summary is one line. */
const CONTROL_OR_SEPARATOR = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

/** The page a ticket was opened from: `origin + pathname` only, never the query string, the fragment or credentials (golden rule 7). */
export interface SourcePage {
  readonly url: string;
  readonly title: string | null;
}

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

/**
 * ADR-0118 §8: what the widget read on its own when the ticket was sent: the source page and the customer's technical data, summarized. Each member `null` when it
 * was not sent or was dropped. Agents only: it never goes into an event, an integration, a log line or a customer view (golden rule 7).
 */
export interface SystemContext {
  readonly sourcePage: SourcePage | null;
  readonly browser: string | null;
  readonly os: string | null;
  readonly viewport: Viewport | null;
  readonly language: string | null;
  readonly widgetVersion: string | null;
}

/** What a request says of its system context, as the wire shaped it; every member optional and nothing trusted yet. */
export interface SystemContextInput {
  readonly sourcePage?: { readonly url: string; readonly title?: string | undefined } | undefined;
  readonly browser?: string | undefined;
  readonly os?: string | undefined;
  readonly viewport?: { readonly width: number; readonly height: number } | undefined;
  readonly language?: string | undefined;
  readonly widgetVersion?: string | undefined;
}

/**
 * The system context the ticket keeps, or `null` when nothing is left of it. It never refuses: what it may not keep is DROPPED, member by member, so a ticket is
 * never refused because of its context (ADR-0118 §8). The address keeps only `origin + pathname` of an `https` page, or an `http` one on loopback (the same rule
 * as an allowed origin of the widget, ADR-0044); the texts are trimmed, kept in NFC on one line and cut at their limits; a viewport is whole pixels from 1 to 100000.
 * Whether the page's origin is one the widget allows is the application's (`isSourcePageFrom`): the domain does not know the widget's configuration.
 */
export function cleanSystemContext(input: SystemContextInput | undefined): SystemContext | null {
  if (input === undefined) return null;
  return nonEmpty({
    sourcePage: input.sourcePage === undefined ? null : cleanSourcePage(input.sourcePage.url, input.sourcePage.title),
    browser: cleanText(input.browser, MAX_BROWSER),
    os: cleanText(input.os, MAX_OS),
    viewport: cleanViewport(input.viewport),
    language: cleanText(input.language, MAX_LANGUAGE),
    widgetVersion: cleanText(input.widgetVersion, MAX_WIDGET_VERSION),
  });
}

/** The context without its source page (its origin is not one the widget allows), or `null` when nothing else is left. */
export function withoutSourcePage(context: SystemContext): SystemContext | null {
  return nonEmpty({ ...context, sourcePage: null });
}

/**
 * Whether the page comes from one of the origins a widget allows (ADR-0044), with the rule of the CORS of the customer routes: its origin, normalized, is in the
 * list exactly as the list keeps it; an empty list allows none.
 */
export function isSourcePageFrom(page: SourcePage, allowedOrigins: readonly string[]): boolean {
  const origin = originOf(page.url);
  return origin !== undefined && allowedOrigins.includes(origin);
}

function cleanSourcePage(raw: string, rawTitle: string | undefined): SourcePage | null {
  const url = cleanUrl(raw);
  return url === undefined ? null : { url, title: cleanText(rawTitle, MAX_SOURCE_PAGE_TITLE) };
}

function cleanUrl(raw: string): string | undefined {
  const typed = raw.trim();
  if (typed === '' || typed.length > MAX_SOURCE_PAGE_URL) return undefined;
  let url: URL;
  try {
    url = new URL(typed);
  } catch {
    return undefined;
  }
  const origin = normalizeOrigin(url.origin); // https, or http on loopback; never an opaque origin (`data:`, `javascript:`, `file:`)
  if (origin === undefined) return undefined;
  const kept = `${origin}${url.pathname}`; // no query string, fragment or credentials
  return kept.length > MAX_SOURCE_PAGE_URL ? undefined : kept;
}

function originOf(url: string): string | undefined {
  try {
    return normalizeOrigin(new URL(url).origin);
  } catch {
    return undefined;
  }
}

function cleanText(raw: string | undefined, max: number): string | null {
  if (raw === undefined) return null;
  const text = raw.normalize('NFC').replace(CONTROL_OR_SEPARATOR, ' ').replace(/\s+/gu, ' ').trim();
  if (text === '') return null;
  return [...text].slice(0, max).join('').trim();
}

function cleanViewport(raw: SystemContextInput['viewport']): Viewport | null {
  if (raw === undefined) return null;
  const side = (value: number): boolean => Number.isSafeInteger(value) && value >= 1 && value <= MAX_VIEWPORT_SIDE;
  return side(raw.width) && side(raw.height) ? { width: raw.width, height: raw.height } : null;
}

function nonEmpty(context: SystemContext): SystemContext | null {
  const { sourcePage, browser, os, viewport, language, widgetVersion } = context;
  return sourcePage === null && browser === null && os === null && viewport === null && language === null && widgetVersion === null ? null : context;
}
