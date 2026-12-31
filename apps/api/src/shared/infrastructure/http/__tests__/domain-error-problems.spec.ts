import { AcademyPortalDomainTakenError, AcademyPortalNotFoundError, AcademyPortalNotReadyError, InvalidAcademyPortalError } from '../../../../knowledge/domain/academy-portal.errors.js';
import { ArticleCaptionsNotFoundError, CaptionGeneratorNotConfiguredError, InvalidArticleCaptionsError } from '../../../../knowledge/domain/article-captions.errors.js';
import { ArticleImageNotFoundError, ArticleImageTooLargeError, InvalidArticleImageError, UnsupportedArticleImageTypeError } from '../../../../knowledge/domain/article-image.errors.js';
import { ArticleVideoIncompleteError, ArticleVideoNotFoundError, ArticleVideosNotConfiguredError, InvalidArticleVideoError } from '../../../../knowledge/domain/article-video.errors.js';
import {
  AcademySectionNotFoundError,
  ArticleArchivedError,
  ArticleLimitReachedError,
  ArticleNotAllowedError,
  ArticleNotArchivedError,
  ArticleNotFoundError,
  ArticleNotPublishedError,
  ArticleWithoutChangesError,
  InvalidArticleError,
  InvalidKnowledgeSettingsError,
} from '../../../../knowledge/domain/article.errors.js';
import { CertificateAnnulledError, CertificateLinkNotOfferedError, CertificateNameMissingError, CertificateNotFoundError, InvalidAnnulmentError } from '../../../../knowledge/domain/certificate.errors.js';
import { CompanyPersonNotFoundError, CompanyProgressNotAllowedError, CompanySubjectNotFoundError } from '../../../../knowledge/domain/company-progress.errors.js';
import { ExamAlreadyAnsweredError, ExamAttemptsExhaustedError, ExamChangedError, ExamNotFoundError, ExamRequiredError, InvalidExamError } from '../../../../knowledge/domain/exam.errors.js';
import { InvalidLearningPathError, LearningPathArchivedError, LearningPathLimitReachedError, LearningPathNotArchivedError, LearningPathNotFoundError } from '../../../../knowledge/domain/learning-path.errors.js';
import { InvalidCourseError, CourseArchivedError, CourseLimitReachedError, CourseNotArchivedError, CourseNotFoundError } from '../../../../knowledge/domain/course.errors.js';
import { globSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../../../kernel/domain-error.js';
import {
  AuthenticationFailedError,
  AuthenticationNotConfiguredError,
  IdentityProviderUnavailableError,
  TokenExchangeDisabledError,
} from '../../../../identity/domain/identity.errors.js';
import {
  CompanyAdministrationNotAllowedError,
  CompanyDomainTakenError,
  CompanyNameTakenError,
  CompanyNotFoundError,
  CompanySuggestionNotFoundError,
  FreeEmailDomainNotAllowedError,
  InvalidCompanyDataError,
} from '../../../../contacts/domain/company.errors.js';
import { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../../../../contacts/domain/customer-authentication.errors.js';
import { ContactAdministrationNotAllowedError, ContactAlreadyExistsError, ContactNotFoundError, InvalidContactDataError } from '../../../../contacts/domain/contact.errors.js';
import { HelpDeskAlreadyExistsError, MemberNotInProductError, TeamOwnsTicketsError } from '../../../../products/domain/team.errors.js';
import { InvalidReportCardError, InvalidReportDashboardError, ReportCardNotFoundError, ReportDashboardLimitReachedError, ReportDashboardNotFoundError, ReportPeriodTooLargeError } from '../../../../analytics/domain/report-dashboard.errors.js';
import { CustomerIssuerTakenError, InvalidCustomerIdentityError, ProductAdministrationNotAllowedError, ProductOwnerUnavailableError, ProductPrefixTakenError } from '../../../../products/domain/product.errors.js';
import { CompanyTagLimitReachedError, CompanyTagNotAvailableError } from '../../../../products/domain/tag.errors.js';
import { StatusArchiveNotAllowedError, StatusNameTakenError, StatusNotFoundError, StatusReferencedByWorkflowError } from '../../../../products/domain/status.errors.js';
import { ReopenStatusNotReferencedError, SolvedTransitionRequiresValidatorError, TransitionStatusNotAvailableError } from '../../../../products/domain/workflow.errors.js';
import {
  AssigneeNotInProductError,
  ConversationClosedError,
  AssignmentNotAllowedError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  InvalidTicketQueryError,
  MessageNotFoundError,
  MessageNotSplittableError,
  SplitNotAllowedError,
  InvalidTransitionError,
  MessageNotAllowedError,
  NoteNotAllowedError,
  OpenTicketNotAllowedError,
  ProductNotAcceptingTicketsError,
  RequesterConflictError,
  TicketAlreadyExistsError,
  TicketDiscardNotAllowedError,
  SubjectChangeNotAllowedError,
  TicketListNotAllowedError,
  TicketNotDiscardableError,
  TicketNotFoundError,
  TicketNotModifiableError,
  TicketNotReopenableError,
  TicketNotRestorableError,
  TopicNotAvailableError,
  TagChangeNotAllowedError,
  TagNotAvailableError,
  TicketTagLimitReachedError,
  CustomFieldNotAvailableError,
  CustomFieldInvalidError,
  CustomFieldsNotEditableError,
  CustomFieldsChangeNotAllowedError,
  TransitionNotAllowedError,
  TransitionValidationFailedError,
  TicketHasOpenDependenciesError,
  TicketNotRelatableError,
  InternalRequestTargetNotAvailableError,
  InternalRequestReplyNotAllowedError,
  CommonReplyCancelNotAllowedError,
  ReplyInCommonReplyError,
  CommonReplyGroupNotFoundError,
  CommonReplyNotAllowedError,
  CommonReplyNotFoundError,
  CommonReplyTicketsRefusedError,
  RelationLimitReachedError,
  TicketRelationNotAllowedError,
  TicketsOfSeveralProductsError,
  NoTransitionToCategoryError,
  SeveralTransitionsToCategoryError,
} from '../../../../ticketing/domain/ticketing.errors.js';
import {
  IdentityProviderIssuerImmutableError,
  IdentityProviderIssuerTakenError,
  IdentityProviderLimitReachedError,
  IdentityProviderManagedByEnvironmentError,
  IdentityProviderNotFoundError,
  IdentityProviderSlugTakenError,
  InvalidIdentityProviderDataError,
  LastAdminSignInProviderError,
} from '../../../../identity/domain/identity-provider.errors.js';
import { LastSigningInTenantAdminError } from '../../../../identity/domain/identity.errors.js';
import { TicketNotLinkableError, TicketNotUnlinkableError } from '../../../../escalations/domain/escalation.errors.js';
import {
  CannedResponseArchivedError,
  CannedResponseLimitReachedError,
  CannedResponseNameTakenError,
  CannedResponseNotAllowedError,
  CannedResponseNotArchivedError,
  CannedResponseNotFoundError,
  CannedResponseInternalOnlyError,
  CannedResponseTargetNotFoundError,
  InvalidCannedResponseError,
  InvalidCannedResponseQueryError,
} from '../../../../canned-responses/domain/canned-response.errors.js';
import { InvalidZendeskImportRunError } from '../../../../ticketing/domain/zendesk-import.errors.js';
import { buildProblem } from '../build-problem.js';
import { DOMAIN_ERROR_PROBLEMS, problemRowFor } from '../domain-error-problems.js';
import {
  CustomFieldArchivedError,
  CustomFieldConditionInvalidError,
  CustomFieldControlsOthersError,
  CustomFieldKeyTakenError,
  CustomFieldLimitReachedError,
  CustomFieldNotFoundError,
  CustomerFormAliasNotAvailableError,
  CustomerFormNotAllowedError,
  CustomerFormRequiresAliasError,
  InvalidCustomFieldDataError,
} from '../../../../products/domain/custom-field.errors.js';

// Every module that declares DomainError subclasses: the kernel and, per context, `domain/**/errors.ts`
// or `domain/**/*.errors.ts`. A new context needs no edit here: the glob picks its errors up.
const srcRoot = fileURLToPath(new URL('../../../../', import.meta.url));
const errorFiles = globSync(
  ['shared/kernel/domain-error.ts', '*/domain/**/errors.ts', '*/domain/**/*.errors.ts'],
  { cwd: srcRoot },
);
const errorModules = await Promise.all(
  errorFiles.map((file) => import(/* @vite-ignore */ `${srcRoot}${file}`) as Promise<Record<string, unknown>>),
);

type DomainErrorClass = abstract new (...args: never[]) => DomainError;

const allDomainErrorClasses = errorModules
  .flatMap((exports) => Object.values(exports))
  .filter(
    (value): value is DomainErrorClass =>
      typeof value === 'function' && value.prototype instanceof DomainError,
  );

describe('DOMAIN_ERROR_PROBLEMS', () => {
  it('finds the DomainError subclasses (guards against a broken glob)', () => {
    expect(allDomainErrorClasses.map((errorClass) => errorClass.name)).toContain('ConcurrencyError');
  });

  it.each(allDomainErrorClasses.map((errorClass) => [errorClass.name, errorClass] as const))(
    'has a row for %s',
    (_, errorClass) => {
      expect(DOMAIN_ERROR_PROBLEMS.some(([mapped]) => mapped === errorClass)).toBe(true);
    },
  );

  it('maps only 4xx and 5xx statuses with non-empty English titles', () => {
    for (const [, status, title] of DOMAIN_ERROR_PROBLEMS) {
      expect(status).toBeGreaterThanOrEqual(400);
      expect(status).toBeLessThanOrEqual(599);
      expect(title).toMatch(/^[A-Z][A-Za-z ]+$/);
    }
  });

  it('has one row per class and unique titles', () => {
    const classes = DOMAIN_ERROR_PROBLEMS.map(([errorClass]) => errorClass);
    expect(new Set(classes).size).toBe(classes.length);
    const titles = DOMAIN_ERROR_PROBLEMS.map(([, , title]) => title);
    expect(new Set(titles).size).toBe(titles.length);
  });

  // The authentication rows are security relevant: each status is pinned by an explicit expectation, not only by presence.
  it.each([
    [new AuthenticationFailedError('BAD_SIGNATURE'), 401, 'Authentication failed', 'Authentication failed'],
    [new TokenExchangeDisabledError(), 404, 'Token exchange disabled', 'Token exchange is not enabled'],
    [new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT'), 503, 'Identity provider unavailable', 'An unexpected error occurred'],
    [new AuthenticationNotConfiguredError('AGENT_TOKEN_SIGNING_KEY'), 500, 'Authentication not configured', 'An unexpected error occurred'],
    [new CustomerAuthenticationFailedError('BAD_SIGNATURE'), 401, 'Customer authentication failed', 'Authentication failed'],
    [new CustomerIdentityUnavailableError('00000000-0000-7000-8000-0000000000aa', 'JWKS_BLOCKED'), 503, 'Customer identity unavailable', 'An unexpected error occurred'],
  ])('maps %j to %i with a constant, detail-free body', (error, status, title, detail) => {
    expect(problemRowFor(error)).toEqual({ status, title });
    const { problem } = buildProblem({ kind: 'domain', error }, { baseUri: 'https://desk.example.com/problems', instance: '/v1/x' });
    expect(problem).toMatchObject({ status, title, detail, code: error.code });
    expect(JSON.stringify(problem)).not.toMatch(/google|JWKS|AGENT_TOKEN_SIGNING_KEY|BAD_SIGNATURE/);
  });

  // The ADR-0025 and ADR-0017 rules clients act on: each status is pinned by an explicit expectation, not only by presence.
  it.each([
    [new HelpDeskAlreadyExistsError('00000000-0000-7000-8000-0000000000aa'), 409, 'Help desk already exists', 'HELP_DESK_ALREADY_EXISTS'],
    [new InvalidCannedResponseError('text', 'UNKNOWN_FIELD'), 422, 'Invalid canned response', 'INVALID_CANNED_RESPONSE'],
    [new CannedResponseNotFoundError(), 404, 'Canned response not found', 'CANNED_RESPONSE_NOT_FOUND'],
    [new CannedResponseNotAllowedError(), 403, 'Canned response not allowed', 'CANNED_RESPONSE_NOT_ALLOWED'],
    [new CannedResponseNameTakenError('shortcut'), 409, 'Canned response name taken', 'CANNED_RESPONSE_NAME_TAKEN'],
    [new CannedResponseLimitReachedError(500), 409, 'Canned response limit reached', 'CANNED_RESPONSE_LIMIT_REACHED'],
    [new CannedResponseNotArchivedError(), 409, 'Canned response not archived', 'CANNED_RESPONSE_NOT_ARCHIVED'],
    [new CannedResponseArchivedError(), 409, 'Canned response archived', 'CANNED_RESPONSE_ARCHIVED'],
    [new CannedResponseTargetNotFoundError(), 404, 'Canned response target not found', 'CANNED_RESPONSE_TARGET_NOT_FOUND'],
    [new CannedResponseInternalOnlyError(), 409, 'Canned response internal only', 'CANNED_RESPONSE_INTERNAL_ONLY'],
    [new InvalidCannedResponseQueryError('teamId', 'REQUIRED'), 422, 'Invalid canned response query', 'INVALID_CANNED_RESPONSE_QUERY'],
    [new InvalidArticleError('summary', 'REQUIRED'), 422, 'Invalid article', 'INVALID_ARTICLE'],
    [new ArticleNotFoundError(), 404, 'Article not found', 'ARTICLE_NOT_FOUND'],
    [new ArticleNotAllowedError(), 403, 'Article not allowed', 'ARTICLE_NOT_ALLOWED'],
    [new ArticleArchivedError(), 409, 'Article archived', 'ARTICLE_ARCHIVED'],
    [new ArticleNotArchivedError(), 409, 'Article not archived', 'ARTICLE_NOT_ARCHIVED'],
    [new ArticleWithoutChangesError(), 409, 'Article without changes', 'ARTICLE_WITHOUT_CHANGES'],
    [new ArticleNotPublishedError(), 409, 'Article not published', 'ARTICLE_NOT_PUBLISHED'],
    [new ArticleLimitReachedError(1000), 409, 'Article limit reached', 'ARTICLE_LIMIT_REACHED'],
    [new AcademySectionNotFoundError(), 404, 'Academy section not found', 'ACADEMY_SECTION_NOT_FOUND'],
    [new CompanyProgressNotAllowedError(), 403, 'Company progress not allowed', 'COMPANY_PROGRESS_NOT_ALLOWED'],
    [new CompanyPersonNotFoundError(), 404, 'Company person not found', 'COMPANY_PERSON_NOT_FOUND'],
    [new CompanySubjectNotFoundError(), 404, 'Company subject not found', 'COMPANY_SUBJECT_NOT_FOUND'],
    [new InvalidCourseError('articleIds', 'NONE_PUBLISHED'), 422, 'Invalid course', 'INVALID_COURSE'],
    [new CourseNotFoundError(), 404, 'Course not found', 'COURSE_NOT_FOUND'],
    [new CourseArchivedError(), 409, 'Course archived', 'COURSE_ARCHIVED'],
    [new CourseNotArchivedError(), 409, 'Course not archived', 'COURSE_NOT_ARCHIVED'],
    [new CourseLimitReachedError(100), 409, 'Course limit reached', 'COURSE_LIMIT_REACHED'],
    [new InvalidLearningPathError('courseIds', 'NONE_PUBLISHED'), 422, 'Invalid learning path', 'INVALID_LEARNING_PATH'],
    [new LearningPathNotFoundError(), 404, 'Learning path not found', 'LEARNING_PATH_NOT_FOUND'],
    [new LearningPathArchivedError(), 409, 'Learning path archived', 'LEARNING_PATH_ARCHIVED'],
    [new LearningPathNotArchivedError(), 409, 'Learning path not archived', 'LEARNING_PATH_NOT_ARCHIVED'],
    [new LearningPathLimitReachedError(50), 409, 'Learning path limit reached', 'LEARNING_PATH_LIMIT_REACHED'],
    [new InvalidExamError('questions', 'ANSWER', 2), 422, 'Invalid exam', 'INVALID_EXAM'],
    [new ExamNotFoundError(), 404, 'Exam not found', 'EXAM_NOT_FOUND'],
    [new ExamChangedError(), 409, 'Exam changed', 'EXAM_CHANGED'],
    [new ExamAlreadyAnsweredError(), 409, 'Exam already answered', 'EXAM_ALREADY_ANSWERED'],
    [new ExamAttemptsExhaustedError(), 409, 'Exam attempts exhausted', 'EXAM_ATTEMPTS_EXHAUSTED'],
    [new ExamRequiredError(), 409, 'Exam required', 'EXAM_REQUIRED'],
    [new CertificateNotFoundError(), 404, 'Certificate not found', 'CERTIFICATE_NOT_FOUND'],
    [new CertificateNameMissingError(), 409, 'Certificate name missing', 'CERTIFICATE_NAME_MISSING'],
    [new CertificateAnnulledError(), 409, 'Certificate annulled', 'CERTIFICATE_ANNULLED'],
    [new CertificateLinkNotOfferedError(), 409, 'Certificate link not offered', 'CERTIFICATE_LINK_NOT_OFFERED'],
    [new InvalidAnnulmentError('REQUIRED'), 422, 'Invalid annulment', 'INVALID_ANNULMENT'],
    [new InvalidKnowledgeSettingsError('academyName', 'TOO_LONG'), 422, 'Invalid academy settings', 'INVALID_KNOWLEDGE_SETTINGS'],
    [new InvalidAcademyPortalError('links.0.url', 'INVALID'), 422, 'Invalid academy portal', 'INVALID_ACADEMY_PORTAL'],
    [new AcademyPortalNotReadyError(['domain']), 422, 'Academy portal not ready', 'ACADEMY_PORTAL_NOT_READY'],
    [new AcademyPortalDomainTakenError(), 409, 'Academy portal domain taken', 'ACADEMY_PORTAL_DOMAIN_TAKEN'],
    [new AcademyPortalNotFoundError(), 404, 'Academy portal not found', 'ACADEMY_PORTAL_NOT_FOUND'],
    [new ArticleImageTooLargeError(), 413, 'Article image too large', 'ARTICLE_IMAGE_TOO_LARGE'],
    [new UnsupportedArticleImageTypeError(), 415, 'Unsupported article image type', 'UNSUPPORTED_ARTICLE_IMAGE_TYPE'],
    [new InvalidArticleImageError('ANIMATED'), 422, 'Invalid article image', 'INVALID_ARTICLE_IMAGE'],
    [new ArticleImageNotFoundError(), 404, 'Article image not found', 'ARTICLE_IMAGE_NOT_FOUND'],
    [new InvalidArticleVideoError('duration', 'TOO_LONG'), 422, 'Invalid article video', 'INVALID_ARTICLE_VIDEO'],
    [new ArticleVideoIncompleteError(), 409, 'Article video incomplete', 'ARTICLE_VIDEO_INCOMPLETE'],
    [new ArticleVideosNotConfiguredError(), 409, 'Article videos not configured', 'ARTICLE_VIDEOS_NOT_CONFIGURED'],
    [new ArticleVideoNotFoundError(), 404, 'Article video not found', 'ARTICLE_VIDEO_NOT_FOUND'],
    [new InvalidArticleCaptionsError('TOO_MANY'), 422, 'Invalid article captions', 'INVALID_ARTICLE_CAPTIONS'],
    [new ArticleCaptionsNotFoundError(), 404, 'Article captions not found', 'ARTICLE_CAPTIONS_NOT_FOUND'],
    [new CaptionGeneratorNotConfiguredError(), 409, 'Caption generator not configured', 'CAPTION_GENERATOR_NOT_CONFIGURED'],
    [new TeamOwnsTicketsError('00000000-0000-7000-8000-0000000000bb'), 409, 'Team owns tickets', 'TEAM_OWNS_TICKETS'],
    [new ProductPrefixTakenError('IBU'), 409, 'Product prefix taken', 'PRODUCT_PREFIX_TAKEN'],
    [new ProductOwnerUnavailableError(), 409, 'Product owner unavailable', 'PRODUCT_OWNER_UNAVAILABLE'],
    [new MemberNotInProductError('00000000-0000-7000-8000-0000000000aa'), 422, 'Member not in product', 'MEMBER_NOT_IN_PRODUCT'],
    [new InvalidReportCardError('groupings', 'REPEATED', 1), 422, 'Invalid report card', 'INVALID_REPORT_CARD'],
    [new InvalidReportDashboardError('minimumRole', 'ABOVE_OWN_ROLE'), 422, 'Invalid report dashboard', 'INVALID_REPORT_DASHBOARD'],
    [new ReportDashboardNotFoundError(), 404, 'Report dashboard not found', 'REPORT_DASHBOARD_NOT_FOUND'],
    [new ReportCardNotFoundError(), 404, 'Report card not found', 'REPORT_CARD_NOT_FOUND'],
    [new ReportPeriodTooLargeError(), 422, 'Report period too large', 'REPORT_PERIOD_TOO_LARGE'],
    [new ReportDashboardLimitReachedError(20), 409, 'Report dashboard limit reached', 'REPORT_DASHBOARD_LIMIT_REACHED'],
    [new ProductAdministrationNotAllowedError('PRODUCT_ADMIN'), 403, 'Product administration not allowed', 'PRODUCT_ADMINISTRATION_NOT_ALLOWED'],
    [new StatusArchiveNotAllowedError('SYNC_ROLE'), 409, 'Status archive not allowed', 'STATUS_ARCHIVE_NOT_ALLOWED'],
    [new StatusNameTakenError(), 409, 'Status name taken', 'STATUS_NAME_TAKEN'],
    [new StatusNotFoundError(), 404, 'Status not found', 'STATUS_NOT_FOUND'],
    [new StatusReferencedByWorkflowError(), 409, 'Status referenced by workflow', 'STATUS_REFERENCED_BY_WORKFLOW'],
    [new SolvedTransitionRequiresValidatorError(), 422, 'Solved transition requires validator', 'SOLVED_TRANSITION_REQUIRES_VALIDATOR'],
    [new TransitionStatusNotAvailableError(), 422, 'Transition status not available', 'TRANSITION_STATUS_NOT_AVAILABLE'],
    [new ReopenStatusNotReferencedError(), 422, 'Reopen status not referenced', 'REOPEN_STATUS_NOT_REFERENCED'],
    [new CompanyNotFoundError('00000000-0000-7000-8000-0000000000dd'), 404, 'Company not found', 'COMPANY_NOT_FOUND'],
    [new CompanySuggestionNotFoundError(), 404, 'Company suggestion not found', 'COMPANY_SUGGESTION_NOT_FOUND'],
    [new InvalidCompanyDataError('domain'), 422, 'Invalid company data', 'INVALID_COMPANY_DATA'],
    [new FreeEmailDomainNotAllowedError(), 422, 'Free email domain not allowed', 'FREE_EMAIL_DOMAIN_NOT_ALLOWED'],
    [new InvalidCustomerIdentityError('jwksUri'), 422, 'Invalid customer identity', 'INVALID_CUSTOMER_IDENTITY'],
    [new CustomerIssuerTakenError(), 409, 'Customer issuer taken', 'CUSTOMER_ISSUER_TAKEN'],
    [new InvalidIdentityProviderDataError('jwksUri'), 422, 'Invalid identity provider data', 'INVALID_IDENTITY_PROVIDER_DATA'],
    [new IdentityProviderNotFoundError(), 404, 'Identity provider not found', 'IDENTITY_PROVIDER_NOT_FOUND'],
    [new IdentityProviderSlugTakenError('acme-sso'), 409, 'Identity provider slug taken', 'IDENTITY_PROVIDER_SLUG_TAKEN'],
    [new IdentityProviderIssuerTakenError(), 409, 'Identity provider issuer taken', 'IDENTITY_PROVIDER_ISSUER_TAKEN'],
    [new IdentityProviderIssuerImmutableError(), 409, 'Identity provider issuer immutable', 'IDENTITY_PROVIDER_ISSUER_IMMUTABLE'],
    [new IdentityProviderManagedByEnvironmentError(), 409, 'Identity provider managed by environment', 'IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT'],
    [new IdentityProviderLimitReachedError(25), 409, 'Identity provider limit reached', 'IDENTITY_PROVIDER_LIMIT_REACHED'],
    [new LastAdminSignInProviderError(), 409, 'Last admin sign in provider', 'LAST_ADMIN_SIGN_IN_PROVIDER'],
    [new LastSigningInTenantAdminError(), 409, 'Last signing in tenant admin', 'LAST_SIGNING_IN_TENANT_ADMIN'],
    [new CompanyAdministrationNotAllowedError('TENANT_ADMIN'), 403, 'Company administration not allowed', 'COMPANY_ADMINISTRATION_NOT_ALLOWED'],
    [new ContactAdministrationNotAllowedError('PRODUCT_ADMIN'), 403, 'Contact administration not allowed', 'CONTACT_ADMINISTRATION_NOT_ALLOWED'],
    [new CompanyNameTakenError(), 409, 'Company name taken', 'COMPANY_NAME_TAKEN'],
    [new CompanyDomainTakenError(), 409, 'Company domain taken', 'COMPANY_DOMAIN_TAKEN'],
    [new ContactNotFoundError('00000000-0000-7000-8000-0000000000cc'), 404, 'Contact not found', 'CONTACT_NOT_FOUND'],
    [new InvalidContactDataError('email'), 422, 'Invalid contact data', 'INVALID_CONTACT_DATA'],
    [new ContactAlreadyExistsError('EMAIL'), 409, 'Contact already exists', 'CONTACT_ALREADY_EXISTS'],
    [new InvalidTicketDataError('number'), 422, 'Invalid ticket data', 'INVALID_TICKET_DATA'],
    [new TicketNotModifiableError('CLOSED'), 409, 'Ticket not modifiable', 'TICKET_NOT_MODIFIABLE'],
    [new InvalidMessageDataError('body'), 422, 'Invalid message data', 'INVALID_MESSAGE_DATA'],
    [new TicketAlreadyExistsError('EXTERNAL_ID'), 409, 'Ticket already exists', 'TICKET_ALREADY_EXISTS'],
    [new TicketNotFoundError(), 404, 'Ticket not found', 'TICKET_NOT_FOUND'],
    [new OpenTicketNotAllowedError(), 403, 'Open ticket not allowed', 'OPEN_TICKET_NOT_ALLOWED'],
    [new MessageNotAllowedError(), 403, 'Message not allowed', 'MESSAGE_NOT_ALLOWED'],
    [new NoteNotAllowedError(), 403, 'Note not allowed', 'NOTE_NOT_ALLOWED'],
    [new AssignmentNotAllowedError(), 403, 'Assignment not allowed', 'ASSIGNMENT_NOT_ALLOWED'],
    [new AssigneeNotInProductError(), 422, 'Assignee not in product', 'ASSIGNEE_NOT_IN_PRODUCT'],
    [new ProductNotAcceptingTicketsError(), 409, 'Product not accepting tickets', 'PRODUCT_NOT_ACCEPTING_TICKETS'],
    [new TopicNotAvailableError(), 422, 'Topic not available', 'TOPIC_NOT_AVAILABLE'],
    [new TagChangeNotAllowedError(), 403, 'Tag change not allowed', 'TAG_CHANGE_NOT_ALLOWED'],
    [new TagNotAvailableError(), 422, 'Tag not available', 'TAG_NOT_AVAILABLE'],
    [new TicketTagLimitReachedError(50), 422, 'Ticket tag limit reached', 'TICKET_TAG_LIMIT_REACHED'],
    [new CompanyTagNotAvailableError(), 422, 'Company tag not available', 'COMPANY_TAG_NOT_AVAILABLE'],
    [new CompanyTagLimitReachedError(50), 422, 'Company tag limit reached', 'COMPANY_TAG_LIMIT_REACHED'],
    [new RequesterConflictError(), 409, 'Requester conflict', 'REQUESTER_CONFLICT'],
    [new InvalidTransitionError('NOT_IN_WORKFLOW'), 409, 'Invalid transition', 'INVALID_TRANSITION'],
    [new TransitionNotAllowedError(), 403, 'Transition not allowed', 'TRANSITION_NOT_ALLOWED'],
    [new TransitionValidationFailedError('NO_OPEN_ESCALATIONS'), 409, 'Transition validation failed', 'TRANSITION_VALIDATION_FAILED'],
    [new TicketHasOpenDependenciesError([{ ticketId: '00000000-0000-7000-8000-0000000000a1', number: 'TI-1', productId: '00000000-0000-7000-8000-0000000000b1' }]), 409, 'Ticket has open dependencies', 'TICKET_HAS_OPEN_DEPENDENCIES'],
    [new TicketNotDiscardableError('NOT_NEW'), 409, 'Ticket not discardable', 'TICKET_NOT_DISCARDABLE'],
    [new TicketNotRestorableError('WINDOW_EXPIRED'), 409, 'Ticket not restorable', 'TICKET_NOT_RESTORABLE'],
    [new TicketNotReopenableError('NOT_SOLVED'), 409, 'Ticket not reopenable', 'TICKET_NOT_REOPENABLE'],
    [new ConversationClosedError(), 409, 'Conversation closed', 'CONVERSATION_CLOSED'],
    [new SplitNotAllowedError(), 403, 'Split not allowed', 'SPLIT_NOT_ALLOWED'],
    [new MessageNotFoundError(), 404, 'Message not found', 'MESSAGE_NOT_FOUND'],
    [new MessageNotSplittableError('NOT_PUBLIC'), 422, 'Message not splittable', 'MESSAGE_NOT_SPLITTABLE'],
    [new TicketDiscardNotAllowedError(), 403, 'Ticket discard not allowed', 'TICKET_DISCARD_NOT_ALLOWED'],
    [new SubjectChangeNotAllowedError(), 403, 'Subject change not allowed', 'SUBJECT_CHANGE_NOT_ALLOWED'],
    [new InvalidTicketQueryError('cursor'), 422, 'Invalid ticket query', 'INVALID_TICKET_QUERY'],
    [new TicketListNotAllowedError(), 403, 'Ticket list not allowed', 'TICKET_LIST_NOT_ALLOWED'],
    [new TicketNotLinkableError('OTHER_PRODUCT'), 409, 'Ticket not linkable', 'TICKET_NOT_LINKABLE'],
    [new TicketNotUnlinkableError('ORIGIN'), 409, 'Ticket not unlinkable', 'TICKET_NOT_UNLINKABLE'],
    [new TicketNotRelatableError('OTHER_PRODUCT'), 409, 'Ticket not relatable', 'TICKET_NOT_RELATABLE'],
    [new RelationLimitReachedError(), 409, 'Relation limit reached', 'RELATION_LIMIT_REACHED'],
    [new TicketRelationNotAllowedError(), 403, 'Ticket relation not allowed', 'TICKET_RELATION_NOT_ALLOWED'],
    [new InternalRequestTargetNotAvailableError(), 422, 'Internal request target not available', 'INTERNAL_REQUEST_TARGET_NOT_AVAILABLE'],
    [new InternalRequestReplyNotAllowedError(), 403, 'Internal request reply not allowed', 'INTERNAL_REQUEST_REPLY_NOT_ALLOWED'],
    [new TicketsOfSeveralProductsError(), 422, 'Tickets of several products', 'TICKETS_OF_SEVERAL_PRODUCTS'],
    [new NoTransitionToCategoryError(), 409, 'No transition to category', 'NO_TRANSITION_TO_CATEGORY'],
    [new SeveralTransitionsToCategoryError(), 409, 'Several transitions to category', 'SEVERAL_TRANSITIONS_TO_CATEGORY'],
    [new CommonReplyNotFoundError(), 404, 'Common reply not found', 'COMMON_REPLY_NOT_FOUND'],
    [new CommonReplyGroupNotFoundError(), 404, 'Common reply group not found', 'COMMON_REPLY_GROUP_NOT_FOUND'],
    [new CommonReplyNotAllowedError(), 403, 'Common reply not allowed', 'COMMON_REPLY_NOT_ALLOWED'],
    [new CommonReplyCancelNotAllowedError(), 403, 'Common reply cancel not allowed', 'COMMON_REPLY_CANCEL_NOT_ALLOWED'],
    [new ReplyInCommonReplyError(), 409, 'Reply in common reply', 'REPLY_IN_COMMON_REPLY'],
    [new CommonReplyTicketsRefusedError('NOT_IN_GROUP'), 409, 'Common reply tickets refused', 'COMMON_REPLY_TICKETS_REFUSED'],
    // v0.6.0: 422 for every field (it was 400), like the other Zendesk validation errors.
    [new InvalidZendeskImportRunError('start'), 422, 'Invalid Zendesk import run', 'INVALID_ZENDESK_IMPORT_RUN'],
    [new InvalidZendeskImportRunError('startedBy'), 422, 'Invalid Zendesk import run', 'INVALID_ZENDESK_IMPORT_RUN'],
    [new InvalidZendeskImportRunError('createdSince', 'IN_THE_FUTURE'), 422, 'Invalid Zendesk import run', 'INVALID_ZENDESK_IMPORT_RUN'],
  ])('maps %j to %i with its stable code', (error, status, title, code) => {
    expect(problemRowFor(error)).toEqual({ status, title });
    const { problem } = buildProblem({ kind: 'domain', error }, { baseUri: 'https://desk.example.com/problems', instance: '/v1/x' });
    expect(problem).toMatchObject({ status, title, code });
  });

  // ADR-0076 §3: refused tickets of a common reply name the field and the reason, never a ticket.
  it.each(['EMPTY', 'TOO_MANY', 'DUPLICATE', 'NOT_IN_GROUP', 'PENDING_TRIAGE', 'DISCARDED', 'CLOSED'] as const)('names the field and the reason %s of refused common reply tickets', (reason) => {
    const { problem } = buildProblem({ kind: 'domain', error: new CommonReplyTicketsRefusedError(reason) }, { baseUri: 'https://desk.example.com/problems', instance: '/v1/x' });
    expect(problem).toMatchObject({ code: 'COMMON_REPLY_TICKETS_REFUSED', field: 'ticketIds', reason });
  });

  // ADR-0076 §1: a refused relation names the field and the reason, never a value.
  it.each(['SAME_TICKET', 'OTHER_PRODUCT', 'PENDING_TRIAGE', 'DISCARDED', 'CLOSED'] as const)('names the field and the reason %s of a refused relation', (reason) => {
    const { problem } = buildProblem({ kind: 'domain', error: new TicketNotRelatableError(reason) }, { baseUri: 'https://desk.example.com/problems', instance: '/v1/x' });
    expect(problem).toMatchObject({ code: 'TICKET_NOT_RELATABLE', field: 'relatedTicketId', reason });
  });

  // ADR-0118 §2, §5: the refusals of the custom field catalog, each status pinned, naming fields, reasons and ids only.
  it.each([
    [new CustomFieldNotFoundError(), 404, 'CUSTOM_FIELD_NOT_FOUND', {}],
    [new InvalidCustomFieldDataError('condition.values'), 422, 'INVALID_CUSTOM_FIELD_DATA', { field: 'condition.values' }],
    [new CustomFieldKeyTakenError(), 422, 'CUSTOM_FIELD_KEY_TAKEN', { field: 'key' }],
    [new CustomFieldLimitReachedError(20), 422, 'CUSTOM_FIELD_LIMIT_REACHED', { limit: 20 }],
    [new CustomFieldConditionInvalidError('DEPTH'), 422, 'CUSTOM_FIELD_CONDITION_INVALID', { field: 'condition', reason: 'DEPTH' }],
    [new CustomFieldArchivedError(), 409, 'CUSTOM_FIELD_ARCHIVED', {}],
    [new CustomerFormNotAllowedError(), 403, 'CUSTOMER_FORM_NOT_ALLOWED', {}],
    [new CustomerFormRequiresAliasError(), 422, 'CUSTOMER_FORM_REQUIRES_ALIAS', {}],
    [new CustomerFormAliasNotAvailableError(), 422, 'ALIAS_NOT_AVAILABLE', {}],
    [new CustomFieldControlsOthersError('00000000-0000-7000-8000-0000000000aa', 'VALUE_UNKNOWN'), 409, 'CUSTOM_FIELD_CONTROLS_OTHERS', { dependentFieldId: '00000000-0000-7000-8000-0000000000aa' }],
  ])('maps the custom field refusal %j to %i', (error, status, code, members) => {
    const { problem } = buildProblem({ kind: 'domain', error }, { baseUri: 'https://desk.example.com/problems', instance: '/v1/x' });
    expect(problem).toMatchObject({ status, code, ...members });
  });

  // ADR-0118 §3, §10: the refusals of a ticket's custom field values name each key and a fixed reason in `customFieldErrors`, never a value; `errors` stays for validation.
  it.each([
    [new CustomFieldNotAvailableError([{ key: 'project', reason: 'NOT_AVAILABLE' }, { key: 'version', reason: 'REQUIRED' }]), 422, 'CUSTOM_FIELD_NOT_AVAILABLE', { customFieldErrors: [{ key: 'project', reason: 'NOT_AVAILABLE' }, { key: 'version', reason: 'REQUIRED' }] }],
    [new CustomFieldInvalidError([{ key: 'since', reason: 'INVALID_DATE' }]), 422, 'CUSTOM_FIELD_INVALID', { customFieldErrors: [{ key: 'since', reason: 'INVALID_DATE' }] }],
    [new CustomFieldsNotEditableError(), 409, 'CUSTOM_FIELDS_NOT_EDITABLE', {}],
    [new CustomFieldsChangeNotAllowedError(), 403, 'CUSTOM_FIELDS_CHANGE_NOT_ALLOWED', {}],
  ])('maps the ticket custom field refusal %j to %i', (error, status, code, members) => {
    const { problem } = buildProblem({ kind: 'domain', error }, { baseUri: 'https://desk.example.com/problems', instance: '/v1/x' });
    expect(problem).toMatchObject({ status, code, ...members });
    expect(problem).not.toHaveProperty('errors');
  });
});
