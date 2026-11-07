import type { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { SlackNotConnectedError, SlackTokensRejectedError, SlackUnavailableError } from '../../domain/slack.errors.js';

/** The workspace a bot token belongs to, as `auth.test` answers it: ids and the workspace's name, never a person. */
export interface SlackWorkspace {
  readonly teamId: string;
  readonly teamName: string;
  readonly botUserId: string;
}

/** The two tokens of the installation's Slack app (ADR-0054 §1). Plaintext only in memory: sealed at rest, never logged, never answered. */
export interface SlackTokens {
  readonly botToken: string;
  readonly appToken: string;
}

/** Application port: the Slack app of the installation as it is kept (sealed in the directory): whether one is connected, and its save and removal. */
export interface SlackAppSettings {
  /** The connected app, without its tokens; `undefined` when none is (Slack is off, ADR-0037). */
  current(): { readonly workspace: SlackWorkspace; readonly connectedAt: Date } | undefined;
  /** ADR-0077 §5: whether the connected app has its signing secret saved. Never the secret itself. */
  hasSigningSecret(): boolean;
  /** Whether a master key is configured to seal the tokens with (`SECRET_SEALING_KEYS`). */
  canSeal(): boolean;
  /** Seals both tokens and stores them; in use at once in this process, and in the others within a reload. */
  save(tokens: SlackTokens, workspace: SlackWorkspace, at: Date): Promise<Result<void, SecretSealingNotConfiguredError>>;
  /** Forgets the tokens: Slack is off. Removing what is not there changes nothing. */
  remove(): Promise<void>;
  /**
   * ADR-0077 §5: seals the signing secret of the connected app and keeps it with the tokens, in use at once. It belongs to that app: new tokens of the same
   * workspace keep it, another workspace or a removal forgets it. Without a connected app there is nothing to keep it with.
   */
  saveSigningSecret(secret: string): Promise<Result<void, SecretSealingNotConfiguredError | SlackNotConnectedError>>;
}

/** Application port: asks Slack whether the tokens work (ADR-0054 §3): `auth.test` with the bot token, a connection opening with the app-level one. */
export interface SlackTokenVerifier {
  verifyBotToken(botToken: string): Promise<Result<SlackWorkspace, SlackTokensRejectedError | SlackUnavailableError>>;
  verifyAppToken(appToken: string): Promise<Result<void, SlackTokensRejectedError | SlackUnavailableError>>;
}
