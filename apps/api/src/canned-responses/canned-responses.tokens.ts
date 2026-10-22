export const CANNED_RESPONSE_MODEL = Symbol('CannedResponseModel');
/** `MongoCannedResponseRepository`: the quick replies of ADR-0078 (`CannedResponseRepository`). */
export const CANNED_RESPONSE_REPOSITORY = Symbol('CannedResponseRepository');
/** `ProductsCannedResponseTeamDirectory`, bound by `ProductsModule`: a team's product and level (`CannedResponseTeamDirectory`). */
export const CANNED_RESPONSE_TEAM_DIRECTORY = Symbol('CannedResponseTeamDirectory');
/** `ProductsCannedResponseTopicDirectory`, bound by `ProductsModule`: whether topics are active topics of a product (`CannedResponseTopicDirectory`). */
export const CANNED_RESPONSE_TOPIC_DIRECTORY = Symbol('CannedResponseTopicDirectory');
/** The dependencies every administration use case of a quick reply shares (`CannedResponseAdministrationDeps`). */
export const CANNED_RESPONSE_ADMINISTRATION_DEPS = Symbol('CannedResponseAdministrationDeps');
