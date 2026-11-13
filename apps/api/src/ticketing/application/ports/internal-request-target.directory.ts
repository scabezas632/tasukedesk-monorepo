/**
 * What the ticketing context asks of the products context to open an internal request (ADR-0110 §2): whether a product of the organization receives them. True
 * only for an ACTIVE product whose PRODUCT_ADMIN turned on «Recibe solicitudes internas»; false for any other, one that does not exist and a value that is not an
 * id. The products context implements it; this one never imports its domain.
 */
export interface InternalRequestTargetDirectory {
  receivesInternalRequests(productId: string): Promise<boolean>;
}
