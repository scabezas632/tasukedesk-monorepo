/**
 * The headers a widget names its owner with, next to `ContactAuthGuard`, which reads them, like `API_KEY_HEADER` is next to `ApiKeyGuard`. A request carries one of the two,
 * never both; the guards that choose between mechanisms by which header is present import them instead of spelling them. Each must equal the constant of the same name in
 * `@tasuke/sdk` (`test/sdk-headers.spec.ts`). Node lower-cases the names of the headers it receives, so a lookup in `request.headers` uses `.toLowerCase()` of them.
 */

/** The `product-key` of a product's widget: the product a customer's token is verified for (ADR-0023). */
export const PRODUCT_KEY_HEADER = 'product-key';

/** ADR-0116 §2: the `group-key` of a product group's widget (the same name as its attribute), in place of `product-key`: the group a customer's token is verified for. */
export const GROUP_KEY_HEADER = 'group-key';
