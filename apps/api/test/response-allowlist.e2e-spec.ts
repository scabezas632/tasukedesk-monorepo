import { Controller, Get } from '@nestjs/common';
import { healthStatusSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiOk } from '../src/shared/infrastructure/http/openapi/api-ok.decorator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';

@Controller({ path: 'probe-leak', version: '1' })
class LeakyController {
  @Get()
  @ApiOk(healthStatusSchema)
  leak(): Record<string, unknown> {
    return { status: 'ok', customerEmail: 'canary-1@example.test' };
  }
}

describe('ApiOk response allowlist', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ controllers: [LeakyController] });
  });

  afterAll(async () => {
    await testApp.close();
  });

  it('strips fields the response schema does not declare', async () => {
    const res = await request(testApp.app.getHttpServer()).get('/v1/probe-leak').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
