/**
 * Header that carries the `product-key` of the widget: the product a customer's token is verified for (ADR-0023). Next to
 * `ContactAuthGuard`, which reads it, like `API_KEY_HEADER` is next to `ApiKeyGuard`; the guards that choose between
 * mechanisms by which header is present import it instead of spelling it. It must equal `PRODUCT_KEY_HEADER` of `@tasuke/sdk`.
 * Node lower-cases the names of the headers it receives, so a lookup in `request.headers` uses `.toLowerCase()` of it.
 */
export const PRODUCT_KEY_HEADER = 'product-key';

/**
 * ADR-0116 §2: header that carries the `group-key` of a product group's widget (the same name as its attribute), in place of `product-key`: the group a customer's token
 * is verified for. A request carries one of the two, never both. It must equal `GROUP_KEY_HEADER` of `@tasuke/sdk`.
 */
export const GROUP_KEY_HEADER = 'group-key';
