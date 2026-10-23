export const CANNED_RESPONSE_MODEL = Symbol('CannedResponseModel');
export const CANNED_RESPONSE_ATTACHMENT_MODEL = Symbol('CannedResponseAttachmentModel');
/** `MongoCannedResponseAttachmentRepository`: the rows of the quick replies' own files (`CannedResponseAttachmentRepository`, ADR-0078 §7). */
export const CANNED_RESPONSE_ATTACHMENT_REPOSITORY = Symbol('CannedResponseAttachmentRepository');
/** `TicketingCannedResponseFiles`, bound by `TicketingModule`: the bytes of those files in the attachment store, checked by ADR-0049 (`CannedResponseFileStore`). */
export const CANNED_RESPONSE_FILE_STORE = Symbol('CannedResponseFileStore');
/** `TicketingCannedResponseAttachmentCopier`, bound by `TicketingModule`: those files copied into pending uploads of a ticket (`CannedResponseAttachmentCopier`). */
export const CANNED_RESPONSE_ATTACHMENT_COPIER = Symbol('CannedResponseAttachmentCopier');
/** `MongoCannedResponseRepository`: the quick replies of ADR-0078 (`CannedResponseRepository`). */
export const CANNED_RESPONSE_REPOSITORY = Symbol('CannedResponseRepository');
/** `ProductsCannedResponseTeamDirectory`, bound by `ProductsModule`: a team's product and level (`CannedResponseTeamDirectory`). */
export const CANNED_RESPONSE_TEAM_DIRECTORY = Symbol('CannedResponseTeamDirectory');
/** `ProductsCannedResponseTopicDirectory`, bound by `ProductsModule`: whether topics are active topics of a product (`CannedResponseTopicDirectory`). */
export const CANNED_RESPONSE_TOPIC_DIRECTORY = Symbol('CannedResponseTopicDirectory');
/** The dependencies every administration use case of a quick reply shares (`CannedResponseAdministrationDeps`). */
export const CANNED_RESPONSE_ADMINISTRATION_DEPS = Symbol('CannedResponseAdministrationDeps');
/** `ProductsCannedResponseProductDirectory`, bound by `ProductsModule`: a product's name (`CannedResponseProductDirectory`). */
export const CANNED_RESPONSE_PRODUCT_DIRECTORY = Symbol('CannedResponseProductDirectory');
/** `TicketingCannedResponseTargets`, bound by `TicketingModule`: the ticket a composer writes on (`CannedResponseTargetDirectory`). */
export const CANNED_RESPONSE_TARGET_DIRECTORY = Symbol('CannedResponseTargetDirectory');
/** `AuditCannedResponseHistory`, bound by `AuditModule`: the audit entries of a quick reply (`CannedResponseHistory`). */
export const CANNED_RESPONSE_HISTORY = Symbol('CannedResponseHistory');
/** The dependencies the picker, the render and the reads of quick replies share (`CannedResponseReadingDeps`). */
export const CANNED_RESPONSE_READING_DEPS = Symbol('CannedResponseReadingDeps');
