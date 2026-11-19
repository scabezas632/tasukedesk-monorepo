/** Whose widget a ticket came through: a product's, or a product group's (ADR-0116 §2). A product backend with an API key is its product's. */
export type WidgetOriginOwner = { readonly productId: string } | { readonly groupId: string };

/**
 * ADR-0118 §8 over ADR-0044: the browser origins a product's or a group's widget allows, in the form the products context keeps them (`normalizeOrigin`). The
 * ticketing context asks it to keep the source page of a new ticket only when it comes from one of them; the products context implements it, and this one never
 * imports its domain. An empty list (none configured, no customer identity, an unknown product or group) allows no origin, as the CORS of the customer routes.
 */
export interface WidgetOriginDirectory {
  allowedOriginsOf(owner: WidgetOriginOwner): Promise<readonly string[]>;
}
