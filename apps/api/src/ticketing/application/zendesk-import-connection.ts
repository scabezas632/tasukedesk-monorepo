import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { checkZendeskConnectionFields, ZendeskImportConnection } from '../domain/zendesk-import-connection.js';
import type { ZendeskConnectionTest } from '../domain/zendesk-import-connection.js';
import type { ZendeskImportConnectionRepository } from '../domain/zendesk-import-connection.repository.js';
import { ZendeskConnectionRefusedError, ZendeskNotConnectedError, ZendeskUnavailableError, ZendeskUnexpectedResponseError } from '../domain/zendesk-import.errors.js';
import type { InvalidZendeskConnectionError } from '../domain/zendesk-import.errors.js';
import type { ZendeskAccount, ZendeskAccountCatalog, ZendeskCredentials } from './ports/zendesk-account.js';

/** ADR-0079 §2: the context the token of an organization is sealed for. A sealed token copied to another organization, or another purpose, does not open. */
export const zendeskImportTokenContext = (tenantId: TenantId | string): string => `zendesk-import:${tenantId}`;

/** What the panel shows of the connection (ADR-0079 §2): never the token. */
export interface ZendeskImportConnectionView {
  readonly subdomain: string;
  readonly email: string;
  readonly requestsPerMinute: number;
  readonly connectedAt: Date;
  readonly lastTest: ZendeskConnectionTest | null;
}

export interface ZendeskImportConnectionDeps {
  readonly connections: ZendeskImportConnectionRepository;
  readonly account: ZendeskAccount;
  readonly sealer: SecretSealer;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** ADR-0079 §1: only the organization's administrator (TENANT_ADMIN) connects, reads, tests and disconnects it; roles come from Tasuke (golden rule 9). */
const allowed = (actor: ActorRef): Result<void, InsufficientRoleError> => (isTenantAdmin(actor) ? Ok(undefined) : Err(new InsufficientRoleError('TENANT_ADMIN')));

function viewOf(connection: ZendeskImportConnection): ZendeskImportConnectionView | null {
  const snapshot = connection.toSnapshot();
  const { subdomain, email, connectedAt } = snapshot;
  if (!connection.isConnected || subdomain === null || email === null || connectedAt === null) return null;
  return { subdomain, email, requestsPerMinute: snapshot.requestsPerMinute, connectedAt, lastTest: snapshot.lastTest };
}

/** The view of a connection that is connected (the use cases below only answer it for one). */
const connectedView = (connection: ZendeskImportConnection): ZendeskImportConnectionView => {
  const view = viewOf(connection);
  if (view === null) throw new Error('A Zendesk connection without its credentials was answered as connected');
  return view;
};

/** The connected connection of the organization with its token unsealed for one call, or `ZendeskNotConnectedError`. A token that does not open is a fault of the installation: it throws. */
async function loadConnected(
  deps: Pick<ZendeskImportConnectionDeps, 'connections' | 'sealer'>,
  tenantId: TenantId,
): Promise<Result<{ readonly connection: ZendeskImportConnection; readonly credentials: ZendeskCredentials }, ZendeskNotConnectedError>> {
  const found = await deps.connections.find();
  const connection = found.isSome() ? found.unwrap() : undefined;
  const stored = connection?.credentials;
  if (connection === undefined || stored === undefined) return Err(new ZendeskNotConnectedError());
  const apiToken = await deps.sealer.unseal(stored.token, zendeskImportTokenContext(tenantId));
  return Ok({ connection, credentials: { subdomain: stored.subdomain, email: stored.email, apiToken, requestsPerMinute: stored.requestsPerMinute } });
}

export interface ConnectZendeskCommand {
  readonly actor: ActorRef;
  readonly subdomain: string;
  readonly email: string;
  readonly apiToken: string;
  readonly requestsPerMinute?: number;
  readonly correlationId?: string;
}

export type ConnectZendeskError =
  | InsufficientRoleError
  | InvalidZendeskConnectionError
  | SecretSealingNotConfiguredError
  | ZendeskConnectionRefusedError
  | ZendeskUnexpectedResponseError
  | ZendeskUnavailableError
  | ConcurrencyError;

/**
 * ADR-0079 §2: the organization's administrator connects its Zendesk account (or connects it again with other credentials). The fields are checked first,
 * then that the installation can seal (without a master key: `SECRET_SEALING_NOT_CONFIGURED`, as mailboxes), then the credentials are tested with a cheap
 * read-only call that must answer for a Zendesk administrator. Only then is the token sealed for the organization (`zendesk-import:<organization>`) and the
 * connection kept, recording `ticketing.zendesk-import-connected`. Credentials Zendesk refuses keep nothing and leave a previous connection as it was.
 */
export class ConnectZendesk {
  constructor(private readonly deps: ZendeskImportConnectionDeps) {}

  async execute(command: ConnectZendeskCommand): Promise<Result<ZendeskImportConnectionView, ConnectZendeskError>> {
    const { actor } = command;
    const permitted = allowed(actor);
    if (permitted.isErr()) return permitted;
    const checked = checkZendeskConnectionFields({ subdomain: command.subdomain, email: command.email, apiToken: command.apiToken, requestsPerMinute: command.requestsPerMinute });
    if (checked.isErr()) return checked;
    if (!this.deps.sealer.available) return Err(new SecretSealingNotConfiguredError());
    const fields = checked.unwrap();
    const ctx = this.deps.contexts.create({ actor, correlationId: command.correlationId });

    const outcome = await this.deps.account.test({ ...fields, apiToken: command.apiToken });
    if (outcome === 'UNAVAILABLE') return Err(new ZendeskUnavailableError());
    if (outcome === 'UNEXPECTED_RESPONSE') return Err(new ZendeskUnexpectedResponseError());
    if (outcome !== 'OK') return Err(new ZendeskConnectionRefusedError(outcome));
    const sealed = await this.deps.sealer.seal(command.apiToken, zendeskImportTokenContext(ctx.tenantId));
    if (sealed.isErr()) return sealed;

    const input = { ...fields, token: sealed.unwrap(), testedAt: ctx.now };
    return this.deps.unitOfWork.run(async (): Promise<Result<ZendeskImportConnectionView, ConnectZendeskError>> => {
      const found = await this.deps.connections.find();
      let connection: ZendeskImportConnection;
      if (found.isSome()) {
        connection = found.unwrap();
        const reconnected = connection.reconnect(input, ctx);
        if (reconnected.isErr()) return reconnected;
      } else {
        const created = ZendeskImportConnection.connect(input, ctx);
        if (created.isErr()) return created;
        connection = created.unwrap();
      }
      const saved = await this.deps.connections.save(connection);
      if (saved.isErr()) return saved;
      return Ok(connectedView(connection));
    });
  }
}

/** ADR-0079 §2: the connection as the panel shows it, `null` while the organization has none. */
export class GetZendeskConnection {
  constructor(private readonly connections: ZendeskImportConnectionRepository) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<ZendeskImportConnectionView | null, InsufficientRoleError>> {
    const permitted = allowed(query.actor);
    if (permitted.isErr()) return permitted;
    const found = await this.connections.find();
    return Ok(found.isSome() ? viewOf(found.unwrap()) : null);
  }
}

export type TestZendeskConnectionError = InsufficientRoleError | ZendeskNotConnectedError | ConcurrencyError;

/** Tests the stored credentials again and keeps how it went (not an audited fact: no event). Whatever Zendesk answers, the answer is the connection with that outcome. */
export class TestZendeskConnection {
  constructor(private readonly deps: ZendeskImportConnectionDeps) {}

  async execute(command: { readonly actor: ActorRef }): Promise<Result<ZendeskImportConnectionView, TestZendeskConnectionError>> {
    const permitted = allowed(command.actor);
    if (permitted.isErr()) return permitted;
    const ctx = this.deps.contexts.create({ actor: command.actor });
    const loaded = await loadConnected(this.deps, ctx.tenantId);
    if (loaded.isErr()) return loaded;
    const { connection, credentials } = loaded.unwrap();
    const outcome = await this.deps.account.test(credentials);
    connection.recordTest(outcome, ctx.now);
    const saved = await this.deps.unitOfWork.run(() => this.deps.connections.save(connection));
    if (saved.isErr()) return saved;
    return Ok(connectedView(connection));
  }
}

/** ADR-0079 §2: removes the connection at any time, forgetting the sealed token, and records `ticketing.zendesk-import-disconnected`. Idempotent. */
export class DisconnectZendesk {
  constructor(private readonly deps: Pick<ZendeskImportConnectionDeps, 'connections' | 'unitOfWork' | 'contexts'>) {}

  async execute(command: { readonly actor: ActorRef; readonly correlationId?: string }): Promise<Result<void, InsufficientRoleError | ConcurrencyError>> {
    const permitted = allowed(command.actor);
    if (permitted.isErr()) return permitted;
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.deps.unitOfWork.run(async (): Promise<Result<void, InsufficientRoleError | ConcurrencyError>> => {
      const found = await this.deps.connections.find();
      if (found.isNone()) return Ok(undefined);
      const connection = found.unwrap();
      if (!connection.disconnect(ctx)) return Ok(undefined);
      return this.deps.connections.save(connection);
    });
  }
}

export type GetZendeskCatalogError = InsufficientRoleError | ZendeskNotConnectedError | ZendeskConnectionRefusedError | ZendeskUnexpectedResponseError | ZendeskUnavailableError;

/** ADR-0079 §3: the brands, groups and custom statuses of the connected account, read with its stored credentials for the mapping editor. */
export class GetZendeskCatalog {
  constructor(private readonly deps: Pick<ZendeskImportConnectionDeps, 'connections' | 'account' | 'sealer'>) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<ZendeskAccountCatalog, GetZendeskCatalogError>> {
    const permitted = allowed(query.actor);
    if (permitted.isErr()) return permitted;
    const loaded = await loadConnected(this.deps, query.actor.tenantId);
    if (loaded.isErr()) return loaded;
    const catalog = await this.deps.account.catalog(loaded.unwrap().credentials);
    if (catalog.isOk()) return Ok(catalog.unwrap());
    const failure = catalog.unwrapErr();
    if (failure === 'UNAVAILABLE') return Err(new ZendeskUnavailableError());
    return Err(failure === 'UNEXPECTED_RESPONSE' ? new ZendeskUnexpectedResponseError() : new ZendeskConnectionRefusedError(failure));
  }
}
