import type { AppLogger } from '../../shared/application/app-logger.js';
import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { Ok } from '../../shared/kernel/result.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { SealedSecret } from '../../shared/kernel/sealed-secret.js';
import type { SlackAppSettings, SlackTokens, SlackWorkspace } from '../application/ports/slack-app.js';
import { SlackNotConnectedError } from '../domain/slack.errors.js';

/** What each stored token is sealed for: only this purpose opens it (ADR-0046 §4), so a value copied from one field to the other is refused. */
export const SLACK_BOT_TOKEN_CONTEXT = 'installation:slack-app:bot-token';
export const SLACK_APP_TOKEN_CONTEXT = 'installation:slack-app:app-token';
export const SLACK_SIGNING_SECRET_CONTEXT = 'installation:slack-app:signing-secret';
/** How often a replica reads the stored app again, so a change saved through another replica reaches it. */
export const SLACK_APP_RELOAD_MS = 30_000;

/** The Slack app a self-hosted installation keeps in its directory (ADR-0054 §3): its two tokens, sealed, and the workspace they belong to. */
export interface StoredSlackApp {
  readonly botToken: SealedSecret;
  readonly appToken: SealedSecret;
  readonly workspace: SlackWorkspace;
  readonly connectedAt: Date;
  /** ADR-0077 §5: the app's signing secret, sealed; absent until the administrator pastes it. */
  readonly signingSecret?: SealedSecret;
}

/** The tokens and the workspace of the stored app: what a token save writes. */
export type StoredSlackAppTokens = Omit<StoredSlackApp, 'signingSecret'>;

/**
 * The one stored app. Each write touches its own fields only, in one atomic step, so a token save and a signing secret save that race never lose each other,
 * and both answer the app as stored after them (what the snapshot is then set from).
 */
export interface StoredSlackAppStore {
  get(): Promise<StoredSlackApp | undefined>;
  /** Writes the tokens and the workspace; the stored signing secret stays when the workspace is the same one and goes otherwise (it belongs to that app). */
  putTokens(app: StoredSlackAppTokens): Promise<StoredSlackApp>;
  /** Writes the signing secret of the stored app only; `undefined` (and nothing written) when no app is stored. */
  putSigningSecret(signingSecret: SealedSecret): Promise<StoredSlackApp | undefined>;
  delete(): Promise<void>;
}

export interface InstallationSlackAppOptions {
  readonly store: StoredSlackAppStore;
  readonly sealer: SecretSealer;
  /** Single mode only: a hosted installation would need a published app (ADR-0054 §7, its own ADR). */
  readonly enabled: boolean;
  readonly reloadMs?: number;
  /** Where a listener that fails is reported (its class only). */
  readonly logger?: AppLogger;
}

interface Snapshot {
  readonly tokens: SlackTokens;
  readonly workspace: SlackWorkspace;
  readonly connectedAt: Date;
  readonly signingSecret?: string | undefined;
}

/** What the Slackbot gate needs of the app (ADR-0077 §5): the workspace of `auth.test` and the signing secret, plaintext in memory only. */
export interface SlackbotCredentials {
  readonly teamId: string;
  readonly signingSecret: string;
}

/**
 * The installation's Slack app, read when it is used (ADR-0054 §3): the tokens saved from the panel, unsealed in memory only. Kept as a snapshot that the
 * adapters read synchronously, loaded at boot, replaced at once by a save in this process and read again every `reloadMs` (another replica's save). A store
 * that cannot be read keeps the snapshot it had. Listeners hear every change of the tokens: the Socket Mode connection follows them. A save or a removal
 * sets the snapshot from what it wrote, without reading it back, so a store write that succeeded is never reported as failed; a listener that throws is
 * logged and never stops the others or the write.
 */
export class InstallationSlackApp implements SlackAppSettings {
  private snapshot: Snapshot | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly listeners: Array<() => void> = [];
  /** Each read takes a number; only the newest read that finished may set the snapshot, so an older answer that arrives last never wins. */
  private reads = 0;
  private applied = 0;

  constructor(private readonly options: InstallationSlackAppOptions) {}

  current(): { readonly workspace: SlackWorkspace; readonly connectedAt: Date } | undefined {
    return this.snapshot === undefined ? undefined : { workspace: this.snapshot.workspace, connectedAt: this.snapshot.connectedAt };
  }

  /** The plaintext tokens, for the Web API and the Socket Mode adapters only. Never logged, never answered. */
  tokens(): SlackTokens | undefined {
    return this.snapshot?.tokens;
  }

  /** For the Slackbot gate only: `undefined` while no app is connected or it has no signing secret. Never logged, never answered. */
  slackbot(): SlackbotCredentials | undefined {
    const snapshot = this.snapshot;
    return snapshot?.signingSecret === undefined ? undefined : { teamId: snapshot.workspace.teamId, signingSecret: snapshot.signingSecret };
  }

  hasSigningSecret(): boolean {
    return this.snapshot?.signingSecret !== undefined;
  }

  canSeal(): boolean {
    return this.options.sealer.available;
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  async reload(): Promise<void> {
    const { enabled, store } = this.options;
    if (!enabled) return;
    const read = ++this.reads;
    const found = await store.get();
    const next: Snapshot | undefined =
      found === undefined ? undefined : { tokens: await this.tokensOf(found), workspace: found.workspace, connectedAt: found.connectedAt, signingSecret: await this.signingSecretOf(found) };
    this.applyRead(read, next);
  }

  async save(tokens: SlackTokens, workspace: SlackWorkspace, at: Date): Promise<Result<void, SecretSealingNotConfiguredError>> {
    // Tokens that would never be used are a bug of the caller (hosted mode has no «Instalación» page), never something to store.
    if (!this.options.enabled) throw new Error('This installation does not use a Slack app saved from the panel');
    const bot = await this.options.sealer.seal(tokens.botToken, SLACK_BOT_TOKEN_CONTEXT);
    if (bot.isErr()) return bot;
    const app = await this.options.sealer.seal(tokens.appToken, SLACK_APP_TOKEN_CONTEXT);
    if (app.isErr()) return app;
    // The signing secret belongs to the app (ADR-0077 §5): the store keeps it for new tokens of the same workspace and drops it for another, from what it holds.
    const stored = await this.options.store.putTokens({ botToken: bot.unwrap(), appToken: app.unwrap(), workspace, connectedAt: at });
    const signingSecret = await this.signingSecretOf(stored);
    // Numbered once written: a read that started before the write may answer the old app, and must lose.
    this.applyRead(++this.reads, { tokens, workspace, connectedAt: at, signingSecret });
    return Ok(undefined);
  }

  async saveSigningSecret(secret: string): Promise<Result<void, SecretSealingNotConfiguredError | SlackNotConnectedError>> {
    // Defence in depth (the route is single mode only): where no app is ever saved from the panel (hosted mode), no app is connected to keep a secret for.
    if (!this.options.enabled) return Err(new SlackNotConnectedError());
    const sealed = await this.options.sealer.seal(secret, SLACK_SIGNING_SECRET_CONTEXT);
    if (sealed.isErr()) return Err(sealed.unwrapErr());
    // Written next to whatever tokens are stored now (another replica may have saved new ones): only the store says whether an app is connected.
    const stored = await this.options.store.putSigningSecret(sealed.unwrap());
    if (stored === undefined) return Err(new SlackNotConnectedError());
    this.applyRead(++this.reads, { tokens: await this.tokensOf(stored), workspace: stored.workspace, connectedAt: stored.connectedAt, signingSecret: secret });
    return Ok(undefined);
  }

  async remove(): Promise<void> {
    if (!this.options.enabled) return;
    await this.options.store.delete();
    this.applyRead(++this.reads, undefined);
  }

  /** Nest lifecycle: loads the stored app, then keeps it fresh. A failure is reported by the next use, never fatal to the boot. */
  async onModuleInit(): Promise<void> {
    await this.reload().catch(() => undefined);
    if (!this.options.enabled) return;
    this.timer = setInterval(() => void this.reload().catch(() => undefined), this.options.reloadMs ?? SLACK_APP_RELOAD_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  private async tokensOf(stored: StoredSlackApp): Promise<SlackTokens> {
    const { sealer } = this.options;
    return { botToken: await sealer.unseal(stored.botToken, SLACK_BOT_TOKEN_CONTEXT), appToken: await sealer.unseal(stored.appToken, SLACK_APP_TOKEN_CONTEXT) };
  }

  private async signingSecretOf(stored: StoredSlackApp): Promise<string | undefined> {
    return stored.signingSecret === undefined ? undefined : this.options.sealer.unseal(stored.signingSecret, SLACK_SIGNING_SECRET_CONTEXT);
  }

  /** Sets the snapshot unless a newer read or write already did. */
  private applyRead(read: number, next: Snapshot | undefined): void {
    if (read < this.applied) return;
    this.applied = read;
    const before = this.snapshot?.tokens;
    this.snapshot = next;
    const after = next?.tokens;
    if (before?.botToken === after?.botToken && before?.appToken === after?.appToken) return;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (error) {
        this.options.logger?.warn('slack_app_listener_failed', { error: error instanceof Error ? error.name : 'unknown' });
      }
    }
  }
}
