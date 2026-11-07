import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { loginReferenceOf } from '../shared/utils/login-reference';
import { message } from './support/messages';
import { oidcProvider } from './support/ports';

/** Signs in through the code flow (ADR-0046 §3): the panel asks the API for the provider's authorization URL, the development provider identifies the person and sends the browser back. */
async function signInWithOidc(page: Page, person: { subject: string; email: string }): Promise<void> {
  await page.goto('/login');
  await page.getByRole('link', { name: message('auth.login.continueWith', { provider: oidcProvider.label }) }).click();
  // The development provider's OpenID Connect page (tools/dev-idp): it stands in for the organization's own provider.
  await expect(page.getByRole('heading', { name: 'Development identity provider' })).toBeVisible();
  await page.getByLabel('Subject').fill(person.subject);
  await page.getByLabel('Email').fill(person.email);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

const tag = (): string => randomBytes(4).toString('hex');

test.describe('signing in through a provider of the code flow (ADR-0046 §3)', () => {
  test('an agent whose identity is linked to the provider signs in and the browser holds no token @critical', async ({ page }) => {
    const admin = await platformAdminClient();
    const person = { subject: `oidc-${tag()}`, email: `linus-${tag()}@example.test`, displayName: 'Linus OIDC' };
    const { id } = await admin.agentsRegister({ displayName: person.displayName });
    await admin.agentsLinkIdentity(id, { provider: oidcProvider.name, subject: person.subject });

    await signInWithOidc(page, person);
    await expect(page).toHaveURL('/inbox');
    // The provider is trusted, so its `name` claim (the development one gives the local part of the address) replaces the registered name (ADR-0102 §3.1).
    await expect(page.getByTestId('agent-name')).toHaveText(person.email.split('@')[0] ?? '');
    const cookies = await page.context().cookies();
    expect(cookies.find((cookie) => cookie.name === 'tasuke-oidc')?.value ?? '', 'the state of the attempt is spent with the return').toBe('');
    expect(JSON.stringify(await page.evaluate(() => ({ ...localStorage, ...sessionStorage })))).not.toMatch(/tsr_|Bearer|eyJ/);
  });

  test('a first sign-in from an allowed domain creates the agent with no roles (JIT, ADR-0046 §13)', async ({ page }) => {
    const local = `jit-${tag()}`;
    await signInWithOidc(page, { subject: `oidc-${local}`, email: `${local}@${oidcProvider.jitDomain}` });
    await expect(page).toHaveURL('/inbox');
    // The development provider names the person after the local part of the address; the agent takes the `name` claim.
    await expect(page.getByTestId('agent-name')).toHaveText(local);

    const admin = await platformAdminClient();
    let created;
    for (let cursor: string | undefined, page = 0; created === undefined && page < 50; page++) {
      const found = await admin.agentsList({ limit: 100, ...(cursor === undefined ? {} : { cursor }) });
      created = found.items.find((agent) => agent.displayName === local);
      if (found.nextCursor === null) break;
      cursor = found.nextCursor;
    }
    expect(created, 'the agent exists in the organization').toBeDefined();
    expect(created?.memberships).toEqual([]);
    expect(created?.platformAdmin).toBe(false);
  });

  test('a person from a domain the provider does not admit stays on the login page with the generic reason, a reference and another account to try (T4)', async ({ page }) => {
    await signInWithOidc(page, { subject: `oidc-${tag()}`, email: `someone-${tag()}@elsewhere.example.test` });
    await expect(page).toHaveURL(new RegExp(`/login\\?error=AUTHENTICATION_FAILED&reference=[^&]+&provider=${oidcProvider.name}$`));
    await expect(page.getByTestId('login-error')).toHaveText(message('errors.AUTHENTICATION_FAILED'));
    await expect(page.getByRole('alert'), 'the notice has its title').toContainText(message('auth.login.failedTitle'));
    const reference = new URL(page.url()).searchParams.get('reference') ?? '';
    expect(loginReferenceOf(reference), 'a reference the page accepts').toBe(reference);
    await expect(page.locator('[data-part="reference"]')).toHaveText(message('auth.login.reference', { reference: `${reference.slice(0, 4)}-${reference.slice(4)}` }));
    await expect(page.locator('[data-part="ask-admin"]')).toHaveText(message('auth.login.askAdmin'));
    await expect(page.locator('[data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-fixing.webp');

    // «Probar con otra cuenta» goes through the BFF's start, which asks the API for the chooser; the API writes the prompt into the provider's address.
    const authorize = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/oidc/authorize'));
    await page.getByRole('link', { name: message('auth.login.otherAccount') }).click();
    expect(new URL((await authorize).url()).searchParams.getAll('prompt')).toEqual(['select_account']);
    await expect(page.getByRole('heading', { name: 'Development identity provider' })).toBeVisible();
  });

  test('a plain start of the same provider asks for no account chooser (T4)', async ({ page }) => {
    await page.goto('/login');
    const authorize = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith('/oidc/authorize'));
    await page.getByRole('link', { name: message('auth.login.continueWith', { provider: oidcProvider.label }) }).click();
    expect(new URL((await authorize).url()).searchParams.has('prompt')).toBe(false);
  });

  test('says the sign-in was cancelled or refused at the provider, and offers to start again', async ({ page }) => {
    await page.goto('/login?error=SIGN_IN_CANCELLED');
    await expect(page.getByTestId('login-error')).toHaveText(message('errors.SIGN_IN_CANCELLED'));
    await expect(page.locator('[data-part="tasu"]'), 'Tasu fixes, it does not wave').toHaveAttribute('src', '/brand/tasu-fixing.webp');
    await expect(page.locator('[data-part="speech"]'), 'and there is no greeting of the hour over an error').toHaveCount(0);
    await expect(page.getByRole('link', { name: message('auth.login.continueWith', { provider: oidcProvider.label }) })).toBeVisible();
  });

  test('says to start again when the sign-in cannot be completed', async ({ page }) => {
    await page.goto('/login?error=SIGN_IN_RESTART_REQUIRED');
    await expect(page.getByTestId('login-error')).toHaveText(message('errors.SIGN_IN_RESTART_REQUIRED'));
    await expect(page.getByRole('link', { name: message('auth.login.continueWith', { provider: oidcProvider.label }) })).toBeVisible();
  });
});
