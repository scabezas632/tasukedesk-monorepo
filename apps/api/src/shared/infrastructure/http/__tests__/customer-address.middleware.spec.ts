import { Controller, Get, VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { customerAddressMiddleware } from '../customer-address.middleware.js';

@Controller({ version: '1' })
class SomeRoutes {
  @Get(['public/certificates/:code', 'public/status/:slug', 'public/status/:organization/:slug', 'widget/logos/:owner/:ref', 'widget/tasuke-widget.js', 'public/field-requests/:token', 'tickets', 'me/certificates'])
  answer(): string {
    return 'answered';
  }
}

const CERTIFICATE = '/v1/public/certificates/abc';
const STATUS = '/v1/public/status/ibuilder';

/** ADR-0170 §8: what is public answers in another origin than the session of the team, and nothing else does there. */
describe('the address for the customers', () => {
  const apps: NestExpressApplication[] = [];
  const appWith = async (addresses: Parameters<typeof customerAddressMiddleware>[0]): Promise<NestExpressApplication> => {
    const app = (await Test.createTestingModule({ controllers: [SomeRoutes] }).compile()).createNestApplication<NestExpressApplication>();
    app.enableVersioning({ type: VersioningType.URI, prefix: 'v' });
    app.set('trust proxy', ['loopback']);
    app.use(customerAddressMiddleware(addresses));
    apps.push(await app.init());
    return app;
  };
  let app: NestExpressApplication;
  const ask = (path: string, host: string, headers: Record<string, string> = {}) => request(app.getHttpServer()).get(path).set({ Host: host, ...headers });

  beforeAll(async () => {
    app = await appWith({ customers: 'https://academia.example.com', api: 'https://desk.example.com/api' });
  });
  afterAll(() => Promise.all(apps.map((one) => one.close())));

  it.each([CERTIFICATE, STATUS, '/v1/widget/logos/p/sun'])('serves %s', async (path) => {
    for (const host of ['academia.example.com', 'ACADEMIA.example.com:443', 'academia.example.com.']) expect((await ask(path, host).expect(200)).text).toBe('answered');
  });

  it('is that name in any port, so a proxy that leaves it out opens nothing else', async () => {
    for (const host of ['academia.example.com:8443', 'academia.example.com.:8443']) await ask('/v1/tickets', host).expect(404);
    const onAPort = await appWith({ customers: 'https://academia.example.com:8443', api: 'https://desk.example.com:8443' });
    const askThere = (path: string, host: string) => request(onAPort.getHttpServer()).get(path).set('Host', host);
    await askThere('/v1/tickets', 'academia.example.com').expect(404);
    expect((await askThere(CERTIFICATE, 'desk.example.com').expect(301)).headers.location).toBe(`https://academia.example.com:8443${CERTIFICATE}`);
  });

  it.each(['/', '/v1/tickets', '/v1/me/certificates', '/v1/public/field-requests/x', '/v1/widget/tasuke-widget.js', '/v1/public/certificates', '/v1/public/certificatesx/abc', '/v1/public/status', '/v1/public/statusx/abc', '/V1/tickets', '/health/live'])('has no %s', async (path) => {
    const answer = await ask(path, 'academia.example.com').expect(404);
    expect(answer.text).toContain('Esta página no existe');
    expect(answer.headers).toMatchObject({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });
    expect(answer.headers['content-security-policy']).toContain("default-src 'none'");
  });

  it('says so in English to whoever reads it first, and whatever the method', async () => {
    expect((await ask('/', 'academia.example.com', { 'Accept-Language': 'en-US,es;q=0.5' }).expect(404)).text).toContain('This page does not exist');
    await request(app.getHttpServer()).post('/v1/tickets').set('Host', 'academia.example.com').expect(404);
  });

  it('is told by a proxy the API trusts', async () => {
    await ask('/v1/tickets', 'api:3000', { 'X-Forwarded-Host': 'academia.example.com' }).expect(404);
  });

  it.each([CERTIFICATE, STATUS])('is where the links that were shared with that of the installation lead, without being kept by a browser: %s', async (path) => {
    const answer = await ask(`${path}?x=//evil.example`, 'desk.example.com').expect(301);
    expect(answer.headers).toMatchObject({ location: `https://academia.example.com${path}`, 'cache-control': 'no-store' });
    expect((await ask('/v1/tickets', 'desk.example.com').expect(200)).text).toBe('answered');
    expect((await ask('/v1/widget/logos/p/sun', 'desk.example.com').expect(200)).text).toBe('answered');
  });

  it('leaves a host nobody told it of as it was: a proxy that writes another one, or a probe', async () => {
    for (const host of ['api:3000', '10.0.0.7:3000']) for (const path of ['/v1/tickets', CERTIFICATE]) expect((await ask(path, host).expect(200)).text).toBe('answered');
  });

  it('is nothing when there is none: every route is where it was', async () => {
    const plain = await appWith({ customers: undefined, api: 'https://desk.example.com' });
    for (const path of ['/v1/tickets', CERTIFICATE]) await request(plain.getHttpServer()).get(path).set('Host', 'desk.example.com').expect(200);
  });
});
