import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RecordedCall {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: unknown;
}

export interface FakeApi {
  readonly url: string;
  readonly calls: RecordedCall[];
  /** Calls to one path since the last `reset`. */
  count(path: string): number;
  /** Makes the next `GET /v1/me` answer this problem once. */
  failNextMe(problem: { status: number; code: string; retryAfter?: number }): void;
  /** Access tokens stop working (the agent was deactivated, the session revoked) while refresh keeps answering. */
  revokeAccessTokens(): void;
  /** Every refresh answers 401 from now on. */
  rejectRefresh(): void;
  /** `GET /v1/me` answers 401 to any token from now on, even one just issued by a refresh. */
  rejectMe(): void;
  /** `GET /v1/me` answers a customer (not an agent) from now on. */
  answerMeAsCustomer(): void;
  /** The revocation answers 503 from now on. */
  failRevocation(): void;
  /** Answers a request to the API (`GET /v1/tickets?limit=1`: the method and the path with its query, exactly) with this status and body, until `reset`. With `contentType`, `body` is sent as text (or as bytes, a `Buffer`). */
  stub(method: string, path: string, answer: StubAnswer): void;
  /** Makes `GET /v1/me` answer an agent with these fields over the default ones. */
  setMe(overrides: Record<string, unknown>): void;
  /** Forgets the recorded calls but keeps the sessions (what a test did before the part it asserts on). */
  clearCalls(): void;
  reset(): void;
  close(): Promise<void>;
}

/**
 * A stubbed answer; `field` and `reason` are the structured members of a field-scoped refusal (ADR-0014), and `members` any other extension member of a refusal
 * (the `violations` or `products` of a widget contrast refusal, ADR-0107 §20, §22; the `errors` of a VALIDATION_FAILED). `headers` go with a problem, a `contentType`
 * answer or one without a body (a `304`); `drop` closes the connection without answering (an API that cannot be reached); `stallBodyMs` sends the head and half of a
 * `contentType` body, then waits that long before the rest (an API that stalls in the middle of its answer).
 */
interface StubAnswer { status: number; body?: unknown; code?: string; detail?: string; field?: string; reason?: string; members?: Record<string, unknown>; contentType?: string; delayMs?: number; headers?: Record<string, string>; drop?: boolean; stallBodyMs?: number }

const problem = (response: ServerResponse, status: number, code: string, headers: Record<string, string> = {}, detail?: string, members: Record<string, unknown> = {}): void => {
  response.writeHead(status, { 'content-type': 'application/problem+json', ...headers });
  response.end(JSON.stringify({ type: 'about:blank', title: code, status, code, ...(detail === undefined ? {} : { detail }), ...members }));
};

const json = (response: ServerResponse, status: number, body: unknown): void => {
  response.writeHead(status, { 'content-type': 'application/json' });
  response.end(JSON.stringify(body));
};

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of request as AsyncIterable<Buffer>) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString('utf8');
  if (text === '') return undefined;
  // Only a JSON body is parsed, by its content type; any other (a multipart avatar upload, ADR-0102 §2) is recorded as its raw text, so a test can find the part's name and file name in it.
  if (!(request.headers['content-type'] ?? '').includes('json')) return text;
  return JSON.parse(text) as unknown;
}

/**
 * A stand-in for the Tasuke Desk API with just the routes the BFF uses, speaking the contract of ADR-0040. Subject tokens choose the behavior:
 * `good` opens a session with a comfortable access token, `short` one that is already inside the refresh margin, `rate-limited`, `bad`, `down` and `drop` the failures.
 * The code flow (ADR-0046 §3): starting with provider `dev-oidc` opens an attempt whose state is `api-state-<n>` (`rate-limited` is the brake, anything else the generic 401);
 * completing takes that state with code `good`, `restart` (503 SIGN_IN_RESTART_REQUIRED) or anything else (401). A start with the setup code `GOOD-CODE` opens an attempt too;
 * `rate-limited` is the brake and any other code the generic 401 (ADR-0052).
 */
export async function startFakeApi(): Promise<FakeApi> {
  const calls: RecordedCall[] = [];
  let counter = 0;
  let attempts = 0;
  let openAttempts = new Set<string>();
  let live = new Set<string>(); // valid access tokens
  let currentRefresh: string | undefined; // the only refresh token that works
  let meFailure: { status: number; code: string; retryAfter?: number } | undefined;
  let refreshRejected = false;
  let meRejected = false;
  let meAsCustomer = false;
  let revocationFails = false;
  const stubs = new Map<string, StubAnswer>();
  let meOverrides: Record<string, unknown> = {};
  const session = (expiresIn: number) => {
    counter += 1;
    const accessToken = `at-${counter}`;
    const refreshToken = `rt-${counter}`;
    live.add(accessToken);
    currentRefresh = refreshToken;
    return { accessToken, tokenType: 'Bearer', expiresIn, refreshToken, sessionExpiresAt: new Date(Date.now() + 10 * 3_600_000).toISOString() };
  };

  const server = createServer((request, response) => {
    void (async () => {
      const body = await readBody(request);
      const path = request.url ?? '';
      calls.push({ method: request.method ?? '', path, headers: request.headers, body });
      if (request.method === 'POST' && path === '/v1/auth/sessions') {
        const token = (body as { subjectToken?: string } | undefined)?.subjectToken;
        if (token === 'good') return json(response, 201, session(900));
        if (token === 'short') return json(response, 201, session(60));
        if (token === 'rate-limited') return problem(response, 429, 'RATE_LIMITED', { 'retry-after': '7' });
        if (token === 'down') return problem(response, 503, 'IDENTITY_PROVIDER_UNAVAILABLE');
        if (token === 'drop') return request.socket.destroy();
        return problem(response, 401, 'AUTHENTICATION_FAILED');
      }
      if (request.method === 'POST' && path === '/v1/auth/oidc/authorizations') {
        const { provider, setupCode } = (body ?? {}) as { provider?: string; setupCode?: string };
        if (provider === 'rate-limited' || setupCode === 'rate-limited') return problem(response, 429, 'RATE_LIMITED', { 'retry-after': '7' });
        // ADR-0052: `other-refusal` is a start the API refuses for another reason (the generic 401); any other unknown code is its own 401 SETUP_CODE_INVALID.
        if (setupCode === 'other-refusal') return problem(response, 401, 'AUTHENTICATION_FAILED');
        if (setupCode !== undefined && setupCode !== 'GOOD-CODE') return problem(response, 401, 'SETUP_CODE_INVALID');
        if (provider !== 'dev-oidc') return problem(response, 401, 'AUTHENTICATION_FAILED');
        attempts += 1;
        const state = `api-state-${String(attempts)}`;
        openAttempts.add(state);
        return json(response, 201, { authorizationUrl: `http://127.0.0.1:4010/oidc/authorize?response_type=code&client_id=tasuke&state=${state}&nonce=n-${String(attempts)}`, expiresAt: new Date(Date.now() + 600_000).toISOString() });
      }
      if (request.method === 'POST' && path === '/v1/auth/oidc/sessions') {
        const { state, code } = (body ?? {}) as { state?: string; code?: string };
        const known = state !== undefined && openAttempts.delete(state); // single use, as the API's attempt
        if (!known) return problem(response, 401, 'AUTHENTICATION_FAILED');
        if (code === 'good') return json(response, 201, session(900));
        if (code === 'restart') return problem(response, 503, 'SIGN_IN_RESTART_REQUIRED');
        if (code === 'linked') return problem(response, 409, 'IDENTITY_LINKED_TO_ANOTHER_AGENT'); // ADR-0069 §7: the account is already another agent's
        return problem(response, 401, 'AUTHENTICATION_FAILED');
      }
      if (request.method === 'POST' && path === '/v1/auth/sessions/refresh') {
        await new Promise((resolve) => setTimeout(resolve, 60)); // wide enough for concurrent requests to overlap
        const token = (body as { refreshToken?: string } | undefined)?.refreshToken;
        if (refreshRejected || token !== currentRefresh) return problem(response, 401, 'AUTHENTICATION_FAILED');
        return json(response, 200, session(900));
      }
      if (request.method === 'POST' && path === '/v1/auth/sessions/revocation') {
        if (revocationFails) return problem(response, 503, 'UNKNOWN');
        response.writeHead(204);
        return response.end();
      }
      if (request.method === 'GET' && path === '/v1/me') {
        const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
        if (meRejected || token === undefined || !live.has(token)) return problem(response, 401, 'AUTHENTICATION_FAILED');
        if (meFailure !== undefined) {
          const failure = meFailure;
          meFailure = undefined;
          return problem(response, failure.status, failure.code, failure.retryAfter === undefined ? {} : { 'retry-after': String(failure.retryAfter) });
        }
        if (meAsCustomer) return json(response, 200, { kind: 'CONTACT', id: '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6c', displayName: 'Jane Customer', productId: '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6d' });
        return json(response, 200, { kind: 'AGENT', id: '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b', displayName: 'Ada Agent', platformAdmin: false, active: true, memberships: [], teamIds: [], ...meOverrides });
      }
      const stubbed = stubs.get(`${request.method ?? ''} ${path}`);
      if (stubbed !== undefined) {
        if (stubbed.delayMs !== undefined) await new Promise((resolve) => setTimeout(resolve, stubbed.delayMs));
        if (request.socket.destroyed) return undefined; // the BFF gave up on this call
        if (stubbed.drop === true) return request.socket.destroy();
        if (stubbed.status >= 400) return problem(response, stubbed.status, stubbed.code ?? 'UNKNOWN', stubbed.headers ?? {}, stubbed.detail, { ...stubbed.members, ...(stubbed.field === undefined ? {} : { field: stubbed.field }), ...(stubbed.reason === undefined ? {} : { reason: stubbed.reason }) });
        if (stubbed.body === undefined) {
          response.writeHead(stubbed.status, stubbed.headers ?? {});
          return response.end();
        }
        if (stubbed.contentType !== undefined) {
          response.writeHead(stubbed.status, { 'content-type': stubbed.contentType, ...stubbed.headers });
          const payload = Buffer.from(typeof stubbed.body === 'string' || Buffer.isBuffer(stubbed.body) ? stubbed.body : JSON.stringify(stubbed.body));
          if (stubbed.stallBodyMs === undefined) return response.end(payload);
          const half = Math.floor(payload.length / 2);
          response.write(payload.subarray(0, half));
          await new Promise((resolve) => setTimeout(resolve, stubbed.stallBodyMs));
          if (request.socket.destroyed) return undefined; // the BFF gave up in the middle of the body
          return response.end(payload.subarray(half));
        }
        return json(response, stubbed.status, stubbed.body);
      }
      return problem(response, 404, 'NOT_FOUND');
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    count: (path) => calls.filter((call) => call.path === path).length,
    failNextMe: (failure) => {
      meFailure = failure;
    },
    revokeAccessTokens: () => {
      live = new Set();
    },
    rejectRefresh: () => {
      refreshRejected = true;
    },
    stub: (method, path, answer) => {
      stubs.set(`${method} ${path}`, answer);
    },
    setMe: (overrides) => {
      meOverrides = overrides;
    },
    clearCalls: () => {
      calls.length = 0;
    },
    rejectMe: () => {
      meRejected = true;
    },
    answerMeAsCustomer: () => {
      meAsCustomer = true;
    },
    failRevocation: () => {
      revocationFails = true;
    },
    reset: () => {
      calls.length = 0;
      counter = 0;
      attempts = 0;
      openAttempts = new Set();
      live = new Set();
      currentRefresh = undefined;
      meFailure = undefined;
      refreshRejected = false;
      meRejected = false;
      meAsCustomer = false;
      revocationFails = false;
      stubs.clear();
      meOverrides = {};
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error === undefined ? resolve() : reject(error)));
        server.closeAllConnections();
      }),
  };
}
