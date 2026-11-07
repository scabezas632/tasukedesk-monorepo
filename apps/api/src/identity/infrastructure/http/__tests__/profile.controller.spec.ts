import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { TenancyMode } from '../../../../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../../../../shared/infrastructure/tenancy/tenancy.config.js';
import { Err, None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { Option } from '../../../../shared/kernel/result.js';
import type { AgentActorRef } from '../../../application/actor-ref.assembler.js';
import type { CompleteOwnIdentityLink, StartOwnIdentityLink } from '../../../application/own-identity-link.js';
import { IdentityLinkRefusedError } from '../../../domain/agent-profile.errors.js';
import { RateLimitedError, SignInMustRestartError } from '../../../domain/identity.errors.js';
import type { TenantProfile } from '../../../application/ports/tenant-profile.reader.js';
import type { TenantProfileDirectory } from '../../tenant-profile.directory.js';
import { ProfileController } from '../profile.controller.js';

const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] } as unknown as AgentActorRef;
const body = { provider: 'other-sso', redirectUri: 'https://acme.desk.example.com/profile/link/callback' };
const single: TenancyConfig = { mode: TenancyMode.SINGLE, reservedSlugs: [], defaultTenantName: 'Default organization' };
const hosted = (panelBaseUrl?: string): TenancyConfig => ({ mode: TenancyMode.HOSTED, reservedSlugs: [], defaultTenantName: 'Default organization', ...(panelBaseUrl === undefined ? {} : { panelBaseUrl }) });
const acme: Option<TenantProfile> = Some({ id: TEST_TENANT_ID, slug: 'acme', name: 'Acme' });

/** Only what the link routes touch is real: the organization's profile, the tenancy configuration and the two link use cases. */
function controllerWith(options: {
  readonly tenancy: TenancyConfig;
  readonly tenant?: Option<TenantProfile>;
  readonly start?: Pick<StartOwnIdentityLink, 'execute'>;
  readonly complete?: Pick<CompleteOwnIdentityLink, 'execute'>;
}): ProfileController {
  const unused = {} as never;
  const tenants = { profileOf: () => Promise.resolve(options.tenant ?? acme) } as unknown as TenantProfileDirectory;
  return new ProfileController(unused, unused, unused, unused, unused, unused, (options.start ?? unused) as StartOwnIdentityLink, (options.complete ?? unused) as CompleteOwnIdentityLink, tenants, options.tenancy);
}

const started = Ok({ authorizationUrl: 'https://login.other.example.com/authorize?state=s', expiresAt: new Date('2026-06-01T12:10:00.000Z') });

async function problemOf(call: Promise<unknown>): Promise<DomainProblemException> {
  const thrown = await call.then(() => undefined, (error: unknown) => error);
  expect(thrown).toBeInstanceOf(DomainProblemException);
  return thrown as DomainProblemException;
}

describe('ProfileController.startLink: the redirect origin of a link (F82, as the sign-in)', () => {
  it.each([
    ['no panel base', hosted(), acme],
    ['a panel base that is not a URL', hosted('not a url'), acme],
    ['an organization without a profile', hosted('https://desk.example.com'), None],
  ])('fails closed in hosted mode with %s: 422 IDENTITY_LINK_REFUSED, and no link is started', async (_, tenancy, tenant) => {
    const execute = vi.fn<StartOwnIdentityLink['execute']>().mockResolvedValue(started);
    const problem = await problemOf(controllerWith({ tenancy, tenant, start: { execute } }).startLink(body, actor));
    expect(problem.domainError).toBeInstanceOf(IdentityLinkRefusedError);
    expect((problem.domainError as IdentityLinkRefusedError).reason).toBe('REDIRECT_URI_NOT_ALLOWED');
    expect(execute).not.toHaveBeenCalled();
  });

  it("forwards the organization's panel origin in hosted mode, and none in single mode", async () => {
    const execute = vi.fn<StartOwnIdentityLink['execute']>().mockResolvedValue(started);
    expect(await controllerWith({ tenancy: hosted('https://desk.example.com'), start: { execute } }).startLink(body, actor)).toEqual({ authorizationUrl: 'https://login.other.example.com/authorize?state=s', expiresAt: '2026-06-01T12:10:00.000Z' });
    expect(execute).toHaveBeenLastCalledWith({ actor, ...body, redirectOrigin: 'https://acme.desk.example.com' });
    await controllerWith({ tenancy: single, start: { execute } }).startLink(body, actor);
    expect(execute).toHaveBeenLastCalledWith({ actor, ...body });
  });
});

describe('ProfileController.completeLink: what a failed return answers', () => {
  const callback = { state: 'the-state', code: 'the-code' };

  it('answers 429 with the Retry-After of the identity budget the sign-ins share', async () => {
    const complete = { execute: () => Promise.resolve(Err(new RateLimitedError(42))) };
    const problem = await problemOf(controllerWith({ tenancy: single, complete }).completeLink(callback, actor));
    expect(problem.domainError).toBeInstanceOf(RateLimitedError);
    expect(problem.headers).toEqual({ 'Retry-After': '42' });
  });

  it('passes on that the provider could not answer (503 SIGN_IN_RESTART_REQUIRED), never as a refusal of the link', async () => {
    const complete = { execute: () => Promise.resolve(Err(new SignInMustRestartError('other-sso', 'TOKEN_ENDPOINT_FAILED'))) };
    const problem = await problemOf(controllerWith({ tenancy: single, complete }).completeLink(callback, actor));
    expect(problem.domainError).toBeInstanceOf(SignInMustRestartError);
    expect(problem.domainError.code).toBe('SIGN_IN_RESTART_REQUIRED');
  });
});
