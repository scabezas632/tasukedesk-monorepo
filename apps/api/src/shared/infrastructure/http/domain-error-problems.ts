import { ConcurrencyError } from '../../kernel/domain-error.js';
import type { DomainError } from '../../kernel/domain-error.js';
import { ApiKeyNotFoundError, InsufficientScopeError, InvalidApiKeyDataError } from '../../../identity/domain/api-key.errors.js';
import {
  AgentNotFoundError,
  AuthenticationFailedError,
  AuthenticationNotConfiguredError,
  IdentityAlreadyLinkedError,
  IdentityNotLinkedError,
  IdentityProviderUnavailableError,
  InsufficientRoleError,
  InvalidAgentDataError,
  LastPlatformAdminError,
  MembershipAlreadyExistsError,
  MembershipNotFoundError,
  SelfAdministrationNotAllowedError,
  TokenExchangeDisabledError,
} from '../../../identity/domain/identity.errors.js';
import {
  CompanyAdministrationNotAllowedError,
  CompanyDomainTakenError,
  CompanyNameTakenError,
  CompanyNotFoundError,
  FreeEmailDomainNotAllowedError,
  InvalidCompanyDataError,
} from '../../../contacts/domain/company.errors.js';
import { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../../../contacts/domain/customer-authentication.errors.js';
import { ContactAdministrationNotAllowedError, ContactAlreadyExistsError, ContactNotFoundError, InvalidContactDataError } from '../../../contacts/domain/contact.errors.js';
import {
  CustomerIssuerTakenError,
  InvalidCustomerIdentityError,
  InvalidProductDataError,
  ProductAdministrationNotAllowedError,
  ProductNotFoundError,
  ProductPrefixTakenError,
} from '../../../products/domain/product.errors.js';
import {
  InvalidStatusDataError,
  StatusArchivedError,
  StatusArchiveNotAllowedError,
  StatusNameTakenError,
  StatusNotFoundError,
  StatusReferencedByWorkflowError,
} from '../../../products/domain/status.errors.js';
import { InvalidWorkflowDataError, ReopenStatusNotReferencedError, SolvedTransitionRequiresValidatorError, TransitionStatusNotAvailableError } from '../../../products/domain/workflow.errors.js';
import { InvalidTopicDataError, TopicArchivedError, TopicNameTakenError, TopicNotFoundError } from '../../../products/domain/topic.errors.js';
import {
  HelpDeskAlreadyExistsError,
  InvalidTeamDataError,
  MemberNotInProductError,
  TeamMemberAlreadyExistsError,
  TeamMemberNotFoundError,
  TeamNotFoundError,
  TeamOwnsTicketsError,
} from '../../../products/domain/team.errors.js';

import {
  AssigneeNotInTeamError,
  ConversationClosedError,
  AssignmentNotAllowedError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  InvalidTicketQueryError,
  InvalidTransitionError,
  MessageNotAllowedError,
  NoteNotAllowedError,
  OpenTicketNotAllowedError,
  ProductNotAcceptingTicketsError,
  RequesterConflictError,
  TicketAlreadyExistsError,
  TicketDiscardNotAllowedError,
  TicketListNotAllowedError,
  TicketNotDiscardableError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TicketNotReopenableError,
  TicketNotRestorableError,
  TopicNotAvailableError,
  TransitionNotAllowedError,
  TransitionValidationFailedError,
} from '../../../ticketing/domain/ticketing.errors.js';

type DomainErrorClass = abstract new (...args: never[]) => DomainError;

/**
 * DomainError class to HTTP status and stable English title (ADR-0014). Add one row per error class;
 * `domain-error-problems.spec.ts` fails when a DomainError subclass has no row.
 */
export const DOMAIN_ERROR_PROBLEMS = [
  [ConcurrencyError, 409, 'Concurrent modification'],
  [AgentNotFoundError, 404, 'Agent not found'],
  [InvalidAgentDataError, 422, 'Invalid agent data'],
  [IdentityAlreadyLinkedError, 409, 'Identity already linked'],
  [IdentityNotLinkedError, 404, 'Identity not linked'],
  [MembershipAlreadyExistsError, 409, 'Membership already exists'],
  [MembershipNotFoundError, 404, 'Membership not found'],
  [InsufficientRoleError, 403, 'Insufficient role'],
  [SelfAdministrationNotAllowedError, 403, 'Self administration not allowed'],
  [LastPlatformAdminError, 409, 'Last platform admin'],
  [AuthenticationFailedError, 401, 'Authentication failed'],
  [TokenExchangeDisabledError, 404, 'Token exchange disabled'],
  [IdentityProviderUnavailableError, 503, 'Identity provider unavailable'],
  [AuthenticationNotConfiguredError, 500, 'Authentication not configured'],
  [ApiKeyNotFoundError, 404, 'API key not found'],
  [InvalidApiKeyDataError, 422, 'Invalid API key data'],
  [InsufficientScopeError, 403, 'Insufficient scope'],
  [ProductAdministrationNotAllowedError, 403, 'Product administration not allowed'],
  [ProductNotFoundError, 404, 'Product not found'],
  [InvalidProductDataError, 422, 'Invalid product data'],
  [InvalidCustomerIdentityError, 422, 'Invalid customer identity'],
  [CustomerIssuerTakenError, 409, 'Customer issuer taken'],
  [ProductPrefixTakenError, 409, 'Product prefix taken'],
  [TeamNotFoundError, 404, 'Team not found'],
  [InvalidTeamDataError, 422, 'Invalid team data'],
  [HelpDeskAlreadyExistsError, 409, 'Help desk already exists'],
  [TeamOwnsTicketsError, 409, 'Team owns tickets'],
  [TeamMemberAlreadyExistsError, 409, 'Team member already exists'],
  [TeamMemberNotFoundError, 404, 'Team member not found'],
  [MemberNotInProductError, 422, 'Member not in product'],
  [StatusNotFoundError, 404, 'Status not found'],
  [InvalidStatusDataError, 422, 'Invalid status data'],
  [StatusNameTakenError, 409, 'Status name taken'],
  [StatusArchivedError, 409, 'Status archived'],
  [StatusArchiveNotAllowedError, 409, 'Status archive not allowed'],
  [StatusReferencedByWorkflowError, 409, 'Status referenced by workflow'],
  [InvalidWorkflowDataError, 422, 'Invalid workflow data'],
  [TransitionStatusNotAvailableError, 422, 'Transition status not available'],
  [SolvedTransitionRequiresValidatorError, 422, 'Solved transition requires validator'],
  [ReopenStatusNotReferencedError, 422, 'Reopen status not referenced'],
  [TopicNotFoundError, 404, 'Topic not found'],
  [InvalidTopicDataError, 422, 'Invalid topic data'],
  [TopicNameTakenError, 409, 'Topic name taken'],
  [TopicArchivedError, 409, 'Topic archived'],
  [CompanyNotFoundError, 404, 'Company not found'],
  [InvalidCompanyDataError, 422, 'Invalid company data'],
  [FreeEmailDomainNotAllowedError, 422, 'Free email domain not allowed'],
  [CustomerAuthenticationFailedError, 401, 'Customer authentication failed'],
  [CustomerIdentityUnavailableError, 503, 'Customer identity unavailable'],
  [CompanyAdministrationNotAllowedError, 403, 'Company administration not allowed'],
  [ContactAdministrationNotAllowedError, 403, 'Contact administration not allowed'],
  [CompanyNameTakenError, 409, 'Company name taken'],
  [CompanyDomainTakenError, 409, 'Company domain taken'],
  [ContactNotFoundError, 404, 'Contact not found'],
  [ContactAlreadyExistsError, 409, 'Contact already exists'],
  [InvalidContactDataError, 422, 'Invalid contact data'],
  [InvalidTicketDataError, 422, 'Invalid ticket data'],
  [TicketNotModifiableError, 409, 'Ticket not modifiable'],
  [InvalidMessageDataError, 422, 'Invalid message data'],
  [TicketAlreadyExistsError, 409, 'Ticket already exists'],
  [TicketNotFoundError, 404, 'Ticket not found'],
  [OpenTicketNotAllowedError, 403, 'Open ticket not allowed'],
  [MessageNotAllowedError, 403, 'Message not allowed'],
  [NoteNotAllowedError, 403, 'Note not allowed'],
  [AssignmentNotAllowedError, 403, 'Assignment not allowed'],
  [AssigneeNotInTeamError, 422, 'Assignee not in team'],
  [ProductNotAcceptingTicketsError, 409, 'Product not accepting tickets'],
  [TopicNotAvailableError, 422, 'Topic not available'],
  [RequesterConflictError, 409, 'Requester conflict'],
  [InvalidTransitionError, 409, 'Invalid transition'],
  [TransitionNotAllowedError, 403, 'Transition not allowed'],
  [TransitionValidationFailedError, 409, 'Transition validation failed'],
  [TicketNotDiscardableError, 409, 'Ticket not discardable'],
  [TicketNotRestorableError, 409, 'Ticket not restorable'],
  [TicketNotReopenableError, 409, 'Ticket not reopenable'],
  [ConversationClosedError, 409, 'Conversation closed'],
  [TicketDiscardNotAllowedError, 403, 'Ticket discard not allowed'],
  [InvalidTicketQueryError, 422, 'Invalid ticket query'],
  [TicketListNotAllowedError, 403, 'Ticket list not allowed'],
] as const satisfies ReadonlyArray<readonly [DomainErrorClass, number, string]>;

export function problemRowFor(error: DomainError): { status: number; title: string } | undefined {
  const row = DOMAIN_ERROR_PROBLEMS.find(([errorClass]) => error instanceof errorClass);
  return row === undefined ? undefined : { status: row[1], title: row[2] };
}
