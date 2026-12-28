import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID } from '../../../../test/support/tenant.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import { ProductsPublicWidgetAppearanceDirectory } from '../public-widget-appearance.directory.js';

const never = (): never => {
  throw new Error('asked');
};

describe('the organization that a public logo is of (ADR-0173 §8)', () => {
  const asked: string[] = [];
  /** The directory of the organizations, which knows only one that is active. */
  const stampFromPublicLink = (tenantId: TenantId) => {
    asked.push(tenantId);
    return Promise.resolve(tenantId === OTHER_TENANT_ID ? Some(tenantId) : None);
  };
  const directory = new ProductsPublicWidgetAppearanceDirectory({ findById: never } as never, { findById: never } as never, { stampFromProduct: never, stampFromGroup: never, stampFromPublicLink });

  it('is entered by its id, however it is written, and answered only when it is active', async () => {
    expect((await directory.organizationOf(OTHER_TENANT_ID.toUpperCase())).unwrap()).toBe(OTHER_TENANT_ID);
    expect((await directory.organizationOf('019a0000-0000-7000-8000-0000000000aa')).isNone()).toBe(true);
    expect(asked).toEqual([OTHER_TENANT_ID, '019a0000-0000-7000-8000-0000000000aa']);
  });

  it('is nobody\'s for what is no id, which never reaches the directory', async () => {
    asked.length = 0;
    for (const id of ['', 'acme', '../ibuilder']) expect((await directory.organizationOf(id)).isNone(), id).toBe(true);
    expect(asked).toEqual([]);
  });
});
