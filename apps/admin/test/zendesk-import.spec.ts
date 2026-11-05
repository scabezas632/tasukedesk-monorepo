import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { message } from './support/messages';
import { agent } from './support/ports';
import { openFromRail } from './support/rail';
import { signIn } from './support/seed';

/**
 * ADR-0079 through the panel, on the real API: the organization administrator finds «Importar desde Zendesk» in the rail and the wizard opens on the connection, the
 * token in a password field. The stack cannot stand in for Zendesk (the API only talks to https://<subdomain>.zendesk.com), so what the steps after the connection do is
 * covered by the component and page specs of the panel and by the API's own end-to-end tests; how they look in a browser is checked here with the panel's routes stubbed.
 */
test.describe('the «Importar desde Zendesk» page', () => {
  test('opens on the connection step for an organization that never connected Zendesk', async ({ page }) => {
    await signIn(page, agent);
    await openFromRail(page, 'platform', 'zendeskImport', { single: true });

    await expect(page.getByRole('heading', { level: 1, name: message('zendeskImport.title') })).toBeVisible();
    await expect(page.locator('[data-part="step-connect"]')).toHaveAttribute('aria-current', 'step');
    await expect(page.locator('[data-part="step-map"]')).toBeDisabled();
    await expect(page.locator('[data-part="step-connect"] [data-part="step-status"]')).toHaveText(message('zendeskImport.stepStatus.notConnected'));
    await expect(page.locator('[data-part="step-map"] [data-part="step-status"]')).toHaveText(message('zendeskImport.stepStatus.needsConnection'));
    const card = page.locator('[data-part="zendesk-connect"]');
    await expect(card.locator('[data-part="state-tag"]')).toHaveAttribute('data-state', 'off');
    await expect(card.getByLabel(message('zendeskImport.connect.form.token'))).toHaveAttribute('type', 'password');
    await expect(page.locator('[data-part="zendesk-history"]')).toHaveCount(0);
  });
});

const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const CONNECTION = { subdomain: 'andes', email: 'admin@example.test', requestsPerMinute: 200, connectedAt: '2026-10-23T10:00:00.000Z', lastTest: { at: '2026-10-23T10:00:00.000Z', outcome: 'OK' } };
const SAVED = { complete: true, finishedAt: null, mapping: { brands: { b1: { productId: PRODUCT, mailboxAddress: 'soporte@example.test' } } }, updatedAt: '2026-10-23T11:00:00.000Z' };
const RUN = {
  id: '7a1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a21',
  state: 'RUNNING',
  phase: 'COLLECTING',
  dryRun: false,
  includeClosed: false,
  cancelRequested: false,
  failureReason: null,
  queuedAt: '2026-10-23T12:00:00.000Z',
  startedAt: '2026-10-23T12:00:01.000Z',
  finishedAt: null,
  lastProgressAt: '2026-10-23T12:00:05.000Z',
  start: { kind: 'START_TIME', startTime: '1970-01-01T00:00:00Z' },
  createdSince: null,
  startedBy: { kind: 'AGENT', agentId: '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b' },
  counters: { collected: 40, imported: 12, updated: 0, failed: 0, attachmentsSkipped: 0, sideConversations: 0, wouldImport: 0, wouldUpdate: 0, leftOut: {}, rejected: {}, skipped: {} },
};

/** Stands in for Zendesk at the panel's own routes, since the stack cannot: every answer has the shape the BFF gives, with made-up ids and names. */
async function stubImport(page: Page, state: { connection?: unknown; setup?: unknown; run?: unknown } = {}): Promise<void> {
  const connection = state.connection === undefined ? CONNECTION : state.connection;
  const setup = state.setup ?? null;
  const run = state.run ?? null;
  const answers = (path: string): unknown => {
    if (path === '/api/imports/zendesk/connection') return { connection };
    if (path === '/api/imports/zendesk/setup') return { setup };
    if (path === '/api/imports/zendesk/runs/current') return { run };
    if (path === '/api/imports/zendesk/runs') return { items: run === null ? [] : [run], nextCursor: null };
    if (path.endsWith('/items')) return { items: [], nextCursor: null };
    if (path === '/api/imports/zendesk/catalog') {
      return {
        brands: [
          { id: 'b1', name: 'Constructora Andes', active: true },
          { id: 'b2', name: 'Andes Obras', active: true },
          { id: 'b3', name: 'Andes Rentas', active: true },
        ],
        groups: [{ id: 'g1', name: 'Nivel 2', active: true }],
        customStatuses: [{ id: 's1', name: 'Esperando proveedor', category: 'hold', active: true }],
      };
    }
    if (path === '/api/imports/zendesk/targets') {
      return { products: [{ id: PRODUCT, name: 'Andes Desk', prefix: 'AND', mailboxes: [{ address: 'soporte@example.test' }], teams: [], statuses: [] }] };
    }
    throw new Error(`no stub for ${path}`);
  };
  await page.route('**/api/imports/zendesk/**', (route) => route.fulfill({ json: answers(new URL(route.request().url()).pathname) }));
}

test.describe('the steps of the import and its mapping, with the routes of the panel stubbed', () => {
  const statusOf = (page: Page, step: string) => page.locator(`[data-part="step-${step}"] [data-part="step-status"]`);

  test('says where each step stands while mapping, in a table, and keeps the finish within reach', async ({ page }) => {
    await stubImport(page);
    await signIn(page, agent);
    await page.goto('/platform/import/zendesk');

    await expect(page.locator('[data-part="step-map"]')).toHaveAttribute('aria-current', 'step');
    await expect(statusOf(page, 'connect')).toHaveText(message('zendeskImport.stepStatus.done'));
    await expect(statusOf(page, 'map')).toHaveText(message('zendeskImport.stepStatus.unmappedBrands', { count: 3 }, 3));
    await expect(statusOf(page, 'preview')).toHaveText(message('zendeskImport.stepStatus.needsMapping'));
    await expect(statusOf(page, 'cutover')).toHaveText(message('zendeskImport.stepStatus.needsImport'));
    await expect(page.locator('[data-part="step-preview"]')).toBeDisabled();

    const table = page.getByRole('table', { name: message('zendeskImport.map.brands.title') });
    await expect(table.getByRole('columnheader')).toHaveText([message('zendeskImport.map.brands.columns.brand'), message('zendeskImport.map.brands.columns.product'), message('zendeskImport.map.brands.columns.mailbox')]);
    await expect(table.getByRole('row')).toHaveCount(4);
    await expect(table.getByText(message('zendeskImport.map.brands.chooseProductFirst'))).toHaveCount(3);

    await table.getByLabel(message('zendeskImport.map.brands.product', { brand: 'Andes Obras' })).selectOption(PRODUCT);
    await expect(statusOf(page, 'map')).toHaveText(message('zendeskImport.stepStatus.unmappedBrands', { count: 2 }, 2));

    await page.locator('[data-part="step-finish"]').click();
    await expect(page.locator('[data-part="step-finish"]')).toHaveAttribute('aria-current', 'step');
  });

  test('says a run is under way on its step, and why the finish waits', async ({ page }) => {
    await stubImport(page, { setup: SAVED, run: RUN });
    await signIn(page, agent);
    await page.goto('/platform/import/zendesk');

    await expect(page.locator('[data-part="step-import"]')).toHaveAttribute('aria-current', 'step');
    await expect(statusOf(page, 'import')).toHaveText(message('zendeskImport.stepStatus.running'));
    await expect(statusOf(page, 'finish')).toHaveText(message('zendeskImport.stepStatus.runActive'));
    await expect(page.locator('[data-part="step-finish"]')).toBeDisabled();
  });

  test('sums the steps up on a phone, moves through a select and turns the table into blocks', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await stubImport(page);
    await signIn(page, agent);
    await page.goto('/platform/import/zendesk');

    const now = page.locator('[data-part="steps-now"]');
    await expect(now).toContainText(message('zendeskImport.stepsNow', { number: 2, total: 6, done: 1 }, 1));
    await expect(now).toContainText(message('zendeskImport.stepStatus.unmappedBrands', { count: 3 }, 3));
    await expect(page.locator('[data-part="step-map"]')).toBeHidden();
    await expect(page.locator('[data-part="brand-b1"]')).toHaveCSS('display', 'block');
    await expect(page.getByText(message('zendeskImport.map.brands.chooseProductFirst')).first()).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    await page.locator('[data-part="steps-select"] select').selectOption('finish');
    await expect(now).toContainText(message('zendeskImport.steps.finish'));
    await expect(page.locator('[data-part="zendesk-finish"]')).toBeVisible();
  });

  test('says when a run failed or was cancelled, a preview is outdated or the connection stopped working', async ({ page }) => {
    const open = async (state: { connection?: unknown; setup?: unknown; run?: unknown }): Promise<void> => {
      await page.unrouteAll();
      await stubImport(page, state);
      await page.goto('/platform/import/zendesk');
    };
    const OVER = { queuedAt: '2026-10-23T12:00:00.000Z', finishedAt: '2026-10-23T13:00:00.000Z' };
    await signIn(page, agent);

    await open({ setup: SAVED, run: { ...RUN, ...OVER, state: 'FAILED', dryRun: true, failureReason: 'ABANDONED' } });
    await expect(statusOf(page, 'preview')).toHaveText(message('zendeskImport.stepStatus.failed'));
    await expect(page.locator('[data-part="step-preview"] [data-part="step-mark"]')).toHaveAttribute('data-kind', 'attention');

    await open({ setup: SAVED, run: { ...RUN, ...OVER, state: 'CANCELLED' } });
    await expect(statusOf(page, 'import')).toHaveText(message('zendeskImport.stepStatus.cancelled'));

    await open({ setup: { ...SAVED, updatedAt: '2026-10-23T12:30:00.000Z' }, run: { ...RUN, ...OVER, state: 'COMPLETED', dryRun: true } });
    await expect(statusOf(page, 'preview')).toHaveText(message('zendeskImport.stepStatus.mappingChanged'));

    await open({ setup: SAVED, connection: { ...CONNECTION, lastTest: { ...CONNECTION.lastTest, outcome: 'UNAUTHORIZED' } } });
    await expect(statusOf(page, 'connect')).toHaveText(message('zendeskImport.stepStatus.connectionFailed'));
  });
});
