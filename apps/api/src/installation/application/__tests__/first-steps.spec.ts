import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InsufficientRoleError } from '../../../identity/domain/identity.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DismissFirstSteps, GetFirstSteps } from '../first-steps.js';
import type { FirstStepsDismissal, FirstStepsFacts, SignInProviderFact } from '../ports/first-steps.js';

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };
const agent: ActorRef = { ...admin, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false };
const NOW = new Date('2026-10-12T12:00:00.000Z');

const provider = (overrides: Partial<SignInProviderFact> = {}): SignInProviderFact => ({
  id: '00000000-0000-7000-8000-0000000000f1', slug: 'acme-sso', displayName: 'Acme', kind: 'OIDC', managedBy: 'TENANT', enabled: true,
  allowedDomains: [], jit: { enabled: false, allowedDomains: [] }, ...overrides,
});

class FakeFacts implements FirstStepsFacts {
  product = false;
  mailbox = false;
  team = false;
  colleague = false;
  providers: SignInProviderFact[] = [];
  domain: string | undefined = 'acme.example.com';
  hasProduct = (): Promise<boolean> => Promise.resolve(this.product);
  hasConnectedMailbox = (): Promise<boolean> => Promise.resolve(this.mailbox);
  hasAgentWithTeam = (): Promise<boolean> => Promise.resolve(this.team);
  hasOtherAgentWithRole = (): Promise<boolean> => Promise.resolve(this.colleague);
  signInProviders = (): Promise<readonly SignInProviderFact[]> => Promise.resolve(this.providers);
  ownEmailDomain = (): Promise<string | undefined> => Promise.resolve(this.domain);
}

class InMemoryDismissal implements FirstStepsDismissal {
  at: Date | undefined;
  by: string | undefined;
  dismissedAt = (): Promise<Date | undefined> => Promise.resolve(this.at);
  dismiss = (at: Date, agentId: string): Promise<void> => {
    this.at ??= at;
    this.by ??= agentId;
    return Promise.resolve();
  };
}

/** SP-13d: the «Primeros pasos» of a claimed installation, each step done or pending from the real state, until the administrator dismisses them. */
describe('the first steps of an installation', () => {
  let facts: FakeFacts;
  let dismissal: InMemoryDismissal;
  let get: GetFirstSteps;

  beforeEach(() => {
    facts = new FakeFacts();
    dismissal = new InMemoryDismissal();
    get = new GetFirstSteps(facts, dismissal);
  });

  it('starts with every step pending, in order', async () => {
    const view = expectOk(await get.execute({ actor: admin }));

    expect(view.dismissed).toBe(false);
    expect(view.steps).toEqual([
      { id: 'CREATE_PRODUCT', done: false },
      { id: 'CONNECT_MAILBOX', done: false },
      { id: 'ENABLE_JIT', done: false },
      { id: 'REVIEW_TRIAGE', done: false },
      { id: 'INVITE_AGENTS', done: false },
    ]);
  });

  it('marks each step done from what exists', async () => {
    Object.assign(facts, { product: true, mailbox: true, team: true, colleague: true });
    facts.providers = [provider({ jit: { enabled: true, allowedDomains: ['acme.example.com'] } })];

    const view = expectOk(await get.execute({ actor: admin }));

    expect(view.steps.every((step) => step.done)).toBe(true);
  });

  it.each<[string, Partial<SignInProviderFact>, boolean]>([
    ['an organization OIDC provider', {}, true],
    ['a Workspace provider that admits the domain', { kind: 'GOOGLE_WORKSPACE', allowedDomains: ['acme.example.com'] }, true],
    ['a Workspace provider for another domain', { kind: 'GOOGLE_WORKSPACE', allowedDomains: ['other.example.com'] }, false],
    ['personal Google accounts (ADR-0047)', { kind: 'GOOGLE' }, false],
    ['a bridge', { kind: 'BRIDGE' }, false],
    ['a provider of the environment (set in AGENT_IDENTITY_PROVIDERS)', { managedBy: 'ENVIRONMENT' }, false],
    ['a disabled provider', { enabled: false }, false],
  ])('offers JIT by the administrator\'s domain in one click for %s → %s', async (_, overrides, eligible) => {
    facts.providers = [provider(overrides)];

    const view = expectOk(await get.execute({ actor: admin }));

    expect(view.justInTime).toMatchObject({ emailDomain: 'acme.example.com', publicDomain: false });
    expect(view.justInTime.providers[0]?.eligible).toBe(eligible);
  });

  it('never offers it for a public e-mail domain, nor without a known domain', async () => {
    facts.providers = [provider()];
    facts.domain = 'gmail.com';
    const publicDomain = expectOk(await get.execute({ actor: admin }));
    facts.domain = undefined;
    const unknown = expectOk(await get.execute({ actor: admin }));

    expect([publicDomain.justInTime.publicDomain, publicDomain.justInTime.providers[0]?.eligible]).toEqual([true, false]);
    expect([unknown.justInTime.emailDomain, unknown.justInTime.providers[0]?.eligible]).toEqual([null, false]);
  });

  it('counts JIT as done only for the administrator\'s domain on an enabled provider', async () => {
    facts.providers = [provider({ jit: { enabled: true, allowedDomains: ['other.example.com'] } }), provider({ enabled: false, jit: { enabled: true, allowedDomains: ['acme.example.com'] } })];

    const view = expectOk(await get.execute({ actor: admin }));

    expect(view.steps.find((step) => step.id === 'ENABLE_JIT')?.done).toBe(false);
  });

  it('stays dismissed once the administrator dismisses it, keeping the first dismissal', async () => {
    const dismiss = new DismissFirstSteps(dismissal, new FakeClock(NOW));

    expectOk(await dismiss.execute({ actor: admin }));
    expectOk(await dismiss.execute({ actor: admin }));

    expect(expectOk(await get.execute({ actor: admin })).dismissed).toBe(true);
    expect([dismissal.at, dismissal.by]).toEqual([NOW, admin.type === 'AGENT' ? admin.agentId : '']);
  });

  it('is the organization administrator\'s only', async () => {
    expectErr(await get.execute({ actor: agent }), InsufficientRoleError);
    expectErr(await new DismissFirstSteps(dismissal, new FakeClock(NOW)).execute({ actor: agent }), InsufficientRoleError);
    expect(dismissal.at).toBeUndefined();
  });
});
