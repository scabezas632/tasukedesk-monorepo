import type { ProductChoice } from './platform-admin';
import { problemCode } from './problem';

/** The address of the product groups of the organization (ADR-0116 §1), and of one of them. */
export const PRODUCT_GROUPS_ADDRESS = '/platform/product-groups';
export const productGroupAddress = (groupId: string): string => `${PRODUCT_GROUPS_ADDRESS}/${encodeURIComponent(groupId)}`;

export type CreatedProductGroup = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly code: string };

/** Creates a product group with its name; the API decides who may and whether the name is valid (422 `INVALID_PRODUCT_GROUP_DATA`). */
export async function createProductGroup(api: (url: string, options: { method: string; body: unknown }) => Promise<unknown>, name: string): Promise<CreatedProductGroup> {
  try {
    const created = (await api('/api/product-groups', { method: 'POST', body: { name } })) as { id?: unknown } | undefined;
    return typeof created?.id === 'string' ? { ok: true, id: created.id } : { ok: false, code: 'UNKNOWN' };
  } catch (error) {
    return { ok: false, code: problemCode(error) };
  }
}

const byName = (a: ProductChoice, b: ProductChoice): number => a.name.localeCompare(b.name);

export interface GroupMember {
  readonly id: string;
  /** The product, when the list of the organization knows it; a member the list does not name is still shown, so it can be removed. */
  readonly product: ProductChoice | undefined;
}

/** The products of a group by name, the ones the list of the organization does not name last. */
export function membersOf(memberIds: readonly string[], products: readonly ProductChoice[]): GroupMember[] {
  const known = new Map(products.map((product) => [product.id, product]));
  const named = memberIds.flatMap((id) => {
    const product = known.get(id);
    return product === undefined ? [] : [{ id, product }];
  });
  const unnamed = memberIds.filter((id) => !known.has(id)).map((id) => ({ id, product: undefined }));
  return [...named.sort((a, b) => byName(a.product, b.product)), ...unnamed];
}

/** The products of the organization that are not in the group yet, by name: the ones it can add (ADR-0116 §4: a product may be in several groups). */
export const nonMembersOf = (memberIds: readonly string[], products: readonly ProductChoice[]): ProductChoice[] => products.filter((product) => !memberIds.includes(product.id)).sort(byName);

/** How many aliases of the group point to this product: the ones removing it from the group removes too (ADR-0116 §10). */
export const aliasCountOf = (aliases: ReadonlyArray<{ readonly productId: string }>, productId: string): number => aliases.filter((alias) => alias.productId === productId).length;

/** A level-1 topic of a product of a group, the target of its aliases (ADR-0116 §6): archived ones too, so an unavailable alias still names its topic. */
export interface GroupTopic {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
}

/** The level-1 topics of one product of the group, or `null` when the agent cannot read that product's topics (the API reads them to its members only). */
export interface GroupProductTopics {
  readonly productId: string;
  readonly topics: readonly GroupTopic[] | null;
}

/** The order of the aliases with one of them moved by one place, or `undefined` when it cannot move that way. */
export function movedAliasIds(aliasIds: readonly string[], aliasId: string, offset: -1 | 1): string[] | undefined {
  const index = aliasIds.indexOf(aliasId);
  const target = index + offset;
  if (index < 0 || target < 0 || target >= aliasIds.length) return undefined;
  const next = [...aliasIds];
  next[index] = aliasIds[target] ?? aliasId;
  next[target] = aliasId;
  return next;
}
