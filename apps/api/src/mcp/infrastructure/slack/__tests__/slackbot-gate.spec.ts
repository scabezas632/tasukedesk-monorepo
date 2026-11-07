import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentActorRef } from '../../../../identity/application/actor-ref.assembler.js';
import type { LogFields } from '../../../../shared/application/app-logger.js';
import type { RateLimitDecision, RateLimiter } from '../../../../shared/application/rate-limiter.js';
import { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { SlackbotGate, SlackbotRpcError } from '../slackbot-gate.js';
import type { SlackbotGateDeps, SlackbotInstallation } from '../slackbot-gate.js';

const SECRET = '0123456789abcdef0123456789abcdef';
const TENANT = TenantId('00000000-0000-7000-a000-0000000000a1');
const TEAM = 'T0042';
const NOW = new Date('2026-11-07T12:00:00.000Z');
const UNMAPPED = 'No active agent maps to you.';
const ADA: AgentActorRef = { type: 'AGENT', tenantId: TENANT, agentId: '00000000-0000-7000-8000-0000000000ad', tenantAdmin: false, memberships: [], teamIds: [] };

class FakeLimiter implements RateLimiter {
  readonly keys: string[] = [];
  decision: RateLimitDecision = { allowed: true, retryAfterSeconds: 0 };
  consume(key: string): Promise<RateLimitDecision> {
    this.keys.push(key);
    return Promise.resolve(this.decision);
  }
  refund(): Promise<void> {
    return Promise.resolve();
  }
}

const call = (meta: unknown = { user_id: 'U0ADA', team_id: TEAM, enterprise_id: null }, extra: Record<string, unknown> = {}) =>
  ({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_ticket', arguments: { number: 'IBU-1' }, ...(meta === null ? {} : { _meta: { slack: meta } }) }, ...extra });

/** ADR-0077 §4-§5, ADR-0103 §6/§8: the Slackbot gate, in the order of ADR-0077 §5, re-checked on every call. */
describe('SlackbotGate', () => {
  let installation: SlackbotInstallation | undefined;
  let enabled: boolean;
  let actors: Map<string, AgentActorRef>;
  let entered: TenantId[];
  let logs: { message: string; fields: LogFields | undefined }[];
  let limiter: FakeLimiter;

  beforeEach(() => {
    installation = { tenantId: TENANT, teamId: TEAM, signingSecret: SECRET };
    enabled = true;
    actors = new Map([['U0ADA', ADA]]);
    entered = [];
    logs = [];
    limiter = new FakeLimiter();
  });

  const gate = (): SlackbotGate => {
    const record = (message: string, fields?: LogFields): void => {
      logs.push({ message, fields });
    };
    const deps: SlackbotGateDeps = {
      installation: () => installation,
      enter: (tenantId) => entered.push(tenantId),
      enabled: () => Promise.resolve(enabled),
      actorOf: (_tenantId, slackUserId) => Promise.resolve(actors.get(slackUserId)),
      limiter,
      clock: { now: () => NOW },
      logger: { info: record, warn: record, error: record },
      unmappedText: UNMAPPED,
      panelUrl: 'https://desk.example.com',
    };
    return new SlackbotGate(deps);
  };

  const signed = (message: unknown, over: { secret?: string; timestamp?: string; tooLarge?: boolean } = {}) => {
    const rawBody = Buffer.from(typeof message === 'string' ? message : JSON.stringify(message));
    const timestamp = over.timestamp ?? String(Math.floor(NOW.getTime() / 1000));
    const signature = `v0=${createHmac('sha256', over.secret ?? SECRET).update(`v0:${timestamp}:`).update(rawBody).digest('hex')}`;
    return { rawBody, timestamp, signature, tooLarge: over.tooLarge ?? false };
  };

  it('admits a signed call of a mapped agent, with the actor from Tasuke, the client and the panel address', async () => {
    const decision = await gate().admit(signed(call()));

    expect(decision).toEqual({ kind: 'admitted', message: call(), ctx: { actor: ADA, client: 'slackbot', panelUrl: 'https://desk.example.com' } });
    expect(entered).toEqual([TENANT]);
    expect(limiter.keys).toEqual([`slackbot:${TENANT}:${ADA.agentId}`]);
  });

  it('is closed (404, the same for every reason) while Slack is not connected, has no signing secret, or Slackbot is not enabled', async () => {
    installation = undefined;
    expect(await gate().admit(signed(call()))).toEqual({ kind: 'closed' });
    expect(await gate().open()).toBe(false);

    installation = { tenantId: TENANT, teamId: TEAM, signingSecret: SECRET };
    enabled = false;
    expect(await gate().admit(signed(call()))).toEqual({ kind: 'closed' });
    expect(await gate().open()).toBe(false);
  });

  it('answers closed before it looks at the size of the body or the signature', async () => {
    enabled = false;

    expect(await gate().admit({ ...signed(call(), { secret: 'wrong' }), tooLarge: true })).toEqual({ kind: 'closed' });
  });

  it('refuses a body over the limit with 413 once the gate is open', async () => {
    const decision = await gate().admit({ rawBody: undefined, timestamp: undefined, signature: undefined, tooLarge: true });

    expect(decision).toMatchObject({ kind: 'refused', status: 413, id: null, error: { code: SlackbotRpcError.INVALID_REQUEST } });
  });

  it('refuses a wrong signature or a stale timestamp with 401 and a fixed text, logged as SLACK_SIGNATURE_INVALID without the body', async () => {
    for (const request of [signed(call(), { secret: 'another-secret' }), signed(call(), { timestamp: String(Math.floor(NOW.getTime() / 1000) - 301) })]) {
      const decision = await gate().admit(request);
      expect(decision).toEqual({ kind: 'refused', status: 401, id: null, error: { code: SlackbotRpcError.UNAUTHORIZED, message: 'Unauthorized' } });
    }
    expect(actors.size).toBe(1);
    expect(logs.map((line) => line.fields?.['code'])).toEqual(['SLACK_SIGNATURE_INVALID', 'SLACK_SIGNATURE_INVALID']);
    expect(JSON.stringify(logs)).not.toContain('IBU-1');
    expect(JSON.stringify(logs)).not.toContain(SECRET);
  });

  it('answers a parse error to a signed body that is not JSON', async () => {
    expect(await gate().admit(signed('{not json'))).toMatchObject({ kind: 'refused', status: 400, id: null, error: { code: SlackbotRpcError.PARSE_ERROR } });
  });

  it('accepts a signed notification with nothing to do', async () => {
    expect(await gate().admit(signed({ jsonrpc: '2.0', method: 'notifications/initialized' }))).toEqual({ kind: 'notification' });
  });

  it('is closed for a workspace that is not the installation, a null team (Enterprise Grid), an enterprise, or no Slack identity at all', async () => {
    for (const meta of [{ user_id: 'U0ADA', team_id: 'T0OTHER' }, { user_id: 'U0ADA', team_id: null, enterprise_id: 'E01' }, { user_id: 'U0ADA', team_id: TEAM, enterprise_id: 'E01' }, null]) {
      expect(await gate().admit(signed(call(meta)))).toEqual({ kind: 'closed' });
    }
    expect(limiter.keys).toEqual([]);
    expect(logs.every((line) => line.fields?.['code'] === 'SLACK_WORKSPACE_UNKNOWN')).toBe(true);
  });

  it('refuses a Slack user who maps to no active agent with the fixed unmapped text, logged with the Slack user id only', async () => {
    const decision = await gate().admit(signed(call({ user_id: 'U0NOBODY', team_id: TEAM })));

    expect(decision).toEqual({ kind: 'refused', status: 200, id: 7, error: { code: SlackbotRpcError.FORBIDDEN, message: UNMAPPED } });
    expect(logs).toEqual([{ message: 'mcp_slack_refused', fields: { client: 'slackbot', code: 'SLACK_USER_UNMAPPED', slackUserId: 'U0NOBODY', tenantId: TENANT } }]);
  });

  it('refuses the agent past its rate limit with 429 and when to come back', async () => {
    limiter.decision = { allowed: false, retryAfterSeconds: 12 };

    const decision = await gate().admit(signed(call()));

    expect(decision).toEqual({ kind: 'refused', status: 429, id: 7, retryAfterSeconds: 12, error: { code: SlackbotRpcError.TOO_MANY_REQUESTS, message: 'Too many requests' } });
  });

  it('never takes a permission from _meta.slack: the actor is the one Tasuke maps, whatever else the call carries', async () => {
    const decision = await gate().admit(signed(call({ user_id: 'U0ADA', team_id: TEAM, roles: ['TENANT_ADMIN'], agentId: 'someone-else' })));

    expect(decision).toMatchObject({ kind: 'admitted', ctx: { actor: ADA } });
  });
});
