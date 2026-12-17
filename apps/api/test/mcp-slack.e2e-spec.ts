import { createHmac, randomBytes } from 'node:crypto';
import { getEscalationDialogueToolResultSchema, getTicketToolResultSchema, searchTicketsToolResultSchema } from '@tasuke/contracts';
import type request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Connection } from 'mongoose';
import { slackAppManifest } from '../src/slack/application/slack-app-manifest.js';
import type { InstallationSlackApp } from '../src/slack/infrastructure/installation-slack-app.js';
import { INSTALLATION_SLACK_APP } from '../src/slack/slack.tokens.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { InMemoryRateLimiter } from '../src/shared/infrastructure/in-memory-rate-limiter.js';
import { configurationWorld } from './support/configuration-world.js';
import { FakeSlackServer } from './support/fake-slack-server.js';
import { captureLogs } from './support/log-capture.js';
import { SECRET_BODY, SECRET_EMAIL, SECRET_NOTE } from './support/ticketing-world.js';

const BOT = 'xoxb-e2e-bot';
const APP = 'xapp-e2e-app';
const TEAM = 'T0FAKE';
const SIGNING_SECRET = 'c0ffee00c0ffee00c0ffee00c0ffee00';
const PANEL = 'https://desk.example.com';
const API = 'https://desk.example.com';
const PATH = '/v1/mcp/slack';
const sealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };

/**
 * ADR-0103 slice 2 through the real app and a fake of Slack's Web API: Slackbot's gate at `POST /v1/mcp/slack` (ADR-0077 §4-§5). It answers 404 while closed
 * (Slack not connected, no signing secret, Slackbot not enabled), verifies Slack's signature over the raw body, maps the Slack user to an active agent by the
 * verified e-mail and hands the call to the common tool layer as that agent, answering facts only.
 */
describe('the Slackbot MCP gate: POST /v1/mcp/slack', () => {
  const slack = new FakeSlackServer({ botToken: BOT, appToken: APP });
  beforeAll(async () => {
    await slack.start();
  });
  afterAll(async () => {
    await slack.stop();
  });
  const limiterClock = { now: () => new Date() };
  const limiter = new InMemoryRateLimiter(limiterClock, { limit: 1000, windowSeconds: 60, maxKeys: 100 });
  const world = configurationWorld({
    secretSealing: sealing,
    scheduler: { enabled: false },
    apiPublicUrl: API,
    mcpSlackRateLimiter: limiter,
    slack: {
      panelUrl: PANEL,
      get apiUrl() {
        return slack.apiUrl;
      },
    },
  });
  const { w } = world;
  const logs = captureLogs();
  let round = 0;
  let ADA = '';

  const timestampNow = (): string => String(Math.floor(w.clock.now().getTime() / 1000));
  const signatureOf = (body: string, timestamp: string, secret = SIGNING_SECRET): string => `v0=${createHmac('sha256', secret).update(`v0:${timestamp}:${body}`).digest('hex')}`;
  /** A request as Slack sends it: the JSON body signed over its raw bytes. */
  const signed = (message: unknown, over: { secret?: string; timestamp?: string } = {}): request.Test => {
    const body = typeof message === 'string' ? message : JSON.stringify(message);
    const timestamp = over.timestamp ?? timestampNow();
    return w.http
      .post(PATH)
      .set('Content-Type', 'application/json')
      .set('Accept', 'application/json, text/event-stream')
      .set('X-Slack-Request-Timestamp', timestamp)
      .set('X-Slack-Signature', signatureOf(body, timestamp, over.secret))
      .send(body);
  };
  const meta = (user = ADA) => ({ slack: { user_id: user, team_id: TEAM, enterprise_id: null } });
  const rpc = (id: number, method: string, params: Record<string, unknown> = {}, user = ADA) => ({ jsonrpc: '2.0', id, method, params: { ...params, _meta: meta(user) } });

  const connectSlack = () => w.http.put('/v1/installation/slack').set(world.owner).send({ botToken: BOT, appToken: APP }).expect(200);
  const pasteSecret = () => w.http.put('/v1/installation/slack/signing-secret').set(world.owner).send({ signingSecret: SIGNING_SECRET }).expect(204);
  const enableSlackbot = (enabled = true) => w.http.put('/v1/mcp-clients').set(world.owner).send({ clients: enabled ? [{ client: 'slackbot' }] : [] }).expect(200);
  const open = async (): Promise<void> => {
    await connectSlack();
    await pasteSecret();
    await enableSlackbot();
  };
  /** What any route that does not exist answers. */
  const unknownRoute = async () => (await w.http.post('/v1/mcp/slack-nothing-here').set('Content-Type', 'application/json').send('{}')).body as Record<string, unknown>;
  const expectClosed = async (res: request.Response): Promise<void> => {
    expect(res.status).toBe(404);
    expect({ ...(res.body as Record<string, unknown>), instance: undefined }).toEqual({ ...(await unknownRoute()), instance: undefined });
  };

  /** A ticket of product A whose working subject names the customer's e-mail, with an internal note and a customer message. */
  const aTicket = async (): Promise<{ id: string; number: string }> => {
    const opened = (await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ subject: `Write to ${SECRET_EMAIL} about the invoice`, body: SECRET_BODY }).expect(201)).body as { id: string; number: string };
    await w.as(w.http.post(`/v1/tickets/${opened.id}/notes`), w.agent(w.ada)).send({ body: SECRET_NOTE }).expect(201);
    return opened;
  };

  beforeEach(async () => {
    slack.reset();
    round += 1;
    ADA = `U0ADA${round}`; // fresh Slack users each test: the directory caches a mapping for 10 minutes
    slack.addUser({ id: ADA, email: 'ada@acme.example.com' });
    await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { email: 'ada@acme.example.com' } });
    await w.connection.collection('integration_settings').deleteMany({});
    await w.http.delete('/v1/installation/slack').set(world.owner).expect(204);
  });

  describe('while closed', () => {
    it('answers 404 exactly like a route that does not exist without Slack, without the signing secret, and without Slackbot enabled', async () => {
      await expectClosed(await signed(rpc(1, 'tools/list')));
      await connectSlack();
      await expectClosed(await signed(rpc(1, 'tools/list')));
      await pasteSecret();
      await expectClosed(await signed(rpc(1, 'tools/list')));
      // Enabled while the secret is gone (it can no longer be enabled without one, ADR-0077 §5): as if it was lost after Slackbot was enabled.
      await enableSlackbot();
      await w.app.get<Connection>(DIRECTORY_CONNECTION).collection('installation_slack_app').updateOne({}, { $unset: { signingSecret: '' } });
      await w.app.get<InstallationSlackApp>(INSTALLATION_SLACK_APP).reload();
      await expectClosed(await signed(rpc(1, 'tools/list')));
      await expectClosed(await w.http.get(PATH));
      await expectClosed(await w.http.delete(PATH));
    });

    it('answers 404 to a body over the limit too, and to a wrong signature: nothing says which condition failed', async () => {
      await expectClosed(await signed({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70 * 1024) } }));
      await expectClosed(await signed(rpc(1, 'tools/list'), { secret: 'f'.repeat(32) }));
    });

    it('is closed for a signed call from another workspace', async () => {
      await open();

      await expectClosed(await signed({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: { slack: { user_id: ADA, team_id: 'T0OTHER', enterprise_id: null } } } }));
    });
  });

  describe('once Slackbot is enabled for a connected Slack app with its signing secret', () => {
    beforeEach(open);

    it('replays initialize, notifications/initialized, tools/list and tools/call get_ticket as the mapped agent, answering facts only', async () => {
      const ticket = await aTicket();
      logs.start();

      const init = await signed(rpc(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'slackbot', version: '1' } })).expect(200);
      expect(init.headers['content-type']).toMatch(/^application\/json/u);
      expect(init.body).toMatchObject({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } });

      const initialized = await signed({ jsonrpc: '2.0', method: 'notifications/initialized' });
      expect(initialized.status).toBe(202);
      expect(initialized.text).toBe('');

      const list = await signed(rpc(2, 'tools/list')).expect(200);
      expect((list.body as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } }).result.tools.map((tool) => [tool.name, tool.annotations.readOnlyHint])).toEqual([
        ['get_ticket', true],
        ['search_tickets', true],
        ['count_tickets', true],
        ['list_my_escalations', true],
      ]);

      const call = await signed(rpc(3, 'tools/call', { name: 'get_ticket', arguments: { number: ticket.number } })).expect(200);
      const result = (call.body as { result: { structuredContent: unknown; isError: boolean } }).result;
      expect(result.isError).toBe(false);
      const facts = getTicketToolResultSchema.parse(result.structuredContent);
      expect(facts).toMatchObject({ number: ticket.number, subject: "Write to [customer's e-mail] about the invoice", url: `${PANEL}/inbox/${ticket.id}?product=${w.productA}` });
      for (const secret of [SECRET_EMAIL, SECRET_NOTE, SECRET_BODY, 'ada@acme.example.com']) expect(JSON.stringify(call.body)).not.toContain(secret);

      const searched = await signed(rpc(4, 'tools/call', { name: 'search_tickets', arguments: { product: 'AAA', statusCategories: ['NEW'] } })).expect(200);
      const found = searchTicketsToolResultSchema.parse((searched.body as { result: { structuredContent: unknown } }).result.structuredContent);
      expect(found.tickets.map((row) => [row.number, row.subject])).toEqual([[ticket.number, "Write to [customer's e-mail] about the invoice"]]);
      for (const secret of [SECRET_EMAIL, SECRET_NOTE, SECRET_BODY, 'ada@acme.example.com']) expect(JSON.stringify(searched.body)).not.toContain(secret);

      const escalations = await signed(rpc(5, 'tools/call', { name: 'list_my_escalations', arguments: { view: 'assigned' } })).expect(200);
      expect((escalations.body as { result: { isError: boolean; structuredContent: unknown } }).result).toMatchObject({ isError: false, structuredContent: { escalations: [], url: `${PANEL}/my-escalations?scope=assigned` } });

      logs.expectCaptured();
      const line = logs.lines.find((entry) => entry.includes('mcp_tool_called'));
      expect(line).toContain('client=slackbot');
      expect(line).toContain(`actorId=${w.ada}`);
      const all = logs.lines.join('\n');
      for (const secret of [SIGNING_SECRET, SECRET_EMAIL, 'ada@acme.example.com', ticket.number, 'invoice', BOT, APP]) expect(all).not.toContain(secret);
    });

    // ADR-0104 §5: Slackbot has no OAuth scopes (ADR-0077 §5): the escalation dialogue leaves through it with its two keys alone, never with another kind's.
    it('lists and answers get_escalation_dialogue with the dialogue\'s two keys on, and neither with another kind\'s keys only', async () => {
      const ticket = await aTicket();
      const specialists = (await w.teamIdsOf(w.grace))[0] as string;
      await w.as(w.http.post(`/v1/tickets/${ticket.id}/escalations`), w.agent(w.ada)).send({ teamId: specialists, reason: 'Canary reason', summary: `Canary summary for ${SECRET_EMAIL}` }).expect(201);
      await open();
      const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };
      const keys = async (client: boolean, product: boolean) => {
        await w.http.put('/v1/mcp-clients').set(world.owner).send({ clients: [{ client: 'slackbot', conversation: true, escalationDialogue: client }] }).expect(200);
        await w.http.put(`/v1/products/${w.productA}/mcp-content`).set(world.owner).send({ ...OFF, conversation: true, escalationDialogue: product }).expect(204);
      };
      const tools = async (id: number) => ((await signed(rpc(id, 'tools/list')).expect(200)).body as { result: { tools: { name: string }[] } }).result.tools.map((tool) => tool.name);
      const call = async (id: number) => ((await signed(rpc(id, 'tools/call', { name: 'get_escalation_dialogue', arguments: { number: ticket.number } })).expect(200)).body as { result: { isError: boolean; structuredContent?: unknown } }).result;

      await keys(true, false);
      expect(await tools(1)).not.toContain('get_escalation_dialogue');
      expect((await call(2)).isError).toBe(true);
      await keys(true, true);
      expect(await tools(3)).toContain('get_escalation_dialogue');
      const answered = await call(4);
      expect(answered.isError).toBe(false);
      const read = getEscalationDialogueToolResultSchema.parse(answered.structuredContent);
      expect(read.escalations[0]?.steps).toEqual([expect.objectContaining({ kind: 'OPENED', side: 'HELP_DESK', text: "Canary reason\n\nCanary summary for [customer's e-mail]" })]);
      expect(JSON.stringify(answered)).not.toContain(SECRET_EMAIL);
    });

    it('refuses a wrong signature and a stale timestamp with 401 as a JSON-RPC error, never problem+json', async () => {
      for (const res of [await signed(rpc(1, 'tools/list'), { secret: 'f'.repeat(32) }), await signed(rpc(1, 'tools/list'), { timestamp: String(Number(timestampNow()) - 301) })]) {
        expect(res.status).toBe(401);
        expect(res.headers['content-type']).toMatch(/^application\/json/u);
        expect(res.body).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Unauthorized' } });
      }
    });

    it('refuses a body over 64 KiB with 413 before parsing it', async () => {
      const res = await signed({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70 * 1024), _meta: meta() } });

      expect(res.status).toBe(413);
      expect(res.body).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } });
    });

    it('refuses a Slack user who is no active agent with the fixed unmapped text, and cuts a deactivated agent on the next call', async () => {
      slack.addUser({ id: 'U0STRANGER', email: 'stranger@elsewhere.example.com' });
      const stranger = await signed(rpc(4, 'tools/list', {}, 'U0STRANGER')).expect(200);
      expect(stranger.body).toMatchObject({ jsonrpc: '2.0', id: 4, error: { code: -32003 } });
      expect(JSON.stringify(stranger.body)).not.toContain('stranger@');

      await signed(rpc(5, 'tools/list')).expect(200);
      await w.connection.collection('agents').updateOne({ _id: toBinary(w.ada) }, { $set: { active: false } });
      const cut = await signed(rpc(6, 'tools/list')).expect(200);
      expect(cut.body).toMatchObject({ id: 6, error: { code: -32003 } });
    });

    it('cuts the next call once Slackbot is disabled or Slack is disconnected', async () => {
      await signed(rpc(1, 'tools/list')).expect(200);

      await enableSlackbot(false);
      await expectClosed(await signed(rpc(2, 'tools/list')));
      await enableSlackbot();
      await w.http.delete('/v1/installation/slack').set(world.owner).expect(204);
      await expectClosed(await signed(rpc(3, 'tools/list')));
    });

    it('answers 405 to GET and DELETE, as a stateless Streamable HTTP server', async () => {
      for (const res of [await w.http.get(PATH), await w.http.delete(PATH)]) {
        expect(res.status).toBe(405);
        expect(res.headers['allow']).toBe('POST');
      }
    });

    it('shows the MCP server in the manifest with its URL, and the panel API still rejects nothing new', async () => {
      const view = (await w.http.get('/v1/installation/slack').set(world.owner).expect(200)).body as { manifest: string };
      expect(view.manifest).toBe(slackAppManifest({ mcpServerUrl: `${API}${PATH}` }));
      // The signature headers are no credential of the panel API.
      await w.http.get('/v1/mcp-clients').set('X-Slack-Signature', signatureOf('', timestampNow())).set('X-Slack-Request-Timestamp', timestampNow()).expect(401);
      await w.http.get('/v1/mcp-clients').set(world.owner).expect(200);
    });
  });

  describe('rate limit', () => {
    beforeEach(open);

    it('answers 429 with Retry-After once the agent spent its budget', async () => {
      const tight = new InMemoryRateLimiter(limiterClock, { limit: 1, windowSeconds: 60, maxKeys: 10 });
      const spend = limiter.consume.bind(limiter);
      limiter.consume = (key: string) => tight.consume(key);
      try {
        await signed(rpc(1, 'tools/list')).expect(200);
        const limited = await signed(rpc(2, 'tools/list'));
        expect(limited.status).toBe(429);
        expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
        expect(limited.body).toMatchObject({ jsonrpc: '2.0', id: 2, error: { code: -32029 } });
      } finally {
        limiter.consume = spend;
      }
    });
  });
});
