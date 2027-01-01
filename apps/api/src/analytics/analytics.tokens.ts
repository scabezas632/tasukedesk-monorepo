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
/** `SupportTicketCountsReader`: what the support indicators ask of the tickets, implemented by ticketing (ADR-0164). */
export const SUPPORT_TICKET_COUNTS_READER = Symbol('SupportTicketCountsReader');
/** `SupportEscalationsReader`: what the support indicators ask of the escalations, implemented by the escalations context (ADR-0164). */
export const SUPPORT_ESCALATIONS_READER = Symbol('SupportEscalationsReader');
/** `ResolutionTicketsReader`: what the resolution indicators ask of the tickets, implemented by ticketing (ADR-0165). */
export const RESOLUTION_TICKETS_READER = Symbol('ResolutionTicketsReader');
/** `ReportTicketsReader`: what the report dashboards ask of the tickets, implemented by ticketing (ADR-0192 §5). */
export const REPORT_TICKETS_READER = Symbol('ReportTicketsReader');
/** `ReportEscalationsReader`: what the report dashboards ask of the escalations, implemented by escalations (ADR-0192 §5). */
export const REPORT_ESCALATIONS_READER = Symbol('ReportEscalationsReader');
/** The Mongoose model of `report_dashboards`, one per tenant location (`TenantModels`). */
export const REPORT_DASHBOARD_MODEL = Symbol('ReportDashboardModel');
/** `ReportDashboardRepository`: the report dashboards of each product (ADR-0192). */
export const REPORT_DASHBOARD_REPOSITORY = Symbol('ReportDashboardRepository');
/** The Mongoose model of `report_dashboard_seeds`, one per tenant location (`TenantModels`). */
export const REPORT_DASHBOARD_SEED_MODEL = Symbol('ReportDashboardSeedModel');
/** `ReportDashboardSeeds`: the products that got their initial report dashboard (ADR-0192 §7). */
export const REPORT_DASHBOARD_SEEDS = Symbol('ReportDashboardSeeds');
/** The Mongoose model of `organization_report_dashboards`, one per tenant location (`TenantModels`). */
export const ORGANIZATION_REPORT_DASHBOARD_MODEL = Symbol('OrganizationReportDashboardModel');
/** `OrganizationReportDashboardRepository`: the report dashboards of several products (ADR-0192 §8). */
export const ORGANIZATION_REPORT_DASHBOARD_REPOSITORY = Symbol('OrganizationReportDashboardRepository');
/** `ReportCompanyNames`: what the report dashboards ask of the companies, implemented by contacts (ADR-0192 §5). */
export const REPORT_COMPANY_NAMES = Symbol('ReportCompanyNames');
