import { createHash, randomBytes } from 'node:crypto';
import { GMAIL_MODIFY_SCOPE } from '../../application/mailbox-token.js';
import type { AuthorizationExchange, ConnectionSecrets, MailboxAuthorizer } from '../../application/ports/mailbox-connection.js';
import type { GmailOAuthSettings } from '../gmail.config.js';
import type { GoogleOAuthClient } from './google-oauth.client.js';

/**
 * `MailboxAuthorizer` over the installation's OAuth client at Google, with the redirect URI it registered (the panel's callback page). The client is read when it is used
 * (`settings`): the environment's, or the one saved from the panel (ADR-0052 §5).
 */
export class GmailAuthorizer implements MailboxAuthorizer {
  constructor(
    private readonly oauth: GoogleOAuthClient,
    private readonly settings: () => GmailOAuthSettings | undefined,
  ) {}

  get configured(): boolean {
    return this.settings() !== undefined;
  }

  authorizationUrl(input: { readonly state: string; readonly codeChallenge: string; readonly loginHint: string }): string {
    return this.oauth.authorizationUrl({ ...input, redirectUri: this.redirectUri(), scope: GMAIL_MODIFY_SCOPE });
  }

  async exchange(input: { readonly code: string; readonly codeVerifier: string }): Promise<AuthorizationExchange> {
    const answer = await this.oauth.exchange({ ...input, redirectUri: this.redirectUri() });
    return answer.kind === 'OK' ? { kind: 'OK', refreshToken: answer.refreshToken, scope: answer.scope } : answer;
  }

  revoke(refreshToken: string): Promise<void> {
    return this.oauth.revoke(refreshToken);
  }

  private redirectUri(): string {
    const settings = this.settings();
    if (settings === undefined) throw new Error('The installation has no OAuth client for Gmail'); // the use cases ask `configured` first
    return settings.redirectUri;
  }
}

/** 256 random bits in base64url; SHA-256 digests (hex) and the PKCE S256 challenge (RFC 7636). */
export class CryptoConnectionSecrets implements ConnectionSecrets {
  random(): string {
    return randomBytes(32).toString('base64url');
  }

  challengeOf(verifier: string): string {
    return createHash('sha256').update(verifier).digest('base64url');
  }

  digestOf(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}
