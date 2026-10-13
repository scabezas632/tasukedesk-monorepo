import type { SecretSealer } from '../../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { GmailOAuthSettings } from '../gmail.config.js';

/** What the stored client's secret is sealed for: only this purpose opens it (ADR-0046 §4). */
export const INSTALLATION_GMAIL_CLIENT_CONTEXT = 'installation:gmail-oauth-client:client-secret';
/** How often a replica reads the stored client again, so a change saved through another replica reaches it. */
export const GMAIL_CLIENT_RELOAD_MS = 30_000;

/** The Gmail OAuth client a self-hosted installation keeps in its directory (ADR-0052 §5): its id and its secret, sealed. */
export interface StoredGmailClient {
  readonly clientId: string;
  readonly clientSecret: SealedSecret;
  readonly updatedAt: Date;
}

export interface StoredGmailClientStore {
  get(): Promise<StoredGmailClient | undefined>;
  put(client: StoredGmailClient): Promise<void>;
}

/** The client in use and where it comes from: `GMAIL_OAUTH_*` (`ENVIRONMENT`, always wins) or the one saved from the panel (`INSTALLATION`). */
export type ActiveGmailClient = GmailOAuthSettings & { readonly source: 'ENVIRONMENT' | 'INSTALLATION' };

export interface InstallationGmailClientOptions {
  /** `GMAIL_OAUTH_*`, as the boot read them. */
  readonly env: GmailOAuthSettings | undefined;
  /** Where Google returns after a consent (`GMAIL_OAUTH_REDIRECT_URI`, or `<PUBLIC_URL>/mailboxes/callback`); without one a stored client cannot be used. */
  readonly redirectUri: string | undefined;
  readonly store: StoredGmailClientStore;
  readonly sealer: SecretSealer;
  /** Single mode only: in hosted mode the client is the operator's verified app, from the environment (ADR-0052 §5). */
  readonly enabled: boolean;
  readonly reloadMs?: number;
}

/**
 * The installation's Gmail OAuth client, read when it is used (ADR-0048 §2, ADR-0052 §5): the environment's when `GMAIL_OAUTH_*` are set, else the one saved from the panel,
 * its secret unsealed in memory only. Kept as a snapshot that the OAuth calls read synchronously, loaded at boot, replaced at once by a save in this process and read
 * again every `reloadMs` (another replica's save). A store that cannot be read keeps the snapshot it had.
 */
export class InstallationGmailClient {
  private stored: ActiveGmailClient | undefined;
  private timer: NodeJS.Timeout | undefined;
  /** Each read takes a number; only the newest read that finished may set the snapshot, so an older answer that arrives last never wins. */
  private reads = 0;
  private applied = 0;

  constructor(private readonly options: InstallationGmailClientOptions) {}

  current(): ActiveGmailClient | undefined {
    if (this.options.env !== undefined) return { ...this.options.env, source: 'ENVIRONMENT' };
    return this.stored;
  }

  /** Where Google returns after a consent, whichever client is in use. */
  redirectUri(): string | undefined {
    return this.options.env?.redirectUri ?? this.options.redirectUri;
  }

  canSeal(): boolean {
    return this.options.sealer.available;
  }

  async reload(): Promise<void> {
    const { enabled, redirectUri, store, sealer } = this.options;
    if (!enabled || redirectUri === undefined) return;
    const read = ++this.reads;
    const found = await store.get();
    const next: ActiveGmailClient | undefined =
      found === undefined ? undefined : { clientId: found.clientId, clientSecret: await sealer.unseal(found.clientSecret, INSTALLATION_GMAIL_CLIENT_CONTEXT), redirectUri, source: 'INSTALLATION' };
    if (read < this.applied) return;
    this.applied = read;
    this.stored = next;
  }

  /** Seals the secret, stores the client and uses it from now on in this process (other replicas within `reloadMs`). */
  async save(clientId: string, clientSecret: string, at: Date): Promise<Result<void, SecretSealingNotConfiguredError>> {
    // A client that would never be used is a bug of the caller (the use case refuses these first), never something to store.
    if (!this.options.enabled || this.options.redirectUri === undefined || this.options.env !== undefined) throw new Error('This installation does not use a Gmail client saved from the panel');
    const sealed = await this.options.sealer.seal(clientSecret, INSTALLATION_GMAIL_CLIENT_CONTEXT);
    if (sealed.isErr()) return sealed;
    await this.options.store.put({ clientId, clientSecret: sealed.unwrap(), updatedAt: at });
    await this.reload();
    return Ok(undefined);
  }

  /** Nest lifecycle: loads the stored client, then keeps it fresh. A failure is reported by the next use, never fatal to the boot. */
  async onModuleInit(): Promise<void> {
    await this.reload().catch(() => undefined);
    if (!this.options.enabled || this.options.env !== undefined) return;
    this.timer = setInterval(() => void this.reload().catch(() => undefined), this.options.reloadMs ?? GMAIL_CLIENT_RELOAD_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
}

/** Injection token of the `InstallationGmailClient` (wiring only): what the OAuth calls and the «Instalación» page read. */
export const INSTALLATION_GMAIL_CLIENT = Symbol('InstallationGmailClient');
