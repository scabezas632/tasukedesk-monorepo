import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeWidgetLogoNormalizer } from '../../../../test/in-memory/fake-widget-logo-normalizer.js';
import { InMemoryWidgetLogoStore } from '../../../../test/in-memory/in-memory-widget-logo-store.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { Result } from '../../../shared/kernel/result.js';
import { changeWidgetLogo } from '../widget-logo-change.js';
import type { SavedWidgetLogo } from '../widget-logo-change.js';

const PNG = new Uint8Array([137, 80, 78, 71]);

describe('changeWidgetLogo (ADR-0107 §21): no orphaned bytes', () => {
  let store: InMemoryWidgetLogoStore;
  let logger: FakeAppLogger;
  let deps: { normalizer: FakeWidgetLogoNormalizer; store: InMemoryWidgetLogoStore; logger: FakeAppLogger };

  beforeEach(() => {
    store = new InMemoryWidgetLogoStore();
    logger = new FakeAppLogger();
    deps = { normalizer: new FakeWidgetLogoNormalizer(), store, logger };
  });

  const throwingSave = (error: Error) => (): Promise<Result<SavedWidgetLogo<string>, never>> => Promise.reject(error);

  it('deletes the new bytes and rethrows when the save throws', async () => {
    const failure = new Error('write conflict after retries');
    await expect(changeWidgetLogo(deps, { tenantId: TEST_TENANT_ID, theme: 'light', bytes: PNG }, throwingSave(failure))).rejects.toBe(failure);
    expect(store.keys()).toEqual([]);
  });

  it('rethrows the save\'s own error when deleting the new bytes fails too, logging a constant line', async () => {
    const failure = new Error('write conflict after retries');
    const save = (): Promise<Result<SavedWidgetLogo<string>, never>> => {
      store.failDeletes = true;
      return throwingSave(failure)();
    };
    await expect(changeWidgetLogo(deps, { tenantId: TEST_TENANT_ID, theme: 'light', bytes: PNG }, save)).rejects.toBe(failure);
    expect(logger.warnings.map((line) => line.event)).toEqual(['widget_logo_delete_failed']);
  });
});
