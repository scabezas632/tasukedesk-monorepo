import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { afterEach, describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../config/env.js';
import { appOptionsFromEnv, configureApp } from '../configure-app.js';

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
