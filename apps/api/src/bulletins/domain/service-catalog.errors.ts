import { DomainError } from '../../shared/kernel/domain-error.js';

/** A field of a group or a component that cannot be: names the field, never the value (golden rule 7). */
export class InvalidServiceCatalogDataError extends DomainError {
  readonly code = 'INVALID_SERVICE_CATALOG_DATA';
  constructor(readonly field: 'name' | 'description' | 'visibility' | 'groupId' | 'groupIds' | 'componentIds') {
    super(`Invalid component data: ${field}`, { problemField: { field } });
  }
}

export class ComponentGroupNotFoundError extends DomainError {
  readonly code = 'COMPONENT_GROUP_NOT_FOUND';
  constructor() {
    super('The component group does not exist');
  }
}

export class ServiceComponentNotFoundError extends DomainError {
  readonly code = 'SERVICE_COMPONENT_NOT_FOUND';
  constructor() {
    super('The component does not exist');
  }
}

export class ComponentGroupNameTakenError extends DomainError {
  readonly code = 'COMPONENT_GROUP_NAME_TAKEN';
  constructor() {
    super('Another component group already has that name', { problemField: { field: 'name' } });
  }
}

export class ServiceComponentNameTakenError extends DomainError {
  readonly code = 'SERVICE_COMPONENT_NAME_TAKEN';
  constructor() {
    super('Another component of the group already has that name', { problemField: { field: 'name' } });
  }
}

export class ComponentGroupLimitReachedError extends DomainError {
  readonly code = 'COMPONENT_GROUP_LIMIT_REACHED';
  constructor(limit: number) {
    super(`An organization has at most ${limit} component groups`);
  }
}

export class ServiceComponentLimitReachedError extends DomainError {
  readonly code = 'SERVICE_COMPONENT_LIMIT_REACHED';
  constructor(limit: number) {
    super(`A group, or the components without one, has at most ${limit} components`);
  }
}

export class ComponentGroupNotEmptyError extends DomainError {
  readonly code = 'COMPONENT_GROUP_NOT_EMPTY';
  constructor() {
    super('A group with components cannot be deleted');
  }
}

/** ADR-0173 §3: with several widgets, who sees it is chosen, never assumed. */
export class VisibilityRequiredError extends DomainError {
  readonly code = 'VISIBILITY_REQUIRED';
  constructor() {
    super('Choose which widgets see it', { problemField: { field: 'visibility' } });
  }
}

export class WidgetNotAvailableError extends DomainError {
  readonly code = 'WIDGET_NOT_AVAILABLE';
  constructor() {
    super('A widget of the visibility is not one of the organization', { problemField: { field: 'visibility' } });
  }
}

/** ADR-0173 §9: who may not see the components, or not define them. */
export class ServiceCatalogNotAllowedError extends DomainError {
  readonly code = 'SERVICE_CATALOG_NOT_ALLOWED';
  constructor() {
    super('The actor cannot do this with the components');
  }
}
