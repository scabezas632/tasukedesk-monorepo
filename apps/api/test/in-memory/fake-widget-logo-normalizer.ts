import type { WidgetLogoImage, WidgetLogoNormalizer, WidgetLogoRefusal } from '../../src/products/application/ports/widget-logos.js';
import { Err, Ok } from '../../src/shared/kernel/result.js';
import type { Result } from '../../src/shared/kernel/result.js';

/** Re-encodes nothing: answers the bytes as WebP, or `refusal` when a test sets one. Counts its calls, so a test can say an upload was never decoded. */
export class FakeWidgetLogoNormalizer implements WidgetLogoNormalizer {
  refusal: WidgetLogoRefusal | undefined;
  calls = 0;

  normalize(bytes: Uint8Array): Promise<Result<WidgetLogoImage, WidgetLogoRefusal>> {
    this.calls += 1;
    return Promise.resolve(this.refusal === undefined ? Ok({ bytes: new Uint8Array(bytes), contentType: 'image/webp' }) : Err(this.refusal));
  }
}
