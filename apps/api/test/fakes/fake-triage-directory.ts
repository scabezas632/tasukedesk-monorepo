import type { TriageDirectory, TriageProduct } from '../../src/ticketing/application/ports/triage.directory.js';

/** The products of the organization that take tickets, as the test sets them (the products context implements the real one). */
export class FakeTriageDirectory implements TriageDirectory {
  products: TriageProduct[] = [];

  productsForTriage(): Promise<readonly TriageProduct[]> {
    return Promise.resolve(this.products.map((p) => ({ ...p })));
  }
}
