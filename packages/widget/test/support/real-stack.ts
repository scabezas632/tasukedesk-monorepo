/** What the real stack arranged in the API for the tests (test/support/stack.ts), handed to them by the worker fixture `realStack`. */
export interface RealStack {
  readonly apiUrl: string;
  /** The product the widget talks to: it verifies the host's tokens and allows the host's origin. */
  readonly productId: string;
  readonly prefix: string;
  /** A product that verifies the host's tokens too but allows only another origin (ADR-0044): its widget cannot be used from the host page. */
  readonly closedProductId: string;
  /** An access token of an agent of the product's help desk, to do in the API what the help desk would. */
  readonly agentToken: string;
  /** Two topics of the product (ADR-0042): a root and its child. */
  readonly topics: { readonly app: string; readonly login: string };
}
