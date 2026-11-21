import type { SystemContextRequest } from '@tasuke/sdk';
import { WIDGET_VERSION } from './widget-version.js';

/** The longest value of each member the API accepts (`systemContextRequestSchema`); a longer one would refuse the ticket, so the widget cuts it. */
const MAX = { url: 2000, title: 200, browser: 60, os: 60, language: 35, widgetVersion: 40 } as const;
const MAX_VIEWPORT_SIDE = 100_000;

/** One brand of the User-Agent Client Hints (`navigator.userAgentData.brands`). */
interface Brand {
  readonly brand: string;
  readonly version: string;
}

/** What the widget reads of `navigator`: the user agent only to summarize it, never to send it. */
export interface NavigatorSource {
  readonly userAgent: string;
  readonly language?: string | undefined;
  readonly userAgentData?: { readonly brands?: readonly Brand[] | undefined; readonly platform?: string | undefined } | undefined;
}

/** Everything the system context is built from, injectable so the builder stays pure. */
export interface SystemContextSources {
  readonly location: { readonly href: string };
  readonly title: string;
  readonly navigator: NavigatorSource;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly widgetVersion: string;
}

/** The first `max` UTF-16 units of a trimmed value (the unit the API counts), never ending in half a character; `undefined` when nothing is left. */
function clip(value: string | undefined, max: number): string | undefined {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') return undefined;
  let cut = trimmed.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  if (cut.length < trimmed.length && last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
  return cut === '' ? undefined : cut;
}

/** A web address with neither its query string nor its fragment, where tokens, e-mails and sensitive ids travel (golden rule 7); `undefined` for anything but `http(s)`. */
function cleanUrl(value: string, base?: string): string | undefined {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  return `${url.origin}${url.pathname}`;
}

/** The page the ticket is opened from: the host's `source-page` when it is a web address or a path, else the real page. */
function sourcePageOf(sources: SystemContextSources, sourcePage: string | undefined): SystemContextRequest['sourcePage'] {
  const page = cleanUrl(sources.location.href);
  const chosen = sourcePage?.trim() ? (cleanUrl(sourcePage.trim(), page) ?? page) : page;
  const url = clip(chosen, MAX.url);
  if (url === undefined) return undefined;
  const title = clip(sources.title, MAX.title);
  return title === undefined ? { url } : { url, title };
}

/** Browser names of the client hints, in the order they win: Edge and Opera also list Chromium, and Chrome is Chromium too. */
const HINT_BRANDS: ReadonlyArray<readonly [string, string]> = [
  ['Microsoft Edge', 'Edge'],
  ['Opera', 'Opera'],
  ['Google Chrome', 'Chrome'],
  ['Chromium', 'Chromium'],
];

/** Browsers of the user agent, in the order they are tried: Edge, Opera and the iOS browsers also say Chrome or Safari. */
const UA_BROWSERS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bEdg(?:e|A|iOS)?\/(\d+)/, 'Edge'],
  [/\bOPR\/(\d+)/, 'Opera'],
  [/\b(?:Firefox|FxiOS)\/(\d+)/, 'Firefox'],
  [/\b(?:Chrome|CriOS)\/(\d+)/, 'Chrome'],
  [/\bVersion\/(\d+)(?:\.\d+)*.*\bSafari\//, 'Safari'],
];

/** Systems of the user agent, in the order they are tried: iOS says «like Mac OS X», Android and ChromeOS say Linux. */
const UA_SYSTEMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Windows/, 'Windows'],
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Macintosh|Mac OS X/, 'macOS'],
  [/Linux/, 'Linux'],
];

function hintedBrowser(brands: readonly Brand[] | undefined): string | undefined {
  for (const [brand, name] of HINT_BRANDS) {
    const found = brands?.find((candidate) => candidate.brand === brand);
    if (found !== undefined) return `${name} ${found.version}`.trim();
  }
  return undefined;
}

function hintedOs(platform: string | undefined): string | undefined {
  const value = platform?.trim();
  if (!value) return undefined;
  return value === 'Chrome OS' ? 'ChromeOS' : value;
}

/** «Chrome 131» and «Windows», from the client hints when the browser offers them, else from a small reading of the user agent; never the user agent itself. */
export function browserAndOs(navigator: NavigatorSource): { browser?: string; os?: string } {
  const agent = navigator.userAgent;
  let browser = hintedBrowser(navigator.userAgentData?.brands);
  if (browser === undefined) {
    for (const [pattern, name] of UA_BROWSERS) {
      const match = pattern.exec(agent);
      if (match !== null) {
        browser = `${name} ${match[1] ?? ''}`.trim();
        break;
      }
    }
  }
  const os = hintedOs(navigator.userAgentData?.platform) ?? UA_SYSTEMS.find(([pattern]) => pattern.test(agent))?.[1];
  const shortBrowser = clip(browser, MAX.browser);
  const shortOs = clip(os, MAX.os);
  return { ...(shortBrowser === undefined ? {} : { browser: shortBrowser }), ...(shortOs === undefined ? {} : { os: shortOs }) };
}

const side = (value: number): number | undefined => {
  const rounded = Math.round(value);
  return Number.isFinite(rounded) && rounded >= 1 && rounded <= MAX_VIEWPORT_SIDE ? rounded : undefined;
};

/**
 * ADR-0118 §8: the system context of a new ticket, from what the page says at this moment. The page is `origin + pathname` (or the host's
 * `source-page`, cleaned the same way), never its query string or fragment; the browser and system are a summary, never the user agent. Every text
 * is cut to what the API accepts, and what is not known is left out; `undefined` when nothing is known.
 */
export function systemContextOf(sources: SystemContextSources, sourcePage?: string): SystemContextRequest | undefined {
  const page = sourcePageOf(sources, sourcePage);
  const { browser, os } = browserAndOs(sources.navigator);
  const width = side(sources.viewport.width);
  const height = side(sources.viewport.height);
  const language = clip(sources.navigator.language, MAX.language);
  const widgetVersion = clip(sources.widgetVersion, MAX.widgetVersion);
  const context: SystemContextRequest = {
    ...(page === undefined ? {} : { sourcePage: page }),
    ...(browser === undefined ? {} : { browser }),
    ...(os === undefined ? {} : { os }),
    ...(width === undefined || height === undefined ? {} : { viewport: { width, height } }),
    ...(language === undefined ? {} : { language }),
    ...(widgetVersion === undefined ? {} : { widgetVersion }),
  };
  return Object.keys(context).length === 0 ? undefined : context;
}

/** The system context of this page, read when the customer sends (so a route change of a single-page application is reflected). */
export function currentSystemContext(sourcePage?: string): SystemContextRequest | undefined {
  return systemContextOf(
    {
      location: { href: location.href },
      title: document.title,
      navigator, // its user agent is only read to summarize it
      viewport: { width: innerWidth, height: innerHeight },
      widgetVersion: WIDGET_VERSION,
    },
    sourcePage,
  );
}
