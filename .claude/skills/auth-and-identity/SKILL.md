---
name: auth-and-identity
description: Authentication and identity in Tasuke Desk — agent identity providers (Google Workspace OIDC and the product-users bridge), Nuxt BFF sessions, customer tokens signed by products, Slack identity mapping, service API keys, NestJS guards and the ActorRef. Use this skill whenever you touch login, sessions, tokens, guards, API keys, JWKS, user/agent/contact identity, or any endpoint's authentication — even when the task only mentions "login", "permissions" or "who is calling".
---

# Authentication and identity

**Guards authenticate; use cases authorize.** Every authentication path ends in the same
`ActorRef`, and business permissions are decided only by domain policies.

```ts
type ProductRole = 'VIEWER' | 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN';
type ActorRef =
  | { type: 'AGENT'; agentId: string; platformAdmin: boolean;
      memberships: ReadonlyArray<{ productId: string; role: ProductRole }>; teamIds: readonly string[];
      knowledgeMemberships?: ReadonlyArray<{ productId: string; role: KnowledgeRole }> } // Dojo, ADR-0170 §9
  | { type: 'CONTACT'; contactId: string; productId: string; companyScope: boolean }
  | { type: 'SERVICE'; productId: string; apiKeyId: string; scopes: Scope[] }
  | { type: 'INTEGRATION'; integration: 'LINEAR'; productId: string; connectionId: string } // ADR-0126
  | { type: 'INTEGRATION'; integration: 'MONITORING'; connectionId: string } // no product, so it reaches no ticket (ADR-0173 §6)
  | { type: 'SYSTEM'; reason: string }; // scheduler, automations
```

Agent roles, memberships and teams are **loaded from Tasuke Desk**, never trusted from
token claims. An external identity only proves *who* someone is. The guard builds the agent
`ActorRef` through an assembler that reads the `Agent` (identity context: product
memberships, `platformAdmin`) and the teams the agent belongs to (products context).

## Roles and permissions (ADR-0017)

Tasuke roles cover ticketing only; backoffice roles are never modeled here (ADR-0015).
Systems are linked by the person's identity (issuer + subject), never by syncing roles.

| Role | Scope | Can |
|---|---|---|
| `VIEWER` | per product | «Lector» (ADR-0121): reads every ticket of the product (internal notes, activity, attachments), its configuration and agents' directory, and contacts without e-mail/phone; writes nothing (every write needs at least `AGENT`); never in a team, never assignable; marked `readOnlyAccess` on `GET /v1/tickets/:id` |
| `AGENT` | per product | See and operate the tickets of their teams; internal notes; transitions allowed by workflow conditions; take escalations of their team |
| `SUPERVISOR` | per product | `AGENT` + see all teams of the product, reassign, receive escalations, product analytics |
| `PRODUCT_ADMIN` | per product | `SUPERVISOR` + configure the product (teams, team levels and members, workflow, statuses, SLA and level targets, canned responses, notification rules, intake sources); reads the agents of its product and the registry of companies (ADR-0036); every role of a product reads that product's configuration and its agents' directory (ADR-0038) |
| `PLATFORM_ADMIN` | global flag (`platformAdmin`), not a product role | Create products; create/deactivate agents and link identities; grant/revoke product roles; manage identity providers and API keys; set `triageTeamId` (ADR-0018); keeps the registry of companies (ADR-0032). **Does not see ticket content** without a product membership. Reads every agent and company |

- Roles are hierarchical; a membership is `{ productId, role }`, one per product.
- Dojo roles (ADR-0170 §9) are a SEPARATE list, `knowledgeMemberships` (`AUTHOR` writes drafts, `EDITOR` also publishes and archives), read with
  `knowledgeRoleIn`. Never read them through `roleIn`, `memberships` or a Desk policy: whoever only has Dojo sees no ticket, contact or configuration,
  only the product's name, topics and brand. A `PRODUCT_ADMIN` is an administrator in both; any Desk role reads Dojo.
- «Publicador» of Shirase (ADR-0173 §9) is a mark of the organization, `bulletinPublisher`, never a membership: it opens no ticket, contact or
  configuration. Read it with `mayPublishBulletins` (true for the organization's administrator too); a personal access token never carries it.
- Replying to the customer additionally requires membership of the help desk team that owns
  the ticket, i.e. the ticket's `ownerTeamId` (golden rule 1, ADR-0025). No role grants it alone.
- Help desk agent vs specialist is decided by **team membership** (`Team.level`: level 1 = help desk, ADR-0019), never by a role.
- A team member must hold a membership (at least `AGENT`) in the team's product.
- Every grant/revoke of a role or of `platformAdmin` writes an audit entry.
- The first `PLATFORM_ADMIN` comes from deployment seed config, not from the API.

Pure helpers in `shared/kernel/actor-ref.ts` (which also exports `ActorRef` and `ProductRole`; no framework imports) keep policies short:

```ts
const ROLE_RANK = { VIEWER: 0, AGENT: 1, SUPERVISOR: 2, PRODUCT_ADMIN: 3 } as const satisfies Record<ProductRole, number>;

export function hasAtLeast(role: ProductRole, required: ProductRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[required];
}

export function roleIn(actor: Extract<ActorRef, { type: 'AGENT' }>, productId: string): Option<ProductRole> {
  const membership = actor.memberships.find((m) => m.productId === productId);
  return membership ? Some(membership.role) : None;
}
```

Policies return `Result` with a typed `DomainError` (see `errors-and-results`):

```ts
// products/domain/can-configure-product.policy.ts
export class CanConfigureProductPolicy {
  check(actor: ActorRef, productId: ProductId): Result<void, InsufficientRoleError> {
    if (actor.type !== 'AGENT') return Err(new InsufficientRoleError('PRODUCT_ADMIN'));
    const allowed = roleIn(actor, productId).map((r) => hasAtLeast(r, 'PRODUCT_ADMIN')).unwrapOr(false);
    return allowed ? Ok(undefined) : Err(new InsufficientRoleError('PRODUCT_ADMIN'));
  }
}

// ticketing/domain/can-reply-to-customer.policy.ts: membership is necessary, role is irrelevant
export class CanReplyToCustomerPolicy {
  // Always the ticket's own ownerTeamId (ADR-0025), never a lookup of "the product's help desk".
  check(actor: ActorRef, ticket: { ownerTeamId: TeamId }): Result<void, ReplyNotAllowedError> {
    const inOwningHelpDesk = actor.type === 'AGENT' && actor.teamIds.includes(ticket.ownerTeamId);
    return inOwningHelpDesk ? Ok(undefined) : Err(new ReplyNotAllowedError());
  }
}
```

`InsufficientRoleError` has `code = 'INSUFFICIENT_ROLE'` (403) and a static message; it names
the required role, never user data. Reading a ticket needs `roleIn(...)` of at least `AGENT` in
the ticket's product **and** (below `SUPERVISOR`) membership of the ticket's `ownerTeamId`; having
`platformAdmin` adds nothing.

### Triage policy (ADR-0018)

A ticket in triage has no product, so the product rules above do not apply. Whoever may see,
annotate and classify it is the membership of the team in the platform setting `triageTeamId`.
The use case loads that setting (`Option`, it may be unset) and passes it to the policy; the
policy never reads settings itself.

```ts
// ticketing/domain/can-triage.policy.ts
export class CanTriagePolicy {
  check(
    actor: ActorRef,
    triageTeam: Option<{ id: TeamId; productId: ProductId }>,
  ): Result<void, TriageNotAllowedError> {
    if (actor.type !== 'AGENT' || triageTeam.isNone()) return Err(new TriageNotAllowedError());
    const team = triageTeam.unwrap();
    const isMember = actor.teamIds.includes(team.id);
    const hasRole = roleIn(actor, team.productId).map((r) => hasAtLeast(r, 'AGENT')).unwrapOr(false);
    return isMember && hasRole ? Ok(undefined) : Err(new TriageNotAllowedError());
  }
}
```

`TriageNotAllowedError` has `code = 'TRIAGE_NOT_ALLOWED'` (403) and a static message; an unset
`triageTeamId` returns the same error, so it reveals nothing. The same policy guards reading the
triage queue, internal notes on triage tickets and `TriageTicket`. `platformAdmin` adds nothing
(it only configures `triageTeamId`), agents of other products are denied, and
`ReplyToCustomer` stays denied for every actor while the ticket is in triage (no owning help
desk team yet, so no `ownerTeamId`). After classification the ticket follows the product rules; triage members who are
not in the product's teams lose access.

## Actors and mechanisms

| Actor | Channel | Mechanism | Guard |
|---|---|---|---|
| Agent | Admin panel | Pluggable identity provider → Nuxt BFF session → bearer | `AgentAuthGuard` |
| Agent | Slack | Slack signature + Slack user → agent by verified email | Slack adapter |
| Customer | Widget / product front | Product-signed JWT | `ContactAuthGuard` |
| Agent | Own scripts and tools (REST only) | Personal access token `tsp_...` in `Authorization: Bearer` (ADR-0131) | `AgentAuthGuard` |
| Customer | Portal of the academy | Session of Tasuke Desk, opened once with a product-signed JWT (ADR-0176) | `ContactAuthGuard`, with the short token of that session |
| Service | Product backend | Hashed, scoped API key | `ApiKeyGuard` |
| Monitoring tool | `POST /v1/monitoring/signals` | Hashed key of its connection, `tsm_...` in `X-Monitoring-Key` (ADR-0173 §6) | `MonitoringKeyGuard` |
| Webhooks | Slack, Linear, email | Provider signature | per-adapter verifier |

## Agents: pluggable identity providers

Port `AgentIdentityProvider` in the `identity` context; each adapter turns an external
login into a verified `ExternalIdentity { provider, subject, email }`.

- `GoogleWorkspaceOidcProvider` — target provider. OIDC authorization code + PKCE,
  restrict to the company domain (`hd` claim and verified email).
- `ProductUserBridgeProvider` — initial provider: agents log in with their account in the
  company's own product. If the product exposes OIDC, configure it as a second generic
  OIDC provider instead of writing custom code. Otherwise use the signed handoff:
  1. Panel redirects to the product's `/tasuke/sso?state=...`.
  2. The logged-in product backend signs a JWT (`iss` = product, `aud` = `tasuke-agent`,
     `sub`, `email`, `jti`, `exp` ≤ 60 s) and redirects to the panel callback.
  3. Nuxt server checks `state` against its sealed cookie and sends the token to the API, which
     verifies signature (product JWKS), issuer, audience, expiry, `exp - iat` <= the provider's
     `maxTokenAgeSeconds` (default 60; no `iat` is refused) and that the `jti` was not used before
     (default `requireJti: true`; stored per provider in `agent_used_tokens`, unique `_id` + TTL on
     the token's `exp` plus the clock tolerance; a replay is the generic 401, logged as
     `TOKEN_REPLAYED`, on `/auth/exchange` and `/auth/sessions` alike). A provider whose tokens have
     no `jti` (Google ID tokens) is configured `requireJti: false` with a larger max age.
  The handoff reaches the panel as an auto-submitting HTML form POST (OIDC `form_post`; fields
  `state`, `subject_token`), never a token in a query string. Full contract: docs/09. In local
  development and CI `tools/dev-idp` plays the product (dev/CI only; `apps/*` never depend on it).

Rules:
- An `Agent` must exist, be active and have the identity linked
  (`identities: [{ provider, subject }]`) before any login or token exchange succeeds. No
  auto-provisioning of agents or roles; `PLATFORM_ADMIN` creates them and links identities.
- Offboarding: disabling the identity at the provider cuts panel/exchange access within the
  15-minute token TTL; Slack access (mapped by verified email) is cut only by deactivating the
  `Agent`, which must always be done (it also unassigns tickets).
- One agent may have several linked identities, which allows migrating from the bridge to
  Workspace without losing history. Providers are enabled per environment via config.
- Only issuers explicitly configured as agent providers are accepted for agent login.

## Admin panel session (Nuxt as BFF)

- The Nuxt server performs the login and stores tokens in an encrypted, `httpOnly`,
  `Secure`, `SameSite=Lax` session cookie. The browser never holds a bearer token.
- Panel requests go through Nuxt server routes, which call the API with `@tasuke/sdk`
  in bearer mode. CSRF protection on mutating routes.
- Short-lived access token issued by Tasuke Desk after login; refresh handled server-side with the API session below (ADR-0040): the refresh token lives only in the encrypted httpOnly session.

## Token exchange (ADR-0016)

`POST /auth/exchange` turns a token from a configured agent identity provider into a Tasuke
agent access token. Used by the panel BFF and by external backoffices acting on behalf of a
person. Rules:
- Accept only issuers configured as agent providers, verified by JWKS (asymmetric only).
- Require the staff-only audience `tasuke-agent`; a customer token (`tasuke-contact`) or a
  generic product token is rejected.
- The identity must be linked to an active `Agent`; roles come from Tasuke, never from claims.
- Issued token: 15 min, no refresh token; backoffices exchange again. The panel BFF cannot (the product-user bridge token is single use and <= 60 s): it uses the session below. Audit records the agent.
- Callers are servers only (BFF, backoffice backend); never call it from a browser.
- Built: `ExchangeAgentToken` records its own audit event through an `EventRecorder` (the exchange changes no aggregate): `identity.token-exchanged` (`agentId`,
  `provider`; actor the agent) once an active agent was let in. The token is issued FIRST and the event recorded after, so the audit never claims a token that was
  never issued; if recording fails the fault propagates and the token is not handed out. Nothing else is audited: a token that does not verify proves nobody, and an
  identity the provider vouched for that no active agent holds is an account of the provider, not of Tasuke (a row per attempt would let anyone grow an outbox and an
  audit trail that are kept for months). Both are LOGGED with a constant reason (`token_exchange_failed reason=...`; the second also `provider=<slug>`, a configuration value) and rate limited.
  Never the subject, a hash or reference of it (a hashed e-mail is reversible with a dictionary), the token or a claim in an event or a log.
- Built: the door has two limits, in-memory fixed windows per process, 429 `RATE_LIMITED` + `Retry-After`, numbers from env (`EXCHANGE_RATE_LIMIT_IDENTITY`,
  `EXCHANGE_RATE_LIMIT_IDENTITY_WINDOW_SECONDS`, `EXCHANGE_RATE_LIMIT_ADDRESS`, `EXCHANGE_RATE_LIMIT_ADDRESS_WINDOW_SECONDS`; defaults 30/60 s and 600/60 s; docs/07).
  The budget is the VERIFIED identity's (provider + subject), consumed after the provider vouched for the token: the caller is the panel BFF, so a per-address budget would
  cap every login. The address (IPv6 by /64) is only a brake: every attempt spends one unit up front (atomic `consume`), decided before the body schema is validated or the token
  verified, and the unit is refunded only when a token was issued (garbage, 503s and verified non-agents count; a login never does) (on Express the body parser runs before guards; see `nestjs`). The address is the end user's only when the hop in front of the API is trusted: optional `TRUSTED_PROXIES` (addresses, CIDR ranges, `loopback`/`linklocal`/`uniquelocal`; unset trusts nobody) becomes Express `trust proxy` in `configureApp`, so `request.ip` honors `X-Forwarded-For` from those hops only (docs/07). Not built: rotating the signing key (`kid`; there is one key) and a limiter shared by the replicas.


## Panel session with a rotating refresh token (ADR-0040)

`POST /v1/auth/sessions` (same body and admission as the exchange; 201), `POST /v1/auth/sessions/refresh` (200, a new access token AND a new refresh token) and
`POST /v1/auth/sessions/revocation` (204, the logout). The exchange is unchanged. Servers only: the refresh token never reaches a browser.
- Refresh token: `tsr_` + 256 random bits (base64url), only its SHA-256 is stored (`agent_sessions`, aggregate `AgentSession`); never in a log, event, audit entry or span.
- Rotation is a version-checked save. The successor of a token is DERIVED, not random: `tsr_` + base64url(HMAC-SHA256(`AGENT_SESSION_TOKEN_SECRET`, "tasuke-session-successor-v1" NUL sessionId NUL hash of the
  presented token)); only the first token of a session is random. A RETIRED token coming back revokes the whole session (`REUSE_DETECTED`) except the JUST-retired one (the immediate predecessor of the current
  token): within 30 s of its rotation (`REFRESH_GRACE_SECONDS`) it is a repetition of a refresh whose answer was lost, or a slow original finishing after its retry, and gets the SAME successor with a fresh access
  token; the session does not change (no second rotation, no save), so the chain never forks. A holder of that token gets the owner's pair for 30 s (accepted trade-off). Older retired tokens (last 100 kept)
  are reuse; beyond that, unknown. Changing the secret only breaks a retry in flight (401, nothing revoked). The secret is required where sessions are served (a provider is configured). Nothing after the
  committed save may fail the response (the address-brake refund is best effort). A 409 on refresh is declared but not expected, and the BFF never repeats it.
- Expiry: absolute `AGENT_SESSION_MAX_SECONDS` (36000) from opening, idle `AGENT_SESSION_IDLE_SECONDS` (7200) from the last refresh. A state, not an event; documents are purged by a TTL index.
- Every refresh re-checks the agent is ACTIVE and still holds the identity (provider + subject) that opened the session, else it revokes (`AGENT_UNAVAILABLE`); roles are read when the
  new access token is issued (the token names the agent only). `DeactivateAgent` revokes all the agent's sessions in its unit of work (`AGENT_DEACTIVATED`).
- Every refusal is the same 401 `AUTHENTICATION_FAILED` (reason only in the log: `session_refresh_failed reason=...`). Logout answers 204 for an unknown token too, and for the token of a session that already expired (idle or absolute) it records nothing: expiry is a state, not an event.
- Limits: opening uses the exchange's two limits; refresh and logout use the exchange's per-address brake (a good refresh gives its unit back, a logout does not); a refresh also has a
  per-session budget (`AGENT_SESSION_REFRESH_LIMIT`/`_WINDOW_SECONDS`, 10/60 s). 429 + `Retry-After`.
- Audit: `identity.agent-session-started` and `identity.agent-session-revoked` (ids, provider, reason). A refresh and an expiry are NOT audited.
- Offboarding: disabling only the provider identity no longer cuts a panel session within 15 minutes; DEACTIVATING THE AGENT does, at once, and is mandatory.

## Customers: product-signed tokens

Decision record: ADR-0023.

- The product backend signs a short-lived JWT for its logged-in user:
  `iss` = product, `aud` = `tasuke-contact`, `sub` (external user id), `email`, `name`,
  `company`, optional `companyScope`, `exp` (minutes). Asymmetric algorithms from an allow-list
  only (never `none` or HMAC). Reusable until it expires: no `jti` store (that is for the agent
  bridge token only); the widget gets a fresh token through the SDK's async `getToken`.
- Each product configures its issuer and **one** key source: a **JWKS URL** (default; HTTPS only,
  timeout and size cap, cached, refreshed on an unknown `kid` with a rate limit) or, only when the
  product has no JWKS, one or more configured public keys (several to allow rotation). Only
  `PRODUCT_ADMIN` configures it and every change is audited.
- The widget's `product-key` selects the product. Verify the token **only** with that product's
  keys and require `iss` to equal its configured issuer, so a token of product A never works for
  product B.
- Implemented (ADR-0032): the widget's `product-key` (for now the product id) picks the product; `JoseCustomerTokenVerifier`
  checks signature (the product's allowed algorithms), issuer, audience `tasuke-contact`, a lifetime of at most 15 minutes and
  `sub`/`email`/`name`; one issuer belongs to ONE product (unique partial index). Every failure is the same 401
  (`CUSTOMER_AUTHENTICATION_FAILED`, `Bearer` challenge, reason only in the log); a key set that cannot be used is a 503
  (`CUSTOMER_IDENTITY_UNAVAILABLE`). The key set URL is narrowed at configuration (`parseJwksUri`) and at fetch time
  (`createJwksFetch`: public addresses only at connect, no redirects, 64 KiB cap). `@CurrentContact()` returns the actor;
  `companyScope` is true only when the product sent it AND the contact has a company, which is the one the token names when it
  names one (a `company` that nobody registered gives no scope, ADR-0170 §10). The guard resolves the contact on
  every request and writes nothing when nothing changed. Static public keys are not built yet.
- `ContactAuthGuard` verifies and builds the `CONTACT` `ActorRef`; the `ContactResolver`
  system-user step maps the claims: find the contact by `(productId, sub)`, create it from
  `email`/`name`/`company` if missing, update it if they changed. There is no
  `UserDirectoryPort` and no call back to the product.
- Golden rule 10: audience `tasuke-contact` vs `tasuke-agent` and separate issuer configuration. An
  issuer configured for agents is not accepted for customers and vice versa.
- Never log or trace the `email` or `name` claims (golden rule 7).
- Customers see their own tickets. `companyScope` widens no ticket read yet; it opens the training progress of their company in the
  academy, where the product turned it on (ADR-0170 §10, `showingCompanyTo` in `knowledge/application/company-progress.ts`).

## Customers in the portal of the academy (ADR-0176)

Three credentials, never interchangeable. The code is in `contacts` (`portal-sign-in.ts`, `portal-sessions.ts`); `knowledge` owns the settings and the routes.
- **Token of the product**: audience `tasuke-portal`, the claims of the widget's token plus `nonce` and `jti`, at most 5 minutes, used once. Verified only with
  the keys of the product or group whose portal answers in that domain. It comes in the body of a form, never in an address, and by itself lets nobody in: it
  gives a code of one use that only the browser that began the visit can spend (the `nonce` is a digest of its cookie and the domain).
- **Session**: a random secret in `__Host-tasuke-session`, only its hash stored, 8 hours, not renewed. Every use asks again whether the portal is on without a
  break and whether the product signs with the same keys, so turning it off or changing the identity ends them all. A new way to change the customer identity
  must reach `PortalSessions.endOutdated`.
- **Token of the academy**: issuer `tasuke-portal`, audience `tasuke-academy`, at most 5 minutes, checked against its session on every request. It opens the
  routes marked `@AllowsPortalSession()`, those of the academy, and nothing else (`PORTAL_TOKEN_NOT_ALLOWED`): a new customer route is closed to it by default.
- A failure never tells the customer why; the reason goes to the log (`academy_portal_sign_in_failed reason=...`), without the token or a claim.

## Agents: personal access tokens (ADR-0131)

- An agent's own credential for the REST API: `tsp_<16 hex>_<secret>`, only the SHA-256 hash of the secret stored,
  plaintext only in the 201 of `POST /v1/me/personal-access-tokens`. `AgentAuthGuard` takes a Bearer value starting
  with `tsp_` down the PAT path (`AuthenticatePersonalAccessToken`); anything else keeps the JWT path. The PAT path
  refuses an `Origin` header and stamps the tenant from the directory by the secret hash (a suspended tenant is the
  generic 401, as for API keys).
- The actor is the owning agent, loaded per request (`ActorRefAssembler.forPersonalAccessToken`), with
  `tenantAdmin: false` always and `credential: 'PERSONAL_ACCESS_TOKEN'`. Use `isPersonalAccessTokenActor` in a policy
  when a use case must refuse it (403 `PERSONAL_ACCESS_TOKEN_NOT_ALLOWED`): PAT management, connected-AI grants and
  identity link/unlink do. A new use case that mints or links a credential must refuse it too.
- Organization switch (`PersonalAccessTokensSwitch`, off by default) gates authentication and creation, not listing or
  revoking. Optional expiry (30/90/365/none, default 90), at most 10 active per agent, deactivation revokes them.
- Never accepted at `/v1/mcp` (MCP OAuth only) nor on `/auth/*`.

## Services: API keys

- Per product, scoped (`tickets:create`, `tickets:read`, `analytics:read`), stored as a hash,
  shown once, rotatable and revocable, with last-used tracking. A backoffice reading support
  KPIs uses `analytics:read` only (aggregates, no ticket content); actions on behalf of a
  person use the token exchange instead, never an API key.
- Server-to-server only. Reject requests carrying an `Origin` header from browsers.

- Administration over HTTP (slice 8a, platform admins only; a `PRODUCT_ADMIN` and a service are refused; reading agents and companies is also open to a `PRODUCT_ADMIN`, ADR-0036): `POST /v1/api-keys` answers 201 `{ id, key }` with
  `Cache-Control: no-store`: the plaintext `tsk_<prefix>_<secret>` exists ONLY there (never split it on `_`: the secret is base64url and holds underscores). Only
  the SHA-256 hash is stored and it is not even read by the list (`GET /v1/api-keys`: product, label, scopes, prefix, creator, last use, revocation). The secret
  and the hash are in no event, audit entry, log line, later response or the OpenAPI schema of what a key is. `POST /v1/api-keys/:id/revocation` is idempotent
  and the key stops authenticating at once. The body of the creation is strict: the system picks the prefix and the secret, and there is no expiry.

## Monitoring tools: the key of a connection (ADR-0173 §6)

- `tsm_<16 hex>_<secret>` in `X-Monitoring-Key`, of the organization and never of a product. It opens `POST /v1/monitoring/signals` and nothing else; every
  key that does not work gets the same 401 (`MonitoringKey` challenge, reason only in the log), one that comes with an `Origin` too.
- Only the hash of its secret is stored; the plaintext is only in the 201 that creates or rotates it (`no-store`). Rotating keeps the previous one for 24 hours, at
  most two work at once, and revoking ends both for good. The administrator of the organization does all of it, never through a personal access token.
- `shared/infrastructure/opaque-secret.ts` makes, parses and compares the three keys of this shape (`tsk_`, `tsp_`, `tsm_`): reuse it for another one, and add its
  prefix to the directory (`monitoring_keys`) so the guard resolves the organization by the hash.

## Identity over HTTP (slice 8a)

All of it is the agents' (a Tasuke access token; a customer, an API key or no credentials are 401) and the use case decides (golden rule 9):

| Route | Use case | Who | Answers |
|---|---|---|---|
| `GET /v1/agents`, `GET /v1/agents/:id` | `ListAgents`, `GetAgent` | `PLATFORM_ADMIN`; a `PRODUCT_ADMIN` for the agents of a product they administer (ADR-0036) | pages by id newest first, filter `productId` (REQUIRED for a `PRODUCT_ADMIN`: 422 without it, 403 for a product that is not theirs); a `PRODUCT_ADMIN` gets 404 for an agent with no role in their products and sees only the roles there; never the e-mail or the subject (the store does not read them) |
| `POST /v1/agents/search` | `ListAgents` | as `GET /v1/agents` | 200 with the same page; body `{ q?, application?: DESK\|KNOWLEDGE, productId?, limit?, cursor? }` (`q` matches the start of words of the name, ignoring case and accents). A POST so the text, personal data, never travels in an address; `application` and `productId` narrow to who holds a role there (the product's administrators count in both) |
| `GET /v1/products/:productId/agents` | `ListProductAgents` | any agent with a role IN THAT product (ADR-0038); the platform mark alone and a role elsewhere get 403 `PRODUCT_ADMINISTRATION_NOT_ALLOWED` (the same code as every product configuration read; the rule is `ProductMemberReadPolicy` in the shared kernel) | reduced view `{ id, displayName, active }` (never e-mail, identities, roles or platform mark); deactivated agents are listed, marked inactive; pages by id newest first, strict query (`limit`, `cursor`) |
| `POST /v1/agents` | `RegisterAgent` | `PLATFORM_ADMIN` | 201 `{ id }`; strict body, no `platformAdmin`, roles or identities |
| `POST /v1/agents/:id/identities` | `LinkAgentIdentity` | `PLATFORM_ADMIN` (own account allowed) | 204; 409 when the identity is taken |
| `PUT` / `DELETE /v1/agents/:id/roles/:productId` | `GrantProductRole`, `RevokeProductRole` | `PLATFORM_ADMIN`, never on oneself | 204; the product must exist; revoking removes the agent from that product's teams (event) |
| `PUT` / `DELETE /v1/agents/:id/knowledge-roles/:productId` | `GrantKnowledgeRole`, `RevokeKnowledgeRole` | `PLATFORM_ADMIN`, never on oneself | 204; the role in Dojo, apart from the one in Desk; `GET /v1/agents?productId=&application=KNOWLEDGE` lists who has one (with the product's administrators) |
| `PUT` / `DELETE /v1/agents/:id/bulletin-publisher` | `SetBulletinPublisher` | `PLATFORM_ADMIN`, never on oneself | 204, idempotent; `GET /v1/agents?application=BULLETINS` lists who has it (with the organization's administrators), without a `productId` |
| `PUT` / `DELETE /v1/agents/:id/platform-admin` | `SetPlatformAdmin` | `PLATFORM_ADMIN`, never on oneself | 204, idempotent; the last active admin is protected (409; out of reach over HTTP) |
| `POST /v1/agents/:id/deactivation` | `DeactivateAgent` | `PLATFORM_ADMIN`, never on oneself | 204; the token stops working at once |
| `GET /v1/me` | `GetMe` | any agent or customer (`CallerGuard`) | `{ kind: 'AGENT', ... }` or `{ kind: 'CONTACT', ... }`; an API key is a 401 |

- Ids in a path are the caller's text: any letter case finds the row, a value that is not an id never reaches the store (BSON UUIDs would throw) and is never
  repeated in the error. The policy answers BEFORE the store is asked, so "not found" is no oracle for outsiders. Self administration is banned whatever the spelling.
- `GET /v1/me` is built from the `ActorRef` the guard loaded for THIS request (roles, memberships and teams: never the token) plus the name from the agents' read
  model; for a customer the name comes from the contacts context through a port. No e-mail of either. `CallerGuard` picks the guard by header (`product-key`: customer).
- Tests that need "another spelling of an id" store the row under a fixed id WITH LETTERS (`test/support/lettered-ids.ts`): counter ids have a letter only sometimes.

## SDK auth modes

```ts
createClient({ baseUrl, auth: { type: 'bearer', getToken } }); // Nuxt BFF, widget, product fronts
createClient({ baseUrl, auth: { type: 'apiKey', key } });      // servers only
createClient({ baseUrl, auth: { type: 'none' } });             // servers only: the session calls (open, refresh, revoke) carry their own credential
// TasukeApiError.retryAfterSeconds holds a 429/503 Retry-After (delay-seconds form)
```

## Testing

- Guard tests: valid, expired, wrong audience, wrong issuer, replayed `jti`, unknown agent,
  inactive agent, customer token on agent endpoint, agent token on customer endpoint, customer
  token of product A with the `product-key` of product B, disallowed algorithm (`none`, HMAC),
  unknown `kid` refresh.
- Policy tests remain independent from how the actor authenticated. Table-driven role x action:

  | Actor | read own-team ticket | read other-team ticket | reassign | configure product | reply to customer |
  |---|---|---|---|---|---|
  | `AGENT`, help desk team | allowed | denied | denied | denied | allowed |
  | `AGENT`, specialist team | allowed | denied | denied | denied | `ReplyNotAllowedError` |
  | `SUPERVISOR`, not in help desk | allowed | allowed | allowed | denied | `ReplyNotAllowedError` |
  | `SUPERVISOR`, in help desk | allowed | allowed | allowed | denied | allowed |
  | `PRODUCT_ADMIN`, not in help desk | allowed | allowed | allowed | allowed | `ReplyNotAllowedError` |
  | `platformAdmin`, no membership | denied | denied | denied | denied | `ReplyNotAllowedError` |
  | `AGENT` of another product | denied | denied | denied | denied | `ReplyNotAllowedError` |
  | `CONTACT` / `SERVICE` | denied | denied | denied | denied | `ReplyNotAllowedError` |

  Ticket access in slice 7a (ADR-0034, `TicketAccessPolicy`): whoever may not **see** a ticket is told it does not exist (404),
  so nobody learns which tickets exist; whoever sees it but may not do the action gets a 403 (`NOTE_NOT_ALLOWED`,
  `MESSAGE_NOT_ALLOWED`, `ASSIGNMENT_NOT_ALLOWED`). The contact who opened a ticket sees it only with the token of the product it
  belongs to; reassigning to another agent needs `SUPERVISOR`; the assignee always belongs to `ownerTeamId`.

  Slice 7b, same policy class: `canTransition` takes the conditions of the workflow edge (`minimumRole`, `assigneeOnly`, `teamIds`)
  and ALL of them must hold, so a `SUPERVISOR` outside the owner team or not assigned is refused (`TRANSITION_NOT_ALLOWED`, 403) and
  no role skips a condition; `canDiscard` (discard and restore) is the owner team's `AGENT` or above, others who see the ticket get
  `TICKET_DISCARD_NOT_ALLOWED`; `listScopeOf` turns the actor into a visibility scope (teams where they have a role, products where
  they supervise) that the list applies inside its query, and an actor with no scope gets `TICKET_LIST_NOT_ALLOWED`. The routes
  authenticate with the agent guard only (customers and API keys do not transition, discard or list agent queues), and the guard
  produces the `ActorRef`; every decision above is made by the use case.

  Discarding (ADR-0024), `DiscardTicket` / `RestoreDiscardedTicket`:

  | Actor | triage ticket | product ticket in category `NEW`, no public reply | any other product ticket |
  |---|---|---|---|
  | `AGENT` in the `triageTeamId` team | allowed | denied | denied |
  | `AGENT` or above in the ticket's `ownerTeamId` | denied | allowed | denied |
  | `AGENT` in a specialist team, or of another product | denied | denied | denied |
  | `PRODUCT_ADMIN` / `SUPERVISOR` not in the ticket's `ownerTeamId` | denied | denied | denied |
  | `platformAdmin`, no membership | denied | denied | denied |

  A product ticket that ever had a public agent reply, or is outside category `NEW`, is denied
  to everyone (`TicketNotDiscardableError`).

  Triage tickets (`CanTriagePolicy`, no product, no public reply):

  | Actor | see / note on triage ticket | `TriageTicket` | reply to customer |
  |---|---|---|---|
  | `AGENT` in the `triageTeamId` team (product role at least `AGENT`) | allowed | allowed | `ReplyNotAllowedError` |
  | `SUPERVISOR` / `PRODUCT_ADMIN` not in the triage team | denied | denied | `ReplyNotAllowedError` |
  | `AGENT` of another product | denied | denied | `ReplyNotAllowedError` |
  | `platformAdmin`, no membership | denied | denied | `ReplyNotAllowedError` |
  | any agent while `triageTeamId` is unset | denied | denied | `ReplyNotAllowedError` |
