---
name: playwright
description: Playwright E2E conventions for Tasuke Desk — the embeddable Lit widget in Shadow DOM (piercing shadow roots, ::part and CSS variables, custom events such as tasuke:ticket-created) and critical flows of the Nuxt admin BFF (workflow editor, escalation, reply with undo), with deterministic time, auth fixtures, selectors, page objects and CI settings. Use this skill whenever you write, debug or review a Playwright test in packages/widget/test or apps/admin/test, configure playwright.config.ts, or decide whether a flow needs a browser test.
---

# Playwright in Tasuke Desk

Version: **@playwright/test 1.63.x** (Node 20+; run browsers with `pnpm exec playwright install`).
Follows `tdd-workflow`: tests are named as behavior in English, time is controlled, and the
browser level is the smallest layer of the pyramid. Widget details and code are in
[references/widget-shadow-dom.md](references/widget-shadow-dom.md).

## When a browser test is justified

| Needs Playwright | Does not |
|---|---|
| Widget: create ticket, list my tickets, view thread, reply, attach file, event emission, styling hooks | Business rules (domain/use case tests) |
| Admin: login via BFF, workflow editor, escalate from panel, reply with Undo / Send now toast | API contracts and authorization (supertest e2e, guard tests) |
| Cross-browser behavior of Shadow DOM, focus, keyboard | Pure component logic (component tests) |

Golden-rule checks worth a browser test: the widget thread **never renders INTERNAL or
non-SENT messages** (rules 2 and 4), and no screen/notification shows another person's
email or phone (rule 7).

## Layout

```
packages/widget/
  playwright.config.ts
  test/
    harness/index.html        # host page that embeds the custom elements
    fixtures.ts               # test.extend: api stub or real API, token factory
    new-ticket.spec.ts
    ticket-thread.spec.ts
apps/admin/
  playwright.config.ts
  test/
    auth.setup.ts             # logs in once through a test identity provider, saves storageState
    fixtures.ts  helpers/
    workflow-editor.spec.ts
    reply-with-undo.spec.ts
```

One spec per feature, one `describe` per user flow, page objects only when two specs share
the same screen. Tags: `@smoke` (runs on every PR), `@critical` (release gate). No test IDs
or per-test markdown docs: the test title is the documentation.

## Configuration essentials

```ts
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './test',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: process.env.BASE_URL ?? 'http://localhost:3000',
    locale: 'es-ES', // Spanish is the first language; tests resolve copy from the catalog
    timezoneId: 'UTC',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    testIdAttribute: 'data-testid',
  },
  projects: [
    { name: 'setup', testMatch: /.*\.setup\.ts/ },
    { name: 'chromium', use: { ...devices['Desktop Chrome'], storageState: 'test/.auth/agent.json' }, dependencies: ['setup'] },
    // widget runs on chromium + firefox + webkit: Shadow DOM and focus differ per engine
  ],
  webServer: { command: 'pnpm --filter admin dev', url: 'http://localhost:3000', reuseExistingServer: !process.env.CI },
});
```

- Start servers with `webServer`; never hand-run before tests in CI.
- Admin tests run against the real Nuxt BFF and either a real API with a throwaway Mongo or
  a stubbed API at the **BFF-to-API boundary**. Browser-side `page.route` stubbing is for
  widget tests only (the admin browser never talks to the API).
- Login uses a **test identity provider** enabled only in the test environment. Never use
  real Google, Slack or Linear credentials in tests; save the session with `storageState`.
- Use `.auth/` folders in `.gitignore`.

## Selectors

Priority, always the most user-facing one that works:

1. `getByRole(role, { name })` for interactive elements.
2. `getByLabel`, `getByPlaceholder` for form controls.
3. `getByText` for static copy, scoped to a container.
4. `getByTestId` (`data-testid`) when there is no accessible handle (canvas, workflow nodes).
5. CSS only for `[part="..."]` and custom elements in Shadow DOM; XPath never.

Copy comes from the i18n catalog, not typed literals, so a wording change does not break tests:

```ts
import { es } from './support/messages'; // re-exports the production Spanish catalog
await page.getByRole('button', { name: es.reply.send }).click();
```

Do not assert on translated text from the other locale unless the test is about locale
switching.

## Writing reliable tests

- **Web-first assertions only**: `await expect(locator).toBeVisible()`, `toHaveText`,
  `toHaveURL`, `expect.poll(...)`. No `waitForTimeout`, no `networkidle`, no manual `isVisible()`
  branching.
- **Control time with `page.clock`** for undo windows and countdowns (the delayed-send window
  defaults to 30 s): install the fake clock before navigation, then advance it.

  ```ts
  await page.clock.install();
  await page.goto('/tickets/IBU-1042');
  await replyPage.send('Hola');
  await expect(page.getByRole('status')).toContainText(es.reply.sendingIn);
  await page.clock.fastForward(30_000);
  await expect(page.getByRole('status')).toContainText(es.reply.sent);
  ```
- **Isolation**: each test creates its own data through the API/SDK or a seeding helper
  (unique product key, unique external ids). No test depends on another test's data or order.
  Use `test.step` for readable multi-phase flows.
- **Test the undo race through the UI only once** (Undo vs Send now); the exactly-one-wins
  guarantee is tested at the Mongo adapter level (see `tdd-workflow`).
- **Fixtures over beforeEach spaghetti**: `test.extend` for `api`, `agentPage`, `widgetHost`.
- **Network assertions**: `page.waitForResponse` for the one call that matters; never assert
  on tokens or customer PII in recorded HAR/trace attachments. Traces contain request bodies:
  use fake contacts only (`*@example.test`), and do not upload CI artifacts from runs against
  shared environments.
- **Accessibility**: `page.accessibility` was removed in Playwright 1.57. Use
  `toMatchAriaSnapshot` for structure and an axe integration for rule checks.
- **Flaky tests are bugs**: no `test.retry` hiding, no `test.skip` without a linked issue.

## Page objects (only when shared)

```ts
export class ReplyComposer {
  constructor(private readonly page: Page) {}
  private readonly editor = () => this.page.getByRole('textbox', { name: es.reply.editorLabel });
  async send(text: string) {
    await this.editor().fill(text);
    await this.page.getByRole('button', { name: es.reply.send }).click();
  }
}
```

Keep locators as lazy methods/getters, actions as verbs, assertions in the spec. Do not
create a `BasePage` with generic helpers until three pages need the same one.

## Commands

```bash
pnpm --filter @tasuke/widget exec playwright test
pnpm --filter admin exec playwright test --project=chromium --grep @smoke
pnpm exec playwright test --ui          # explore and debug
pnpm exec playwright show-trace test-results/<name>/trace.zip
pnpm exec playwright codegen http://localhost:3000   # to discover locators, then rewrite
```

If Playwright MCP tools are available, use them to explore the real page (snapshot,
interact) before writing selectors; never invent selectors from imagined markup.

## Checklist

1. The flow cannot be covered at a lower level of the pyramid.
2. Selectors are role/label/text/part based; copy comes from the catalog.
3. Time is fake, data is created per test, no sleeps.
4. Widget: runs in all three engines, asserts events and PUBLIC+SENT-only rendering.
5. No real third-party credentials, no real customer data, no PII in traces.

## Doc sources

playwright.dev: locators and Shadow DOM, other locators (CSS/XPath), clock, aria snapshots,
test projects and setup dependencies, release notes 1.55-1.63.
