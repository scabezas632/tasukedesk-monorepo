import type { AgentProfile, AgentProfileIdentity } from '@tasuke/sdk';
import { alsoAlertsOnPanel } from './notifications';

/**
 * ADR-0102: what the profile page shows, read from `GET /v1/me/profile`. The API is the authority on every change; these only decide what the page offers and how it
 * words an answer, by its code.
 */

/** ADR-0102 §6: the kinds of notice, in the order the page lists them (the help desk's daily ones first). A kind the API adds later starts on and shows once listed here. */
export const PROFILE_NOTIFICATION_KINDS = [
  'SUBSCRIPTION_TICKET',
  'TICKET_ASSIGNED',
  'SLA_BREACHED',
  'CUSTOMER_MESSAGE',
  'CUSTOMER_FIELDS_CHANGED',
  'SLA_AT_RISK',
  'ESCALATION_OPENED',
  'ESCALATION_INFORMATION_REQUESTED',
  'ESCALATION_RESOLVED',
  'ESCALATION_RETURNED',
  'ESCALATION_ASSIGNED',
  'ESCALATION_UNASSIGNED',
  'ESCALATION_RELEASED',
  'ESCALATION_SLA_AT_RISK',
  'ESCALATION_SLA_BREACHED',
  'REPLY_BOUNCED',
  'AUTOMATION_NOTICE',
  'SATISFACTION_LOW_RATING',
  'INTERNAL_REQUEST_RESOLVED',
  'INTERNAL_REQUEST_REPLIED',
  'INTERNAL_REQUEST_ORIGIN_ENDED',
  'INCIDENT_DRAFTED',
  'MAINTENANCE_DUE',
  'PERSONAL_DATA_REQUEST_DUE',
  'PERSONAL_DATA_ERASURE',
  'AGENT_RENAMED',
  'AGENT_AVATAR_REMOVED',
] as const;

/** ADR-0102 §6.4: always also sound and pop up; the page shows them locked on, never as a checkbox. */
const ALWAYS: ReadonlySet<string> = new Set(['TICKET_ASSIGNED', 'SLA_BREACHED']);

export interface IdentityRow {
  readonly provider: string;
  /** The provider's name, or its slug when the organization no longer has it. */
  readonly label: string;
  /** The identity the agent signed in with now: it is never unlinked (ADR-0102 §4.5). */
  readonly current: boolean;
  readonly manageUrl?: string;
  readonly canUnlink: boolean;
  /** ADR-0102 §4.2: when a panel session was last opened with it (ISO instant); absent when none was recorded, or the API does not say. */
  readonly lastSignInAt?: string;
}

/** Only an https address is offered as a link (the API checks it too): never a script or another scheme. */
const httpsOnly = (url: string | null): string | undefined => (url !== null && URL.canParse(url) && new URL(url).protocol === 'https:' ? url : undefined);

const labelOf = (identity: AgentProfileIdentity): string => identity.providerDisplayName ?? identity.provider;

/** The linked identities as rows: by the provider's name, never the subject, with their last sign-in; an unlink is offered but for the current one and for the only one. */
export function identityRows(profile: AgentProfile): IdentityRow[] {
  return profile.identities.map((identity) => {
    const manageUrl = httpsOnly(identity.accountManagementUrl);
    return {
      provider: identity.provider,
      label: labelOf(identity),
      current: identity.current,
      ...(manageUrl === undefined ? {} : { manageUrl }),
      canUnlink: !identity.current && profile.identities.length > 1,
      ...(identity.lastSignInAt == null ? {} : { lastSignInAt: identity.lastSignInAt }),
    };
  });
}

/** The sign-in providers of the organization the agent has no identity at yet: what «Vincular otra cuenta» offers (the API refuses one it cannot link). */
export const linkableProviders = (profile: AgentProfile, providers: ReadonlyArray<{ readonly name: string; readonly label: string }>): Array<{ name: string; label: string }> =>
  providers.filter((provider) => !profile.identities.some((identity) => identity.provider === provider.name)).map(({ name, label }) => ({ name, label }));

/** ADR-0102 §3.1: the provider the name comes from, and where to change it, when a trusted provider manages it. */
export function nameSource(profile: AgentProfile): { readonly label: string; readonly manageUrl?: string } | undefined {
  const identity = profile.identities.find((candidate) => candidate.provider === profile.displayNameProvider);
  if (profile.displayNameProvider === null) return undefined;
  const manageUrl = httpsOnly(identity?.accountManagementUrl ?? null);
  return { label: identity === undefined ? profile.displayNameProvider : labelOf(identity), ...(manageUrl === undefined ? {} : { manageUrl }) };
}

/** ADR-0102 §2.7: the provider whose photo «Usar mi foto de …» takes: the current session's, only when it is Google Workspace or OIDC (never Google personal nor a bridge). */
export function providerPicture(profile: AgentProfile): string | undefined {
  const current = profile.identities.find((identity) => identity.current);
  return current !== undefined && (current.kind === 'GOOGLE_WORKSPACE' || current.kind === 'OIDC') ? labelOf(current) : undefined;
}

/** How the page says a refused unlink: the current session's identity (or one the API could not tell apart from it) in the same words as its row. */
export function unlinkRefusalKey(code: string | undefined): string {
  if (code === 'CURRENT_SESSION_IDENTITY_CANNOT_BE_UNLINKED' || code === 'CURRENT_SESSION_UNKNOWN') return 'profile.access.current';
  if (code === 'LAST_IDENTITY_CANNOT_BE_UNLINKED') return 'profile.access.unlink.refused.LAST_IDENTITY_CANNOT_BE_UNLINKED';
  return 'profile.access.unlink.refused.other';
}

/** The outcomes of a link the BFF lands on the profile with (`?link=`); anything else is `UNKNOWN`, so nothing from the address is reflected into the page. */
const LINK_OUTCOMES: ReadonlySet<string> = new Set([
  'LINKED',
  'LINK_CANCELLED',
  'LINK_STATE_INVALID',
  'IDENTITY_ALREADY_LINKED',
  'IDENTITY_LINK_REFUSED',
  'SIGN_IN_RESTART_REQUIRED',
  'RATE_LIMITED',
  'API_UNREACHABLE',
  'UNKNOWN',
]);

export function linkOutcome(query: Readonly<Record<string, unknown>>): { readonly tone: 'success' | 'error'; readonly key: string } | undefined {
  const value = query.link;
  if (typeof value !== 'string') return undefined;
  const outcome = LINK_OUTCOMES.has(value) ? value : 'UNKNOWN';
  return { tone: outcome === 'LINKED' ? 'success' : 'error', key: `profile.access.link.outcome.${outcome}` };
}

export interface NotificationRow {
  readonly kind: string;
  /** Always sounds and pops up (ADR-0102 §6.4): shown locked on, with why. */
  readonly locked: boolean;
  readonly alerts: boolean;
}

/** The notifications card: each kind × «sonido y aviso» on PANEL, on unless the agent turned it off (ADR-0102 §6.3: the bell keeps every notice anyway). */
export const notificationRows = (notifications: Readonly<Record<string, Readonly<Record<string, boolean>>>> | undefined): NotificationRow[] =>
  PROFILE_NOTIFICATION_KINDS.map((kind) => ({ kind, locked: ALWAYS.has(kind), alerts: alsoAlertsOnPanel(kind, notifications) }));
