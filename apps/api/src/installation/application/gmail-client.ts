import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { GmailClientMailboxesNotDisconnectedError, GmailClientManagedByEnvironmentError, GmailRedirectUriUnknownError, InvalidGmailClientDataError } from './installation.errors.js';
import type { ConnectedMailboxes, GmailClientSettings } from './ports/gmail-client.js';

const denied = (actor: ActorRef): boolean => actor.type !== 'AGENT' || !isTenantAdmin(actor);
/** Visible ASCII, no space: what Google issues as a client id. */
const CLIENT_ID = /^[\x21-\x7e]{1,255}$/;
const MAX_SECRET = 1024;

export interface GmailClientView {
  readonly source: 'ENVIRONMENT' | 'INSTALLATION' | 'NONE';
  readonly clientId: string | null;
  readonly redirectUri: string | null;
  /** `false` when the environment provides the client: it wins and is changed there. */
  readonly editable: boolean;
  /** What a client with another id would disconnect (their grants belong to the client that gave them). */
  readonly connectedMailboxes: number;
}

/** ADR-0052 §5: the Gmail OAuth client of the installation as its administrator reads it: where it comes from and its id, never its secret. TENANT_ADMIN only. */
export class GetGmailClient {
  constructor(
    private readonly settings: GmailClientSettings,
    private readonly mailboxes: ConnectedMailboxes,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<GmailClientView, InsufficientRoleError>> {
    if (denied(query.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const current = this.settings.current();
    return Ok({
      source: current?.source ?? 'NONE',
      clientId: current?.clientId ?? null,
      redirectUri: this.settings.redirectUri() ?? null,
      editable: current?.source !== 'ENVIRONMENT',
      connectedMailboxes: await this.mailboxes.count(),
    });
  }
}

export type ConfigureGmailClientError =
  | InsufficientRoleError
  | GmailClientManagedByEnvironmentError
  | GmailRedirectUriUnknownError
  | InvalidGmailClientDataError
  | SecretSealingNotConfiguredError
  | GmailClientMailboxesNotDisconnectedError;

/**
 * ADR-0052 §5: the administrator of a self-hosted installation saves its Gmail OAuth client from the panel: the secret sealed in the directory, in use at once. The
 * environment wins (409 while `GMAIL_OAUTH_*` are set). A grant belongs to the client that gave it, so a client with another id first disconnects every connected
 * mailbox (each one is reconnected by consent with the new client; the old grant is revoked at Google, best effort): the panel warns before. A new secret of the same
 * client keeps them. Every mailbox is tried; when one could not be disconnected the client is NOT changed (409, with how many were and were not) and a new save tries again.
 */
export class ConfigureGmailClient {
  constructor(
    private readonly settings: GmailClientSettings,
    private readonly mailboxes: ConnectedMailboxes,
    private readonly clock: Clock,
  ) {}

  async execute(command: { readonly actor: ActorRef; readonly clientId: string; readonly clientSecret: string }): Promise<Result<{ readonly disconnectedMailboxes: number }, ConfigureGmailClientError>> {
    if (denied(command.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const current = this.settings.current();
    if (current?.source === 'ENVIRONMENT') return Err(new GmailClientManagedByEnvironmentError());
    if (this.settings.redirectUri() === undefined) return Err(new GmailRedirectUriUnknownError());
    if (!this.settings.canSeal()) return Err(new SecretSealingNotConfiguredError()); // before any mailbox is disconnected
    const clientId = command.clientId.trim();
    if (!CLIENT_ID.test(clientId)) return Err(new InvalidGmailClientDataError('clientId'));
    if (command.clientSecret.trim() === '' || command.clientSecret.length > MAX_SECRET) return Err(new InvalidGmailClientDataError('clientSecret'));
    let disconnectedMailboxes = 0;
    if (current?.clientId !== clientId) {
      // Every mailbox is tried; the client changes only when none is left connected, so a mailbox never keeps a grant of a client that is no longer in use.
      const { disconnected, failed } = await this.mailboxes.disconnectAll(command.actor);
      if (failed > 0) return Err(new GmailClientMailboxesNotDisconnectedError(disconnected, failed));
      disconnectedMailboxes = disconnected;
    }
    const saved = await this.settings.save(clientId, command.clientSecret.trim(), this.clock.now());
    if (saved.isErr()) return saved;
    return Ok({ disconnectedMailboxes });
  }
}
