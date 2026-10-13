import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { InvalidSlackTokensError } from '../domain/slack.errors.js';
import type { SlackTokensRejectedError, SlackUnavailableError } from '../domain/slack.errors.js';
import type { SlackAppSettings, SlackTokenVerifier, SlackWorkspace } from './ports/slack-app.js';
import { SLACK_APP_MANIFEST } from './slack-app-manifest.js';

/** A token as Slack issues it: its prefix, then visible ASCII without spaces, up to 255 characters in all. */
const tokenShape = (prefix: string): RegExp => new RegExp(`^${prefix}[\\x21-\\x7e]{1,${255 - prefix.length}}$`);
const BOT_TOKEN = tokenShape('xoxb-');
const APP_TOKEN = tokenShape('xapp-');

/** ADR-0054 §3, golden rule 9: the organization's administrator (TENANT_ADMIN; ADR-0054 says PLATFORM_ADMIN, the same mark) and nobody else. */
const denied = (actor: ActorRef): boolean => !isTenantAdmin(actor);

export interface SlackAppView {
  readonly connected: boolean;
  readonly workspace: SlackWorkspace | null;
  readonly connectedAt: Date | null;
  /** Whether the installation can keep the tokens at all (a master key is configured): the page says so before anybody pastes them. */
  readonly sealingAvailable: boolean;
  /** ADR-0054 §2: the manifest to create the app from. */
  readonly manifest: string;
}

/** The Slack app of the installation as its administrator reads it: connected or not, the workspace and the manifest. Never a token. */
export class GetSlackApp {
  constructor(private readonly settings: SlackAppSettings) {}

  execute(query: { readonly actor: ActorRef }): Promise<Result<SlackAppView, InsufficientRoleError>> {
    if (denied(query.actor)) return Promise.resolve(Err(new InsufficientRoleError('TENANT_ADMIN')));
    const current = this.settings.current();
    return Promise.resolve(
      Ok({ connected: current !== undefined, workspace: current?.workspace ?? null, connectedAt: current?.connectedAt ?? null, sealingAvailable: this.settings.canSeal(), manifest: SLACK_APP_MANIFEST }),
    );
  }
}

export type ConnectSlackAppError = InsufficientRoleError | InvalidSlackTokensError | SecretSealingNotConfiguredError | SlackTokensRejectedError | SlackUnavailableError;

/**
 * ADR-0054 §3: the administrator pastes the bot token and the app-level token. Their shape is checked first, then Slack is asked (`auth.test` with the bot's, a
 * connection opening with the app-level one) and only then are they sealed and stored, replacing the ones there were; the answer is the workspace, never a
 * token. Without a master key nothing is asked of Slack (409). Nothing here logs: a token must never reach a log, a trace or an event.
 */
export class ConnectSlackApp {
  constructor(
    private readonly settings: SlackAppSettings,
    private readonly verifier: SlackTokenVerifier,
    private readonly clock: Clock,
  ) {}

  async execute(command: { readonly actor: ActorRef; readonly botToken: string; readonly appToken: string }): Promise<Result<{ readonly workspace: SlackWorkspace }, ConnectSlackAppError>> {
    if (denied(command.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const botToken = command.botToken.trim();
    const appToken = command.appToken.trim();
    if (!BOT_TOKEN.test(botToken)) return Err(new InvalidSlackTokensError('botToken'));
    if (!APP_TOKEN.test(appToken)) return Err(new InvalidSlackTokensError('appToken'));
    if (!this.settings.canSeal()) return Err(new SecretSealingNotConfiguredError());
    const workspace = await this.verifier.verifyBotToken(botToken);
    if (workspace.isErr()) return workspace;
    const opened = await this.verifier.verifyAppToken(appToken);
    if (opened.isErr()) return opened;
    const saved = await this.settings.save({ botToken, appToken }, workspace.unwrap(), this.clock.now());
    if (saved.isErr()) return saved;
    return Ok({ workspace: workspace.unwrap() });
  }
}

/** Removes the tokens: Slack is off for the installation (ADR-0037), the connection closes within a lease renewal and nothing more is posted. Idempotent. */
export class DisconnectSlackApp {
  constructor(private readonly settings: SlackAppSettings) {}

  async execute(command: { readonly actor: ActorRef }): Promise<Result<void, InsufficientRoleError>> {
    if (denied(command.actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    await this.settings.remove();
    return Ok(undefined);
  }
}
