import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AttachmentExpiredError, AttachmentNotAvailableError, AttachmentNotFoundError } from '../../../../shared/kernel/attachment-file.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { ProductSignatureImages } from '../product-signature-images.js';

const query = { tenantId: TEST_TENANT_ID, productId: '00000000-0000-7000-8000-0000000000aa', attachmentId: '0199aaaa-0000-7000-8000-00000000f101' };

describe('ProductSignatureImages (ADR-0087 §7: the signature images of a reply e-mail)', () => {
  it('gives the bytes, the name and the type of an image the products context serves, asking with the reply\'s organization and product', async () => {
    const asked: unknown[] = [];
    const image = { filename: 'logo.png', contentType: 'image/png', content: new Uint8Array([1, 2]) };
    const images = new ProductSignatureImages({ execute: (each) => (asked.push(each), Promise.resolve(Ok(image))) });
    expect((await images.read(query)).unwrap()).toEqual(image);
    expect(asked).toEqual([query]);
  });

  it.each([
    ['a file that is not the product\'s', new AttachmentNotFoundError()],
    ['a file the scanner holds back', new AttachmentNotAvailableError()],
    ['a file its retention purged (the label of the image is written)', new AttachmentExpiredError()],
  ])('has nothing for %s', async (_, error) => {
    const images = new ProductSignatureImages({ execute: () => Promise.resolve(Err(error)) });
    expect((await images.read(query)).isNone()).toBe(true);
  });
});
