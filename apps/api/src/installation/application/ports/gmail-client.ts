import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';

/** Application port: the installation's Gmail OAuth client as the email context keeps it (`InstallationGmailClient`): the one in use, where Google returns, and a save. */
export interface GmailClientSettings {
  current(): { readonly source: 'ENVIRONMENT' | 'INSTALLATION'; readonly clientId: string } | undefined;
  redirectUri(): string | undefined;
  /** Whether a master key is configured to seal the secret with (`SECRET_SEALING_KEYS`). */
  canSeal(): boolean;
  /** Seals the secret and stores the client; in use at once. */
  save(clientId: string, clientSecret: string, at: Date): Promise<Result<void, SecretSealingNotConfiguredError>>;
}

/** Application port: the connected support mailboxes of the organization, counted and disconnected through the email context (as an administrator would). */
export interface ConnectedMailboxes {
  count(): Promise<number>;
  /** Disconnects every connected mailbox (each grant revoked at Google, best effort); how many. Stops at the first that cannot be saved. */
  disconnectAll(actor: ActorRef): Promise<Result<number, DomainError>>;
}
