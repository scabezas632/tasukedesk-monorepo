import { expect, test } from '@playwright/test';
import { agent } from './support/ports';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import { GREETING_KEYS } from '../app/utils/greeting';
import { TASU_CATEGORIES } from '../app/utils/tasu';
import { tasuGreetingKey, tasuLineKeys } from '../app/utils/tasu-words';

/** Any phrase the greeting may draw: which one depends on the hour of the run and on chance. */
const GREETINGS = new RegExp(`^(${GREETING_KEYS.map((key) => message(key).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})$`);

/** Every phrase the bubble may hold: the greetings, and what each category says instead on the screens of this frame (ADR-0190). */
const SPOKEN = [
  ...GREETING_KEYS,
  ...TASU_CATEGORIES.filter((category) => category !== 'general').flatMap((category) => [
    ...GREETING_KEYS.map((key) => tasuGreetingKey(category, key)),
    ...tasuLineKeys(category).filter((key) => /\.says\.(resting|notFound)\./.test(key)),
  ]),
];

test.describe('the logo of the login page', () => {
  test('is the mark on the indigo cover in light and in dark, one image with the same name in each', async ({ page }) => {
    await page.goto('/login');
    const logo = page.getByRole('img', { name: 'Tasuke Desk', exact: true });
    await expect(logo).toHaveCount(1);
    await expect(logo).toHaveAttribute('src', '/brand/logo-mark-on-dark.webp'); // the cover is dark in both themes, so the full lockup (light grounds only) never shows here
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
    await expect(logo).toHaveCount(1);
    await expect(logo).toHaveAttribute('src', '/brand/logo-mark-on-dark.webp');
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth), 'the image of the theme really loaded').toBeGreaterThan(0);
  });
});

test.describe('the greeting in Tasu\'s speech bubble', () => {
  test('fits beside the small Tasu of the strip at 320 px with every phrase, in light and in dark, and never moves the page', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.emulateMedia({ reducedMotion: 'reduce' }); // measured at rest: the pop-in scales the bubble for its first 180 ms
    await page.goto('/login');
    const speech = page.locator('[data-part="cover"] [data-part="speech"]');
    await expect(speech).toHaveText(GREETINGS);
    await page.evaluate(() => document.fonts.ready.then(() => undefined)); // the planner face is in, so the words have their real width
    const title = page.getByRole('heading', { name: message('auth.login.title') });
    const titleTop = (await title.boundingBox())?.y;
    for (const theme of ['light', 'dark']) {
      await page.evaluate((value) => document.documentElement.setAttribute('data-theme', value), theme);
      for (const key of SPOKEN) {
        const phrase = message(key);
        // The page draws one phrase at random: write each one into the bubble to measure the longest too.
        const fit = await page.evaluate((text) => {
          const bubble = document.querySelector<HTMLElement>('[data-part="cover"] [data-part="speech"]');
          const tasu = document.querySelector<HTMLElement>('[data-part="cover"] [data-part="tasu"]');
          if (bubble === null || tasu === null) return undefined;
          bubble.textContent = text;
          const box = bubble.getBoundingClientRect();
          const figure = tasu.getBoundingClientRect();
          const words = document.createRange();
          words.selectNodeContents(bubble);
          const written = words.getBoundingClientRect();
          const clipped = written.left < box.left || written.right > box.right || written.top < box.top || written.bottom > box.bottom; // the words leave the paper of the bubble
          return { right: box.right, tasuLeft: figure.left, taller: box.height > figure.height, clipped, pageWidth: document.documentElement.scrollWidth };
        }, phrase);
        expect(fit, phrase).toBeDefined();
        expect(fit?.right, `${theme}: «${phrase}» stays before Tasu`).toBeLessThanOrEqual(fit?.tasuLeft ?? 0);
        expect(fit?.clipped, `${theme}: «${phrase}» is never clipped`).toBe(false);
        expect(fit?.taller, `${theme}: «${phrase}» is no taller than Tasu, so the strip keeps the height it had before the bubble`).toBe(false);
        expect(fit?.pageWidth, `${theme}: «${phrase}» adds no horizontal scroll`).toBeLessThanOrEqual(320);
        expect((await title.boundingBox())?.y, `${theme}: «${phrase}» does not move the page`).toBe(titleTop);
      }
    }
  });
});

test.describe('signing in through the identity provider', () => {
  test('an agent logs in, sees their name and logs out @smoke @critical', async ({ page }) => {
    await test.step('an anonymous visit is sent to the login page', async () => {
      await page.goto('/');
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('heading', { name: message('auth.login.title') })).toBeVisible();
      await expect(page.locator('[data-part="tasu"]'), 'Tasu greets at the login').toHaveAttribute('src', '/brand/tasu-hello.webp');
      const speech = page.locator('[data-part="cover"] [data-part="speech"]');
      await expect(speech, 'a phrase of the hour in Tasu\'s speech bubble').toHaveText(GREETINGS);
      await expect(page.locator('[data-part="tasu"]'), 'the bubble says it, so Tasu is not read a second time').toHaveAttribute('alt', '');
      await expect(page.locator('[data-part="kicker"]'), 'no eyebrow above the title').toHaveCount(0);
    });

    await test.step('the provider identifies the agent and hands the token back', async () => {
      await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
      // The development provider's own page (tools/dev-idp): it stands in for the login of the product.
      await page.getByLabel('Subject').fill(agent.subject);
      await page.getByLabel('Email').fill(agent.email);
      await page.getByRole('button', { name: 'Sign in' }).click();
    });

    await test.step('the panel shows who is signed in', async () => {
      await expect(page).toHaveURL('/inbox');
      await expect(page.getByTestId('agent-name')).toHaveText(agent.displayName);
    });

    await test.step('the browser holds no token', async () => {
      const cookies = await page.context().cookies();
      const session = cookies.find((cookie) => cookie.name === 'nuxt-session');
      expect(session).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
      expect(await page.evaluate(() => document.cookie)).not.toContain('nuxt-session');
      expect(JSON.stringify(await page.evaluate(() => ({ ...localStorage, ...sessionStorage })))).not.toMatch(/tsr_|Bearer|eyJ/);
    });

    await test.step('logging out ends the session', async () => {
      await page.getByRole('button', { name: message('auth.logout.action') }).click();
      await expect(page).toHaveURL(/\/login$/);
      expect((await page.request.get('/api/me')).status()).toBe(401);
    });

    await test.step('the login page says the agent signed out, with what is left on a shared computer, and Tasu rests (proposal 6)', async () => {
      const notice = page.locator('[data-part="signed-out"]');
      await expect(notice).toContainText(message('auth.logout.doneTitle'));
      await expect(notice).toContainText(message('auth.logout.doneText'));
      await expect(page.locator('[data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-resting.webp');
      await expect(page.locator('[data-part="speech"]'), 'no greeting with it').toHaveCount(0);
      await expect(page, 'nothing in the address could fake it').toHaveURL((url) => url.search === '');
    });

    await test.step('a reload drops it: the next visit greets again', async () => {
      await page.reload();
      await expect(page.getByRole('heading', { name: message('auth.login.title') })).toBeVisible();
      await expect(page.locator('[data-part="speech"]')).toHaveText(GREETINGS);
      await expect(page.locator('[data-part="signed-out"]')).toHaveCount(0);
      await expect(page.locator('[data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-hello.webp');
    });
  });

  test('a signed-out agent opening a deep link lands on it after signing in, with its product and fragment (T18) @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const { id } = await world.openTicket({ body: 'Ticket of a Home link' });
    const destination = `/inbox/${id}?product=${world.productId}`;

    await test.step('the login page remembers where the agent was going: the BFF names the page, the browser keeps the fragment', async () => {
      await page.goto(`${destination}#escalations`);
      await expect(page).toHaveURL((url) => url.pathname === '/login' && url.searchParams.get('returnTo') === destination && url.hash === '#escalations');
    });

    await test.step('the agent signs in with the provider', async () => {
      await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
      await page.getByLabel('Subject').fill(world.agent.subject);
      await page.getByLabel('Email').fill(world.agent.email);
      await page.getByRole('button', { name: 'Sign in' }).click();
    });

    await test.step('the panel opens the page of the link, not the root', async () => {
      await expect(page).toHaveURL((url) => url.pathname === `/inbox/${id}` && url.searchParams.get('product') === world.productId && url.hash === '#escalations');
      await expect(page.getByTestId('agent-name')).toHaveText(world.agent.displayName);
    });
  });

  test('a destination outside the panel is ignored: the sign-in lands on the inbox (T18)', async ({ page }) => {
    await page.goto(`/login?returnTo=${encodeURIComponent('//evil.example/inbox')}`);
    await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
    await page.getByLabel('Subject').fill(agent.subject);
    await page.getByLabel('Email').fill(agent.email);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL('/inbox');
  });

  test('an agent already signed in who opens the login page with a destination goes to it, with its fragment (T19) @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const { id } = await world.openTicket({ body: 'Ticket of a link opened while signed in' });
    const destination = `/inbox/${id}?product=${world.productId}`;
    await signIn(page, world.agent);

    await page.goto(`/login?returnTo=${encodeURIComponent(destination)}#escalations`);
    await expect(page).toHaveURL((url) => url.pathname === `/inbox/${id}` && url.searchParams.get('product') === world.productId && url.hash === '#escalations');
    await expect(page.getByTestId('agent-name')).toHaveText(world.agent.displayName);
  });

  test('an agent already signed in is never sent off the panel by the login page: an unsafe destination lands on the inbox (T19)', async ({ page }) => {
    await signIn(page, agent);
    for (const returnTo of ['//evil.example', '/\\evil.example', 'https://evil.example', '%2F%2Fevil.example', 'javascript:alert(1)', '/api/me', '/login']) {
      await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
      await expect(page, returnTo).toHaveURL('/inbox');
    }
  });

  test('a provider that cannot identify the agent leaves them on the login page with the reason', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) }).click();
    await page.getByLabel('Subject').fill('someone-unknown');
    await page.getByLabel('Email').fill('unknown@example.test');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/login\?error=AUTHENTICATION_FAILED/);
    await expect(page.getByTestId('login-error')).toHaveText(message('errors.AUTHENTICATION_FAILED'));
    await expect(page.getByRole('alert'), 'the notice has its title').toContainText(message('auth.login.failedTitle'));
  });

  // The login page shows the reason the BFF put in the address, but only in words it has: a code that is not one of its own reads as the generic error and is never reflected.
  test.describe('the reason on the login page', () => {
    test('says how long to wait when the brake of the API answered', async ({ page }) => {
      await page.goto('/login?error=RATE_LIMITED&retry=7');
      await expect(page.getByTestId('login-error')).toHaveText(`${message('errors.RATE_LIMITED')} ${message('errors.retryAfter', { seconds: '7' })}`);
    });

    test('says the sign-in expired when the state could not be verified', async ({ page }) => {
      await page.goto('/login?error=LOGIN_STATE_INVALID');
      await expect(page.getByTestId('login-error')).toHaveText(message('errors.LOGIN_STATE_INVALID'));
    });

    test('reads a code it does not know as the generic error, without repeating it', async ({ page }) => {
      await page.goto('/login?error=%3Cimg%20src%3Dx%3E_NOT_A_CODE');
      await expect(page.getByTestId('login-error')).toHaveText(message('errors.UNKNOWN'));
      await expect(page.getByText('NOT_A_CODE')).toHaveCount(0);
    });

    test('does not take any message of the catalog for a reason: only the reasons of a login', async ({ page }) => {
      await page.goto('/login?error=retryAfter');
      await expect(page.getByTestId('login-error')).toHaveText(message('errors.UNKNOWN'));
    });

    test('ignores a wait that is not a whole number', async ({ page }) => {
      await page.goto('/login?error=RATE_LIMITED&retry=soon');
      await expect(page.getByTestId('login-error')).toHaveText(message('errors.RATE_LIMITED'));
    });
  });
});

// Proposal 2: the list of providers comes from the BFF's /api/auth/providers. Its answer is replaced in the browser to reach the states a working stack never shows.
test.describe('the states of the sign-in', () => {
  test('says the list of providers failed, and «Reintentar» brings it without reloading the page', async ({ page }) => {
    await page.route('**/api/auth/providers', (route) => route.fulfill({ status: 503, json: { statusCode: 503 } }));
    await page.goto('/login');
    const notice = page.locator('[data-part="providers-failed"]');
    await expect(notice).toContainText(message('auth.login.providersFailedTitle'));
    await expect(notice).toContainText(message('auth.login.providersFailed'));
    await expect(page.locator('[data-part="tasu"]'), 'Tasu fixes').toHaveAttribute('src', '/brand/tasu-fixing.webp');
    await expect(page.locator('[data-part="speech"]'), 'no greeting with an error').toHaveCount(0);
    await page.evaluate(() => Object.assign(window, { samePage: true }));
    await page.unroute('**/api/auth/providers');
    await page.getByRole('button', { name: message('common.retry') }).click();
    const provider = page.getByRole('link', { name: message('auth.login.continueWith', { provider: 'Development' }) });
    await expect(provider).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect(await page.evaluate(() => (window as { samePage?: boolean }).samePage), 'no reload').toBe(true);
  });

  test('says there is no way to sign in yet and whom to ask, with Tasu at work', async ({ page }) => {
    await page.route('**/api/auth/providers', (route) => route.fulfill({ json: [] }));
    await page.goto('/login');
    const notice = page.locator('[data-part="no-providers"]');
    await expect(notice).toContainText(message('auth.login.noProvidersTitle'));
    await expect(notice).toContainText(message('auth.login.noProviders'));
    await expect(page.locator('[data-part="tasu"]')).toHaveAttribute('src', '/brand/tasu-at-work.webp');
  });

  test('gives two providers the same secondary weight', async ({ page }) => {
    await page.route('**/api/auth/providers', (route) => route.fulfill({ json: [{ name: 'dev', label: 'Development' }, { name: 'okta', label: 'Okta' }] }));
    await page.goto('/login');
    for (const label of ['Development', 'Okta']) await expect(page.getByRole('link', { name: message('auth.login.continueWith', { provider: label }) })).toHaveClass(/btn--secondary/);
  });
});
