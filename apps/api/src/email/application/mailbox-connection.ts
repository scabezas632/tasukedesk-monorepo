import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { mailboxAddressOf } from '../domain/email-address.js';
import { MailboxConnectionFailedError, MailboxConnectionNotConfiguredError, MailboxProviderUnavailableError } from '../domain/email.errors.js';
import type { MailboxAddressTakenError, MailboxAlreadyExistsError, MailboxNotFoundError } from '../domain/email.errors.js';
import type { SupportMailboxRepository } from '../domain/support-mailbox.repository.js';
import { loadManagedMailbox } from './load-mailbox.js';
import { connectionVerifierContext, GMAIL_MODIFY_SCOPE, mailboxTokenContext } from './mailbox-token.js';
import type { Mailbox } from './ports/mailbox.js';
import type { ConnectionSecrets, MailboxAuthorizer, MailboxConnectionAttemptStore } from './ports/mailbox-connection.js';

/** How long a started connection waits for the browser to come back: the time to consent at Google, not more. */
export const CONNECTION_ATTEMPT_TTL_SECONDS = 600;

/** A mailbox that was just connected, and where its changes are read from: what starts its polling (ADR-0048 §2). */
export interface MailboxConnected {
  readonly tenantId: TenantId;
  readonly mailboxId: string;
  readonly cursor: string;
}

export interface MailboxConnectionDeps {
  readonly mailboxes: SupportMailboxRepository;
  readonly attempts: MailboxConnectionAttemptStore;
  readonly authorizer: MailboxAuthorizer;
  readonly sealer: SecretSealer;
  readonly secrets: ConnectionSecrets;
  readonly mailbox: Mailbox;
  readonly clock: Clock;
  readonly contexts: DomainContextFactory;
  /** Starts reading the mailbox from `cursor` (the poller of the mailbox); called after the connection is saved. */
  readonly onConnected: (connected: MailboxConnected) => Promise<void>;
}

/**
 * Starts connecting a mailbox (ADR-0048 §2): whoever manages it is sent to Google's consent screen, where the person signs in AS THE MAILBOX and grants
 * `gmail.modify`, the only scope. A fresh `state` and a PKCE verifier (S256) are bound to a single-use attempt of this agent, kept ten minutes; the verifier
 * is sealed. Google comes back to the panel (the redirect URI the installation registered), which needs no public URL.
 */
export class StartMailboxConnection {
  constructor(private readonly deps: MailboxConnectionDeps) {}

  async execute(command: { readonly actor: ActorRef; readonly mailboxId: string }): Promise<Result<{ readonly authorizationUrl: string; readonly expiresAt: Date }, MailboxNotFoundError | MailboxConnectionNotConfiguredError | SecretSealingNotConfiguredError>> {
    const { authorizer, secrets, sealer, attempts, clock } = this.deps;
    const loaded = await loadManagedMailbox(this.deps.mailboxes, command.actor, command.mailboxId);
    if (loaded.isErr()) return loaded;
    if (!authorizer.configured || command.actor.type !== 'AGENT') return Err(new MailboxConnectionNotConfiguredError());
    const mailbox = loaded.unwrap();
    const [state, verifier] = [secrets.random(), secrets.random()];
    const stateHash = secrets.digestOf(state);
    const sealed = await sealer.seal(verifier, connectionVerifierContext(stateHash));
    if (sealed.isErr()) return sealed;
    const now = clock.now();
    const expiresAt = new Date(now.getTime() + CONNECTION_ATTEMPT_TTL_SECONDS * 1000);
    await attempts.save({ stateHash, mailboxId: mailbox.id, agentId: command.actor.agentId, codeVerifier: sealed.unwrap(), createdAt: now, expiresAt });
    return Ok({ authorizationUrl: authorizer.authorizationUrl({ state, codeChallenge: secrets.challengeOf(verifier), loginHint: mailbox.address }), expiresAt });
  }
}

export type CompleteMailboxConnectionError =
  | MailboxConnectionFailedError
  | MailboxProviderUnavailableError
  | MailboxNotFoundError
  | SecretSealingNotConfiguredError
  | ConcurrencyError
  | MailboxAddressTakenError
  | MailboxAlreadyExistsError;

/**
 * Finishes connecting a mailbox: the browser came back to the panel with `state` and `code`.
 * 1. The attempt of `state` is consumed (once; unknown, expired or started by another agent: refused) and the agent must still manage the mailbox.
 * 2. The code is redeemed with the PKCE verifier; the grant must include `gmail.modify` and a refresh token.
 * 3. The account that consented must be the mailbox's own address (`users.getProfile`); another account's grant is revoked at once and refused.
 * 4. The refresh token is sealed for this mailbox (never returned, never logged), the mailbox is CONNECTED (audited without the token) and its polling starts
 *    from where the mailbox is now.
 */
export class CompleteMailboxConnection {
  constructor(private readonly deps: MailboxConnectionDeps) {}

  async execute(command: { readonly actor: ActorRef; readonly state: string; readonly code: string }): Promise<Result<{ readonly mailboxId: string }, CompleteMailboxConnectionError>> {
    const { attempts, secrets, sealer, authorizer, clock, mailboxes } = this.deps;
    const consumed = await attempts.consume(secrets.digestOf(command.state), clock.now());
    if (consumed.isNone() || command.actor.type !== 'AGENT' || consumed.unwrap().agentId !== command.actor.agentId) return Err(new MailboxConnectionFailedError('UNKNOWN_ATTEMPT'));
    const attempt = consumed.unwrap();
    const loaded = await loadManagedMailbox(mailboxes, command.actor, attempt.mailboxId);
    if (loaded.isErr()) return loaded;
    const mailbox = loaded.unwrap();

    const codeVerifier = await sealer.unseal(attempt.codeVerifier, connectionVerifierContext(attempt.stateHash));
    const exchanged = await authorizer.exchange({ code: command.code, codeVerifier });
    if (exchanged.kind === 'UNAVAILABLE') return Err(new MailboxProviderUnavailableError());
    if (exchanged.kind === 'REJECTED') return Err(new MailboxConnectionFailedError('CODE_REJECTED'));
    const { refreshToken } = exchanged;
    if (refreshToken === null) return Err(new MailboxConnectionFailedError('NO_REFRESH_TOKEN'));
    if (!exchanged.scope.split(/\s+/).includes(GMAIL_MODIFY_SCOPE)) {
      await this.forget(refreshToken);
      return Err(new MailboxConnectionFailedError('SCOPE_MISSING'));
    }

    const tenantId = command.actor.tenantId;
    const sealed = await sealer.seal(refreshToken, mailboxTokenContext(tenantId, mailbox.id));
    if (sealed.isErr()) return sealed;
    const started = await this.deps.mailbox.start({ tenantId, mailboxId: mailbox.id, refreshToken: sealed.unwrap() });
    if (started.isErr()) {
      if (started.unwrapErr().kind === 'UNAVAILABLE') return Err(new MailboxProviderUnavailableError());
      return Err(new MailboxConnectionFailedError('CODE_REJECTED'));
    }
    if (mailboxAddressOf(started.unwrap().address) !== mailbox.address) {
      await this.forget(refreshToken);
      return Err(new MailboxConnectionFailedError('ADDRESS_MISMATCH'));
    }
    mailbox.connect(sealed.unwrap(), this.deps.contexts.create({ actor: command.actor }));
    const saved = await mailboxes.save(mailbox);
    if (saved.isErr()) return saved;
    await this.deps.onConnected({ tenantId, mailboxId: mailbox.id, cursor: started.unwrap().cursor });
    return Ok({ mailboxId: mailbox.id });
  }

  /** A grant Tasuke will not keep is revoked at once; a failure of the revocation changes nothing (it is kept nowhere). */
  private async forget(refreshToken: string): Promise<void> {
    await this.deps.authorizer.revoke(refreshToken).catch(() => undefined);
  }
}

/** An administrator disconnects a mailbox: the grant is revoked at Google (best effort), the token dropped, intake stops. Idempotent. Replies then wait (ADR-0048 §9). */
export class DisconnectMailbox {
  constructor(private readonly deps: MailboxConnectionDeps) {}

  async execute(command: { readonly actor: ActorRef; readonly mailboxId: string }): Promise<Result<void, MailboxNotFoundError | ConcurrencyError | MailboxAddressTakenError | MailboxAlreadyExistsError>> {
    const loaded = await loadManagedMailbox(this.deps.mailboxes, command.actor, command.mailboxId);
    if (loaded.isErr()) return loaded;
    const mailbox = loaded.unwrap();
    const sealed = mailbox.refreshToken;
    if (sealed === null || !mailbox.disconnect('BY_ADMIN', this.deps.contexts.create({ actor: command.actor }))) return Ok(undefined);
    const saved = await this.deps.mailboxes.save(mailbox);
    if (saved.isErr()) return saved;
    const refreshToken = await this.deps.sealer.unseal(sealed, mailboxTokenContext(command.actor.tenantId, mailbox.id));
    await this.deps.authorizer.revoke(refreshToken).catch(() => undefined);
    return Ok(undefined);
  }
}
