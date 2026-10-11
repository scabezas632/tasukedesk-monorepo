import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import { TenancyMode } from '../../../../shared/infrastructure/tenancy/tenancy.config.js';
import type { TenancyConfig } from '../../../../shared/infrastructure/tenancy/tenancy.config.js';
import { Err, Some } from '../../../../shared/kernel/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AuthenticationFailedError } from '../../../domain/identity.errors.js';
import type { StartOidcSignIn } from '../../../application/start-oidc-sign-in.js';
import { AuthController } from '../auth.controller.js';

/** Only what `startOidc` touches is real: the organization named by its slug, the tenancy configuration and the use case. */
const controllerWith = (tenancy: TenancyConfig, startOidcSignIn: Pick<StartOidcSignIn, 'execute'>): AuthController => {
  const unused = {} as never;
  return new AuthController(
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    { stamp: () => Promise.resolve(Some(TEST_TENANT_ID)) },
    unused,
    tenancy,
    startOidcSignIn as StartOidcSignIn,
    unused,
    unused,
    unused,
  );
};

const hosted = (panelBaseUrl: string | undefined): TenancyConfig => ({
  mode: TenancyMode.HOSTED,
  reservedSlugs: [],
  defaultTenantName: 'Default organization',
  ...(panelBaseUrl !== undefined && { panelBaseUrl }),
});

const body = { tenant: 'acme', provider: 'google', redirectUri: 'https://acme.desk.example.com/api/auth/oidc/callback' };

describe('AuthController.startOidc and the hosted redirect rule (F82, F84)', () => {
  let warn: MockInstance<Logger['warn']>;
  const execute = vi.fn<StartOidcSignIn['execute']>();

  beforeEach(() => {
    warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    execute.mockReset();
    execute.mockResolvedValue(Err(new AuthenticationFailedError('REDIRECT_URI_NOT_ALLOWED')));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    ['no panel base', undefined],
    ['a panel base that is not a URL', 'not a url'],
  ])('refuses with the generic authentication failure and never starts a sign-in when the origin cannot be built (%s)', async (_, panelBaseUrl) => {
    const failure = await controllerWith(hosted(panelBaseUrl), { execute })
      .startOidc(body)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(DomainProblemException);
    const error = (failure as DomainProblemException).domainError;
    expect(error).toBeInstanceOf(AuthenticationFailedError);
    expect((error as AuthenticationFailedError).reason).toBe('REDIRECT_URI_NOT_ALLOWED');
    expect(warn.mock.calls.map(([line]) => String(line))).toEqual(['oidc_sign_in_start_failed reason=REDIRECT_URI_NOT_ALLOWED']);
    expect(execute).not.toHaveBeenCalled();
  });

  it('hands the organization panel origin to the sign-in when it can be built', async () => {
    await controllerWith(hosted('https://desk.example.com'), { execute })
      .startOidc(body)
      .catch(() => undefined);
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, provider: 'google', redirectUri: body.redirectUri, redirectOrigin: 'https://acme.desk.example.com' });
  });
});
