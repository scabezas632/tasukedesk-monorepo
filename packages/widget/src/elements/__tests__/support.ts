import { vi } from 'vitest';
import type { CustomerTicketListItem, CustomerTicketView } from '@tasuke/sdk';
import type { WidgetAppearance } from '../../api/appearance.js';

// The specs read Spanish copy without `lang`, which follows the browser (ADR-0172 §2): this one speaks Spanish.
Object.defineProperty(navigator, 'languages', { configurable: true, get: () => ['es-CL', 'es'] });

export interface StubbedCall {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

type Answer = Response | (() => Response) | ((call: StubbedCall) => Response);

const problem = (status: number, code: string, extensions: Readonly<Record<string, unknown>> = {}): Response =>
  new Response(JSON.stringify({ type: 'https://errors.example.test/x', title: code, status, detail: 'x', instance: '/v1/x', code, ...extensions }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });

export const respond = {
  json: (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  problem,
};

const APPEARANCE_PATH = '/v1/widget/appearance';
const ATTACHMENT_RULES_PATH = '/v1/me/attachments/rules';
const BULLETINS_PATH = '/v1/me/bulletins';

/**
 * Replaces `fetch` for one test. `routes` maps "METHOD /path" (query included when it matters, else matched on the path) to
 * an answer; each route answers in order and repeats its last answer. Unknown routes answer 404. The appearance read is recorded in
 * `appearanceCalls`, the one of the attachment rules in `ruleCalls` and those of the published incidents in `bulletinCalls`, not in `calls`.
 */
export function stubApi(routes: Record<string, Answer | Answer[]>) {
  const calls: StubbedCall[] = [];
  const appearanceCalls: StubbedCall[] = [];
  const ruleCalls: StubbedCall[] = [];
  const bulletinCalls: StubbedCall[] = [];
  /** Every request as it was sent: the only place with the `language` asked for (ADR-0172), which `calls` leaves out so a view's calls read the same in any language. */
  const urls: string[] = [];
  const queues = new Map(Object.entries(routes).map(([key, answer]) => [key, Array.isArray(answer) ? [...answer] : [answer]]));
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const sentBody = init?.body;
    // An upload (ADR-0111) is recorded by the name of its file, never its bytes.
    const body = typeof sentBody === 'string' ? (JSON.parse(sentBody) as unknown) : sentBody instanceof FormData ? { file: (sentBody.get('file') as File | null)?.name } : undefined;
    const sent = `${url.pathname}${url.search}`;
    const rest = new URLSearchParams(url.search);
    rest.delete('language');
    const call: StubbedCall = { method: init?.method ?? 'GET', path: rest.size === 0 ? url.pathname : `${url.pathname}?${rest.toString()}`, body };
    urls.push(`${call.method} ${sent}`);
    // Every element reads its product's appearance on connect (ADR-0107 point 18): kept apart, so the calls of a view stay what the view asks for.
    // So are what a form with files reads of the installation (ADR-0162 §3) and the incidents the home and the form read (ADR-0173 §4).
    const kept = { [APPEARANCE_PATH]: appearanceCalls, [ATTACHMENT_RULES_PATH]: ruleCalls, [BULLETINS_PATH]: bulletinCalls }[url.pathname] ?? calls;
    kept.push(call);
    const queue = queues.get(`${call.method} ${sent}`) ?? queues.get(`${call.method} ${call.path}`) ?? queues.get(`${call.method} ${url.pathname}`);
    if (queue === undefined || queue.length === 0) return problem(404, 'NOT_FOUND');
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    if (answer === undefined) return problem(404, 'NOT_FOUND');
    return Promise.resolve(typeof answer === 'function' ? answer({ ...call, path: sent }) : answer.clone());
  });
  vi.stubGlobal('fetch', fetch);
  return { calls, appearanceCalls, ruleCalls, bulletinCalls, urls, fetch };
}

export const ids = {
  a: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c01',
  b: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c02',
  c: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c03',
  m1: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1d01',
  m2: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1d02',
  m3: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1d03',
};

export const listItem = (id: string, number: string, createdAt: string, origin: CustomerTicketListItem['origin'] = null, extra: Partial<Pick<CustomerTicketListItem, 'subject' | 'statusCategory' | 'solvedAt' | 'aliasLabel'>> = {}): CustomerTicketListItem => ({
  id,
  number,
  createdAt,
  origin,
  subject: 'No puedo subir el libro de obra',
  statusCategory: 'NEW',
  ...extra,
});

export const ticketView = (overrides: Partial<CustomerTicketView> = {}): CustomerTicketView => ({
  id: ids.a,
  number: 'OBR-1042',
  createdAt: '2026-10-12T12:14:00.000Z',
  subject: 'No puedo subir el libro de obra',
  statusCategory: 'WAITING_CUSTOMER',
  viewer: 'CONTACT',
  messages: [
    { id: ids.m1, author: 'CUSTOMER', body: 'Al subir el libro de obra se queda cargando.', createdAt: '2026-10-12T12:14:00.000Z' },
    { id: ids.m2, author: 'SUPPORT', body: '¿Qué versión tienes?\nLa ves en Perfil.', createdAt: '2026-10-13T11:02:00.000Z' },
  ],
  ...overrides,
});

/** Mounts a widget element connected to the stubbed API, waits for its first load. */
export async function mount<T extends HTMLElement & { updateComplete: Promise<boolean> }>(
  tag: string,
  attributes: Record<string, string> = {},
): Promise<T> {
  const element = document.createElement(tag) as T & { getToken?: unknown };
  element.setAttribute('api-url', 'https://desk.example.test');
  if (!('group-key' in attributes)) element.setAttribute('product-key', 'prod-1'); // a group's widget (ADR-0116 §2) names no product
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.getToken = () => 'customer-token'; // a fresh function per element: a client (and a token) of its own
  document.body.append(element);
  await settle(element);
  return element;
}

/** Lets pending requests answer and the element re-render. */
export async function settle(element: { updateComplete: Promise<boolean> }): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await element.updateComplete;
  }
}

export const shadow = (element: Element): ShadowRoot => element.shadowRoot as ShadowRoot;
export const text = (element: Element | null | undefined): string => (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
export const part = (element: Element, name: string): HTMLElement | null => shadow(element).querySelector<HTMLElement>(`[part~="${name}"]`);
export const parts = (element: Element, name: string): HTMLElement[] => [...shadow(element).querySelectorAll<HTMLElement>(`[part~="${name}"]`)];
export const focused = (element: Element): Element | null => shadow(element).activeElement;

export async function click(element: HTMLElement & { updateComplete: Promise<boolean> }, target: HTMLElement | null | undefined): Promise<void> {
  if (target === null || target === undefined) throw new Error('Nothing to click');
  target.click();
  await settle(element);
}

/** An answer that never comes. */
export const never = (): Response => new Promise<Response>(() => undefined) as unknown as Response;

/** Answers given later, when the test says. */
export function held(): { readonly answer: () => Response; readonly waiting: Array<(response: Response) => void> } {
  const waiting: Array<(response: Response) => void> = [];
  return { answer: () => new Promise<Response>((resolve) => waiting.push(resolve)) as unknown as Response, waiting };
}

/** Records `tasuke:*` events seen on the document. */
export function recordEvents(...names: string[]): Array<{ type: string; detail: unknown }> {
  const seen: Array<{ type: string; detail: unknown }> = [];
  for (const name of names) document.addEventListener(name, (event) => seen.push({ type: event.type, detail: (event as CustomEvent).detail }));
  return seen;
}

/** One palette of a resolved appearance, with the header on the accent and the default edge. */
export const paletteOf = (accent: string) => ({ accent, accentInk: '#ffffff', ink: '#111827', surface: '#ffffff', edge: '#868991', headerBackground: accent, headerInk: '#ffffff' });

/**
 * A resolved appearance as `GET /v1/widget/appearance` answers it (ADR-0107 point 18): a teal accent, everything else the Tasuke default. It leaves out
 * `productName`, as an older API does, so the unnamed fallback is the default; a test that needs the name passes it.
 */
export const anAppearance = (overrides: Partial<WidgetAppearance> = {}): WidgetAppearance => ({
  colors: {
    light: paletteOf('#0f766e'),
    dark: { ...paletteOf('#5eead4'), accentInk: '#12172b', headerInk: '#12172b', ink: '#e8eaf4', surface: '#12172b', edge: '#7f8392' },
  },
  font: 'brand',
  logo: { light: null, dark: null },
  radius: 10,
  seal: true,
  tasu: true,
  theme: 'light',
  variant: 'case',
  ...overrides,
});

/**
 * Replaces `XMLHttpRequest`, which the widget uploads files with (ADR-0111 §6: it reports the progress of an upload, `fetch` does not), by one that hands each
 * request to the stubbed `fetch`, so an upload answers from the same routes as every other call. With `FakeXhr.hold`, each request stays open (in
 * `FakeXhr.pending`) until the test reports its progress and `release()`s it.
 */
export class FakeXhr {
  static hold = false;
  static readonly pending: FakeXhr[] = [];
  readonly upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  responseText = '';
  aborted = false;
  private method = 'GET';
  private url = '';
  private readonly headers = new Headers();
  private responseHeaders = new Headers();
  private body: FormData | undefined;

  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string): void {
    this.headers.set(name, value);
  }

  getResponseHeader(name: string): string | null {
    return this.responseHeaders.get(name);
  }

  send(body: FormData): void {
    this.body = body;
    FakeXhr.pending.push(this);
    if (!FakeXhr.hold) void this.release();
  }

  /** Reports how much of the file went out, from 0 to 1. */
  progress(fraction: number): void {
    this.upload.onprogress?.({ lengthComputable: true, loaded: fraction * 100, total: 100 });
  }

  async release(): Promise<void> {
    FakeXhr.pending.splice(FakeXhr.pending.indexOf(this), 1);
    if (this.aborted) return;
    this.progress(1);
    const response = await fetch(this.url, { method: this.method, headers: this.headers, ...(this.body === undefined ? {} : { body: this.body }) });
    if (this.aborted) return;
    this.status = response.status;
    this.responseText = await response.text();
    this.responseHeaders = response.headers;
    this.onload?.();
  }

  abort(): void {
    this.aborted = true;
    const index = FakeXhr.pending.indexOf(this);
    if (index >= 0) FakeXhr.pending.splice(index, 1);
    this.onabort?.();
  }
}

/** Installs `FakeXhr` for one test (`vi.unstubAllGlobals()` takes it away). */
export function stubXhr(options: { readonly hold?: boolean } = {}): typeof FakeXhr {
  FakeXhr.hold = options.hold ?? false;
  FakeXhr.pending.length = 0;
  vi.stubGlobal('XMLHttpRequest', FakeXhr);
  return FakeXhr;
}
