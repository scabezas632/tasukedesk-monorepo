import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GROUP_KEY_HEADER, PRODUCT_KEY_HEADER } from '../src/contacts/infrastructure/http/widget-key.headers.js';

/**
 * The SDK cannot import the API, so the names of the headers it sends are written on both sides. The widget's `product-key` is the one a
 * customer's token cannot be verified without (ADR-0023): if the two drift, every customer call of the SDK is refused with a 401 and no
 * test of either side alone notices. (The same gate for `X-API-Key` is in `api-key.e2e-spec.ts`.)
 */
describe('the headers the SDK sends are the ones the API reads', () => {
  const sdk = readFileSync(new URL('../../../packages/sdk/src/http/client-context.ts', import.meta.url), 'utf8');

  it('uses the very name of the product key header', () => {
    expect(/PRODUCT_KEY_HEADER = '([^']+)'/.exec(sdk)?.[1]).toBe(PRODUCT_KEY_HEADER);
  });

  // ADR-0116 §2: the widget of a group names it with `group-key`, a header of the same name as the attribute.
  it('uses the very name of the group key header', () => {
    expect(GROUP_KEY_HEADER).toBe('group-key');
    expect(/GROUP_KEY_HEADER = '([^']+)'/.exec(sdk)?.[1]).toBe(GROUP_KEY_HEADER);
  });
});
