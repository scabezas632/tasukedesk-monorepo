import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import { PUBLIC_EMAIL_DOMAINS } from '../../identity/domain/oidc-settings.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { FirstStepsDismissal, FirstStepsFacts, SignInProviderFact } from './ports/first-steps.js';

/** The steps, in the order the panel shows them. */
export const FIRST_STEPS = ['CREATE_PRODUCT', 'CONNECT_MAILBOX', 'ENABLE_JIT', 'REVIEW_TRIAGE', 'INVITE_AGENTS'] as const;
export type FirstStepId = (typeof FIRST_STEPS)[number];

export interface JustInTimeProviderView {
  readonly id: string;
  readonly slug: string;
  readonly displayName: string;
  readonly kind: SignInProviderFact['kind'];
  readonly managedBy: SignInProviderFact['managedBy'];
  readonly jitEnabled: boolean;
  /** Whether the one click can turn JIT on in it for `emailDomain` (`EnableJustInTimeForOwnDomain` would accept it). */
  readonly eligible: boolean;
}

export interface FirstStepsView {
  readonly dismissed: boolean;
  readonly steps: ReadonlyArray<{ readonly id: FirstStepId; readonly done: boolean }>;
  readonly justInTime: {
    /** The domain of the administrator's own e-mail, `null` when their account keeps none. */
    readonly emailDomain: string | null;
    /** A public e-mail domain (gmail.com...) proves no membership: JIT is never offered for it (ADR-0047). */
    readonly publicDomain: boolean;
    readonly providers: readonly JustInTimeProviderView[];
  };
}

const JIT_KINDS: ReadonlySet<SignInProviderFact['kind']> = new Set(['OIDC', 'GOOGLE_WORKSPACE']);

/** What `EnableJustInTimeForOwnDomain` accepts, said ahead so the panel only offers the click where it works (the API still decides). */
function eligible(provider: SignInProviderFact, domain: string | undefined): boolean {
  if (domain === undefined || PUBLIC_EMAIL_DOMAINS.includes(domain)) return false;
  if (provider.managedBy !== 'TENANT' || !provider.enabled || !JIT_KINDS.has(provider.kind)) return false;
  return provider.kind !== 'GOOGLE_WORKSPACE' || provider.allowedDomains.includes(domain);
}

/** JIT is on for the administrator's domain (any domain when theirs is unknown) in a provider that signs people in. */
function jitDone(providers: readonly SignInProviderFact[], domain: string | undefined): boolean {
  return providers.some((provider) => provider.enabled && provider.jit.enabled && (domain === undefined ? provider.jit.allowedDomains.length > 0 : provider.jit.allowedDomains.includes(domain)));
}

const denied = (actor: ActorRef): boolean => actor.type !== 'AGENT' || !isTenantAdmin(actor);

/**
 * SP-13d: the «Primeros pasos» of a claimed installation for its administrator (TENANT_ADMIN only): create the first product, connect the support mailbox, turn on
 * just-in-time sign-in by the company's domain, review triage and bring the agents in. Each step is done or pending from the real state, read every time (nothing is
 * recorded as done), and the whole list stays until the administrator dismisses it.
 */
export class GetFirstSteps {
  constructor(
    private readonly facts: FirstStepsFacts,
    private readonly dismissal: FirstStepsDismissal,
  ) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<FirstStepsView, InsufficientRoleError>> {
    const { actor } = query;
    if (denied(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    const [dismissedAt, product, mailbox, team, colleague, providers, domain] = await Promise.all([
      this.dismissal.dismissedAt(),
      this.facts.hasProduct(actor),
      this.facts.hasConnectedMailbox(),
      this.facts.hasAgentWithTeam(actor),
      this.facts.hasOtherAgentWithRole(actor),
      this.facts.signInProviders(actor),
      this.facts.ownEmailDomain(actor),
    ]);
    const done: Record<FirstStepId, boolean> = { CREATE_PRODUCT: product, CONNECT_MAILBOX: mailbox, ENABLE_JIT: jitDone(providers, domain), REVIEW_TRIAGE: team, INVITE_AGENTS: colleague };
    return Ok({
      dismissed: dismissedAt !== undefined,
      steps: FIRST_STEPS.map((id) => ({ id, done: done[id] })),
      justInTime: {
        emailDomain: domain ?? null,
        publicDomain: domain !== undefined && PUBLIC_EMAIL_DOMAINS.includes(domain),
        providers: providers.map((provider) => ({
          id: provider.id, slug: provider.slug, displayName: provider.displayName, kind: provider.kind, managedBy: provider.managedBy, jitEnabled: provider.jit.enabled, eligible: eligible(provider, domain),
        })),
      },
    });
  }
}

/** SP-13d: the administrator puts the first steps away for the organization (every administrator stops seeing them). Idempotent. */
export class DismissFirstSteps {
  constructor(
    private readonly dismissal: FirstStepsDismissal,
    private readonly clock: Clock,
  ) {}

  async execute(command: { readonly actor: ActorRef }): Promise<Result<void, InsufficientRoleError>> {
    const { actor } = command;
    if (actor.type !== 'AGENT' || denied(actor)) return Err(new InsufficientRoleError('TENANT_ADMIN'));
    await this.dismissal.dismiss(this.clock.now(), actor.agentId);
    return Ok(undefined);
  }
}
