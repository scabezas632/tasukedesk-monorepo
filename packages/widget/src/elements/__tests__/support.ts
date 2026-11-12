import { vi } from 'vitest';
import type { CustomerTicketListItem, CustomerTicketView } from '@tasuke/sdk';
import type { WidgetAppearance } from '../../api/appearance.js';

export interface StubbedCall {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

type Answer = Response | (() => Response) | ((call: StubbedCall) => Response);

const problem = (status: number, code: string): Response =>
  new Response(JSON.stringify({ type: 'https://errors.example.test/x', title: code, status, detail: 'x', instance: '/v1/x', code }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });

export const respond = {
  json: (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  problem,
};

const APPEARANCE_PATH = '/v1/widget/appearance';

/**
 * Replaces `fetch` for one test. `routes` maps "METHOD /path" (query included when it matters, else matched on the path) to
 * an answer; each route answers in order and repeats its last answer. Unknown routes answer 404. The appearance read is recorded in
 * `appearanceCalls`, not in `calls`.
 */
export function stubApi(routes: Record<string, Answer | Answer[]>) {
  const calls: StubbedCall[] = [];
  const appearanceCalls: StubbedCall[] = [];
  const queues = new Map(Object.entries(routes).map(([key, answer]) => [key, Array.isArray(answer) ? [...answer] : [answer]]));
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const call: StubbedCall = { method: init?.method ?? 'GET', path: `${url.pathname}${url.search}`, body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined };
    // Every element reads its product's appearance on connect (ADR-0107 point 18): kept apart, so the calls of a view stay what the view asks for.
    (url.pathname === APPEARANCE_PATH ? appearanceCalls : calls).push(call);
    const queue = queues.get(`${call.method} ${call.path}`) ?? queues.get(`${call.method} ${url.pathname}`);
    if (queue === undefined || queue.length === 0) return problem(404, 'NOT_FOUND');
    const answer = queue.length > 1 ? queue.shift() : queue[0];
    if (answer === undefined) return problem(404, 'NOT_FOUND');
    return Promise.resolve(typeof answer === 'function' ? answer(call) : answer.clone());
  });
  vi.stubGlobal('fetch', fetch);
  return { calls, appearanceCalls, fetch };
}

export const ids = {
  a: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c01',
  b: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c02',
  c: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1c03',
  m1: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1d01',
  m2: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1d02',
  m3: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1d03',
};

export const listItem = (id: string, number: string, createdAt: string, origin: CustomerTicketListItem['origin'] = null, extra: Partial<Pick<CustomerTicketListItem, 'subject' | 'statusCategory' | 'solvedAt'>> = {}): CustomerTicketListItem => ({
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
  element.setAttribute('product-key', 'prod-1');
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
