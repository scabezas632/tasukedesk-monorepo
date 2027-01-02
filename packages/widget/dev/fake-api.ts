// An in-memory stand-in for the customer side of the Tasuke Desk API, for the demo host page and the browser tests. DEVELOPMENT
// AND TESTS ONLY: it never ships (dev/ is outside the package's `files`). It answers the customer calls of the widget (and the public appearance read) with
// the shapes of @tasuke/sdk (each answer is checked with `satisfies`), the Problem Details of the real API, and the rules the
// customer can observe: only PUBLIC messages, follow-up on a CLOSED ticket, CONVERSATION_CLOSED on a discarded one (ADR-0035), and the customer's pending
// uploads that a new request or a reply carries (ADR-0111): their own only, each once, 10 MB a file. It also answers a product group's widget (ADR-0116): the
// `group-key` in place of the `product-key` (both at once is a 401), its aliases, a request opened through one, and the alias label in «Mis consultas»; and the
// academy (ADR-0170 §8, `fake-academy.ts`).
// The real API is the authority; when one of its customer contracts changes, this file changes with it.
import { createHash, randomUUID } from 'node:crypto';
import { CUSTOMER_ATTACHMENT_RULES } from '@tasuke/sdk';
import { DEMO_CAPTIONS, DEMO_COVER, DEMO_VIDEO } from './demo-articles.ts';
import { FakeAcademy } from './fake-academy.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  ArticleCaptions,
  AnswerExamRequest,
  Attachment,
  CustomerAlias,
  CustomerAliasList,
  CustomerAttachmentRules,
  CustomerBulletin,
  CustomerBulletinList,
  CustomerForm,
  CustomerMessageCreated,
  CustomerTicketList,
  CustomerTicketListItemOrigin,
  CustomerTicketView,
  CustomerTopic,
  CustomerTopicList,
  ProblemDetails,
  PublicWidgetAppearance,
  TicketOpened,
} from '@tasuke/sdk';

export type FakeCategory = 'NEW' | 'OPEN' | 'WAITING_CUSTOMER' | 'ON_HOLD' | 'SOLVED' | 'CLOSED';

interface FakeMessage {
  readonly id: string;
  readonly author: 'CUSTOMER' | 'SUPPORT';
  readonly visibility: 'PUBLIC' | 'INTERNAL';
  readonly body: string;
  readonly createdAt: string;
  readonly attachments?: readonly Attachment[];
}

/** A file a customer uploaded (ADR-0111): pending until a message carries it. */
interface FakeUpload {
  readonly customer: string;
  file: Attachment;
  linked: boolean;
}

/** What the antivirus says: `PENDING` while it does not answer. */
type FakeScan = 'PENDING' | 'CLEAN' | 'INFECTED' | 'UNSCANNABLE';

/** ADR-0049 §2: one file. */
const MAX_FILE_BYTES = 10 * 1024 * 1024;

interface FakeTicket {
  readonly id: string;
  readonly number: string;
  readonly customer: string;
  readonly createdAt: string;
  readonly origin: CustomerTicketListItemOrigin;
  /** What the customer reads as the subject (ADR-0043): the subject they opened it with, else the excerpt of the first message. */
  readonly subject: string;
  readonly topicId: string | null;
  /** The label of the alias it was opened with through the group (ADR-0116 §8); none otherwise. */
  aliasLabel: string | undefined;
  readonly messages: FakeMessage[];
  category: FakeCategory;
  /** When it last entered SOLVED (ADR-0107 point 15), like the API: kept within SOLVED, dropped when it leaves (`moveTo`). */
  solvedAt: string | undefined;
  discarded: boolean;
  followUpId: string | undefined;
}

/** The options of HOST fields a customer's token signs (ADR-0118 §7), by field key. */
export type FakeHostOptions = Readonly<Record<string, readonly { readonly value: string; readonly label: string }[]>>;

/** Who is calling, as the fake reads it from a token, with their name, whether they follow their company (`companyScope`) and the HOST options it signs; `undefined` refuses the call with the generic 401. */
export type VerifyCustomer = (token: string) => Promise<{ readonly customer: string; readonly name?: string; readonly followsCompany?: boolean; readonly hostOptions?: FakeHostOptions } | undefined>;

export interface FakeApiOptions {
  /** The only `product-key` the fake accepts. */
  readonly productKey: string;
  readonly verify: VerifyCustomer;
  /** Ticket number prefix. */
  readonly prefix?: string;
  readonly now?: () => Date;
  /** The active topics of the product, by level and name (ADR-0042), as `GET /v1/me/topics` answers them. */
  readonly topics?: readonly CustomerTopic[];
  /** The resolved appearance `GET /v1/widget/appearance` answers (ADR-0107 point 18); the Tasuke defaults when left out. */
  readonly appearance?: FakeAppearance;
  /** The only `group-key` the fake accepts (ADR-0116 §2); left out, no group. */
  readonly groupKey?: string;
  /** The aliases of the group, in their order, as `GET /v1/me/aliases` answers them. */
  readonly aliases?: readonly CustomerAlias[];
  /** What the product publishes for its customers (ADR-0170); left out, an academy with nothing to read. */
  readonly academy?: FakeAcademy;
}

/** Who is calling and through which key: a product's widget, or a group's. */
interface Caller {
  readonly customer: string;
  /** Empty when the token has none. */
  readonly name: string;
  readonly followsCompany: boolean;
  readonly group: boolean;
  readonly hostOptions: FakeHostOptions;
}

/** ADR-0173: the incidents and the maintenance a scenario can publish, by name. None is published until `/__fake/bulletins` says so. */
export type FakeBulletin = 'open' | 'second' | 'resolved' | 'planned';

const minutesBefore = (now: Date, minutes: number): string => new Date(now.getTime() - minutes * 60_000).toISOString();

/** A fictional one as `GET /v1/me/bulletins` answers it: an incident with times shortly before `now`, the maintenance in a week; its updates newest first. */
export function demoBulletin(name: FakeBulletin, now: Date): CustomerBulletin {
  const incident = (
    id: string,
    title: string,
    components: CustomerBulletin['components'],
    updates: ReadonlyArray<readonly [CustomerBulletin['stage'], number, string]>,
    closedAt: string | null = null,
  ): CustomerBulletin => {
    const startedAt = minutesBefore(now, updates.at(-1)?.[1] ?? 0);
    return {
      id,
      kind: 'INCIDENT',
      title,
      stage: updates[0]?.[0] ?? 'INVESTIGATING',
      components,
      startedAt,
      schedule: null,
      publishedAt: startedAt,
      closedAt,
      affected: false,
      updates: updates.map(([stage, minutes, text], index) => ({ id: `${id.slice(0, -2)}${index + 10}`, stage, text, at: minutesBefore(now, minutes), edited: false })),
    };
  };
  switch (name) {
    case 'open':
      return incident(
        '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2a01',
        'No se puede ingresar a Obralia',
        [
          { name: 'Ingreso', groupName: null, impact: 'DOWN' },
          { name: 'App de obra', groupName: null, impact: 'DEGRADED' },
        ],
        [
          ['IDENTIFIED', 10, 'Encontramos la causa: un cambio en el servicio de ingreso. Estamos volviendo a la versión anterior.'],
          ['INVESTIGATING', 60, 'La app de obra también tarda en abrir. Seguimos buscando la causa.'],
          ['INVESTIGATING', 98, 'Algunas personas no pueden ingresar desde la web ni desde la app. Estamos buscando la causa.'],
        ],
      );
    case 'second':
      return incident(
        '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2b01',
        'Los informes semanales tardan más de lo habitual',
        [{ name: 'Informes', groupName: null, impact: 'DEGRADED' }],
        [['MONITORING', 5, 'Vemos una mejora y seguimos observando.']],
      );
    case 'resolved':
      return incident(
        '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2c01',
        'No llegaban los correos de aviso',
        [{ name: 'Notificaciones', groupName: null, impact: 'DEGRADED' }],
        [
          ['RESOLVED', 20, 'Los correos vuelven a llegar.'],
          ['INVESTIGATING', 140, 'Algunos correos de aviso no llegan.'],
        ],
        minutesBefore(now, 20),
      );
    case 'planned':
      return {
        ...incident(
          '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b2d01',
          'Mantención de documentos',
          [{ name: 'Documentos', groupName: null, impact: null }],
          [['SCHEDULED', 30, 'Vamos a cambiar el servidor de documentos. Mientras dure no se podrán subir ni descargar.']],
        ),
        kind: 'MAINTENANCE',
        startedAt: null,
        schedule: { startsAt: minutesBefore(now, -7 * 1440), endsAt: minutesBefore(now, -7 * 1440 - 90) },
      };
  }
}

/**
 * The public appearance the fake answers: the SDK's, with `productName` (ADR-0107 point 21: the text of the logo) optional. The current API always sends the
 * name, but the widget also reads an older API that does not, so the fake answers with or without it: the defaults leave it out, `withProductName` adds it. So with the category of Tasu (ADR-0185).
 */
export type FakeAppearance = Omit<PublicWidgetAppearance, 'productName' | 'tasuCategory'> & { readonly productName?: string; readonly tasuCategory?: string };

/** The fictional product of the demo and the tests. */
export const PRODUCT_NAME = 'Obralia';

export const withProductName = (appearance: FakeAppearance, productName: string = PRODUCT_NAME): FakeAppearance => ({ ...appearance, productName });

/** The fictional product group of the demo and the tests (ADR-0116); its appearance is the defaults under its own name. */
export const GROUP_NAME = 'Obralia Suite';

/** `color-mix(in srgb, a 51%, b)` per channel, as the API derives the default edge. */
const edgeOf = (ink: string, surface: string): string => {
  const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const [a, b] = [channels(ink), channels(surface)];
  return `#${a.map((channel, index) => Math.round(channel * 0.51 + (b[index] ?? 0) * 0.49).toString(16).padStart(2, '0')).join('')}`;
};
const palette = (accent: string, accentInk: string, ink: string, surface: string) => ({ accent, accentInk, ink, surface, edge: edgeOf(ink, surface), headerBackground: accent, headerInk: accentInk });

/** What the API resolves for a product and an organization that set nothing: the Tasuke palette of src/theme/theme.ts. */
export const DEFAULT_APPEARANCE: FakeAppearance = {
  colors: { light: palette('#1e3a8a', '#ffffff', '#111827', '#ffffff'), dark: palette('#a5b4fc', '#12172b', '#e8eaf4', '#12172b') },
  font: 'brand',
  logo: { light: null, dark: null },
  radius: 10,
  seal: true,
  tasu: true,
  theme: 'light',
  variant: 'case',
};

const MAX_BODY = 20_000;
const MAX_SUBJECT = 200;
const MAX_LIMIT = 100;
const SINGLE_LINE = /^[^\p{Cc}\u2028\u2029]+$/u;

class Problem extends Error {
  readonly status: number;
  readonly code: string;
  readonly errors: ReadonlyArray<{ readonly pointer: string; readonly detail: string }>;

  constructor(status: number, code: string, errors: ReadonlyArray<{ readonly pointer: string; readonly detail: string }> = []) {
    super(code);
    this.status = status;
    this.code = code;
    this.errors = errors;
  }
}

const readJson = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null') as unknown;
  } catch {
    throw new Problem(400, 'MALFORMED_BODY');
  }
};

/** The one file of a multipart upload (field `file`): its name and its size, read the simple way a fake may. */
const readUpload = async (request: IncomingMessage): Promise<{ readonly filename: string; readonly size: number } | undefined> => {
  const boundary = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(request.headers['content-type'] ?? '');
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const body = Buffer.concat(chunks);
  const marker = boundary?.[1] ?? boundary?.[2];
  if (marker === undefined) return undefined;
  const start = body.indexOf('\r\n\r\n');
  const end = body.indexOf(`\r\n--${marker}`, start);
  const head = body.subarray(0, Math.max(start, 0)).toString('utf8');
  const filename = /filename="([^"]*)"/.exec(head)?.[1];
  if (start < 0 || end < 0 || filename === undefined) return undefined;
  return { filename, size: end - (start + 4) };
};

const CONTENT_TYPES: Readonly<Record<string, string>> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8' };

/** ADR-0118 §8: the bounds of `context` in the contracts (TicketContextRequest): up to 100 keys of 1..100 characters, text up to 1000, a number, a boolean or null. */
const isContext = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length <= 100 &&
    entries.every(([key, entry]) => key.length >= 1 && key.length <= 100 && (entry === null || typeof entry === 'boolean' || (typeof entry === 'number' && Number.isFinite(entry)) || (typeof entry === 'string' && entry.length <= 1000)))
  );
};
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

function send(response: ServerResponse, status: number, body?: unknown, headers: Record<string, string> = {}): void {
  if (body === undefined) {
    response.writeHead(status, headers).end();
    return;
  }
  response.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body));
}

function sendProblem(response: ServerResponse, path: string, problem: Problem): void {
  const body = {
    type: `https://errors.tasuke.example.test/${problem.code.toLowerCase().replace(/_/g, '-')}`,
    title: problem.code,
    status: problem.status,
    detail: 'Fake API refusal',
    instance: path,
    code: problem.code,
    ...(problem.errors.length > 0 ? { errors: problem.errors } : {}),
  } satisfies ProblemDetails & { status: number };
  const headers: Record<string, string> = problem.status === 401 ? { 'www-authenticate': 'Bearer' } : {};
  response.writeHead(problem.status, { 'content-type': 'application/problem+json', ...headers }).end(JSON.stringify(body));
}

export class FakeApi {
  private tickets: FakeTicket[] = [];
  private uploads: FakeUpload[] = [];
  /** `/__fake/upload-delay`: how long each upload waits before it answers, so a test sees its progress and the disabled send. */
  private uploadDelayMs = 0;
  private sequence = 1000;
  /** Tokens the fake has accepted, and those it refuses from now on (`/__fake/revoke-tokens`: an expired or rotated key, as the API sees it). */
  private readonly seenTokens = new Set<string>();
  private revokedTokens = new Set<string>();
  /** `/__fake/form`: the form each customer's widget reads (ADR-0118 §10), by customer, so parallel tests never share one; none is an empty form. */
  private readonly forms = new Map<string, CustomerForm>();
  /** `/__fake/scanner`: what the antivirus says of each customer's files (ADR-0194), by customer like the forms; none is an installation without one. */
  private readonly scanners = new Map<string, FakeScan>();
  /** `/__fake/bulletins`: what is published for each customer's widget, by customer like the forms; none is nothing published. */
  private readonly bulletins = new Map<string, readonly CustomerBulletin[]>();
  private readonly options: FakeApiOptions;
  private readonly academy: FakeAcademy;
  private readonly prefix: string;
  private readonly now: () => Date;

  constructor(options: FakeApiOptions) {
    this.options = options;
    this.academy = options.academy ?? new FakeAcademy('', [], '');
    this.prefix = options.prefix ?? 'OBR';
    this.now = options.now ?? (() => new Date());
  }

  /** Answers a `/v1/...` request of the widget. */
  async handle(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    try {
      const route = `${request.method ?? 'GET'} ${url.pathname}`;
      if (route === 'GET /v1/widget/appearance') return this.appearance(request, response);
      const caller = await this.authenticate(request);
      const { customer } = caller;
      let match: RegExpMatchArray | null;
      if (route === 'GET /v1/me/tickets') return send(response, 200, this.list(customer, url.searchParams));
      if (route === 'GET /v1/me/topics') {
        if (caller.group) throw new Problem(422, 'TOPICS_REQUIRE_PRODUCT_KEY');
        return send(response, 200, { items: [...(this.options.topics ?? [])] } satisfies CustomerTopicList);
      }
      if (route === 'GET /v1/me/aliases') {
        if (!caller.group) throw new Problem(401, 'CUSTOMER_AUTHENTICATION_FAILED');
        return send(response, 200, { items: [...(this.options.aliases ?? [])] } satisfies CustomerAliasList);
      }
      if (/ \/v1\/me\/(?:academy|article|certificates|exams|courses|learning-paths)/.test(route)) return await this.articles(route, caller, request, response);
      if (/ \/v1\/me\/company-progress/.test(route)) return this.company(route, caller, response, url.searchParams);
      if (route === 'GET /v1/me/bulletins') return send(response, 200, { items: [...(this.bulletins.get(customer) ?? [])] } satisfies CustomerBulletinList);
      if ((match = /^PUT \/v1\/me\/bulletins\/([^/]+)\/affected$/.exec(route))) {
        this.markAffected(customer, decodeURIComponent(match[1] ?? ''));
        return send(response, 204);
      }
      if (route === 'GET /v1/me/form') return send(response, 200, this.form(caller));
      if (route === 'GET /v1/me/attachments/rules') {
        const { extensions, ...limits } = CUSTOMER_ATTACHMENT_RULES;
        return send(response, 200, { ...limits, extensions: [...extensions] } satisfies CustomerAttachmentRules);
      }
      if (route === 'POST /v1/me/attachments') return send(response, 201, await this.upload(customer, request));
      if (route === 'POST /v1/tickets') return send(response, 201, this.open(caller, await readJson(request)));
      if ((match = /^GET \/v1\/tickets\/([^/]+)$/.exec(route))) return send(response, 200, this.view(customer, decodeURIComponent(match[1] ?? '')));
      if ((match = /^GET \/v1\/tickets\/([^/]+)\/attachments\/([^/]+)$/.exec(route))) return this.download(customer, decodeURIComponent(match[1] ?? ''), match[2] ?? '', response);
      if ((match = /^POST \/v1\/tickets\/([^/]+)\/messages$/.exec(route))) {
        return send(response, 201, this.reply(customer, decodeURIComponent(match[1] ?? ''), await readJson(request)));
      }
      throw new Problem(404, 'NOT_FOUND');
    } catch (error) {
      if (error instanceof Problem) return sendProblem(response, url.pathname, error);
      throw error;
    }
  }

  /** ADR-0173 §4: «Me pasa lo mismo», said once of an open incident among those published for the customer. */
  private markAffected(customer: string, id: string): void {
    const published = this.bulletins.get(customer) ?? [];
    const bulletin = published.find((item) => item.id === id);
    if (bulletin === undefined) throw new Problem(404, 'BULLETIN_NOT_FOUND');
    if (bulletin.kind === 'MAINTENANCE') throw new Problem(409, 'BULLETIN_NOT_AN_INCIDENT');
    if (bulletin.closedAt !== null) throw new Problem(409, 'BULLETIN_CLOSED');
    this.bulletins.set(customer, published.map((item) => (item.id === id ? { ...item, affected: true } : item)));
  }

  /** ADR-0107 point 18: no token, the product key alone; one 404 for a key it does not know; a strong ETag that answers 304 when it still holds. */
  private appearance(request: IncomingMessage, response: ServerResponse): void {
    const group = this.groupOf(request);
    if (group === undefined) throw new Problem(404, 'PRODUCT_NOT_FOUND');
    const body = JSON.stringify(group ? withProductName(DEFAULT_APPEARANCE, GROUP_NAME) : (this.options.appearance ?? DEFAULT_APPEARANCE));
    const etag = `"${createHash('sha256').update(body).digest('base64url').slice(0, 27)}"`;
    const headers = { etag, 'cache-control': 'no-cache' };
    if (request.headers['if-none-match'] === etag) return send(response, 304, undefined, headers);
    response.writeHead(200, { 'content-type': 'application/json', ...headers }).end(body);
  }

  /** Test and demo controls under `/__fake/...`: what an agent or the passing of time would do in the real system. */
  async control(request: IncomingMessage, response: ServerResponse, url: URL): Promise<void> {
    const body = record(await readJson(request));
    let match: RegExpMatchArray | null;
    if (url.pathname === '/__fake/upload-delay') {
      this.uploadDelayMs = Number(body['ms'] ?? 0);
      return send(response, 204);
    }
    if (url.pathname === '/__fake/reset') {
      this.tickets = [];
      this.uploads = [];
      this.uploadDelayMs = 0;
      this.seenTokens.clear();
      this.revokedTokens = new Set();
      this.forms.clear();
      this.scanners.clear();
      this.bulletins.clear();
      return send(response, 204);
    }
    if (url.pathname === '/__fake/form') {
      const customer = body['customer'];
      if (typeof customer !== 'string') return send(response, 422);
      this.forms.set(customer, body['form'] as CustomerForm);
      return send(response, 204);
    }
    if (url.pathname === '/__fake/scanner') {
      const [customer, scan] = [body['customer'], body['scan'] as FakeScan];
      if (typeof customer !== 'string') return send(response, 422);
      this.scanners.set(customer, scan);
      for (const upload of this.uploads) if (upload.customer === customer && upload.file.scanStatus === 'PENDING') upload.file = { ...upload.file, scanStatus: scan };
      return send(response, 204);
    }
    if (url.pathname === '/__fake/bulletins') {
      const customer = body['customer'];
      if (typeof customer !== 'string') return send(response, 422);
      // The scenario names them in the order of the API: the open incidents, the resolved ones, the maintenance.
      const published = (Array.isArray(body['bulletins']) ? body['bulletins'] : []) as FakeBulletin[];
      this.bulletins.set(
        customer,
        published.map((name) => demoBulletin(name, this.now())),
      );
      return send(response, 204);
    }
    if (url.pathname === '/__fake/certificates/annul') {
      this.academy.annulCertificate(String(body['customer']), String(body['id']), this.now());
      return send(response, 204);
    }
    if (url.pathname === '/__fake/certificates/links') {
      this.academy.offerCertificateLinks(String(body['customer']), body['offered'] === true);
      return send(response, 204);
    }
    if (url.pathname === '/__fake/revoke-tokens') {
      this.revokedTokens = new Set(this.seenTokens);
      return send(response, 204);
    }
    if ((match = /^\/__fake\/tickets\/([^/]+)\/support-reply$/.exec(url.pathname))) {
      const ticket = this.find(match[1] ?? '');
      ticket.messages.push(this.message('SUPPORT', String(body['body']), body['internal'] === true ? 'INTERNAL' : 'PUBLIC'));
      return send(response, 204);
    }
    if ((match = /^\/__fake\/tickets\/([^/]+)\/category$/.exec(url.pathname))) {
      const ticket = this.find(match[1] ?? '');
      if (body['category'] === 'DISCARDED') ticket.discarded = true;
      else this.moveTo(ticket, body['category'] as FakeCategory, this.now().toISOString());
      return send(response, 204);
    }
    return send(response, 404);
  }

  /** Completes an article, by the last digits of its id, as if the customer had done it earlier; for the demo page. */
  seedCompleted(customer: string, end: string, completedAt: string): void {
    this.academy.seedCompleted(customer, end, new Date(completedAt));
  }

  /** Adds a ticket as if the customer had opened it earlier, with Support's public replies; for the demo page. */
  seed(customer: string, ticket: { readonly createdAt: string; readonly subject?: string; readonly letters: ReadonlyArray<readonly ['CUSTOMER' | 'SUPPORT', string]>; readonly category?: FakeCategory }): string {
    const created = this.create(customer, ticket.letters[0]?.[1] ?? '', null, ticket.createdAt, ticket.subject);
    created.messages.length = 0;
    let at = new Date(ticket.createdAt).getTime();
    for (const [author, body] of ticket.letters) {
      created.messages.push({ id: randomUUID(), author, visibility: 'PUBLIC', body, createdAt: new Date(at).toISOString() });
      at += 47 * 60_000;
    }
    // A seeded SOLVED request was solved with its last letter, the way the demo tells it.
    this.moveTo(created, ticket.category ?? 'NEW', created.messages.at(-1)?.createdAt ?? ticket.createdAt);
    return created.id;
  }

  private moveTo(ticket: FakeTicket, category: FakeCategory, at: string): void {
    ticket.solvedAt = category !== 'SOLVED' ? undefined : ticket.category === 'SOLVED' ? ticket.solvedAt : at;
    ticket.category = category;
  }

  /** `false` for the product's key, `true` for the group's, `undefined` for anything else (an unknown key, none, or both at once: ADR-0116 §2). */
  private groupOf(request: IncomingMessage): boolean | undefined {
    const product = request.headers['product-key'];
    const group = request.headers['group-key'];
    if (product !== undefined && group !== undefined) return undefined;
    if (product !== undefined) return product === this.options.productKey ? false : undefined;
    return group !== undefined && group === this.options.groupKey ? true : undefined;
  }

  private async authenticate(request: IncomingMessage): Promise<Caller> {
    const header = request.headers.authorization ?? '';
    const token = /^Bearer (\S+)$/.exec(header)?.[1];
    const group = this.groupOf(request);
    if (token === undefined || group === undefined) throw new Problem(401, 'CUSTOMER_AUTHENTICATION_FAILED');
    const caller = await this.options.verify(token);
    if (caller === undefined || this.revokedTokens.has(token)) throw new Problem(401, 'CUSTOMER_AUTHENTICATION_FAILED');
    this.seenTokens.add(token);
    return { customer: caller.customer, name: caller.name ?? '', followsCompany: caller.followsCompany ?? false, group, hostOptions: caller.hostOptions ?? {} };
  }

  private list(customer: string, query: URLSearchParams): CustomerTicketList {
    const limit = Number(query.get('limit') ?? '20');
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) throw new Problem(422, 'INVALID_LIST_QUERY', [{ pointer: '#/limit', detail: 'Invalid limit' }]);
    const cursor = query.get('cursor');
    const offset = cursor === null ? 0 : Number(Buffer.from(cursor, 'base64url').toString('utf8').replace(/^offset:/, ''));
    if (!Number.isInteger(offset) || offset < 0) throw new Problem(422, 'INVALID_LIST_QUERY', [{ pointer: '#/cursor', detail: 'Invalid cursor' }]);
    const own = this.tickets.filter((ticket) => ticket.customer === customer && !ticket.discarded).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.number.localeCompare(a.number));
    const page = own.slice(offset, offset + limit);
    const next = offset + limit < own.length ? Buffer.from(`offset:${offset + limit}`).toString('base64url') : null;
    return {
      items: page.map((ticket) => ({ id: ticket.id, number: ticket.number, createdAt: ticket.createdAt, origin: ticket.origin, subject: ticket.subject, statusCategory: ticket.category, ...(ticket.solvedAt === undefined ? {} : { solvedAt: ticket.solvedAt }), ...(ticket.aliasLabel === undefined ? {} : { aliasLabel: ticket.aliasLabel }) })),
      nextCursor: next,
    } satisfies CustomerTicketList;
  }

  private open({ customer, group }: Caller, input: unknown): TicketOpened {
    const body = record(input);
    const errors: Array<{ pointer: string; detail: string }> = [];
    const text = body['body'];
    if (typeof text !== 'string' || text.trim() === '' || text.length > MAX_BODY) errors.push({ pointer: '#/body', detail: 'Invalid body' });
    const subject = body['subject'];
    if (subject !== undefined && (typeof subject !== 'string' || subject.trim() === '' || subject.trim().length > MAX_SUBJECT || !SINGLE_LINE.test(subject))) {
      errors.push({ pointer: '#/subject', detail: 'Invalid subject' });
    }
    if (!isContext(body['context'])) errors.push({ pointer: '#/context', detail: 'Invalid context' });
    if (errors.length > 0) throw new Problem(422, 'VALIDATION_FAILED', errors);
    const topicId = body['topicId'];
    // ADR-0116 §9: a group's request names an offered alias, and its topic lies under the alias; a product's never names one.
    const aliasId = body['aliasId'];
    if (group && aliasId === undefined) throw new Problem(422, 'INVALID_TICKET_DATA', [{ pointer: '#/aliasId', detail: 'Required' }]);
    const alias = (this.options.aliases ?? []).find((candidate) => candidate.id === aliasId);
    if (aliasId !== undefined && (!group || alias === undefined)) throw new Problem(422, 'ALIAS_NOT_AVAILABLE');
    const topics = alias === undefined ? (this.options.topics ?? []) : alias.topics;
    if (topicId !== undefined && !topics.some((topic) => topic.id === topicId)) throw new Problem(422, 'TOPIC_NOT_AVAILABLE');
    const files = this.take(customer, body['attachmentIds']);
    const ticket = this.create(customer, String(text), null, undefined, typeof subject === 'string' ? subject.trim() : undefined, typeof topicId === 'string' ? topicId : null);
    ticket.aliasLabel = alias?.label;
    const first = ticket.messages[0];
    if (first !== undefined && files.length > 0) ticket.messages[0] = { ...first, attachments: files };
    return { id: ticket.id, number: ticket.number } satisfies TicketOpened;
  }

  private view(customer: string, id: string): CustomerTicketView {
    const ticket = this.own(customer, id);
    return {
      id: ticket.id,
      number: ticket.number,
      createdAt: ticket.createdAt,
      subject: ticket.subject,
      statusCategory: ticket.category,
      ...(ticket.solvedAt === undefined ? {} : { solvedAt: ticket.solvedAt }),
      viewer: 'CONTACT',
      messages: ticket.messages
        .filter((message) => message.visibility === 'PUBLIC')
        .map((message) => ({ id: message.id, author: message.author, body: message.body, createdAt: message.createdAt, ...this.filesOf(message) })),
    } satisfies CustomerTicketView;
  }

  /** ADR-0194 §4: the files of a message the customer may download and, apart, the ones the antivirus holds back, as the scanner leaves each one now. */
  private filesOf(message: FakeMessage): Pick<CustomerTicketView['messages'][number], 'attachments' | 'heldAttachments'> {
    if (message.attachments === undefined) return {};
    const files = message.attachments.map((file) => this.uploads.find((upload) => upload.file.id === file.id)?.file ?? file);
    const isHeld = (file: Attachment): boolean => file.scanStatus === 'PENDING' || file.scanStatus === 'INFECTED';
    const held = files.filter(isHeld).map(({ id, filename, contentType, size, scanStatus }) => ({ id, filename: filename ?? '', contentType, size, state: scanStatus === 'PENDING' ? ('CHECKING' as const) : ('NOT_ACCEPTED' as const) }));
    return { attachments: files.filter((file) => !isHeld(file)), ...(held.length === 0 ? {} : { heldAttachments: held }) };
  }

  private reply(customer: string, id: string, input: unknown): CustomerMessageCreated {
    const text = record(input)['body'];
    const ids = record(input)['attachmentIds'];
    const withFiles = Array.isArray(ids) && ids.length > 0;
    if (typeof text !== 'string' || (text.trim() === '' && !withFiles) || text.length > MAX_BODY) throw new Problem(422, 'VALIDATION_FAILED', [{ pointer: '#/body', detail: 'Invalid body' }]);
    let ticket = this.own(customer, id);
    if (ticket.discarded) throw new Problem(409, 'CONVERSATION_CLOSED');
    const files = this.take(customer, ids);
    if (ticket.category === 'CLOSED') {
      const existing = ticket.followUpId === undefined ? undefined : this.tickets.find((other) => other.id === ticket.followUpId);
      if (existing !== undefined && existing.category !== 'CLOSED' && !existing.discarded) {
        ticket = existing;
      } else {
        const followUp = this.create(customer, text, { kind: 'FOLLOW_UP', ticketId: ticket.id });
        ticket.followUpId = followUp.id;
        const opening = followUp.messages[0];
        if (opening !== undefined && files.length > 0) followUp.messages[0] = { ...opening, attachments: files };
        const first = followUp.messages[0];
        return { id: first?.id ?? randomUUID(), ticketId: followUp.id } satisfies CustomerMessageCreated;
      }
    }
    if (ticket.category === 'SOLVED') this.moveTo(ticket, 'OPEN', this.now().toISOString());
    const message = { ...this.message('CUSTOMER', text, 'PUBLIC'), ...(files.length === 0 ? {} : { attachments: files }) };
    ticket.messages.push(message);
    return { id: message.id, ticketId: ticket.id } satisfies CustomerMessageCreated;
  }

  /** ADR-0111 §1: a pending upload of the customer, after the delay a test asked for; over 10 MB is a 413, as the API's interceptor answers. */
  private async upload(customer: string, request: IncomingMessage): Promise<Attachment> {
    const part = await readUpload(request);
    if (part === undefined) throw new Problem(422, 'INVALID_ATTACHMENT');
    if (part.size > MAX_FILE_BYTES) throw new Problem(413, 'ATTACHMENT_TOO_LARGE');
    if (this.uploadDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.uploadDelayMs));
    const extension = part.filename.split('.').pop()?.toLowerCase() ?? '';
    const file: Attachment = { id: randomUUID(), filename: part.filename, contentType: CONTENT_TYPES[extension] ?? 'application/octet-stream', size: part.size, scanStatus: this.scanners.get(customer) ?? 'NOT_SCANNED', expiredAt: null };
    this.uploads.push({ customer, file, linked: false });
    return file;
  }

  /** ADR-0049 §4: a file of a message of the customer's request, as bytes (its size of zeros: what was uploaded is not kept); one the antivirus holds back is not found. */
  private download(customer: string, ticketId: string, attachmentId: string, response: ServerResponse): void {
    const file = this.own(customer, ticketId).messages.flatMap((message) => this.filesOf(message).attachments ?? []).find((candidate) => candidate.id === attachmentId);
    if (file === undefined) throw new Problem(404, 'ATTACHMENT_NOT_FOUND');
    response.writeHead(200, { 'content-type': 'application/octet-stream' }).end(Buffer.alloc(file.size));
  }

  /** ADR-0111 §2: the pending uploads a message carries, each the customer's own and not linked yet (409 otherwise), linked now. */
  private take(customer: string, ids: unknown): Attachment[] {
    if (ids === undefined) return [];
    if (!Array.isArray(ids)) throw new Problem(422, 'VALIDATION_FAILED', [{ pointer: '#/attachmentIds', detail: 'Invalid ids' }]);
    const uploads = ids.map((value) => this.uploads.find((upload) => upload.file.id === value));
    if (uploads.some((upload) => upload === undefined)) throw new Problem(404, 'ATTACHMENT_NOT_FOUND');
    if (uploads.some((upload) => upload?.customer !== customer || upload.linked)) throw new Problem(409, 'ATTACHMENT_NOT_AVAILABLE');
    for (const upload of uploads) if (upload !== undefined) upload.linked = true;
    return uploads.flatMap((upload) => (upload === undefined ? [] : [upload.file]));
  }

  private own(customer: string, id: string): FakeTicket {
    const ticket = this.tickets.find((candidate) => candidate.id === id);
    // Someone else's ticket is a 404, like an unknown one: nobody learns which tickets exist. A discarded one is out of the views.
    if (ticket === undefined || ticket.customer !== customer) throw new Problem(404, 'TICKET_NOT_FOUND');
    return ticket;
  }

  /** ADR-0118 §7: the customer's form, a HOST field with the options of the caller's token, and left out when the token signs none, as the real API answers it. */
  private form({ customer, hostOptions }: Caller): CustomerForm {
    const form = this.forms.get(customer) ?? { fields: [], topics: [], suggestsArticles: false };
    const fields = form.fields.flatMap((field) => {
      if (field.source !== 'HOST') return [field];
      const options = Object.hasOwn(hostOptions, field.key) ? (hostOptions[field.key] ?? []) : [];
      return options.length === 0 ? [] : [{ ...field, options: options.map((option) => ({ ...option })) }];
    });
    return { ...form, fields };
  }

  /** ADR-0170 §8: what the academy asks for. The form of this fake offers no articles: its `suggestsArticles` is false unless a test sets the form. */
  private async articles(route: string, { customer, name, followsCompany, group }: Caller, request: IncomingMessage, response: ServerResponse): Promise<void> {
    const browse = [this.options.topics ?? [], group ? (this.options.aliases ?? []) : undefined] as const;
    let match: RegExpMatchArray | null;
    if (route === 'GET /v1/me/academy') return send(response, 200, this.academy.home(customer, followsCompany, ...browse));
    if ((match = /^GET \/v1\/me\/academy\/sections\/([^/]+)$/.exec(route))) {
      const section = this.academy.section(customer, decodeURIComponent(match[1] ?? ''), ...browse);
      if (section === undefined) throw new Problem(404, 'ACADEMY_SECTION_NOT_FOUND');
      return send(response, 200, section);
    }
    if ((match = /^GET \/v1\/me\/courses\/([^/]+)$/.exec(route))) {
      const course = this.academy.course(customer, decodeURIComponent(match[1] ?? ''));
      if (course === undefined) throw new Problem(404, 'COURSE_NOT_FOUND');
      return send(response, 200, course);
    }
    if ((match = /^GET \/v1\/me\/learning-paths\/([^/]+)$/.exec(route))) {
      const path = this.academy.path(customer, decodeURIComponent(match[1] ?? ''));
      if (path === undefined) throw new Problem(404, 'LEARNING_PATH_NOT_FOUND');
      return send(response, 200, path);
    }
    if ((match = /^(?:GET \/v1\/me\/exams\/([^/]+)|POST \/v1\/me\/exams\/([^/]+)\/attempts)$/.exec(route))) {
      const [id, sent] = [decodeURIComponent(match[1] ?? match[2] ?? ''), match[2] !== undefined];
      if (this.academy.exam(customer, id, this.now()) === undefined) throw new Problem(404, 'EXAM_NOT_FOUND');
      const refused = sent ? this.academy.answer(customer, id, (await readJson(request)) as AnswerExamRequest, this.now()) : undefined;
      if (refused !== undefined) throw new Problem(409, refused);
      return send(response, 200, this.academy.exam(customer, id, this.now()));
    }
    if (route === 'GET /v1/me/certificates') return send(response, 200, this.academy.certificatesOf(customer, name));
    if ((match = /^PUT \/v1\/me\/certificates\/([^/]+)(\/name|\/public-link)?$/.exec(route))) {
      const [id, now] = [decodeURIComponent(match[1] ?? ''), this.now()];
      const certificate =
        match[2] === undefined
          ? this.academy.openCertificate(customer, id, name, now)
          : match[2] === '/name'
            ? this.academy.correctCertificate(customer, id, name, now)
            : this.academy.shareCertificate(customer, id, record(await readJson(request))['shared'] === true, name);
      if (typeof certificate === 'string') throw new Problem(certificate === 'CERTIFICATE_NOT_FOUND' ? 404 : 409, certificate);
      return send(response, 200, certificate);
    }
    if (route === 'POST /v1/me/article-search') {
      const { q } = record(await readJson(request));
      if (typeof q !== 'string' || q.trim() === '' || q.length > 200) throw new Problem(422, 'VALIDATION_FAILED', [{ pointer: '#/q', detail: 'Invalid text' }]);
      return send(response, 200, this.academy.search(customer, q, ...browse));
    }
    if (!(match = /^(?:GET|PUT) \/v1\/me\/articles\/([^/]+)(?:\/(images\/[^/]+|videos\/[^/]+|captions\/[^/]+|reading|completion))?$/.exec(route))) throw new Problem(404, 'NOT_FOUND');
    const article = this.academy.read(customer, decodeURIComponent(match[1] ?? ''), ...browse);
    if (article === undefined) throw new Problem(404, 'ARTICLE_NOT_FOUND');
    if (match[2] === undefined) return send(response, 200, article);
    if (match[2] === 'completion') {
      const { number } = record(await readJson(request));
      if (!Number.isInteger(number)) throw new Problem(422, 'VALIDATION_FAILED', [{ pointer: '#/number', detail: 'Invalid number' }]);
      if (this.academy.needsExam(customer, article.id)) throw new Problem(409, 'EXAM_REQUIRED');
      return send(response, 200, this.academy.complete(customer, article.id, this.now()));
    }
    if (match[2].startsWith('videos/')) return send(response, 200, this.academy.video(`http://${request.headers.host ?? ''}`, match[2].slice('videos/'.length)));
    if (match[2].startsWith('captions/')) {
      const captions = DEMO_CAPTIONS.find(({ id }) => match?.[2] === `captions/${id}`);
      if (captions === undefined) throw new Problem(404, 'ARTICLE_CAPTIONS_NOT_FOUND');
      return send(response, 200, { cues: captions.cues } satisfies ArticleCaptions);
    }
    if (match[2] !== 'reading') return void response.writeHead(200, { 'content-type': 'image/svg+xml' }).end(match[2].endsWith(DEMO_VIDEO.coverId) ? DEMO_COVER : this.academy.picture);
    const { place } = record(await readJson(request));
    if (place !== 'REQUEST' && place !== 'ACADEMY') throw new Problem(422, 'VALIDATION_FAILED', [{ pointer: '#/place', detail: 'Invalid place' }]);
    return send(response, 204);
  }

  /** ADR-0170 §10: what the people of the company did, for whoever the token says that follows them. */
  private company(route: string, { followsCompany }: Caller, response: ServerResponse, query: URLSearchParams): void {
    if (!followsCompany) throw new Problem(403, 'COMPANY_PROGRESS_NOT_ALLOWED');
    const { company } = this.academy;
    const page = [Number(query.get('limit') ?? 25), query.get('cursor') ?? undefined] as const;
    if (route === 'GET /v1/me/company-progress/people') return send(response, 200, company.list(...page));
    if (route === 'GET /v1/me/company-progress/subjects') return send(response, 200, company.subjects());
    const [, of, encoded = ''] = /^GET \/v1\/me\/company-progress\/(people|subjects)\/([^/]+)$/.exec(route) ?? [];
    const one = of === 'subjects' ? company.subject(decodeURIComponent(encoded), ...page) : company.person(decodeURIComponent(encoded));
    if (one === undefined) throw new Problem(404, of === 'subjects' ? 'COMPANY_SUBJECT_NOT_FOUND' : 'COMPANY_PERSON_NOT_FOUND');
    return send(response, 200, one);
  }

  private find(id: string): FakeTicket {
    const ticket = this.tickets.find((candidate) => candidate.id === id);
    if (ticket === undefined) throw new Problem(404, 'TICKET_NOT_FOUND');
    return ticket;
  }

  private create(customer: string, body: string, origin: CustomerTicketListItemOrigin, createdAt = this.now().toISOString(), subject?: string, topicId: string | null = null): FakeTicket {
    this.sequence += 1;
    const ticket: FakeTicket = {
      id: randomUUID(),
      number: `${this.prefix}-${this.sequence}`,
      customer,
      createdAt,
      origin,
      subject: subject ?? body.replace(/\s+/g, ' ').trim().slice(0, 140),
      topicId,
      aliasLabel: undefined,
      messages: [{ ...this.message('CUSTOMER', body, 'PUBLIC'), createdAt }],
      category: 'NEW',
      solvedAt: undefined,
      discarded: false,
      followUpId: undefined,
    };
    this.tickets.push(ticket);
    return ticket;
  }

  private message(author: FakeMessage['author'], body: string, visibility: FakeMessage['visibility']): FakeMessage {
    return { id: randomUUID(), author, visibility, body, createdAt: this.now().toISOString() };
  }
}
