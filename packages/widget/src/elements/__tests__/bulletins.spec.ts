import type { CustomerBulletin } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../launcher.js';
import '../my-tickets.js';
import '../new-ticket.js';
import type { TasukeLauncher } from '../launcher.js';
import type { TasukeMyTickets } from '../my-tickets.js';
import type { TasukeNewTicket } from '../new-ticket.js';
import { click, focused, held, listItem, ids, mount, part, parts, recordEvents, respond, settle, shadow, stubApi, text } from './support.js';

process.env['TZ'] = 'UTC';
const NOW = new Date('2026-12-26T12:00:00.000Z');
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'], now: NOW });
});

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const update = (n: number, stage: CustomerBulletin['stage'], at: string, body: string, edited = false): CustomerBulletin['updates'][number] => ({
  id: `0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e0${n}`,
  stage,
  text: body,
  at,
  edited,
});

const down: CustomerBulletin = {
  id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01',
  kind: 'INCIDENT',
  title: 'No se puede ingresar',
  stage: 'IDENTIFIED',
  components: [
    { name: 'Ingreso', groupName: null, impact: 'DOWN' },
    { name: 'App Onsite', groupName: null, impact: 'DEGRADED' },
  ],
  startedAt: '2026-12-26T09:12:00.000Z',
  schedule: null,
  publishedAt: '2026-12-26T09:12:00.000Z',
  closedAt: null,
  affected: false,
  updates: [update(2, 'IDENTIFIED', '2026-12-26T10:40:00.000Z', 'Encontramos la causa.', true), update(1, 'INVESTIGATING', '2026-12-26T09:12:00.000Z', 'Estamos buscando <b>la causa</b>.')],
};

const slow: CustomerBulletin = {
  ...down,
  id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f02',
  title: 'Los reportes tardan',
  stage: 'MONITORING',
  components: [{ name: 'Reportes', groupName: 'iBuilder', impact: 'DEGRADED' }],
  updates: [update(3, 'MONITORING', '2026-12-26T11:05:00.000Z', 'Vemos una mejora.')],
};

const resolved: CustomerBulletin = {
  ...down,
  id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f03',
  title: 'No llegaban los correos',
  stage: 'RESOLVED',
  closedAt: '2026-12-26T11:17:00.000Z',
  updates: [update(4, 'RESOLVED', '2026-12-26T11:17:00.000Z', 'Ya funciona.')],
};

const planned: CustomerBulletin = {
  ...down,
  id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f04',
  kind: 'MAINTENANCE',
  title: 'Mantención de documentos',
  stage: 'SCHEDULED',
  components: [{ name: 'Documentos', groupName: null, impact: null }],
  startedAt: null,
  schedule: { startsAt: '2027-01-02T22:00:00.000Z', endsAt: '2027-01-02T23:30:00.000Z' },
  updates: [update(5, 'SCHEDULED', '2026-12-26T11:30:00.000Z', 'No vas a poder subir documentos mientras dure.')],
};
const running = (endsAt: string): CustomerBulletin => ({ ...planned, stage: 'IN_PROGRESS', schedule: { startsAt: '2026-12-26T11:00:00.000Z', endsAt } });
const finished = (closedAt: string): CustomerBulletin => ({ ...planned, stage: 'FINISHED', closedAt });

const listed = (...items: unknown[]) => respond.json({ items });
const tickets = respond.json({ items: [listItem(ids.a, 'OBR-1', '2026-12-20T10:00:00.000Z')], nextCursor: null });
const stub = (bulletins: ReturnType<typeof respond.json> | ReturnType<typeof respond.json>[]) =>
  stubApi({ 'GET /v1/me/bulletins': bulletins, 'GET /v1/me/tickets': tickets });
const home = (attributes: Record<string, string> = {}) => mount<TasukeMyTickets>('tasuke-my-tickets', { layout: 'home', ...attributes });
const form = (attributes: Record<string, string> = {}) => mount<TasukeNewTicket>('tasuke-new-ticket', attributes);
async function tick(element: { updateComplete: Promise<boolean> }, ms = MINUTE): Promise<void> {
  vi.advanceTimersByTime(ms);
  await settle(element);
}
const news = (element: Element) => text(part(element, 'bulletin-news'));
const card = (element: Element) => part(element, 'bulletin-card');

describe('the incidents on the home', () => {
  it('shows the first open incident above «Nueva consulta»: worst impact, last update, title, components and «Ver novedades»', async () => {
    const api = stub(listed(down));
    const element = await home();
    expect(api.bulletinCalls).toHaveLength(1);
    const section = part(element, 'bulletins') as HTMLElement;
    expect(section.getAttribute('aria-label')).toBe('Estado del servicio');
    expect(text(part(element, 'bulletin-impact'))).toBe('Caído');
    expect(text(part(element, 'bulletin-stage'))).toBe('Identificado, 10:40');
    expect(text(part(element, 'bulletin-title'))).toBe('No se puede ingresar');
    expect(text(part(element, 'bulletin-components'))).toBe('Ingreso, App Onsite');
    expect(text(part(element, 'bulletin-text'))).toBe('Encontramos la causa.');
    expect(text(part(element, 'bulletin-open'))).toBe('Ver novedades');
    const newTicket = part(element, 'new-ticket') as HTMLElement;
    expect(section.compareDocumentPosition(newTicket) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps «Nueva consulta» right after them for a customer with no requests yet', async () => {
    stubApi({ 'GET /v1/me/bulletins': listed(down), 'GET /v1/me/tickets': respond.json({ items: [], nextCursor: null }) });
    const element = await home();
    const homeCard = part(element, 'home-card') as HTMLElement;
    expect(homeCard.firstElementChild).toBe(part(element, 'new-ticket'));
  });

  it('keeps «Nueva consulta» right after them, before the request that waits for the customer', async () => {
    const waiting = { items: [listItem(ids.b, 'OBR-1042', '2026-10-13T10:00:00.000Z', null, { statusCategory: 'WAITING_CUSTOMER' })], nextCursor: null };
    stubApi({ 'GET /v1/me/bulletins': listed(down), 'GET /v1/me/tickets': respond.json(waiting) });
    const homeCard = part(await home(), 'home-card') as HTMLElement;
    expect([...homeCard.children].map((child) => child.getAttribute('part'))).toEqual(['new-ticket', 'waiting-ticket']);
    stubApi({ 'GET /v1/me/bulletins': listed(), 'GET /v1/me/tickets': respond.json(waiting) });
    expect((part(await home(), 'home-card') as HTMLElement).lastElementChild?.getAttribute('part')).toBe('new-ticket');
  });

  it('collapses every other open incident into a line, and names the group of a component when the API gives it', async () => {
    stub(listed(down, slow));
    const element = await home();
    expect(parts(element, 'bulletin-card')).toHaveLength(1);
    const line = part(element, 'bulletin-line') as HTMLElement;
    expect(line.tagName).toBe('BUTTON');
    expect(text(line)).toContain('Los reportes tardan');
    expect(text(line)).toContain('Con problemas');
    await click(element, line);
    expect(text(part(element, 'bulletin-components'))).toBe('iBuilder · Reportes');
  });

  it('draws an incident resolved in the last 24 hours as one line that opens its detail', async () => {
    stub(listed(resolved));
    const element = await home();
    expect(card(element)).toBeNull();
    const line = part(element, 'bulletin-resolved') as HTMLElement;
    expect(text(line)).toBe('No llegaban los correos Resuelto a las 11:17');
    await click(element, line);
    expect(text(part(element, 'bulletin-detail'))).toContain('Ya funciona.');
  });

  it('says the day when it was not today', async () => {
    stub(listed({ ...down, updates: [update(2, 'IDENTIFIED', '2026-12-25T23:10:00.000Z', 'x')] }, { ...resolved, closedAt: '2026-12-25T22:00:00.000Z' }));
    const element = await home();
    expect(text(part(element, 'bulletin-stage'))).toBe('Identificado, 25 dic, 23:10');
    expect(text(part(element, 'bulletin-resolved'))).toContain('Resuelto el 25 dic a las 22:00');
  });

  it('writes in English', async () => {
    stub(listed(down));
    const element = await home({ lang: 'en' });
    expect(text(part(element, 'bulletin-impact'))).toBe('Down');
    expect(text(part(element, 'bulletin-open'))).toBe('See updates');
  });

  it('shows in the full list a host embeds by itself', async () => {
    stub(listed(down));
    const element = await mount<TasukeMyTickets>('tasuke-my-tickets');
    expect(card(element)).not.toBeNull();
  });

  it('works through a group key', async () => {
    const api = stub(listed(down));
    const element = await home({ 'group-key': 'grp-1' });
    expect(api.bulletinCalls).toHaveLength(1);
    expect(card(element)).not.toBeNull();
  });

  it('renders the text as text, never as HTML', async () => {
    stub(listed({ ...down, updates: [down.updates[1]] }));
    const element = await home();
    expect(text(part(element, 'bulletin-text'))).toBe('Estamos buscando <b>la causa</b>.');
    expect(shadow(element).querySelector('b')).toBeNull();
  });

  it('tolerates a stage and an impact it does not know, and leaves out a kind it does not know', async () => {
    stub(listed({ ...down, stage: 'NEW_STAGE', components: [{ name: 'Ingreso', groupName: null, impact: 'NEW_IMPACT' }], updates: [{ ...down.updates[0], stage: 'NEW_STAGE' }] }, { ...slow, kind: 'NEWS', startedAt: null }));
    const element = await home();
    expect(text(part(element, 'bulletin-impact'))).toBe('Incidente');
    expect(text(part(element, 'bulletin-stage'))).toBe('10:40');
    expect(part(element, 'bulletin-line')).toBeNull();
  });

  it.each([
    ['a refusal', () => respond.problem(403, 'FORBIDDEN')],
    ['a 401', () => respond.problem(401, 'CUSTOMER_AUTHENTICATION_FAILED')],
    ['an API without the route', () => respond.problem(404, 'NOT_FOUND')],
    ['another shape', () => respond.json({ bulletins: [] })],
    ['an item of another shape', () => respond.json({ items: [{ id: 'x' }] })],
  ])('shows nothing and says nothing on %s', async (_, answer) => {
    stub(answer());
    const element = await home();
    expect(part(element, 'bulletins')).toBeNull();
    expect(news(element)).toBe('');
    expect(part(element, 'error')).toBeNull();
    expect(part(element, 'new-ticket')).not.toBeNull();
  });

  it('keeps what was on screen until a reading succeeds', async () => {
    stub([listed(down), respond.problem(500, 'INTERNAL'), listed()]);
    const element = await home();
    await tick(element);
    expect(card(element)).not.toBeNull();
    await tick(element);
    expect(card(element)).toBeNull();
  });

  it('reads again every minute while on the page, and not while its panel is closed', async () => {
    const api = stub(listed(down));
    const element = await home();
    await tick(element);
    expect(api.bulletinCalls).toHaveLength(2);
    Object.defineProperty(element, 'checkVisibility', { configurable: true, value: () => false });
    await tick(element);
    expect(api.bulletinCalls).toHaveLength(2);
    element.remove();
    vi.advanceTimersByTime(MINUTE * 3);
    expect(api.bulletinCalls).toHaveLength(2);
  });

  it('announces a new incident once, never again on each poll, and nothing for a resolved one', async () => {
    stub([listed(down, resolved), listed(down), listed(slow, down)]);
    const element = await home();
    const region = part(element, 'bulletin-news') as HTMLElement;
    expect(region.getAttribute('role')).toBe('status');
    expect(news(element)).toBe('Aviso de servicio: No se puede ingresar. Caído.');
    const seen: string[] = [];
    new MutationObserver(() => seen.push(news(element))).observe(region, { childList: true, characterData: true, subtree: true });
    await tick(element);
    expect(seen).toEqual([]);
    await tick(element);
    expect(news(element)).toBe('Aviso de servicio: Los reportes tardan. Con problemas.');
  });

  it('opens the detail with focus on its title, the updates newest first, and goes back where it was', async () => {
    const events = recordEvents('tasuke:bulletin-opened', 'tasuke:bulletin-closed', 'tasuke:new-ticket-requested');
    stub(listed(down));
    const element = await home();
    await click(element, part(element, 'bulletin-open'));
    expect(focused(element)).toBe(part(element, 'bulletin-title'));
    expect(text(part(element, 'bulletin-since'))).toBe('Desde las 09:12');
    expect(parts(element, 'bulletin-update').map((item) => text(item))).toEqual([
      'Identificado 10:40 Editada Encontramos la causa.',
      'Investigando 09:12 Estamos buscando <b>la causa</b>.',
    ]);
    expect(part(element, 'new-ticket')).toBeNull();
    await click(element, part(element, 'bulletin-request'));
    await click(element, part(element, 'bulletin-back'));
    expect(focused(element)).toBe(part(element, 'bulletin-open'));
    expect(events.map((event) => event.type)).toEqual(['tasuke:bulletin-opened', 'tasuke:new-ticket-requested', 'tasuke:bulletin-closed']);
  });

  it('names the incident in the request opened from its detail, and none in «Nueva consulta»', async () => {
    const events = recordEvents('tasuke:new-ticket-requested');
    stub(listed(down));
    const element = await home();
    await click(element, part(element, 'new-ticket'));
    await click(element, part(element, 'bulletin-open'));
    await click(element, part(element, 'bulletin-request'));
    expect(events.map((event) => event.detail)).toEqual([{}, { bulletinId: down.id }]);
  });
});

// ADR-0173 §2, §4 (19B): what is planned is told quietly, after what fails.
describe('the maintenances on the home', () => {
  const line = async (item: unknown, attributes: Record<string, string> = {}) => {
    stub(listed(item));
    return text(part(await home(attributes), 'bulletin-maintenance'));
  };

  it('are one line each after the incidents, with their day and hours, and never a card', async () => {
    stub(listed(down, resolved, planned));
    const element = await home();
    const rows = [...(part(element, 'bulletins') as HTMLElement).children].map((child) => child.getAttribute('part'));
    expect(rows).toEqual(['bulletin-card', 'bulletin-resolved', 'bulletin-maintenance']);
    expect(text(part(element, 'bulletin-maintenance'))).toBe('Mantención de documentos Sábado 2 de enero, 22:00 a 23:30');
    stub(listed(planned));
    expect(card(await home())).toBeNull();
  });

  it.each([
    ['today', '2026-12-26T22:00:00.000Z', '2026-12-26T23:30:00.000Z', 'Hoy, 22:00 a 23:30'],
    ['past midnight', '2027-01-02T22:00:00.000Z', '2027-01-03T02:00:00.000Z', 'Sábado 2 de enero, 22:00 a 02:00'],
    ['for a day or more', '2027-01-02T22:00:00.000Z', '2027-01-03T22:00:00.000Z', 'Sábado 2 de enero, 22:00 al domingo 3 de enero, 22:00'],
  ])('say when it is: %s', async (_, startsAt, endsAt, words) => {
    expect(await line({ ...planned, schedule: { startsAt, endsAt } })).toBe(`Mantención de documentos ${words}`);
  });

  it.each([
    ['until today', running('2026-12-26T13:30:00.000Z'), 'En curso, hasta las 13:30'],
    ['until another day', running('2026-12-27T01:30:00.000Z'), 'En curso, hasta el 27 dic, 01:30'],
    ['past the hour it had to end', running('2026-12-26T11:45:00.000Z'), 'En curso'],
    ['finished today', finished('2026-12-26T01:17:00.000Z'), 'Terminada a la 01:17'],
    ['finished the day before', finished('2026-12-25T22:00:00.000Z'), 'Terminada el 25 dic a las 22:00'],
  ])('say what happens with it: %s', async (_, item, words) => {
    expect(await line(item)).toBe(`Mantención de documentos ${words}`);
  });

  it('are written in English', async () => {
    expect(await line(planned, { lang: 'en' })).toBe('Mantención de documentos Saturday, January 2, 10:00 PM to 11:30 PM');
  });

  it('open their detail: the stage, when it is, what it affects and what the team says', async () => {
    stub(listed(planned));
    const element = await home();
    await click(element, part(element, 'bulletin-maintenance'));
    expect(focused(element)).toBe(part(element, 'bulletin-title'));
    expect(text(part(element, 'bulletin-impact'))).toBe('Mantención programada');
    expect(text(part(element, 'bulletin-since'))).toBe('Sábado 2 de enero, 22:00 a 23:30');
    expect(text(part(element, 'bulletin-components'))).toBe('Documentos');
    expect(text(part(element, 'bulletin-update'))).toBe('Programada 11:30 No vas a poder subir documentos mientras dure.');
    expect(part(element, 'bulletin-request')).not.toBeNull();
  });

  it('are announced once, as an incident is', async () => {
    stub(listed(planned, finished('2026-12-26T11:17:00.000Z')));
    expect(news(await home())).toBe('Aviso de servicio: Mantención de documentos. Sábado 2 de enero, 22:00 a 23:30.');
  });

  it('are left out without their hours', async () => {
    stub(listed({ ...planned, schedule: null }, down));
    const element = await home();
    expect(part(element, 'bulletin-maintenance')).toBeNull();
    expect(card(element)).not.toBeNull();
  });
});

// ADR-0173 §4 (15A, 17A, 18A): said once of an open incident, and it promises nobody an answer.
describe('«Me pasa lo mismo»', () => {
  const route = `/v1/me/bulletins/${down.id}/affected`;
  const done = () => new Response(null, { status: 204 });
  type Answers = Parameters<typeof stubApi>[0][string];
  const saying = (mark: Answers, ...bulletins: Extract<Answers, unknown[]>) => stubApi({ 'GET /v1/me/bulletins': bulletins, 'GET /v1/me/tickets': tickets, [`PUT ${route}`]: mark });
  const button = (element: Element) => part(element, 'bulletin-affected');
  const noted = (element: Element) => part(element, 'bulletin-noted');
  const foot = (element: Element) => [...(part(element, 'bulletin-foot') as HTMLElement).children].map((child) => child.getAttribute('part'));

  it('is said once from the card: a line takes the place of the button, and its focus', async () => {
    const mark = held();
    const api = saying(mark.answer, listed(down));
    const element = await home();
    expect(text(button(element))).toBe('Me pasa lo mismo');
    button(element)?.focus();
    await click(element, button(element));
    expect(button(element)?.getAttribute('aria-disabled')).toBe('true');
    await click(element, button(element));
    mark.waiting[0]?.(done());
    await settle(element);
    expect(api.calls.filter(({ method }) => method === 'PUT').map(({ path }) => path)).toEqual([route]);
    expect(button(element)).toBeNull();
    expect(text(noted(element))).toBe('Anotado, gracias Sigue las novedades aquí. No hace falta que abras una consulta.');
    expect(focused(element)).toBe(noted(element));
    expect(text(part(element, 'bulletin-open'))).toBe('Ver novedades');
  });

  it('is said from the detail, before «Abrir una consulta», and the home knows it', async () => {
    saying(done(), listed(down));
    const element = await home();
    await click(element, part(element, 'bulletin-open'));
    expect(foot(element)).toEqual(['bulletin-affected', 'bulletin-request']);
    await click(element, button(element));
    expect(foot(element)).toEqual(['bulletin-noted', 'bulletin-request']);
    expect(focused(element)).toBe(noted(element));
    await click(element, part(element, 'bulletin-back'));
    expect(noted(element)).not.toBeNull();
  });

  it('shows what the customer had said before, and takes no focus', async () => {
    stub(listed({ ...down, affected: true }));
    const element = await home();
    expect(button(element)).toBeNull();
    expect(noted(element)).not.toBeNull();
    expect(focused(element)).toBeNull();
  });

  it.each([
    ['a resolved incident', { ...resolved, affected: true }, 'bulletin-resolved'],
    ['a maintenance', planned, 'bulletin-maintenance'],
  ])('is not for %s', async (_, item, row) => {
    stub(listed(item));
    const element = await home();
    await click(element, part(element, row));
    expect(foot(element)).toEqual(['bulletin-request']);
  });

  it('stays said when a reading that began before arrives after', async () => {
    const reading = held();
    saying(done(), listed(down), reading.answer);
    const element = await home();
    await tick(element);
    await click(element, button(element));
    reading.waiting[0]?.(listed(down));
    await settle(element);
    expect(noted(element)).not.toBeNull();
  });

  it('leaves the focus where the customer went meanwhile', async () => {
    const mark = held();
    saying(mark.answer, listed(down));
    const element = await home();
    await click(element, button(element));
    await click(element, part(element, 'bulletin-open'));
    mark.waiting[0]?.(done());
    await settle(element);
    expect(noted(element)).not.toBeNull();
    expect(focused(element)).toBe(part(element, 'bulletin-title'));
  });

  it('reads again one that was resolved meanwhile: its green line says it, and holds the focus', async () => {
    saying(respond.problem(409, 'BULLETIN_CLOSED'), listed(down), listed({ ...resolved, id: down.id }));
    const element = await home();
    await click(element, button(element));
    expect(part(element, 'bulletin-affected-error')).toBeNull();
    expect(part(element, 'bulletin-resolved')).not.toBeNull();
    expect(focused(element)).toBe(part(element, 'bulletin-resolved'));
  });

  it('does not hide that one was resolved behind a reading that began before', async () => {
    const [mark, before] = [held(), held()];
    saying(mark.answer, listed(down), before.answer, listed({ ...resolved, id: down.id }));
    const element = await home();
    await click(element, button(element));
    await tick(element);
    mark.waiting[0]?.(respond.problem(409, 'BULLETIN_CLOSED'));
    await settle(element);
    before.waiting[0]?.(listed(down));
    await settle(element);
    expect(part(element, 'bulletin-resolved')).not.toBeNull();
  });

  it('leaves the focus on a new request when its card goes', async () => {
    saying(respond.problem(404, 'BULLETIN_NOT_FOUND'), listed(down), listed());
    const element = await home();
    button(element)?.focus();
    await click(element, button(element));
    expect(card(element)).toBeNull();
    expect(focused(element)).toBe(part(element, 'new-ticket'));
  });

  it('reads again one that is no longer for this customer: its open detail stops offering it', async () => {
    saying(respond.problem(404, 'BULLETIN_NOT_FOUND'), listed(down), listed());
    const element = await home();
    await click(element, part(element, 'bulletin-open'));
    await click(element, button(element));
    expect(foot(element)).toEqual(['bulletin-request']);
    expect(focused(element)).toBe(part(element, 'bulletin-title'));
  });

  it.each([
    ['a failure of the API', respond.problem(500, 'INTERNAL'), 'Algo salió mal de nuestro lado. Inténtalo otra vez en un momento.'],
    ['too many requests', respond.problem(429, 'RATE_LIMITED'), 'Enviaste muchas solicitudes seguidas. Espera un momento e inténtalo otra vez.'],
    ['a refusal of one that is still open', respond.problem(404, 'NOT_FOUND'), 'Algo salió mal de nuestro lado. Inténtalo otra vez en un momento.'],
  ])('says it could not on %s, and may be tried again', async (_, refusal, words) => {
    saying([refusal, done()], listed(down));
    const element = await home();
    button(element)?.focus();
    await click(element, button(element));
    const error = part(element, 'bulletin-affected-error');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(text(error)).toBe(words);
    expect(focused(element)).toBe(button(element));
    await click(element, button(element));
    expect(part(element, 'bulletin-affected-error')).toBeNull();
    expect(noted(element)).not.toBeNull();
  });

  it('says it could not under its line, when another incident took the card meanwhile', async () => {
    const mark = held();
    saying(mark.answer, listed(down), listed(slow, down));
    const element = await home();
    await click(element, button(element));
    await tick(element);
    expect(text(card(element))).toContain('Los reportes tardan');
    mark.waiting[0]?.(respond.problem(500, 'INTERNAL'));
    await settle(element);
    const error = part(element, 'bulletin-affected-error');
    expect(text(error)).toBe('Algo salió mal de nuestro lado. Inténtalo otra vez en un momento.');
    expect(error?.previousElementSibling).toBe(part(element, 'bulletin-line'));
    expect(card(element)?.contains(error)).toBe(false);
  });

  it('is written in English', async () => {
    saying(done(), listed(down));
    const element = await home({ lang: 'en' });
    expect(text(button(element))).toBe('This affects me too');
    await click(element, button(element));
    expect(text(noted(element))).toBe('Noted, thank you Follow the updates here. You do not need to open a request.');
  });
});

describe('the incidents over a new request', () => {
  it('draws one line per open incident that opens in place, and nothing of the resolved ones', async () => {
    stub(listed(down, slow, resolved));
    const element = await form();
    const lines = parts(element, 'bulletin-toggle');
    expect(lines.map((line) => text(line))).toEqual(['No se puede ingresar Caído. Identificado, 10:40', 'Los reportes tardan Con problemas. En observación, 11:05']);
    expect(part(element, 'bulletin-resolved')).toBeNull();
    expect(lines[0]?.getAttribute('aria-expanded')).toBe('false');
    expect(part(element, 'bulletin-text')).toBeNull();
    await click(element, lines[0]);
    expect(lines[0]?.getAttribute('aria-expanded')).toBe('true');
    expect(text(part(element, 'bulletin-text'))).toBe('Encontramos la causa.');
    expect(shadow(element).querySelector(`#${lines[0]?.getAttribute('aria-controls') ?? 'none'}`)).not.toBeNull();
    await click(element, lines[0]);
    expect(part(element, 'bulletin-text')).toBeNull();
  });

  it('draws the maintenances after them, and nothing of a finished one', async () => {
    stub(listed(down, planned, { ...finished('2026-12-26T11:17:00.000Z'), id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f05' }));
    const element = await form();
    const lines = parts(element, 'bulletin-toggle');
    expect(lines.map((line) => text(line))).toEqual(['No se puede ingresar Caído. Identificado, 10:40', 'Mantención de documentos Sábado 2 de enero, 22:00 a 23:30']);
    await click(element, lines[1]);
    expect(text(part(element, 'bulletin-text'))).toBe('No vas a poder subir documentos mientras dure.');
  });

  it('keeps what was typed and the focus when incidents arrive, change and open', async () => {
    stub([respond.problem(500, 'INTERNAL'), listed(down), listed(slow, down)]);
    const element = await form();
    const message = shadow(element).querySelector('textarea') as HTMLTextAreaElement;
    message.value = 'No puedo entrar';
    message.dispatchEvent(new Event('input'));
    message.focus();
    await tick(element);
    expect(parts(element, 'bulletin-toggle')).toHaveLength(1);
    await click(element, part(element, 'bulletin-toggle'));
    await tick(element);
    expect(shadow(element).querySelector('textarea')).toBe(message);
    expect(message.value).toBe('No puedo entrar');
    expect(parts(element, 'bulletin-toggle')).toHaveLength(2);
    expect(part(element, 'submit')?.getAttribute('aria-disabled')).toBe('false');
  });

  it('keeps the focus where it was on a poll', async () => {
    stub([listed(down), listed(slow, down)]);
    const element = await form();
    const subject = shadow(element).querySelector('input#subject') as HTMLInputElement;
    subject.focus();
    await tick(element);
    expect(focused(element)).toBe(subject);
  });
});

// ADR-0173 §4, §5 (16C, 17A): the customer says what they write about, and the request is born linked to it.
describe('a request about one of them', () => {
  type Listed = ReturnType<typeof listed>;
  const sending = (...bulletins: Listed[]) =>
    stubApi({ 'GET /v1/me/bulletins': bulletins, 'GET /v1/me/tickets': tickets, 'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201) });
  const toggles = (element: Element) => parts(element, 'bulletin-toggle');
  const boxes = (element: Element) => [...shadow(element).querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  const ticked = (element: Element) => boxes(element).map((box) => box.checked);
  async function send(element: TasukeNewTicket): Promise<void> {
    const message = shadow(element).querySelector('textarea') as HTMLTextAreaElement;
    message.value = 'No puedo entrar';
    message.dispatchEvent(new Event('input'));
    await click(element, part(element, 'submit'));
  }
  const sent = (api: ReturnType<typeof stubApi>) => api.calls.filter(({ method }) => method === 'POST').map(({ body }) => (body as { bulletinId?: string }).bulletinId);

  it('is offered in the line once it opens, never ticked by itself, and sent once they tick it', async () => {
    const api = sending(listed(down));
    const element = await form();
    expect(boxes(element)).toEqual([]);
    await click(element, toggles(element)[0]);
    const [box] = boxes(element);
    expect(box?.checked).toBe(false);
    expect(text(box?.closest('label'))).toBe('Escribo por este problema');
    expect(text(shadow(element).getElementById(box?.getAttribute('aria-describedby') ?? ''))).toBe('Te respondemos igual, y tu consulta queda unida al incidente.');
    await click(element, box);
    expect(ticked(element)).toEqual([true]);
    await send(element);
    expect(sent(api)).toEqual([down.id]);
  });

  it('goes without any when they tick none, or change their mind', async () => {
    const api = sending(listed(down));
    const element = await form();
    await click(element, toggles(element)[0]);
    await click(element, boxes(element)[0]);
    await click(element, boxes(element)[0]);
    expect(ticked(element)).toEqual([false]);
    await send(element);
    expect(sent(api)).toEqual([undefined]);
  });

  it('is about one at most: another takes its place', async () => {
    const api = sending(listed(down, slow));
    const element = await form();
    for (const toggle of toggles(element)) await click(element, toggle);
    await click(element, boxes(element)[0]);
    await click(element, boxes(element)[1]);
    expect(ticked(element)).toEqual([false, true]);
    await send(element);
    expect(sent(api)).toEqual([slow.id]);
  });

  it('still says it in the line once it is closed', async () => {
    const api = sending(listed(down));
    const element = await form();
    await click(element, toggles(element)[0]);
    await click(element, boxes(element)[0]);
    expect(text(toggles(element)[0])).toBe('No se puede ingresar Caído. Identificado, 10:40');
    await click(element, toggles(element)[0]);
    expect(boxes(element)).toEqual([]);
    expect(text(toggles(element)[0])).toBe('No se puede ingresar Caído. Identificado, 10:40 Escribo por este problema');
    await send(element);
    expect(sent(api)).toEqual([down.id]);
  });

  it.each([
    ['es', 'Escribo por esta mantención', 'Te respondemos igual, y tu consulta queda unida a la mantención.'],
    ['en', 'I am writing about this maintenance', 'We will answer you all the same, and your request will be linked to the maintenance.'],
  ])('names a maintenance as what it is (%s)', async (lang, words, note) => {
    const api = sending(listed(planned));
    const element = await form({ lang });
    await click(element, toggles(element)[0]);
    const [box] = boxes(element);
    expect(text(box?.closest('label'))).toBe(words);
    expect(text(shadow(element).getElementById(box?.getAttribute('aria-describedby') ?? ''))).toBe(note);
    await click(element, box);
    await send(element);
    expect(sent(api)).toEqual([planned.id]);
  });

  it('starts with the one the page names (`bulletin-id`) open and ticked, without taking the focus', async () => {
    const api = sending(listed(slow, down));
    const element = await form({ 'bulletin-id': down.id });
    expect(toggles(element).map((toggle) => toggle.getAttribute('aria-expanded'))).toEqual(['false', 'true']);
    expect(ticked(element)).toEqual([true]);
    expect(focused(element)).toBeNull();
    await send(element);
    expect(sent(api)).toEqual([down.id]);
  });

  it('starts with one already resolved when they opened it from there', async () => {
    const api = sending(listed(down, resolved));
    const element = await form({ 'bulletin-id': resolved.id });
    expect(toggles(element).map((toggle) => text(toggle))).toEqual(['No se puede ingresar Caído. Identificado, 10:40', 'No llegaban los correos Resuelto a las 11:17']);
    expect(ticked(element)).toEqual([true]);
    await send(element);
    expect(sent(api)).toEqual([resolved.id]);
  });

  it('keeps the line they opened when it is resolved meanwhile: it says so, and still takes the tick', async () => {
    const api = sending(listed(down), listed({ ...resolved, id: down.id, title: down.title }));
    const element = await form();
    await click(element, toggles(element)[0]);
    boxes(element)[0]?.focus();
    await click(element, boxes(element)[0]);
    await tick(element);
    expect(text(toggles(element)[0])).toBe('No se puede ingresar Resuelto a las 11:17');
    expect(ticked(element)).toEqual([true]);
    expect(focused(element)).toBe(boxes(element)[0]);
    await click(element, boxes(element)[0]);
    await click(element, toggles(element)[0]);
    expect(toggles(element)).toHaveLength(1);
    await click(element, toggles(element)[0]);
    await click(element, boxes(element)[0]);
    await send(element);
    expect(sent(api)).toEqual([down.id]);
  });

  it.each([
    ['one that is no longer for them', () => sending(listed(down), listed()), down.id],
    ['one nobody published', () => sending(listed()), ids.c],
  ])('neither shows nor sends %s', async (_, answering, id) => {
    const api = answering();
    const element = await form({ 'bulletin-id': id });
    await tick(element);
    expect(toggles(element)).toEqual([]);
    await send(element);
    expect(sent(api)).toEqual([undefined]);
  });

  it('is forgotten once sent: the next request starts about nothing', async () => {
    const api = sending(listed(down));
    const element = await form({ 'bulletin-id': down.id });
    await send(element);
    await click(element, part(element, 'home'));
    expect(toggles(element).map((toggle) => toggle.getAttribute('aria-expanded'))).toEqual(['false']);
    await send(element);
    expect(sent(api)).toEqual([down.id, undefined]);
  });

  it('works through a group key', async () => {
    const api = stubApi({
      'GET /v1/me/bulletins': listed(slow),
      'GET /v1/me/aliases': respond.json({ items: [{ id: ids.b, label: 'Ayuda', topics: [] }] }),
      'POST /v1/tickets': respond.json({ id: ids.a, number: 'OBR-1050' }, 201),
    });
    const element = await form({ 'group-key': 'grp-1', 'bulletin-id': slow.id });
    const alias = shadow(element).querySelector('select') as HTMLSelectElement;
    alias.value = ids.b;
    alias.dispatchEvent(new Event('change'));
    await settle(element);
    await send(element);
    expect(sent(api)).toEqual([slow.id]);
  });
});

describe('the incidents in the launcher', () => {
  const view = <T extends Element>(element: TasukeLauncher, tag: string) => shadow(element).querySelector(tag) as unknown as T & { updateComplete: Promise<boolean> };
  async function open(): Promise<TasukeLauncher> {
    const element = await mount<TasukeLauncher>('tasuke-launcher');
    await click(element, part(element, 'launcher-button'));
    await settle(element);
    return element;
  }

  it('titles the detail «Estado del servicio» with Back, which returns to the home, and «Abrir una consulta» opens the form', async () => {
    stub(listed(down));
    const element = await open();
    const list = view<TasukeMyTickets>(element, 'tasuke-my-tickets');
    await click(list, part(list, 'bulletin-open'));
    await settle(element);
    expect(text(part(element, 'title'))).toBe('Estado del servicio');
    expect(part(element, 'greeting')).toBeNull();
    expect(part(list, 'bulletin-back')).toBeNull(); // the header's Back is the only one
    await click(element, part(element, 'back'));
    await settle(list);
    expect(text(part(element, 'title'))).toBe('Soporte');
    expect(focused(list)).toBe(part(list, 'bulletin-open'));

    await click(list, part(list, 'bulletin-open'));
    await click(list, part(list, 'bulletin-request'));
    await settle(element);
    expect(text(part(element, 'title'))).toBe('Nueva consulta');
    const request = view<TasukeNewTicket>(element, 'tasuke-new-ticket');
    await settle(request);
    expect(parts(request, 'bulletin-toggle').map((toggle) => toggle.getAttribute('aria-expanded'))).toEqual(['true']);
    expect(shadow(request).querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(true);
    expect(focused(request)).toBe(shadow(request).querySelector('#subject'));

    await click(element, part(element, 'back'));
    await settle(element);
    const again = view<TasukeMyTickets>(element, 'tasuke-my-tickets');
    await settle(again);
    await click(again, part(again, 'new-ticket'));
    await settle(element);
    const plain = view<TasukeNewTicket>(element, 'tasuke-new-ticket');
    await settle(plain);
    expect(parts(plain, 'bulletin-toggle').map((toggle) => toggle.getAttribute('aria-expanded'))).toEqual(['false']);
  });

  it('shows them on the home and not over «Ver todas tus consultas»', async () => {
    stub(listed(down));
    const element = await open();
    const list = view<TasukeMyTickets>(element, 'tasuke-my-tickets');
    expect(part(list, 'bulletin-card')).not.toBeNull();
    await click(list, part(list, 'all-tickets'));
    await settle(element);
    const all = view<TasukeMyTickets>(element, 'tasuke-my-tickets');
    await settle(all);
    expect(part(all, 'bulletins')).toBeNull();
  });
});
