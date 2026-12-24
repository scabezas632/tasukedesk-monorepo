export const PRODUCT_MODEL = Symbol('ProductModel');
export const TEAM_MODEL = Symbol('TeamModel');
export const PRODUCT_REPOSITORY = Symbol('ProductRepository');
/** `MongoProductReader`: the read side of the products (list and detail for the administrators). */
export const PRODUCT_READER = Symbol('ProductReader');
/** `MongoTeamReader`: the read side of the teams (the list of a product and the detail of a team, for its PRODUCT_ADMIN). */
export const TEAM_READER = Symbol('TeamReader');
export const TOPIC_READER = Symbol('TopicReader');
/** `InternalRequestTargetsReader` (ADR-0110 §2): the products of the organization that receive internal requests, with their active topics. */
export const INTERNAL_REQUEST_TARGETS_READER = Symbol('InternalRequestTargetsReader');
/** `TicketMoveTargetsReader` (ADR-0095 section 2): the products of the organization that take tickets, with their active topics. */
export const TICKET_MOVE_TARGETS_READER = Symbol('TicketMoveTargetsReader');
export const WORKFLOW_READER = Symbol('WorkflowReader');
export const TEAM_REPOSITORY = Symbol('TeamRepository');
export const STATUS_CATALOG_MODEL = Symbol('StatusCatalogModel');
export const STATUS_CATALOG_REPOSITORY = Symbol('StatusCatalogRepository');
export const WORKFLOW_MODEL = Symbol('WorkflowModel');
export const WORKFLOW_REPOSITORY = Symbol('WorkflowRepository');
export const WORKFLOW_CANVAS_LAYOUT_MODEL = Symbol('WorkflowCanvasLayoutModel');
/** `WorkflowCanvasLayoutRepository` (ADR-0093): where the nodes of each product's workflow canvas sit. */
export const WORKFLOW_CANVAS_LAYOUT_REPOSITORY = Symbol('WorkflowCanvasLayoutRepository');
export const TOPIC_TREE_MODEL = Symbol('TopicTreeModel');
export const TOPIC_TREE_REPOSITORY = Symbol('TopicTreeRepository');
export const CUSTOM_FIELD_CATALOG_MODEL = Symbol('CustomFieldCatalogModel');
export const CUSTOM_FIELD_CATALOG_REPOSITORY = Symbol('CustomFieldCatalogRepository');
export const ORGANIZATION_CUSTOM_FIELD_CATALOG_MODEL = Symbol('OrganizationCustomFieldCatalogModel');
/** `OrganizationCustomFieldCatalogRepository` (ADR-0120 §1): the custom field definitions an organization's products share. */
export const ORGANIZATION_CUSTOM_FIELD_CATALOG_REPOSITORY = Symbol('OrganizationCustomFieldCatalogRepository');
/** ADR-0120 §5 «Unificar»: the unifications of a product's field into an organization field. */
export const CUSTOM_FIELD_UNIFICATION_MODEL = Symbol('CustomFieldUnificationModel');
export const CUSTOM_FIELD_UNIFICATION_REPOSITORY = Symbol('CustomFieldUnificationRepository');
/** `CustomFieldUnificationTickets` (ADR-0120 §5): implemented by the ticketing context, from its `TicketStoreModule`. */
export const CUSTOM_FIELD_UNIFICATION_TICKETS = Symbol('CustomFieldUnificationTickets');
/** `CustomFieldUnificationAutomations` (ADR-0120 §5): implemented by the automations context, from its `AutomationRuleStoreModule`. */
export const CUSTOM_FIELD_UNIFICATION_AUTOMATIONS = Symbol('CustomFieldUnificationAutomations');
export const TAG_CATALOG_MODEL = Symbol('TagCatalogModel');
export const TAG_CATALOG_REPOSITORY = Symbol('TagCatalogRepository');
export const COMPANY_TAG_ASSIGNMENT_MODEL = Symbol('CompanyTagAssignmentModel');
/** `CompanyTagAssignments` (ADR-0091 §3): the tags each company has in a product. */
export const COMPANY_TAG_ASSIGNMENTS = Symbol('CompanyTagAssignments');
/** `AgentProductAccessQuery`: implemented by the identity context (its `AgentStoreModule` provides it). */
export const AGENT_PRODUCT_ACCESS = Symbol('AgentProductAccess');
/** `ProductOwnerGrant` (ADR-0030): implemented by the identity context (its `AgentStoreModule` provides it). */
export const PRODUCT_OWNER_GRANT = Symbol('ProductOwnerGrant');
/** `TeamTicketOwnershipReader`: implemented by the ticketing context (`TicketTeamOwnershipReader`, from its `TicketStoreModule`). */
export const TEAM_TICKET_OWNERSHIP_READER = Symbol('TeamTicketOwnershipReader');
/** `TopicTicketUsageReader` (ADR-0115): implemented by the ticketing context (`TicketTopicUsageReader`, from its `TicketStoreModule`). */
export const TOPIC_TICKET_USAGE_READER = Symbol('TopicTicketUsageReader');
/** `TopicCannedResponseReferences` (ADR-0115): implemented by the canned-responses context (`CannedResponseTopicReferences`), bound by its `CannedResponseStoreModule`. */
export const TOPIC_CANNED_RESPONSE_REFERENCES = Symbol('TopicCannedResponseReferences');
/** `TopicArticleReferences` (ADR-0170 §1): implemented by the knowledge context (`ArticleTopicReferences`), bound by its `KnowledgeStoreModule`. */
export const TOPIC_ARTICLE_REFERENCES = Symbol('TopicArticleReferences');
/** `ArticleSuggestionSwitch` (ADR-0170 §4): implemented by the knowledge context (`KnowledgeArticleSuggestionSwitch`), bound by its `KnowledgeStoreModule`. */
export const ARTICLE_SUGGESTION_SWITCH = Symbol('ArticleSuggestionSwitch');
/** `TopicAutomationRuleReferences` (ADR-0115): implemented by the automations context (`AutomationRuleTopicReferences`), bound by its `AutomationRuleStoreModule`. */
export const TOPIC_AUTOMATION_RULE_REFERENCES = Symbol('TopicAutomationRuleReferences');
/** `AliasAutomationRuleReferences` (ADR-0116 §14): the same automations adapter, bound by its `AutomationRuleStoreModule`, for the group use cases that remove aliases. */
export const ALIAS_AUTOMATION_RULE_REFERENCES = Symbol('AliasAutomationRuleReferences');
/** `WorkflowAutomationRules` (ADR-0144 §5): implemented by the automations context (`AutomationRuleWorkflowCheck`), bound by its `AutomationRuleStoreModule`. */
export const WORKFLOW_AUTOMATION_RULES = Symbol('WorkflowAutomationRules');
/** `SignatureFilesInUseReader`: implemented by the ticketing context (`UnsentReplySignatureFilesReader`, from its `TicketStoreModule`). */
export const SIGNATURE_FILES_IN_USE_READER = Symbol('SignatureFilesInUseReader');
/** What products offers identity: an implementation of identity's `TeamMembershipReader`. */
export const TEAM_MEMBERSHIP_DIRECTORY = Symbol('TeamMembershipDirectory');
/** What products offers identity: an implementation of identity's `ProductExistenceQuery`. */
export const PRODUCT_EXISTENCE_DIRECTORY = Symbol('ProductExistenceDirectory');
/** What products offers contacts: an implementation of contacts' `CustomerIdentityLookup` (ADR-0023). */
export const CUSTOMER_IDENTITY_DIRECTORY = Symbol('CustomerIdentityDirectory');
/** What products offers ticketing: implementations of ticketing's `ProductIntakeDirectory`, `TopicDirectory`, `StatusDirectory` and `TeamDirectory`. */
export const TICKET_INTAKE_DIRECTORY = Symbol('TicketIntakeDirectory');
export const TICKET_TOPIC_DIRECTORY = Symbol('TicketTopicDirectory');
/** What products offers ticketing: an implementation of ticketing's `ProductActivityDirectory` (ADR-0115 §4), whether a product was deactivated. */
export const TICKET_PRODUCT_ACTIVITY_DIRECTORY = Symbol('TicketProductActivityDirectory');
/** What products offers ticketing: an implementation of ticketing's `InternalRequestTargetDirectory` (ADR-0110 §2), whether a product receives internal requests. */
export const TICKET_INTERNAL_REQUEST_TARGET_DIRECTORY = Symbol('TicketInternalRequestTargetDirectory');
/** What products offers ticketing: an implementation of ticketing's `TagDirectory` (ADR-0091 §2), the active tags of a product's catalog. */
export const TICKET_TAG_DIRECTORY = Symbol('TicketTagDirectory');
/** What products offers ticketing: an implementation of ticketing's `CompanyTagDirectory` (ADR-0091 §4), the tags a company has in a product now. */
export const TICKET_COMPANY_TAG_DIRECTORY = Symbol('TicketCompanyTagDirectory');
export const TICKET_STATUS_DIRECTORY = Symbol('TicketStatusDirectory');
export const TICKET_TEAM_DIRECTORY = Symbol('TicketTeamDirectory');
/** `EscalationTeamDirectory`: implements the escalations port (a team's product, level and members). */
export const ESCALATION_TEAM_DIRECTORY = Symbol('EscalationTeamDirectory');
/** `ReplySettingsDirectory`: how the replies of a product leave (ADR-0048 §8), for `ReplyToCustomer`. */
export const TICKET_REPLY_SETTINGS_DIRECTORY = Symbol('TicketReplySettingsDirectory');
/** `PublicPageAppearanceDirectory` (ADR-0145 §6): the look of the public pages of a product, its widget's. */
export const TICKET_PUBLIC_PAGE_APPEARANCE_DIRECTORY = Symbol('TicketPublicPageAppearanceDirectory');
/** `ProductSlaReader` (ADR-0058): the effective SLA of a product, offered to the clocks of ticketing and escalations (no consumer yet). */
export const PRODUCT_SLA_READER = Symbol('ProductSlaReader');
/** `ProductPolicySlaReader` (ADR-0060): the SLA a clock starts with for a company (its policy in the product, else the default); for the clocks of ticketing and escalations. */
export const PRODUCT_POLICY_SLA_READER = Symbol('ProductPolicySlaReader');
export const COMPANY_SLA_ASSIGNMENT_MODEL = Symbol('CompanySlaAssignmentModel');
/** `CompanySlaAssignments` (ADR-0060 §3): which policy of a product each company has. */
export const COMPANY_SLA_ASSIGNMENTS = Symbol('CompanySlaAssignments');
/** `SlaCompanyDirectory` (ADR-0060 §3): the companies of the organization, over the contacts context (bound in `ProductsHttpModule`, which imports it). */
export const SLA_COMPANY_DIRECTORY = Symbol('SlaCompanyDirectory');
/** What products offers ticketing: an implementation of ticketing's `WorkflowDirectory` (the edges of the version a ticket runs on). */
export const TICKET_WORKFLOW_DIRECTORY = Symbol('TicketWorkflowDirectory');
/** `WorkflowMigrationDirectory` (ADR-0142): the current version of a product's workflow and what each of its statuses is for a pass of tickets, asked by ticketing. */
export const TICKET_WORKFLOW_MIGRATION_DIRECTORY = Symbol('TicketWorkflowMigrationDirectory');
/** What products offers ticketing: an implementation of ticketing's `TriageDirectory` (the products a triage ticket can go to). */
export const TICKET_TRIAGE_DIRECTORY = Symbol('TicketTriageDirectory');
export const SIGNATURE_ATTACHMENT_MODEL = Symbol('SignatureAttachmentModel');
/** `SignatureAttachmentRepository` (ADR-0087 §5): the rows of the files of a product's signature; exported for ticketing's delivery of a reply (task T5). */
export const SIGNATURE_ATTACHMENT_REPOSITORY = Symbol('SignatureAttachmentRepository');
/** `SignatureFileStore` (ADR-0087 §5): the bytes of the signature's files, over ticketing's attachment store (bound in `ProductsHttpModule`, which imports it). */
export const SIGNATURE_FILE_STORE = Symbol('SignatureFileStore');
/** `SignatureAttachmentDeps`: what the use cases of the signature's files share (bound in `ProductsHttpModule`). */
export const SIGNATURE_ATTACHMENT_DEPS = Symbol('SignatureAttachmentDeps');
/** What products offers installation: an implementation of its `SignatureFileExpiryPreview` (ADR-0072 §10: the signature files the retention preview counts). */
export const SIGNATURE_FILE_EXPIRY_PREVIEW = Symbol('SignatureFileExpiryPreview');
/** What products offers installation: an implementation of its `ProductWidgetAppearances` (ADR-0107 §22: every product's own options, checked on an organization change). */
export const PRODUCT_WIDGET_APPEARANCES = Symbol('ProductWidgetAppearances');
/** `OrganizationWidgetAppearanceReader` (ADR-0107 §22): the organization's widget options, over installation's `WidgetAppearanceSettings`. */
export const ORGANIZATION_WIDGET_APPEARANCE_READER = Symbol('OrganizationWidgetAppearanceReader');
/** `WidgetAppearanceRevision` (ADR-0107 §22): the per-tenant revision a product's save bumps, kept on installation's `WidgetAppearanceSettings` document. */
export const WIDGET_APPEARANCE_REVISION = Symbol('WidgetAppearanceRevision');
/** The flood guard of the public widget appearance read (ADR-0107 §18), per client address: a `RateLimiter` of its own. */
export const WIDGET_APPEARANCE_RATE_LIMITER = Symbol('WidgetAppearanceRateLimiter');
/** `WidgetLogoStore` (ADR-0107 §21): the widget logos, in the attachments' file store, in a space of their own. */
export const WIDGET_LOGO_STORE = Symbol('WidgetLogoStore');
/** `WidgetLogoNormalizer` (ADR-0107 §21): the checks and the re-encoding of an uploaded logo. */
export const WIDGET_LOGO_NORMALIZER = Symbol('WidgetLogoNormalizer');
/** The flood guard of the public widget logos (ADR-0107 §21), per client address: a `RateLimiter` of its own. */
export const WIDGET_LOGO_RATE_LIMITER = Symbol('WidgetLogoRateLimiter');
/** `WidgetLogoUrls` (ADR-0107 §21): the public URL of a logo, on the API's public URL. */
export const WIDGET_LOGO_URLS = Symbol('WidgetLogoUrls');
/** `ProductDataErasers` (ADR-0115 §3): every context's eraser of a deleted product's data, from `ProductErasureModule`. */
export const PRODUCT_DATA_ERASERS = Symbol('ProductDataErasers');
/** `ProductTicketUsageReader` (ADR-0115 §3): implemented by the ticketing context (`TicketProductUsageReader`, from its `TicketStoreModule`). */
export const PRODUCT_TICKET_USAGE_READER = Symbol('ProductTicketUsageReader');
/** `ProductEscalationUsageReader` (ADR-0115 §3): implemented by the escalations context (`EscalationProductUsageReader`, from its `EscalationStoreModule`). */
export const PRODUCT_ESCALATION_USAGE_READER = Symbol('ProductEscalationUsageReader');
/** `ProductMemberReader` (ADR-0115 §3): implemented by the identity context (`AgentProductMembers`, from its `AgentStoreModule`). */
export const PRODUCT_MEMBER_READER = Symbol('ProductMemberReader');
/** `ProductsOwnCollections` (ADR-0115 §3): the products context's collections of a product, for its eraser (registered by `ProductsHttpModule`). */
export const PRODUCTS_OWN_COLLECTIONS = Symbol('ProductsOwnCollections');
/** ADR-0116: the product groups of the organization (the `product_groups` collection) and their repository, which writes their entries in the global directory. */
export const PRODUCT_GROUP_MODEL = Symbol('ProductGroupModel');
export const PRODUCT_GROUP_REPOSITORY = Symbol('ProductGroupRepository');
/** ADR-0116 §13: the current members of a group (`MongoGroupMembershipDirectory`), ticketing's `TicketGroupMembershipDirectory` and the products' `ProductGroupMembershipReader` (the destinations of a move). */
export const GROUP_MEMBERSHIP_DIRECTORY = Symbol('GroupMembershipDirectory');
/** ADR-0116 §9: the alias a customer of a group chose (`ProductsAliasDirectory`), ticketing's `TicketAliasDirectory` (OpenTicket). */
export const TICKET_ALIAS_DIRECTORY = Symbol('TicketAliasDirectory');
/** ADR-0118 §3-§5: `ProductsCustomFieldFormDirectory`, the custom field form of a ticket from a product's catalog and topic tree (ticketing's `CustomFieldFormDirectory`). */
export const TICKET_CUSTOM_FIELD_FORM_DIRECTORY = Symbol('TicketCustomFieldFormDirectory');
/** ADR-0118 §8 over ADR-0044: `ProductsWidgetOriginDirectory`, the origins a product's or a group's widget allows (ticketing's `WidgetOriginDirectory`, OpenTicket). */
export const TICKET_WIDGET_ORIGIN_DIRECTORY = Symbol('TicketWidgetOriginDirectory');
/** `McpContentDelegation` (ADR-0104 §7): the organization's flag that lets a PRODUCT_ADMIN turn the MCP content of their products on and off (installation's switch). */
export const MCP_CONTENT_DELEGATION = Symbol('McpContentDelegation');
/** `McpActionsDelegation` (ADR-0153 §5): the organization's flag that lets a PRODUCT_ADMIN turn the MCP actions of their products on and off (installation's switch). */
export const MCP_ACTIONS_DELEGATION = Symbol('McpActionsDelegation');
