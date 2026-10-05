import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NAME, SECRET_NOTE, ticketingWorld, UNKNOWN } from './support/ticketing-world.js';

/**
 * What the ticket routes answer when a request cannot be served, through the real app: the failures the OpenAPI document declares
 * (ADR-0013) that no other suite reaches. A client generated from the document relies on them, so each one is produced here by the
 * route it is declared on, as the problem the contract promises and with nothing of the request in it (golden rule 7).
 */
describe('tickets through the app: the failures the routes declare', () => {
  const w = ticketingWorld();

  const openAsService = (extra: Record<string, unknown> = {}) => w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: SECRET_EMAIL, displayName: SECRET_NAME }, ...extra });
  const openedByCustomer = async (): Promise<string> => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY }).expect(201)).body as { id: string }).id;
  const nothingOf = (res: { body: unknown }): void => {
    for (const leaked of [SECRET_EMAIL, SECRET_NAME, SECRET_BODY, 'canary']) expect(JSON.stringify(res.body)).not.toContain(leaked);
  };

  describe('a requester whose address is not one (the contacts domain decides what an address is, not the wire schema)', () => {
    it.each([
      ['no @', 'jane.canary'],
      ['nothing before the @', '@acme.example.com'],
      ['nothing after the @', 'jane.canary@'],
      ['two @', 'jane@canary@acme.example.com'],
      ['a name around it', 'Jane Canary <jane.canary@acme.example.com>'],
      ['a blank inside', 'jane canary@acme.example.com'],
      ['a host that is a single label', 'jane.canary@localhost'],
      ['a host that is an IP address', 'jane.canary@192.168.0.1'],
      ['a host with a path', 'jane.canary@acme.example.com/path'],
      ['a control character', 'jane\u0007canary@acme.example.com'],
    ])('answers 422 invalid ticket data for an address with %s, writing nothing: no ticket, no contact, no number', async (_, email) => {
      const res = await openAsService({ requester: { email } }).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_TICKET_DATA', status: 422 });
      expect(JSON.stringify(res.body)).not.toContain('canary');
      expect([await w.count('tickets'), await w.count('contacts'), await w.count('counters'), await w.count('outbox', { type: /^ticketing\./ })]).toEqual([0, 0, 0, 0]);
    });
  });

  describe('503: the key set of the product of a customer cannot be fetched (their token cannot be checked, which is not their fault)', () => {
    it('answers every customer route with a retryable 503 problem, and still serves the agents and the backends, whose keys are Tasuke\'s own', async () => {
      const ticketId = await openedByCustomer();
      const customer = await w.customer();
      w.takeKeysDown();
      const attempts = [
        () => w.as(w.http.post('/v1/tickets'), customer).send({ body: SECRET_BODY }),
        () => w.as(w.http.get(`/v1/tickets/${ticketId}`), customer),
        () => w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), customer).send({ body: SECRET_BODY }),
      ];
      for (const attempt of attempts) {
        const res = await attempt().expect(503);
        expect(res.headers['content-type']).toContain('application/problem+json');
        expect(w.problem(res)).toMatchObject({ code: 'CUSTOMER_IDENTITY_UNAVAILABLE', status: 503 });
        nothingOf(res);
      }
      expect(await w.count('tickets')).toBe(1); // the customer who could not be authenticated opened nothing
      await openAsService().expect(201);
      await w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)).expect(200);
      await w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    });
  });

  describe('500: a ticket in a status its product does not have (storage we did not write: a fault, never an outcome)', () => {
    it('answers a generic 500 problem on every route that reads the status, without the id of the ticket, of the status or of anything typed', async () => {
      const ticketId = await openedByCustomer();
      await w.connection.collection('tickets').updateOne({ _id: toBinary(ticketId) }, { $set: { statusId: toBinary(UNKNOWN) } });
      const customer = await w.customer();
      const attempts = [
        () => w.as(w.http.get(`/v1/tickets/${ticketId}`), w.agent(w.ada)),
        () => w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), customer).send({ body: SECRET_BODY }),
        () => w.as(w.http.post(`/v1/tickets/${ticketId}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }),
      ];
      for (const attempt of attempts) {
        const res = await attempt().expect(500);
        expect(res.headers['content-type']).toContain('application/problem+json');
        expect(w.problem(res)).toMatchObject({ status: 500, detail: 'An unexpected error occurred' });
        for (const leaked of [UNKNOWN, 'status its product']) expect(JSON.stringify(res.body)).not.toContain(leaked); // the `instance` is the path the caller asked for, which is theirs
        nothingOf(res);
      }
      expect(await w.stored(ticketId)).toMatchObject({ messageCount: 1 }); // and nothing was written
    });
  });
});
