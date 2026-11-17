/** The Mongoose model of `csat_survey_facts`, one per tenant location (`TenantModels`). */
export const CSAT_SURVEY_FACT_MODEL = Symbol('CsatSurveyFactModel');
/** `CsatSurveyFactStore`: the CSAT projection of the survey events (ADR-0089 §1). */
export const CSAT_SURVEY_FACT_STORE = Symbol('CsatSurveyFactStore');
/** The Mongoose model of `ticket_dependency_facts`, one per tenant location (`TenantModels`). */
export const TICKET_DEPENDENCY_FACT_MODEL = Symbol('TicketDependencyFactModel');
/** `TicketDependencyFactStore`: the dependency projection of the ticketing events (ADR-0110 §6). */
export const TICKET_DEPENDENCY_FACT_STORE = Symbol('TicketDependencyFactStore');
/** `TicketStatusFactStore`: the status projection of the ticketing events, from which the time in each status is derived (ADR-0114). */
export const TICKET_STATUS_FACT_STORE = Symbol('TicketStatusFactStore');
/** `StatusCategoryLookup`: the category of a status of a product, read through `products` for the status projection (ADR-0114). */
export const STATUS_CATEGORY_LOOKUP = Symbol('StatusCategoryLookup');
