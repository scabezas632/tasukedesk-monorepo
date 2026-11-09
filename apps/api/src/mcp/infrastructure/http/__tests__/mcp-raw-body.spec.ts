import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SLACKBOT_MCP_PATH } from '../../../../slack/application/slack-app-manifest.js';
import { bodyReadToItsEnd, MCP_BODY_LIMIT_BYTES, OAUTH_MCP_PATH, useMcpRawBodies } from '../mcp-raw-body.js';
import type { RequestWithMcpRawBody } from '../mcp-raw-body.js';

/** What a route saw: the body Nest's JSON parser left, and the raw body the MCP reader kept. */
interface Seen {
  readonly parsed: unknown;
  readonly raw: { readonly bytes: string | null; readonly tooLarge: boolean } | null;
}

const seenOf = (parsed: unknown, req: RequestWithMcpRawBody): Seen => ({
  parsed: parsed ?? null,
  raw: req.mcpRawBody === undefined ? null : { bytes: req.mcpRawBody.bytes?.toString('utf8') ?? null, tooLarge: req.mcpRawBody.tooLarge },
});

@Controller()
class EchoController {
  @Post(SLACKBOT_MCP_PATH.slice(1))
  @HttpCode(200)
  mcp(@Body() body: unknown, @Req() req: RequestWithMcpRawBody): Seen {
    return seenOf(body, req);
  }

  @Post(OAUTH_MCP_PATH.slice(1))
  @HttpCode(200)
  oauthMcp(@Body() body: unknown, @Req() req: RequestWithMcpRawBody): Seen {
    return seenOf(body, req);
  }

  @Post('v1/mcp-clients')
  @HttpCode(200)
  mcpClients(@Body() body: unknown, @Req() req: RequestWithMcpRawBody): Seen {
    return seenOf(body, req);
  }

  @Post('v1/elsewhere')
  @HttpCode(200)
  elsewhere(@Body() body: unknown, @Req() req: RequestWithMcpRawBody): Seen {
    return seenOf(body, req);
  }
}

/**
 * The hand-off between the MCP raw body reader and Nest's own JSON parser (body-parser), as main.ts mounts them: the reader runs first on the MCP route and
 * reads the body to its end; the parser then finds the request finished and leaves it alone, so the bytes Slack signed are the ones the gate verifies and
 * nothing is parsed twice. Every other route keeps the parser.
 */
describe('mcpRawBody before the JSON parser (ADR-0077 §5)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [EchoController] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    useMcpRawBodies(app);
    await app.init();
  });
  afterAll(async () => {
    await app.close();
  });

  it('keeps the exact bytes on the MCP route, and the JSON parser does not read them again', async () => {
    const text = '{ "jsonrpc": "2.0",  "id": 1, "method": "tools/list" }';
    const response = await request(app.getHttpServer()).post(SLACKBOT_MCP_PATH).set('content-type', 'application/json').send(text).expect(200);
    expect(response.body).toEqual({ parsed: null, raw: { bytes: text, tooLarge: false } });
  });

  it('keeps no bytes over the limit and still answers: the request was drained', async () => {
    const text = JSON.stringify({ padding: 'x'.repeat(MCP_BODY_LIMIT_BYTES) });
    const response = await request(app.getHttpServer()).post(SLACKBOT_MCP_PATH).set('content-type', 'application/json').send(text).expect(200);
    expect(response.body).toEqual({ parsed: null, raw: { bytes: null, tooLarge: true } });
  });

  it('leaves every other route to the JSON parser', async () => {
    const response = await request(app.getHttpServer()).post('/v1/elsewhere').send({ a: 1 }).expect(200);
    expect(response.body).toEqual({ parsed: { a: 1 }, raw: null });
  });

  it('reads the OAuth gate\'s body raw at /v1/mcp itself only: a route that shares its prefix keeps the JSON parser', async () => {
    const text = '{"jsonrpc":"2.0","id":2,"method":"ping"}';
    const gate = await request(app.getHttpServer()).post(`${OAUTH_MCP_PATH}?x=1`).set('content-type', 'application/json').send(text).expect(200);
    expect(gate.body).toEqual({ parsed: null, raw: { bytes: text, tooLarge: false } });
    const clients = await request(app.getHttpServer()).post('/v1/mcp-clients').send({ a: 1 }).expect(200);
    expect(clients.body).toEqual({ parsed: { a: 1 }, raw: null });
    const slack = await request(app.getHttpServer()).post(SLACKBOT_MCP_PATH).set('content-type', 'application/json').send(text).expect(200);
    expect(slack.body).toEqual({ parsed: null, raw: { bytes: text, tooLarge: false } });
  });
});

describe('bodyReadToItsEnd (what the JSON parser checks before it skips a request)', () => {
  it('is true only for a request read to its end', () => {
    expect(bodyReadToItsEnd({ complete: true, readable: false } as never)).toBe(true);
    expect(bodyReadToItsEnd({ complete: false, readable: true } as never)).toBe(false);
    expect(bodyReadToItsEnd({ complete: true, readable: true } as never)).toBe(false);
  });
});
