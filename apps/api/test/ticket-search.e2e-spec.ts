import { randomUUID } from 'node:crypto';
import { problemDetailsSchema, replyScheduledSchema, ticketSearchPageSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { captureLogs } from './support/log-capture.js';
import { ticketingWorld } from './support/ticketing-world.js';

type Headers = Record<string, string>;
interface Page {
  items: Array<{ id: string; number: string; productId: string; subject: string | null }>;
  nextCursor?: string;
  degraded: boolean;
  truncated: boolean;
}

/** A word only the tickets of a test carry, so a search finds them and nothing else; the log assertions look for it too (ADR-0082 §7). */
const CANARY_WORD = 'reembolsocanario';

/**
 * ADR-0082 §5 through the real app: `POST /v1/tickets/search` with the text indexes (the default engine, and the one a MongoDB without Atlas Search has). Agents only; the
 * scope and the filters of the list; pages over at most 200 matches; the text never in a problem nor in a log line.
 */
describe('tickets through the app: the text search', () => {
  const w = ticketingWorld();
  const logs = captureLogs();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const open = async (subject: string, body = 'Hola, necesito ayuda', key = w.serviceKeyA): Promise<{ id: string; number: string }> => {
    const res = await w.as(w.http.post('/v1/tickets'), w.service(key)).send({ body, subject, requester: { email: 'jane.search@acme.example.com' } }).expect(201);
    w.clock.advance({ seconds: 1 });
    return res.body as { id: string; number: string };
  };
  const search = (who: Headers, body: object) => w.as(w.http.post('/v1/tickets/search'), who).send(body);
  const pageOf = async (who: Headers, body: object): Promise<Page> => {
    const res = await search(who, body).expect(200);
    expect(ticketSearchPageSchema.parse(res.body)).toEqual(res.body);
    return res.body as Page;
  };
  const numbersOf = (page: Page): string[] => page.items.map((item) => item.number);
  /** `count` copies of a stored ticket with ids and numbers of their own: many matches without opening each one through the app. */
  const copies = async (ticketId: string, count: number, firstNumber: number): Promise<void> => {
    const stored = await w.stored(ticketId);
    if (stored === null) throw new Error('the ticket to copy is not stored');
    const docs = Array.from({ length: count }, (_, i) => ({ ...stored, _id: toBinary(randomUUID()), number: `AAA-${String(firstNumber + i)}` }));
    await w.connection.collection<{ _id: unknown }>('tickets').insertMany(docs);
  };

  it('finds the tickets whose subject has the words, as rows of the list, on the text indexes (not degraded: nobody chose Atlas)', async () => {
    const refund = await open(`Pedido de ${CANARY_WORD} pendiente`);
    await open('Cambio de contraseña');
    const page = await pageOf(w.agent(w.ada), { q: CANARY_WORD });
    expect(page.items.map((item) => item.id)).toEqual([refund.id]);
    expect(page.items[0]).toMatchObject({ number: refund.number, productId: w.productA, subject: `Pedido de ${CANARY_WORD} pendiente` });
    expect(page).toMatchObject({ degraded: false, truncated: false });
    expect(page.nextCursor).toBeUndefined();
  });

  it('finds a ticket by its number, the best match first', async () => {
    await open('Uno');
    const second = await open('Dos');
    await open('Tres');
    expect(numbersOf(await pageOf(w.agent(w.ada), { q: second.number }))[0]).toBe(second.number);
  });

  it('says nothing of the requester but the name: the same row as the list', async () => {
    await open(`Otro ${CANARY_WORD}`);
    const text = JSON.stringify((await search(w.agent(w.ada), { q: CANARY_WORD }).expect(200)).body);
    for (const leaked of ['jane.search@acme.example.com', '"body"', 'pii', 'score']) expect(text).not.toContain(leaked);
  });

  describe('the scope is the list\'s', () => {
    it('never shows a ticket of a product the agent does not work in, whatever it says', async () => {
      const ofA = await open(`Factura ${CANARY_WORD}`);
      const ofB = await open(`Factura ${CANARY_WORD}`, 'Hola', w.serviceKeyB);
      expect((await pageOf(w.agent(w.ada), { q: CANARY_WORD })).items.map((item) => item.id)).toEqual([ofA.id]);
      expect((await pageOf(w.agent(w.bob), { q: CANARY_WORD })).items.map((item) => item.id)).toEqual([ofB.id]);
      // Naming a product the agent does not work in only takes tickets away, as in the list; a platform admin without a membership finds nothing.
      expect((await pageOf(w.agent(w.ada), { q: CANARY_WORD, productId: w.productB })).items).toEqual([]);
      expect((await pageOf(w.agent(w.root), { q: CANARY_WORD })).items).toEqual([]);
    });

    it('answers a customer, a key and no credentials with a 401: searching is for agents', async () => {
      await open(`Factura ${CANARY_WORD}`);
      await search(await w.customer(), { q: CANARY_WORD }).expect(401);
      await search(w.service(w.serviceKeyA), { q: CANARY_WORD }).expect(401);
      await w.http.post('/v1/tickets/search').send({ q: CANARY_WORD }).expect(401);
    });
  });

  it('narrows the matches with the filters of the list', async () => {
    const refund = await open(`Pedido de ${CANARY_WORD}`);
    expect((await pageOf(w.agent(w.ada), { q: CANARY_WORD, priority: ['NORMAL'], assignee: ['unassigned'], statusCategory: ['NEW'] })).items.map((item) => item.id)).toEqual([refund.id]);
    expect((await pageOf(w.agent(w.ada), { q: CANARY_WORD, priority: ['URGENT'] })).items).toEqual([]);
    expect((await pageOf(w.agent(w.ada), { q: CANARY_WORD, assignee: ['me'] })).items).toEqual([]);
    expect((await pageOf(w.agent(w.ada), { q: CANARY_WORD, discarded: true })).items).toEqual([]);
  });

  it('pages over the matches with the cursor it answered, and says when more than 200 match', async () => {
    const first = await open(`Pedido de ${CANARY_WORD}`);
    await copies(first.id, 2, 900);
    const one = await pageOf(w.agent(w.ada), { q: CANARY_WORD, pageSize: 2 });
    expect(one.items).toHaveLength(2);
    expect(one.nextCursor).toEqual(expect.any(String));
    const two = await pageOf(w.agent(w.ada), { q: CANARY_WORD, pageSize: 2, cursor: one.nextCursor });
    expect(two.items).toHaveLength(1);
    expect(two.nextCursor).toBeUndefined();
    expect(new Set([...one.items, ...two.items].map((item) => item.id)).size).toBe(3);
    expect(one.truncated).toBe(false);

    await copies(first.id, 198, 1000); // 201 matches
    const capped = await pageOf(w.agent(w.ada), { q: CANARY_WORD, pageSize: 50 });
    expect(capped).toMatchObject({ truncated: true });
    expect(capped.items).toHaveLength(50);
  });

  describe('a refused request never repeats the text (ADR-0082 §7)', () => {
    it.each([
      ['too short', 'zq'],
      ['too long', `${CANARY_WORD}${'x'.repeat(200)}`],
      ['too short once trimmed', '   zq   '],
    ])('a text %s is a 422 VALIDATION_FAILED naming #/q only', async (_, q) => {
      const res = await search(w.agent(w.ada), { q }).expect(422);
      expect(res.headers['content-type']).toContain('application/problem+json');
      const problem = validationProblemDetailsSchema.parse(res.body);
      expect(problem.code).toBe('VALIDATION_FAILED');
      expect(problem.errors.map((error) => error.pointer)).toEqual(['#/q']);
      expect(JSON.stringify(res.body)).not.toContain(q.trim().slice(0, 16));
    });

    it('a cursor the API did not make is a 422 naming the cursor, never the text', async () => {
      const res = await search(w.agent(w.ada), { q: CANARY_WORD, cursor: 'not-a-cursor' }).expect(422);
      expect(problemDetailsSchema.parse(res.body)).toMatchObject({ code: 'INVALID_TICKET_QUERY', field: 'cursor' });
      expect(JSON.stringify(res.body)).not.toContain(CANARY_WORD);
    });

    it('a field the list does not take in a search is refused: the order, the exact number', async () => {
      await search(w.agent(w.ada), { q: CANARY_WORD, sort: 'newest' }).expect(422);
      await search(w.agent(w.ada), { q: CANARY_WORD, number: 'AAA-1' }).expect(422);
    });
  });

  describe('the text of the messages (ADR-0082 §6 phase B)', () => {
    /** Words only one message of a test carries: an internal note, a reply undone, a reply still scheduled. */
    const NOTE_WORD = 'notacanaria';
    const NOTE = `Revisar el ${NOTE_WORD} del tercer piso`;
    const UNDONE_WORD = 'deshechocanario';
    const SCHEDULED_WORD = 'programadocanario';

    it('finds a ticket by a word of an internal note, as a row of the list that never carries the note', async () => {
      const ticket = await open('Consulta general');
      await w.as(w.http.post(`/v1/tickets/${ticket.id}/notes`), w.agent(w.ada)).send({ body: NOTE }).expect(201);
      const res = await search(w.agent(w.ada), { q: NOTE_WORD }).expect(200);
      expect((res.body as Page).items.map((item) => item.id)).toEqual([ticket.id]);
      expect(JSON.stringify(res.body)).not.toContain(NOTE_WORD);
      expect(JSON.stringify(res.body)).not.toContain('tercer piso');
    });

    // ADR-0087 §9: a note written in the panel is markdown; the search reads its text without marks, never a link address.
    it('finds a ticket by a word of a markdown note split by marks, and never by the address of its link', async () => {
      const ticket = await open('Consulta general');
      await w.as(w.http.post(`/v1/tickets/${ticket.id}/notes`), w.agent(w.ada)).send({ body: 'Revisar el **marca**canaria y [los pasos](https://enlacecanario.example/guia)' }).expect(201);
      expect(((await search(w.agent(w.ada), { q: 'marcacanaria' }).expect(200)).body as Page).items.map((item) => item.id)).toEqual([ticket.id]);
      expect(((await search(w.agent(w.ada), { q: 'enlacecanario' }).expect(200)).body as Page).items).toEqual([]);
    });

    it('never finds a ticket by a reply that was undone or is still scheduled (golden rule 4)', async () => {
      const undone = await open('Consulta general');
      const reply = replyScheduledSchema.parse((await w.as(w.http.post(`/v1/tickets/${undone.id}/replies`), w.agent(w.ada)).send({ body: `Listo, ${UNDONE_WORD}` }).expect(201)).body);
      await w.as(w.http.post(`/v1/tickets/${undone.id}/replies/${reply.id}/cancel`), w.agent(w.ada)).expect(200);
      const scheduled = await open('Consulta general');
      await w.as(w.http.post(`/v1/tickets/${scheduled.id}/replies`), w.agent(w.ada)).send({ body: `Listo, ${SCHEDULED_WORD}` }).expect(201);
      expect((await pageOf(w.agent(w.ada), { q: UNDONE_WORD })).items).toEqual([]);
      expect((await pageOf(w.agent(w.ada), { q: SCHEDULED_WORD })).items).toEqual([]);
    });

    it('never logs the text searched nor the text of the note that matched', async () => {
      const ticket = await open('Consulta general');
      await w.as(w.http.post(`/v1/tickets/${ticket.id}/notes`), w.agent(w.ada)).send({ body: NOTE }).expect(201);
      logs.start();
      logs.expectLive();
      expect((await pageOf(w.agent(w.ada), { q: NOTE_WORD })).items).toHaveLength(1);
      logs.expectCaptured();
      expect(logs.lines.some((line) => line.includes('ticket_searched'))).toBe(true);
      for (const line of logs.lines) {
        expect(line).not.toContain(NOTE_WORD);
        expect(line).not.toContain('tercer piso');
      }
    });
  });

  describe('the name of the contact (ADR-0082 §6 phase C)', () => {
    /** A requester only one test has: a name to find, and an address whose words appear in no other field. */
    const NAME_WORD = 'Valdiviesocanario';
    const ADDRESS = 'zx.contactocanario@nodominio.example.org';

    it('finds a ticket by the name of its contact, and never by the address', async () => {
      const res = await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: 'Hola', subject: 'Consulta general', requester: { email: ADDRESS, displayName: `Rocío ${NAME_WORD}` } }).expect(201);
      const ticket = res.body as { id: string };
      expect((await pageOf(w.agent(w.ada), { q: NAME_WORD.toLowerCase() })).items.map((item) => item.id)).toEqual([ticket.id]);
      expect((await pageOf(w.agent(w.ada), { q: ADDRESS })).items).toEqual([]);
      expect((await pageOf(w.agent(w.ada), { q: 'contactocanario' })).items).toEqual([]);
      expect((await pageOf(w.agent(w.ada), { q: 'nodominio' })).items).toEqual([]);
    });
  });

  it('never logs the text: not when it finds, not when it refuses', async () => {
    await open(`Pedido de ${CANARY_WORD}`);
    logs.start();
    logs.expectLive();
    await search(w.agent(w.ada), { q: CANARY_WORD }).expect(200);
    await search(w.agent(w.ada), { q: `${CANARY_WORD}${'x'.repeat(200)}` }).expect(422);
    await search(w.agent(w.ada), { q: CANARY_WORD, cursor: 'not-a-cursor' }).expect(422);
    logs.expectCaptured();
    expect(logs.lines.some((line) => line.includes('ticket_searched'))).toBe(true);
    for (const line of logs.lines) expect(line).not.toContain(CANARY_WORD);
  });
});
