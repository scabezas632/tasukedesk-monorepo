import { DomainError } from '../../shared/kernel/domain-error.js';

// ADR-0102 §7.3, the agent profile. Messages are static and name no person: never a display name, an e-mail, a subject, a URL or a value typed by the caller (golden rule 7).

/** Why a preference was refused: fixed codes, never the value (the `reason` Problem Details member). */
export type InvalidAgentPreferencesReason =
  | 'UNKNOWN_PREFERENCE'
  | 'UNKNOWN_VALUE'
  | 'UNKNOWN_NOTIFICATION_KIND'
  | 'UNAVAILABLE_NOTIFICATION_CHANNEL'
  | 'UNSILENCEABLE_NOTIFICATION';

/** The preference keys as the API names them, plus `preferences` for a key that is not one of them (its name is the caller's text, so it is never repeated). */
export type InvalidAgentPreferencesField = 'preferences' | 'theme' | 'locale' | 'timeZone' | 'inboxDensity' | 'inboxLayout' | 'initialView' | 'slaTimeFormat' | 'notifications';

/** ADR-0102 §5.5: each preference is validated on its own and an unknown value is refused, never dropped in silence. */
export class InvalidAgentPreferencesError extends DomainError {
  readonly code = 'INVALID_AGENT_PREFERENCES';
  constructor(
    readonly field: InvalidAgentPreferencesField,
    readonly reason: InvalidAgentPreferencesReason,
  ) {
    super(`Invalid agent preferences: ${field}`, { problemField: { field, reason } });
  }
}

/** ADR-0102 §4.5: the last identity of the agent, or the last one at an active provider, would leave the agent unable to sign in. */
export class LastIdentityCannotBeUnlinkedError extends DomainError {
  readonly code = 'LAST_IDENTITY_CANNOT_BE_UNLINKED';
  constructor() {
    super('The agent would keep no identity it can sign in with');
  }
}

/** ADR-0102 §4.5: nobody locks themselves out halfway through a session. */
export class CurrentSessionIdentityCannotBeUnlinkedError extends DomainError {
  readonly code = 'CURRENT_SESSION_IDENTITY_CANNOT_BE_UNLINKED';
  constructor() {
    super('The identity of the current session cannot be unlinked');
  }
}

/**
 * ADR-0102 §1.4, §7.1: the profile is edited by its own agent only. The opposite of `SelfAdministrationNotAllowedError` (which bans acting on oneself), so it is an
 * error of its own.
 */
export class SelfOnlyOperationError extends DomainError {
  readonly code = 'SELF_ONLY_OPERATION';
  constructor() {
    super('Only the agent itself can change its profile');
  }
}

/**
 * The request's token names no session (issued before the `sid` claim, or by the exchange), so the identity it signed in with is unknown. Fails closed: any identity
 * could be the current one, so none is unlinked until the next sign-in or refresh of the panel session.
 */
export class CurrentSessionUnknownError extends DomainError {
  readonly code = 'CURRENT_SESSION_UNKNOWN';
  constructor() {
    super('The identity of the current session is unknown: sign in again to unlink an identity');
  }
}

/** ADR-0102 §2.5: no image of that version for that agent in the caller's organization (none, another version, another organization's agent: all alike). */
export class AgentAvatarNotFoundError extends DomainError {
  readonly code = 'AGENT_AVATAR_NOT_FOUND';
  constructor() {
    super('Agent avatar not found');
  }
}

/**
 * ADR-0102 §4.4: the link of another identity could not be started or finished (an unknown or disabled provider, a redirect URI it did not register, a state that is
 * unknown, used, expired or another agent's, a code or ID token the provider or Tasuke refused). One answer for all; `reason` is a constant for the log, never sent.
 */
export class IdentityLinkRefusedError extends DomainError {
  readonly code = 'IDENTITY_LINK_REFUSED';
  constructor(readonly reason: string) {
    super('The identity could not be linked: start the link again');
  }
}

/** ADR-0102 §3.3: the name of an agent with an identity at a trusted provider (Google Workspace, OIDC, the bridge) is the provider's, synced at every sign-in. */
export class DisplayNameManagedByProviderError extends DomainError {
  readonly code = 'DISPLAY_NAME_MANAGED_BY_PROVIDER';
  constructor() {
    super('The display name of this agent comes from its identity provider');
  }
}

/** ADR-0102 §2.2: over 1 MB per upload, over the size cap of a provider picture, or dimensions over 4096 px. */
export class AvatarTooLargeError extends DomainError {
  readonly code = 'AVATAR_TOO_LARGE';
  constructor() {
    super('The image is too large');
  }
}

/** ADR-0102 §2.2: the byte signature is not PNG, JPEG or WebP (SVG, GIF, HEIC and anything else are always refused). */
export class UnsupportedAvatarTypeError extends DomainError {
  readonly code = 'UNSUPPORTED_AVATAR_TYPE';
  constructor() {
    super('The image must be PNG, JPEG or WebP');
  }
}

/** ADR-0102 §2.2, §2.3: the image cannot be decoded, or it is smaller than 128 x 128 px. */
export class InvalidAvatarImageError extends DomainError {
  readonly code = 'INVALID_AVATAR_IMAGE';
  constructor() {
    super('The image cannot be used as an avatar');
  }
}

/**
 * Why the provider picture could not be used: fixed codes, never the URL. `SESSION_UNKNOWN`: the token names no session (issued before the `sid` claim), so the
 * sign-in's provider is unknown until the next sign-in or refresh.
 */
export type ProviderPictureUnavailableReason = 'UNTRUSTED_PROVIDER' | 'NOT_LINKED' | 'NO_PICTURE' | 'FETCH_FAILED' | 'SESSION_UNKNOWN';

/** ADR-0102 §2.7: the provider is not a trusted one, the session brought no `https` picture, the download failed, or the session is unknown. The reason reaches the client. */
export class ProviderPictureUnavailableError extends DomainError {
  readonly code = 'PROVIDER_PICTURE_UNAVAILABLE';
  constructor(readonly reason: ProviderPictureUnavailableReason) {
    super('The picture of the identity provider is not available', { problemField: { field: 'picture', reason } });
  }
}
