/** What the global setup arranged in the real API for the tests (test/support/stack.ts), handed over through the environment of the run. */
export interface RealStack {
  readonly apiUrl: string;
  /** The product the widget talks to: it verifies the host's tokens and allows the host's origin. */
  readonly productId: string;
  readonly prefix: string;
  /** A product that allows no origin (ADR-0044): its widget cannot be used from the host page. */
  readonly closedProductId: string;
  /** An access token of an agent of the product's help desk, to do in the API what the help desk would. */
  readonly agentToken: string;
  /** Two topics of the product (ADR-0042): a root and its child. */
  readonly topics: { readonly app: string; readonly login: string };
}

export const REAL_STACK_ENV = 'WIDGET_REAL_STACK';

export function realStack(): RealStack {
  const raw = process.env[REAL_STACK_ENV];
  if (raw === undefined) throw new Error('The real API stack is not running: the global setup of playwright.config.ts starts it');
  return JSON.parse(raw) as RealStack;
}
