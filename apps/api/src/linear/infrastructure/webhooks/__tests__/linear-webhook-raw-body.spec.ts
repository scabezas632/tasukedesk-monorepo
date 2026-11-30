import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LINEAR_WEBHOOK_BODY_LIMIT_BYTES, LINEAR_WEBHOOK_PATH, useLinearRawBodies } from '../linear-webhook-raw-body.js';
import type { RequestWithLinearRawBody } from '../linear-webhook-raw-body.js';

const seenOf = (parsed: unknown, req: RequestWithLinearRawBody) => ({
  parsed: parsed ?? null,
  raw: req.linearRawBody === undefined ? null : { bytes: req.linearRawBody.bytes?.toString('utf8') ?? null, tooLarge: req.linearRawBody.tooLarge },
});

@Controller()
class EchoController {
  @Post(LINEAR_WEBHOOK_PATH.slice(1))
  @HttpCode(200)
  webhook(@Body() body: unknown, @Req() req: RequestWithLinearRawBody) {
    return seenOf(body, req);
  }

  @Post(`${LINEAR_WEBHOOK_PATH.slice(1)}/deeper`)
  @HttpCode(200)
  deeper(@Body() body: unknown, @Req() req: RequestWithLinearRawBody) {
    return seenOf(body, req);
  }
}

/** ADR-0124 §7: Linear signs the raw body, so its webhook route reads the exact bytes before Nest's JSON parser, and only that route. */
describe('useLinearRawBodies before the JSON parser', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [EchoController] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    useLinearRawBodies(app);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('keeps the exact bytes on the webhook route, and the JSON parser does not read them again', async () => {
    expect(LINEAR_WEBHOOK_PATH).toBe('/v1/integrations/linear/webhooks');
    const text = '{ "action": "create",   "type": "Comment" }';
    const response = await request(app.getHttpServer()).post(LINEAR_WEBHOOK_PATH).set('content-type', 'application/json; charset=utf-8').send(text).expect(200);
    expect(response.body).toEqual({ parsed: null, raw: { bytes: text, tooLarge: false } });
  });

  it('keeps no bytes over the limit (1 MiB) and still answers', async () => {
    expect(LINEAR_WEBHOOK_BODY_LIMIT_BYTES).toBe(1024 * 1024);
    const text = JSON.stringify({ padding: 'x'.repeat(LINEAR_WEBHOOK_BODY_LIMIT_BYTES) });
    const response = await request(app.getHttpServer()).post(LINEAR_WEBHOOK_PATH).set('content-type', 'application/json').send(text).expect(200);
    expect(response.body).toEqual({ parsed: null, raw: { bytes: null, tooLarge: true } });
  });

  it('leaves a route under the webhook path to the JSON parser', async () => {
    const response = await request(app.getHttpServer()).post(`${LINEAR_WEBHOOK_PATH}/deeper`).send({ a: 1 }).expect(200);
    expect(response.body).toEqual({ parsed: { a: 1 }, raw: null });
  });
});
