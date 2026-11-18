import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never a group name or an alias label (free text written by an administrator).

export class ProductGroupNotFoundError extends DomainError {
  readonly code = 'PRODUCT_GROUP_NOT_FOUND';
  constructor(groupId: string) {
    super(`Product group ${groupId} does not exist`);
  }
}

export class InvalidProductGroupDataError extends DomainError {
  readonly code = 'INVALID_PRODUCT_GROUP_DATA';
  /** `aliasIds`: a new order of the aliases that is not a permutation of the ones the group has. */
  constructor(readonly field: 'name' | 'productId' | 'topicId' | 'label' | 'aliasIds') {
    super(`Invalid product group data: ${field}`, { problemField: { field } });
  }
}

export class ProductGroupMemberAlreadyExistsError extends DomainError {
  readonly code = 'PRODUCT_GROUP_MEMBER_ALREADY_EXISTS';
  constructor(groupId: string) {
    super(`The product already belongs to product group ${groupId}`);
  }
}

export class ProductGroupMemberNotFoundError extends DomainError {
  readonly code = 'PRODUCT_GROUP_MEMBER_NOT_FOUND';
  constructor(groupId: string) {
    super(`The product does not belong to product group ${groupId}`);
  }
}

export class ProductGroupMemberLimitReachedError extends DomainError {
  readonly code = 'PRODUCT_GROUP_MEMBER_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`A product group holds at most ${limit} products`);
  }
}

/** ADR-0116 §6: an alias points to a product of ITS group. */
export class AliasProductNotInGroupError extends DomainError {
  readonly code = 'ALIAS_PRODUCT_NOT_IN_GROUP';
  constructor(groupId: string) {
    super(`The product of the alias does not belong to product group ${groupId}`);
  }
}

/** ADR-0116 §6: two aliases of one group never share a label, without regard to letter case, surrounding blanks or Unicode form. */
export class AliasLabelTakenError extends DomainError {
  readonly code = 'ALIAS_LABEL_TAKEN';
  constructor() {
    super('Another alias of the group already has that label');
  }
}

export class AliasNotFoundError extends DomainError {
  readonly code = 'ALIAS_NOT_FOUND';
  constructor(aliasId: string) {
    super(`Alias ${aliasId} does not exist in the product group`);
  }
}

export class AliasLimitReachedError extends DomainError {
  readonly code = 'ALIAS_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`A product group holds at most ${limit} aliases`);
  }
}
