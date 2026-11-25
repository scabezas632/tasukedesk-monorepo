import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import type { AppLogger, LogFields } from '../../../shared/application/app-logger.js';
import type { RateLimiter } from '../../../shared/application/rate-limiter.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { McpCallContext } from '../protocol/mcp-tool.js';
import { verifySlackSignature } from './slack-signature.js';

/** The JSON-RPC error codes of the gate: the standard ones, and server-defined ones (-32000 to -32099) for what only a gate refuses. */
export const SlackbotRpcError = { PARSE_ERROR: -32700, INVALID_REQUEST: -32600, UNAUTHORIZED: -32001, FORBIDDEN: -32003, TOO_MANY_REQUESTS: -32029 } as const;

/** The installation's Slack app as Slackbot needs it (ADR-0077 §5, §9): the organization it serves, its workspace (`auth.test`) and its signing secret. */
export interface SlackbotInstallation {
  readonly tenantId: TenantId;
  readonly teamId: string;
  readonly signingSecret: string;
}

export interface SlackbotGateDeps {
  /** `undefined` while no Slack app is connected or it has no signing secret: Slackbot cannot be verified, so the gate is closed (ADR-0077 §5). */
  readonly installation: () => SlackbotInstallation | undefined;
  /** Stamps the organization of the work in progress (ADR-0030), before anything of it is read. */
  readonly enter: (tenantId: TenantId) => void;
  /** Whether the organization in context enabled `slackbot` in `mcpClients` (ADR-0103 §6), read now. */
  readonly enabled: () => Promise<boolean>;
  /** The ACTIVE agent the Slack user maps to by the verified e-mail (ADR-0077 §5 step 3), with roles and teams from Tasuke (step 4, golden rule 9). */
  readonly actorOf: (tenantId: TenantId, slackUserId: string) => Promise<AgentActorRef | undefined>;
  /** Per agent (ADR-0103 §8). */
  readonly limiter: RateLimiter;
  readonly clock: Clock;
  readonly logger: AppLogger;
  /** The fixed text of an unmapped Slack user, the one the Slack thread answers (ADR-0077 §5 step 3). */
  readonly unmappedText: string;
  /** The panel's address of the organization (`PUBLIC_URL`, ADR-0103 §9), for the links of an answer; never the request's `Host`. */
  readonly panelUrl: string | undefined;
}

/** What the controller hands over: the raw body as it arrived (absent when it was over the limit) and the two signature headers. */
export interface SlackbotRequest {
  readonly rawBody: Buffer | undefined;
  readonly tooLarge: boolean;
  readonly timestamp: string | undefined;
  readonly signature: string | undefined;
}

type JsonRpcId = string | number;

export type SlackbotDecision =
  /** ADR-0077 §4: the route answers 404, as if it did not exist, whatever the reason. */
  | { readonly kind: 'closed' }
  /** A signed notification: nothing to do in a stateless server (202, no body). */
  | { readonly kind: 'notification' }
  | { readonly kind: 'refused'; readonly status: number; readonly id: JsonRpcId | null; readonly error: { readonly code: number; readonly message: string }; readonly retryAfterSeconds?: number }
  | { readonly kind: 'admitted'; readonly message: Record<string, unknown>; readonly ctx: McpCallContext };

/** A Slack user or workspace id as Slack writes them: only such a value reaches a log, never what else the field could carry. */
const SLACK_ID = /^[A-Z][A-Z0-9]{2,30}$/;
const slackIdOf = (value: unknown): string | undefined => (typeof value === 'string' && SLACK_ID.test(value) ? value : undefined);

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `params._meta.slack` (https://docs.slack.dev/ai/slackbot-mcp-client): `user_id`, `team_id` and `enterprise_id`, which Slack adds to every request. */
function slackIdentityOf(message: Record<string, unknown>): Record<string, unknown> | undefined {
  const params = message['params'];
  const meta = isObject(params) ? params['_meta'] : undefined;
  const slack = isObject(meta) ? meta['slack'] : undefined;
  return isObject(slack) ? slack : undefined;
}

const idOf = (message: Record<string, unknown>): JsonRpcId | null => {
  const id = message['id'];
  return typeof id === 'string' || typeof id === 'number' ? id : null;
};

/**
 * The Slackbot gate of `POST /v1/mcp/slack` (ADR-0077 §4-§5, ADR-0103 §1, §6, §8): it only identifies, then the common tool layer answers. On every call, in
 * this order, the first failure answers and nothing runs:
 * 0. **Open:** a Slack app connected with its signing secret, and `slackbot` enabled by the organization. Otherwise, and for a workspace that is not the
 *    installation's, the route is closed: 404, the same answer for every reason, so nothing reveals it exists or which condition failed.
 * 1. **Size:** a body over the limit is refused before anything parses it (413).
 * 2. **Signature** over the raw body, within 5 minutes (401, `SLACK_SIGNATURE_INVALID`).
 * 3. **Workspace:** `_meta.slack.team_id` is the installation's; a null team (Enterprise Grid) or any `enterprise_id` is refused in the pilot (ADR-0077
 *    open question 4). A request without `_meta.slack` names no workspace, so it is closed too. A notification executes nothing and needs the signature only.
 * 4. **Agent:** the Slack user maps to an ACTIVE agent (fixed `unmapped` text otherwise), whose `ActorRef` comes from Tasuke: nothing of `_meta.slack`, the
 *    arguments or the text the assistant wrote grants a permission (golden rule 9).
 * 5. **Rate:** per agent (429 with when to come back).
 * Nothing is stored per request: a read repeated within the window has no effect (ADR-0077 §5). Logs carry codes and ids only, never the body, the secret or
 * the signature (ADR-0077 §10).
 */
export class SlackbotGate {
  constructor(private readonly deps: SlackbotGateDeps) {}

  /** Step 0 alone, for the methods that carry no body (GET, DELETE): open means they answer 405, closed 404. */
  async open(): Promise<boolean> {
    return (await this.opened()) !== undefined;
  }

  async admit(request: SlackbotRequest): Promise<SlackbotDecision> {
    const installation = await this.opened();
    if (installation === undefined) return { kind: 'closed' };
    const { tenantId } = installation;
    if (request.tooLarge || request.rawBody === undefined) {
      this.refusal('BODY_TOO_LARGE', { tenantId });
      return refused(413, null, SlackbotRpcError.INVALID_REQUEST, 'Request too large');
    }
    const rawBody = request.rawBody;
    const parsed = parse(rawBody);
    const signed = verifySlackSignature({ signingSecret: installation.signingSecret, timestamp: request.timestamp, signature: request.signature, rawBody, nowMs: this.deps.clock.now().getTime() });
    if (!signed) {
      const slackUserId = isObject(parsed) ? slackIdOf(slackIdentityOf(parsed)?.['user_id']) : undefined;
      this.refusal('SLACK_SIGNATURE_INVALID', { tenantId, ...(slackUserId === undefined ? {} : { slackUserId }) }, 'warn');
      return refused(401, null, SlackbotRpcError.UNAUTHORIZED, 'Unauthorized');
    }
    if (parsed === PARSE_FAILED) return refused(400, null, SlackbotRpcError.PARSE_ERROR, 'Parse error');
    if (!isObject(parsed)) return refused(400, null, SlackbotRpcError.INVALID_REQUEST, 'Invalid Request');
    if (!('id' in parsed)) return { kind: 'notification' };

    const identity = slackIdentityOf(parsed);
    const slackUserId = slackIdOf(identity?.['user_id']);
    const enterprise = identity?.['enterprise_id'];
    if (identity === undefined || identity['team_id'] !== installation.teamId || (enterprise !== undefined && enterprise !== null) || slackUserId === undefined) {
      this.refusal('SLACK_WORKSPACE_UNKNOWN', { tenantId });
      return { kind: 'closed' };
    }
    const actor = await this.deps.actorOf(tenantId, slackUserId);
    if (actor === undefined) {
      this.refusal('SLACK_USER_UNMAPPED', { slackUserId, tenantId });
      return refused(200, idOf(parsed), SlackbotRpcError.FORBIDDEN, this.deps.unmappedText);
    }
    const rate = await this.deps.limiter.consume(`slackbot:${tenantId}:${actor.agentId}`);
    if (!rate.allowed) {
      this.refusal('RATE_LIMITED', { actorId: actor.agentId, tenantId });
      return { ...refused(429, idOf(parsed), SlackbotRpcError.TOO_MANY_REQUESTS, 'Too many requests'), retryAfterSeconds: rate.retryAfterSeconds };
    }
    // ADR-0104 §5: Slackbot has no OAuth scopes (ADR-0077 §5), so the context carries none: what content leaves through it is decided by the two keys alone,
    // the organization's permission for `slackbot` and the product's switch, after the panel's policy. That is why its warnings for the internal notes speak
    // of `external` channels (§8): nothing narrower than those two keys stands between a note and a Slack channel Tasuke cannot see.
    return { kind: 'admitted', message: parsed, ctx: { actor, client: 'slackbot', panelUrl: this.deps.panelUrl } };
  }

  /** Step 0: the installation's app, its organization stamped, and `slackbot` enabled there, all read now. */
  private async opened(): Promise<SlackbotInstallation | undefined> {
    const installation = this.deps.installation();
    if (installation === undefined) return undefined;
    this.deps.enter(installation.tenantId);
    return (await this.deps.enabled()) ? installation : undefined;
  }

  private refusal(code: string, fields: LogFields, level: 'info' | 'warn' = 'info'): void {
    this.deps.logger[level]('mcp_slack_refused', { client: 'slackbot', code, ...fields });
  }
}

const PARSE_FAILED = Symbol('parse-failed');

function parse(rawBody: Buffer): unknown {
  try {
    return JSON.parse(rawBody.toString('utf8')) as unknown;
  } catch {
    return PARSE_FAILED;
  }
}

const refused = (status: number, id: JsonRpcId | null, code: number, message: string): Extract<SlackbotDecision, { kind: 'refused' }> => ({ kind: 'refused', status, id, error: { code, message } });
