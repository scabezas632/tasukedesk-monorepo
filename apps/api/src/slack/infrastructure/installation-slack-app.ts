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

export interface StoredSlackAppStore {
  get(): Promise<StoredSlackApp | undefined>;
  put(app: StoredSlackApp): Promise<void>;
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

  canSeal(): boolean {
    return this.options.sealer.available;
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  async reload(): Promise<void> {
    const { enabled, store, sealer } = this.options;
    if (!enabled) return;
    const read = ++this.reads;
    const found = await store.get();
    const next: Snapshot | undefined =
      found === undefined
        ? undefined
        : {
            tokens: { botToken: await sealer.unseal(found.botToken, SLACK_BOT_TOKEN_CONTEXT), appToken: await sealer.unseal(found.appToken, SLACK_APP_TOKEN_CONTEXT) },
            workspace: found.workspace,
            connectedAt: found.connectedAt,
            signingSecret: found.signingSecret === undefined ? undefined : await sealer.unseal(found.signingSecret, SLACK_SIGNING_SECRET_CONTEXT),
          };
    this.applyRead(read, next);
  }

  async save(tokens: SlackTokens, workspace: SlackWorkspace, at: Date): Promise<Result<void, SecretSealingNotConfiguredError>> {
    // Tokens that would never be used are a bug of the caller (hosted mode has no «Instalación» page), never something to store.
    if (!this.options.enabled) throw new Error('This installation does not use a Slack app saved from the panel');
    const bot = await this.options.sealer.seal(tokens.botToken, SLACK_BOT_TOKEN_CONTEXT);
    if (bot.isErr()) return bot;
    const app = await this.options.sealer.seal(tokens.appToken, SLACK_APP_TOKEN_CONTEXT);
    if (app.isErr()) return app;
    // The signing secret belongs to the app: new tokens of the same workspace keep the one in use, another workspace's app starts without one (ADR-0077 §5).
    const keptPlain = this.snapshot?.workspace.teamId === workspace.teamId ? this.snapshot.signingSecret : undefined;
    const kept = keptPlain === undefined ? undefined : await this.options.sealer.seal(keptPlain, SLACK_SIGNING_SECRET_CONTEXT);
    if (kept !== undefined && kept.isErr()) return Err(kept.unwrapErr());
    const signingSecret = kept?.unwrap();
    await this.options.store.put({ botToken: bot.unwrap(), appToken: app.unwrap(), workspace, connectedAt: at, ...(signingSecret === undefined ? {} : { signingSecret }) });
    // Numbered once written: a read that started before the write may answer the old app, and must lose.
    this.applyRead(++this.reads, { tokens, workspace, connectedAt: at, signingSecret: keptPlain });
    return Ok(undefined);
  }

  async saveSigningSecret(secret: string): Promise<Result<void, SecretSealingNotConfiguredError | SlackNotConnectedError>> {
    if (!this.options.enabled) throw new Error('This installation does not use a Slack app saved from the panel');
    const stored = await this.options.store.get();
    if (stored === undefined) return Err(new SlackNotConnectedError());
    const sealed = await this.options.sealer.seal(secret, SLACK_SIGNING_SECRET_CONTEXT);
    if (sealed.isErr()) return Err(sealed.unwrapErr());
    await this.options.store.put({ ...stored, signingSecret: sealed.unwrap() });
    const tokens = { botToken: await this.options.sealer.unseal(stored.botToken, SLACK_BOT_TOKEN_CONTEXT), appToken: await this.options.sealer.unseal(stored.appToken, SLACK_APP_TOKEN_CONTEXT) };
    this.applyRead(++this.reads, { tokens, workspace: stored.workspace, connectedAt: stored.connectedAt, signingSecret: secret });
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
