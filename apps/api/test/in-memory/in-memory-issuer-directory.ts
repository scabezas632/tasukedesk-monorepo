/** Who holds a customer issuer: a product or a product group (ADR-0116 §1). */
export interface IssuerOwner {
  readonly kind: 'PRODUCT' | 'GROUP';
  readonly id: string;
}

const keyOf = (owner: IssuerOwner): string => `${owner.kind}:${owner.id}`;

/**
 * The customer issuers of the whole installation, as the global directory keeps them (ADR-0030 §6, ADR-0116 §1): one issuer, one owner among the products and the
 * groups of every tenant. Shared by the in-memory product and product group repositories that must see each other's issuers.
 */
export class InMemoryIssuerDirectory {
  /** Issuer → the key of its owner. */
  private readonly owners = new Map<string, string>();

  /** Whether an owner other than `owner` holds `issuer`. */
  heldByOther(issuer: string | null, owner: IssuerOwner): boolean {
    if (issuer === null) return false;
    const holder = this.owners.get(issuer);
    return holder !== undefined && holder !== keyOf(owner);
  }

  /** `owner` holds exactly `issuer` now (none for `null`): the issuer it stopped using is free again. Check `heldByOther` first. */
  record(owner: IssuerOwner, issuer: string | null): void {
    this.release(owner);
    if (issuer !== null) this.owners.set(issuer, keyOf(owner));
  }

  /** `owner` holds no issuer any more. */
  release(owner: IssuerOwner): void {
    const key = keyOf(owner);
    for (const [issuer, holder] of this.owners) if (holder === key) this.owners.delete(issuer);
  }

  /** Forgets the issuers of every owner of `kind`: what a repository's `clear` does to its own entries. */
  clear(kind: IssuerOwner['kind']): void {
    for (const [issuer, holder] of this.owners) if (holder.startsWith(`${kind}:`)) this.owners.delete(issuer);
  }
}
