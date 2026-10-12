import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/** A sign-in provider of the organization as the first steps read it: its kind, who manages it, whether it is on, its Workspace domains and its JIT settings. */
export interface SignInProviderFact {
  readonly id: string;
  readonly slug: string;
  readonly displayName: string;
  readonly kind: 'BRIDGE' | 'OIDC' | 'GOOGLE_WORKSPACE' | 'GOOGLE';
  readonly managedBy: 'ENVIRONMENT' | 'TENANT';
  readonly enabled: boolean;
  readonly allowedDomains: readonly string[];
  readonly jit: { readonly enabled: boolean; readonly allowedDomains: readonly string[] };
}

/**
 * Application port: what the first steps read of the organization, each through the context that owns it and as the administrator who asks (`actor`). Facts, not
 * records: whether something exists, never a name or an address of anybody but the domain of the administrator's own e-mail.
 */
export interface FirstStepsFacts {
  hasProduct(actor: ActorRef): Promise<boolean>;
  /** A support mailbox whose access is granted (connected), read-only or active. */
  hasConnectedMailbox(): Promise<boolean>;
  /** An active agent who belongs to a team: whoever has a team works the triage queue (ADR-0051). */
  hasAgentWithTeam(actor: ActorRef): Promise<boolean>;
  /** An active agent besides the administrator with a role in some product. */
  hasOtherAgentWithRole(actor: ActorRef): Promise<boolean>;
  signInProviders(actor: ActorRef): Promise<readonly SignInProviderFact[]>;
  ownEmailDomain(actor: ActorRef): Promise<string | undefined>;
}

/** Application port: whether the organization's administrator dismissed the first steps, kept per organization. */
export interface FirstStepsDismissal {
  dismissedAt(): Promise<Date | undefined>;
  /** Keeps the first dismissal: a second one changes nothing. */
  dismiss(at: Date, agentId: string): Promise<void>;
}
