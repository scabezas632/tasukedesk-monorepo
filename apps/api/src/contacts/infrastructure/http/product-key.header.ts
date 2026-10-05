/**
 * Header that carries the `product-key` of the widget: the product a customer's token is verified for (ADR-0023). Next to
 * `ContactAuthGuard`, which reads it, like `API_KEY_HEADER` is next to `ApiKeyGuard`; the guards that choose between
 * mechanisms by which header is present import it instead of spelling it. It must equal `PRODUCT_KEY_HEADER` of `@tasuke/sdk`.
 * Node lower-cases the names of the headers it receives, so a lookup in `request.headers` uses `.toLowerCase()` of it.
 */
export const PRODUCT_KEY_HEADER = 'product-key';
