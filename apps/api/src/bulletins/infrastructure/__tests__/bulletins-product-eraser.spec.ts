import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { BulletinsProductEraser } from '../bulletins-product-eraser.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const target = { tenantId: TEST_TENANT_ID, productId: PRODUCT };

describe('the components of Shirase when a product is deleted (ADR-0173 §3)', () => {
  it('takes the widget of the product out of every visibility, and counts nothing', async () => {
    const execute = vi.fn().mockResolvedValue(Ok(undefined));
    const eraser = new BulletinsProductEraser({ execute });
    expect(await eraser.count()).toEqual({});
    expect(await eraser.erase(target)).toBeUndefined();
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, widget: { kind: 'PRODUCT', id: PRODUCT }, reason: 'product-deletion' });
  });

  it('fails the deletion when the catalog cannot be saved', async () => {
    const eraser = new BulletinsProductEraser({ execute: () => Promise.resolve(Err(new ConcurrencyError('ServiceCatalog', 'x'))) });
    await expect(eraser.erase(target)).rejects.toBeInstanceOf(ConcurrencyError);
  });
});
