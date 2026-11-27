export const LINEAR_CONNECTION_REPOSITORY = Symbol('LinearConnectionRepository');
export const LINEAR_CONNECTION_ATTEMPTS = Symbol('LinearConnectionAttemptStore');
export const LINEAR_AUTHORIZER = Symbol('LinearAuthorizer');
export const LINEAR_CONNECTION_DEPS = Symbol('LinearConnectionDeps');
/** `LinearAccessTokens`: a valid access token of the organization, for the sync tasks of ADR-0124. */
export const LINEAR_ACCESS_TOKENS = Symbol('LinearAccessTokens');
/** `LinearDirectory`: the teams, projects and workflow states of the connected workspace, over Linear's GraphQL API. */
export const LINEAR_DIRECTORY = Symbol('LinearDirectory');
export const LINEAR_LOOKUPS_DEPS = Symbol('LinearLookupsDeps');
/** `LinearProductLinkRepository`: the Linear link of each product (`linear_product_links`). */
export const LINEAR_PRODUCT_LINK_REPOSITORY = Symbol('LinearProductLinkRepository');
export const LINEAR_PRODUCT_LINK_DEPS = Symbol('LinearProductLinkDeps');
