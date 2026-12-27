import type { BulletinProducts } from '../../bulletins/application/ports/bulletin-products.js';
import type { BulletinWidget, WidgetDirectory } from '../../bulletins/application/ports/widget.directory.js';
import type { ProductReader, ProductRow } from '../application/ports/product.reader.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';

const PAGE = 100;

/** Implements the bulletins port (ADR-0173 §5): the names of the products of the tickets linked to a bulletin. */
export class ProductsBulletinsProductNames implements BulletinProducts {
  constructor(private readonly products: Pick<ProductReader, 'page'>) {}

  async namesOf(productIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
    if (productIds.length === 0) return new Map();
    return new Map((await this.products.page({ productIds, limit: productIds.length })).map(({ id, name }) => [id, name]));
  }
}

/** Implements the bulletins port (ADR-0173 §3): the widgets of the organization are those of the products and product groups whose customers have an identity configured. */
export class ProductsBulletinsWidgetDirectory implements WidgetDirectory {
  constructor(
    private readonly products: ProductReader,
    private readonly groups: Pick<ProductGroupRepository, 'findAll'>,
  ) {}

  async widgets(): Promise<readonly BulletinWidget[]> {
    // One after the other: a write asks inside its transaction, which these reads join.
    const products = await this.allProducts();
    const groups = await this.groups.findAll();
    const names = new Map(products.map((product) => [product.id, product.name]));
    const widgets: BulletinWidget[] = [
      ...products.filter((p) => p.active && p.customerIdentity !== null).map((p) => ({ kind: 'PRODUCT' as const, id: p.id, name: p.name, products: [p.name] })),
      ...groups
        .filter((group) => group.customerIdentity !== null)
        .map((group) => ({ kind: 'PRODUCT_GROUP' as const, id: group.id, name: group.name, products: group.members.flatMap((id) => names.get(id) ?? []) })),
    ];
    return widgets.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /** Every product of the organization, a page at a time until one comes back empty. */
  private async allProducts(): Promise<ProductRow[]> {
    const rows: ProductRow[] = [];
    for (let page = await this.products.page({ limit: PAGE }); page.length > 0; page = await this.products.page({ limit: PAGE, after: page[page.length - 1]?.id ?? '' })) rows.push(...page);
    return rows;
  }
}
