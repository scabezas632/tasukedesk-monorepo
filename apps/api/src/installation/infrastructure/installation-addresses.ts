import { oidcCallbackOf } from '../../identity/infrastructure/config/agent-auth.config.js';
import { mailboxCallbackOf } from '../../email/infrastructure/gmail.config.js';
import type { ActiveGmailClient } from '../../email/infrastructure/gmail/installation-gmail-client.js';

/** What the «Instalación» page offers to copy (ADR-0052 §2, §5): the public address and the return addresses the OAuth clients must authorize. Never a secret. */
export interface InstallationAddresses {
  readonly publicUrl: string | null;
  readonly redirectUris: { readonly signIn: string | null; readonly mailboxes: string | null };
  readonly gmailClient: { readonly source: 'ENVIRONMENT' | 'INSTALLATION' | 'NONE'; readonly clientId: string | null };
}

/**
 * The agents' sign-in returns to `<PUBLIC_URL>/auth/oidc/callback`; the Gmail consent to the redirect URI of the configured client (`GMAIL_OAUTH_REDIRECT_URI`, or its
 * derivation from `PUBLIC_URL`, or the one saved from the panel), else to `<PUBLIC_URL>/mailboxes/callback`. Without `PUBLIC_URL` (two names) there is nothing to derive.
 */
export function installationAddressesOf(publicUrl: string | undefined, gmail: ActiveGmailClient | undefined): InstallationAddresses {
  return {
    publicUrl: publicUrl ?? null,
    redirectUris: {
      signIn: publicUrl === undefined ? null : oidcCallbackOf(publicUrl),
      mailboxes: gmail?.redirectUri ?? (publicUrl === undefined ? null : mailboxCallbackOf(publicUrl)),
    },
    gmailClient: gmail === undefined ? { source: 'NONE', clientId: null } : { source: gmail.source, clientId: gmail.clientId },
  };
}
