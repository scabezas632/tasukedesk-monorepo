import { describe, expect, it } from 'vitest';
import { SECRET_BODY, ticketingWorld } from './support/ticketing-world.js';

const APP = 'https://app.obrapro.example.com';
const OTHER = 'https://evil.example.org';

/**
 * ADR-0044: the widget runs in a product's page and calls the API across origins. Only the customer routes answer CORS: a preflight is allowed when ANY active product
 * allows the page's origin (the browser does not send the product key on it), and the request that follows must come from an origin of THE product its key names, or it
 * is refused with 403 ORIGIN_NOT_ALLOWED before anything runs. No credentials, never `*`, always `Vary: Origin`; a request without `Origin` (server to server) is unchanged.
 */
describe('CORS of the customer routes (ADR-0044)', () => {
  const w = ticketingWorld();
  const preflight = (path: string, method: string, origin = APP) =>
    w.http.options(path).set('Origin', origin).set('Access-Control-Request-Method', method).set('Access-Control-Request-Headers', 'authorization,content-type,product-key');
  const open = async (status: number, origin?: string) => {
    let req = w.as(w.http.post('/v1/tickets'), await w.customer());
    if (origin !== undefined) req = req.set('Origin', origin);
    return req.send({ body: SECRET_BODY }).expect(status);
  };

  describe('the preflight', () => {
    it.each([
      ['/v1/tickets', 'POST'],
      ['/v1/me/tickets', 'GET'],
      ['/v1/tickets/00000000-0000-7000-8000-0000000000ee', 'GET'],
      ['/v1/tickets/00000000-0000-7000-8000-0000000000ee/messages', 'POST'],
      // ADR-0049 §4: the widget downloads a file of the conversation through the API with the customer's token (ADR-0087 §8: and shows its images).
      ['/v1/tickets/00000000-0000-7000-8000-0000000000ee/attachments/00000000-0000-7000-8000-0000000000ef', 'GET'],
      ['/v1/me/topics', 'GET'],
      // ADR-0116 §9: the aliases a group's widget offers.
      ['/v1/me/aliases', 'GET'],
      // ADR-0118 §10: the custom fields of the customer's form, read by the widget before a new ticket.
      ['/v1/me/form', 'GET'],
      // ADR-0170 §2, §4: the academy, a section of it and its search; the articles offered before a ticket and that they were shown; one of them, that it was read, an image of it and where to watch a video.
      ['/v1/me/academy', 'GET'],
      ['/v1/me/academy/sections/01a', 'GET'],
      ['/v1/me/article-search', 'POST'],
      // ADR-0170 §10: what the people of the customer's company did, by person and by path and article, and one of each.
      ['/v1/me/company-progress/people', 'GET'],
      ['/v1/me/company-progress/people/01a', 'GET'],
      ['/v1/me/company-progress/subjects', 'GET'],
      ['/v1/me/company-progress/subjects/01a', 'GET'],
      ['/v1/me/article-suggestions', 'POST'],
      ['/v1/me/article-suggestions/shown', 'POST'],
      ['/v1/me/articles/01a', 'GET'],
      ['/v1/me/articles/01a/reading', 'PUT'],
      ['/v1/me/articles/01a/images/01b', 'GET'],
      ['/v1/me/courses/01a/images/01b', 'GET'],
      ['/v1/me/articles/01a/videos/01b', 'GET'],
      // ADR-0107 §18: the appearance the widget reads by its product-key before anyone signs in, revalidated with If-None-Match.
      ['/v1/widget/appearance', 'GET'],
    ])('allows %s %s from an origin a product allows, with the headers the widget sends and for ten minutes', async (path, method) => {
      await w.allowOrigins(w.productA, [APP]);
      const res = await preflight(path, method).expect(204);
      expect(res.headers['access-control-allow-origin']).toBe(APP);
      expect(res.headers['access-control-allow-methods']).toContain(method);
      expect(res.headers['access-control-allow-headers']).toBe('authorization, content-type, product-key, group-key, if-none-match');
      expect(res.headers['access-control-max-age']).toBe('600');
      expect(res.headers['vary']).toMatch(/Origin/);
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });

    it('answers without CORS headers for an origin no active product allows', async () => {
      await w.allowOrigins(w.productA, [APP]);
      const res = await preflight('/v1/tickets', 'POST', OTHER);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(res.headers['access-control-allow-methods']).toBeUndefined();
      expect(res.headers['vary']).toMatch(/Origin/);
    });

    it('answers without CORS headers for a method the route does not take', async () => {
      await w.allowOrigins(w.productA, [APP]);
      expect((await preflight('/v1/me/tickets', 'DELETE')).headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('the request that follows', () => {
    it('is served to an origin of the product its key names, saying so to the browser', async () => {
      await w.allowOrigins(w.productA, [APP]);
      const res = await w.as(w.http.get('/v1/me/tickets'), await w.customer()).set('Origin', APP).expect(200);
      expect(res.headers['access-control-allow-origin']).toBe(APP);
      expect(res.headers['access-control-expose-headers']).toBe('ETag'); // the page may read the ETag it revalidates with
      expect(res.headers['vary']).toMatch(/Origin/);
      expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    });

    it('is refused with 403 ORIGIN_NOT_ALLOWED from an origin of another product, before anything is done', async () => {
      await w.allowOrigins(w.productB, [APP]); // allowed for B only: the preflight passes, the request for A must not
      const before = await w.count('tickets');
      const res = await open(403, APP);
      expect(res.headers['content-type']).toMatch(/application\/problem\+json/);
      expect(w.problem(res)).toMatchObject({ status: 403, code: 'ORIGIN_NOT_ALLOWED' });
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      expect(await w.count('tickets')).toBe(before);
    });

    // R2: the request is judged by the same rule as the preflight: any spelling of an allowed origin is that origin.
    it.each(['HTTPS://App.ObraPro.Example.com', 'https://app.obrapro.example.com:443'])('is served to %s, a spelling of an allowed origin, like its preflight', async (origin) => {
      await w.allowOrigins(w.productA, [APP]);
      expect((await preflight('/v1/me/tickets', 'GET', origin).expect(204)).headers['access-control-allow-origin']).toBe(origin);
      const res = await w.as(w.http.get('/v1/me/tickets'), await w.customer()).set('Origin', origin).expect(200);
      expect(res.headers['access-control-allow-origin']).toBe(origin);
    });

    it('refuses the customer topics to an origin of another product too', async () => {
      await w.allowOrigins(w.productB, [APP]);
      const res = await w.as(w.http.get('/v1/me/topics'), await w.customer()).set('Origin', APP).expect(403);
      expect(w.problem(res)).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    });

    it('serves the customer form to an origin of its product, and refuses it to an origin of another product', async () => {
      await w.allowOrigins(w.productA, [APP]);
      const served = await w.as(w.http.get('/v1/me/form'), await w.customer()).set('Origin', APP).expect(200);
      expect(served.headers['access-control-allow-origin']).toBe(APP);
      await w.allowOrigins(w.productA, [OTHER]);
      await w.allowOrigins(w.productB, [APP]);
      const refused = await w.as(w.http.get('/v1/me/form'), await w.customer()).set('Origin', APP).expect(403);
      expect(w.problem(refused)).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
    });

    it('is refused from an origin no product allows, also for a product that allows none', async () => {
      await open(403, OTHER);
    });

    it('is unchanged without an Origin: a product backend or a test calls server to server', async () => {
      const res = await open(201);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
      await w.as(w.http.post('/v1/tickets'), w.service(w.serviceKeyA)).send({ body: SECRET_BODY, requester: { email: 'jane@acme.example.com' } }).expect(201);
    });
  });

  // ADR-0116 §2: the widget of a product group sends `group-key`; its preflight passes for an origin a group allows, and its request must come from an origin of THAT group.
  describe('a group widget (group-key)', () => {
    const PORTAL = 'https://portal.obrapro.example.com';

    it('passes the preflight for an origin only a group allows, and serves the request to an origin of the group it names', async () => {
      const group = await w.group([PORTAL]);
      expect((await preflight('/v1/me/topics', 'GET', PORTAL).expect(204)).headers['access-control-allow-origin']).toBe(PORTAL);
      const res = await w.as(w.http.get('/v1/me/topics'), await w.groupCustomer(group)).set('Origin', PORTAL).expect(422);
      expect(res.headers['access-control-allow-origin']).toBe(PORTAL); // the page can read the answer, whatever it is
      expect(w.problem(res)).toMatchObject({ code: 'TOPICS_REQUIRE_PRODUCT_KEY' });
    });

    it('serves the form of an alias to an origin of the group it names', async () => {
      const group = await w.group([PORTAL]);
      expect((await preflight('/v1/me/form', 'GET', PORTAL).expect(204)).headers['access-control-allow-origin']).toBe(PORTAL);
      const res = await w.as(w.http.get('/v1/me/form'), await w.groupCustomer(group)).set('Origin', PORTAL);
      expect(res.status).not.toBe(403);
      expect(res.headers['access-control-allow-origin']).toBe(PORTAL); // the page can read the answer, whatever it is
    });

    it('is refused with 403 ORIGIN_NOT_ALLOWED from an origin of a product, or of another group', async () => {
      await w.allowOrigins(w.productA, [APP]);
      const group = await w.group([PORTAL]);
      await w.group([APP]);
      const res = await w.as(w.http.get('/v1/me/topics'), await w.groupCustomer(group)).set('Origin', APP).expect(403);
      expect(w.problem(res)).toMatchObject({ code: 'ORIGIN_NOT_ALLOWED' });
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('answers the generic 401 to a request with both keys, with no CORS header', async () => {
      const group = await w.group([PORTAL]);
      await w.allowOrigins(w.productA, [PORTAL]);
      const res = await w.as(w.http.get('/v1/me/topics'), { ...(await w.groupCustomer(group)), 'product-key': w.productA }).set('Origin', PORTAL).expect(401);
      expect(w.problem(res)).toMatchObject({ code: 'CUSTOMER_AUTHENTICATION_FAILED' });
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
  });

  describe('every other route', () => {
    it('answers no CORS at all: the agents\' routes and the configuration', async () => {
      await w.allowOrigins(w.productA, [APP]);
      for (const path of ['/v1/products', '/v1/tickets?limit=5', '/v1/me']) {
        const res = await w.http.options(path).set('Origin', APP).set('Access-Control-Request-Method', 'GET');
        expect(res.headers['access-control-allow-origin'], path).toBeUndefined();
      }
      const agentRead = await w.as(w.http.get('/v1/tickets'), w.agent(w.ada)).set('Origin', APP);
      expect(agentRead.headers['access-control-allow-origin']).toBeUndefined();
    });
  });
});
