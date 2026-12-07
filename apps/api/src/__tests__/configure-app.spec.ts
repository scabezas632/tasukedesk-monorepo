import { Controller, Get } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../config/env.js';
import { appOptionsFromEnv, configureApp } from '../configure-app.js';

@Controller({ path: 'probe', version: '1' })
class ProbeController {
  @Get()
  read(): { readonly ok: true } {
    return { ok: true };
  }
}

/** ZAP scan of 2026-12-07: the load balancer sends `/v1` straight to the API and adds no header, so the API sends the baseline ones on every answer itself. */
describe('configureApp security headers', () => {
  let app: NestExpressApplication | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const started = async (): Promise<NestExpressApplication> => {
    const moduleRef = await Test.createTestingModule({ controllers: [ProbeController] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    return app;
  };

  it.each([
    ['a route', '/v1/probe', 200],
    ['a path no route matches', '/v1/nowhere', 404],
  ])('answers %s with nosniff and HSTS, without naming the framework', async (_, path, status) => {
    const response = await request((await started()).getHttpServer()).get(path);
    expect(response.status).toBe(status);
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['strict-transport-security']).toBe('max-age=31536000');
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('still answers the route its JSON body', async () => {
    const response = await request((await started()).getHttpServer()).get('/v1/probe');
    expect(response.body).toEqual({ ok: true });
  });
});

/** What main.ts does with `TRUSTED_PROXIES` (docs/07): the value it parses is the one the HTTP adapter ends up trusting. */
describe('configureApp with the options read from the environment', () => {
  let app: NestExpressApplication | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  const configured = async (env: NodeJS.ProcessEnv): Promise<NestExpressApplication> => {
    const moduleRef = await Test.createTestingModule({}).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app, appOptionsFromEnv(env));
    return app;
  };

  const setting = (target: NestExpressApplication): unknown => (target.getHttpAdapter().getInstance() as { get: (name: string) => unknown }).get('trust proxy');

  it('makes the HTTP adapter trust the hops of TRUSTED_PROXIES', async () => {
    const configuredApp = await configured({ TRUSTED_PROXIES: 'loopback, 10.0.0.0/8' });
    expect(setting(configuredApp)).toEqual(['loopback', '10.0.0.0/8']);
  });

  it('trusts nobody when the variable is unset', async () => {
    const configuredApp = await configured({});
    expect(setting(configuredApp)).toBeFalsy();
  });

  it('fails before anything opens when the variable is a catch-all range', () => {
    expect(() => appOptionsFromEnv({ TRUSTED_PROXIES: '0.0.0.0/0' })).toThrow(InvalidEnvironmentError);
  });
});
