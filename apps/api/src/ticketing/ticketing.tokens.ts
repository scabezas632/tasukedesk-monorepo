export const TICKET_MODEL = Symbol('TicketModel');
export const TICKET_REPOSITORY = Symbol('TicketRepository');
/** ADR-0095 section 10: the reader of the splits of a ticket, for its view; bound to the Mongo ticket repository, which implements it. */
export const TICKET_SPLITS_READER = Symbol('TicketSplitsReader');
/** `TicketTeamOwnershipReader`: implements the products port `TeamTicketOwnershipReader` (ADR-0025). Bound in products through `TicketStoreModule`. */
export const TICKET_TEAM_OWNERSHIP_READER = Symbol('TicketTeamOwnershipReader');
/** `TicketTopicUsageReader`: implements the products port `TopicTicketUsageReader` (ADR-0115). Bound in products through `TicketStoreModule`. */
export const TICKET_TOPIC_USAGE_READER = Symbol('TicketTopicUsageReader');
/** `UnsentReplySignatureFilesReader`: implements the products port `SignatureFilesInUseReader` (decision D3). Bound in products through `TicketStoreModule`. */
export const TICKET_SIGNATURE_FILES_IN_USE_READER = Symbol('UnsentReplySignatureFilesReader');
export const MESSAGE_MODEL = Symbol('MessageModel');
export const MESSAGE_REPOSITORY = Symbol('MessageRepository');
export const TICKET_COUNTER_MODEL = Symbol('TicketCounterModel');
/** `TicketNumberSequence`: the counter behind `{PREFIX}-{sequence}` (ADR-0018). */
export const TICKET_NUMBER_SEQUENCE = Symbol('TicketNumberSequence');
/** `TicketListReader`: the read side of the list of tickets (docs/04 "Consultas"). */
export const TICKET_LIST_READER = Symbol('TicketListReader');
/** `OpenEscalationsReader`: the validator of golden rule 6 and the escalation window of ADR-0053 §4, bound to the escalations context's reader. */
export const OPEN_ESCALATIONS_READER = Symbol('OpenEscalationsReader');
/** `EscalatedTeamsReader`: the teams that read a ticket through an escalation (ADR-0055 §6), bound to the escalations context's reader. */
export const ESCALATED_TEAMS_READER = Symbol('EscalatedTeamsReader');
/** `CustomerReplyChannel`: the outbound customer port (golden rule 1), injected into `DeliverReply` only. `NotConfiguredReplyChannel` until a mailbox exists (SP-4). */
export const CUSTOMER_REPLY_CHANNEL = Symbol('CustomerReplyChannel');
/** `TicketContactPresenceReader`: implements the contacts port `ContactTicketPresenceReader` (ADR-0032). Bound in contacts through `TicketStoreModule`. */
export const TICKET_CONTACT_PRESENCE_READER = Symbol('TicketContactPresenceReader');
/** `AttachmentStore`: where the bytes of the attachments live (ADR-0049 §1, P10), GridFS or S3 by `ATTACHMENT_STORE`. */
export const ATTACHMENT_STORE = Symbol('AttachmentStore');
export const ATTACHMENT_MODEL = Symbol('AttachmentModel');
/** `AttachmentRepository`: the `attachments` collection, what each file of a message is (ADR-0049 §1). */
export const ATTACHMENT_REPOSITORY = Symbol('AttachmentRepository');
/** `MalwareScanner`: the optional antivirus (ADR-0049 §5): `NoOpMalwareScanner`, or ClamAV when the installation chooses it (ADR-0193 §1). */
export const MALWARE_SCANNER = Symbol('MalwareScanner');
/** `MongoHeldAttachments`: the gauge of the files the antivirus holds (ADR-0193 §7). */
export const HELD_ATTACHMENTS_GAUGE = Symbol('HeldAttachmentsGauge');
/** `RateLimiter`: the uploads of each customer from the widget (ADR-0111 §3), counted in Mongo for every replica. */
export const CUSTOMER_UPLOAD_RATE_LIMITER = Symbol('CustomerUploadRateLimiter');
/** `TriageQueueReader`: the read side of the triage queue of the organization (ADR-0018). */
export const TRIAGE_QUEUE_READER = Symbol('TriageQueueReader');
export const EMAIL_CONVERSATION_REPOSITORY = Symbol('EmailConversationRepository');
/** `MailboxModeGate`: whether a mailbox is READ_ONLY (decision of 2026-10-12); the e-mail context plugs its own into the switchable default. */
export const MAILBOX_MODE_GATE = Symbol('MailboxModeGate');
/** `ProductMailboxDirectory`: whether a product's own mailbox is connected (ADR-0095 §2); the e-mail context plugs its own into the switchable default, which fails closed. */
export const PRODUCT_MAILBOX_DIRECTORY = Symbol('ProductMailboxDirectory');
/** `SystemNoticeChannel`: the system notice port (golden rule 1, ADR-0035 §4, ADR-0050 §5), injected into `SendSystemNotice` only; the e-mail context plugs its own in. */
export const SYSTEM_NOTICE_CHANNEL = Symbol('SystemNoticeChannel');
/** `SupportAddressDirectory`: the installation's mailbox addresses, which a notice never answers (ADR-0048 §5); the e-mail context plugs its own in. */
export const SUPPORT_ADDRESS_DIRECTORY = Symbol('SupportAddressDirectory');
/** `SystemNoticeLog` and `SystemNoticeQuota`: one notice per ticket and kind, and the per-address limit (ADR-0050 §4.4-4.5). */
export const SYSTEM_NOTICE_LOG = Symbol('SystemNoticeLog');
/** ADR-0145 §3: what the customer of each ticket was asked for. */
export const FIELD_REQUEST_LOG = Symbol('FieldRequestLog');
/** ADR-0145 §9: the short token of a request's link, which request each one is of, and how many times one address may open its page. */
export const FIELD_REQUEST_TOKENS = Symbol('FieldRequestTokens');
export const FIELD_REQUEST_LINK_STORE = Symbol('FieldRequestLinkStore');
/** ADR-0145 §5: the link of a request, made when its e-mail is sent. */
export const FIELD_REQUEST_LINK = Symbol('FieldRequestLink');
export const FIELD_REQUEST_RATE_LIMITER = Symbol('FieldRequestRateLimiter');
export const SYSTEM_NOTICE_QUOTA = Symbol('SystemNoticeQuota');
/** `SlaTermsDirectory` (ADR-0058): the product's customer SLA as the clocks of its tickets read it, from the products port `ProductSlaReader`. */
export const TICKET_SLA_TERMS_DIRECTORY = Symbol('TicketSlaTermsDirectory');
export const TICKET_ACTIVITY_MODEL = Symbol('TicketActivityModel');
/** `TicketActivityStore`: `ticket_activity`, the history of each ticket projected from the outbox (ADR-0067 §6). */
export const TICKET_ACTIVITY_STORE = Symbol('TicketActivityStore');
/** Implements installation's `AttachmentExpiryPreview` (ADR-0072 §10) with the count of the expiry. */
export const ATTACHMENT_EXPIRY_PREVIEW = Symbol('AttachmentExpiryPreview');
/** `AttachmentRetentionReader` (ADR-0072 §5): the retention policy of a product, read from the installation context. */
export const ATTACHMENT_RETENTION_READER = Symbol('AttachmentRetentionReader');
export const TICKET_RELATION_MODEL = Symbol('TicketRelationModel');
/** `TicketRelationRepository`: `ticket_relations`, tickets related without an escalation (ADR-0076 §1). */
export const TICKET_RELATION_REPOSITORY = Symbol('TicketRelationRepository');
export const TICKET_DEPENDENCY_MODEL = Symbol('TicketDependencyModel');
export const TICKET_MIGRATION_MODEL = Symbol('TicketMigrationModel');
/** `TicketMigrationRepository`: `ticket_migrations`, the passes of tickets to the current version of a workflow (ADR-0142). */
export const TICKET_MIGRATION_REPOSITORY = Symbol('TicketMigrationRepository');
/** `TicketDependencyRepository`: `ticket_dependencies`, an origin ticket waiting on a ticket of another product (ADR-0110 §3). */
export const TICKET_DEPENDENCY_REPOSITORY = Symbol('TicketDependencyRepository');
/** `RequesterAgentDirectory` (ADR-0110 §2): an agent as the requester of an internal request. */
export const TICKET_REQUESTER_AGENT_DIRECTORY = Symbol('TicketRequesterAgentDirectory');
/** The ports of `OpenInternalRequest` (`OpenInternalRequestDeps`). */
export const OPEN_INTERNAL_REQUEST_DEPS = Symbol('OpenInternalRequestDeps');
/** ADR-0110 §4, §5: what `ListTicketDependencies` and `GetTicketDependencyOrigin` read. */
export const TICKET_DEPENDENCY_READ_DEPS = Symbol('TicketDependencyReadDeps');
/** The ports the use cases of related tickets share (`TicketRelationDeps`). */
export const RELATED_TICKETS_DEPS = Symbol('RelatedTicketsDeps');
export const COMMON_REPLY_MODEL = Symbol('CommonReplyModel');
/** `CommonReplyRepository`: `common_replies`, the record of each common reply (ADR-0076 §4). */
export const COMMON_REPLY_REPOSITORY = Symbol('CommonReplyRepository');
/** `EscalationGroupReader`: the tickets an escalation links, for a common reply (ADR-0076 §3), bound to the escalations context's reader. */
export const ESCALATION_GROUP_READER = Symbol('EscalationGroupReader');
/** `ZendeskImportServices`: what the `import zendesk` command needs from the application (ADR-0078 §1). */
export const ZENDESK_IMPORT_SERVICES = Symbol('ZendeskImportServices');
export const ZENDESK_IMPORT_RUN_MODEL = Symbol('ZendeskImportRunModel');
export const ZENDESK_IMPORT_ITEM_MODEL = Symbol('ZendeskImportItemModel');
/** `ZendeskImportRunRepository`: `zendesk_import_runs`, the runs of the Zendesk import of each organization (ADR-0079 §4). */
export const ZENDESK_IMPORT_RUN_REPOSITORY = Symbol('ZendeskImportRunRepository');
/** `ZendeskImportItemRepository`: `zendesk_import_items`, one item per run and Zendesk ticket (ADR-0079 §4). */
export const ZENDESK_IMPORT_ITEM_REPOSITORY = Symbol('ZendeskImportItemRepository');
/** `ZendeskRunConnections`: where a run finds the Zendesk account of its organization (ADR-0079 §2). */
export const ZENDESK_RUN_CONNECTIONS = Symbol('ZendeskRunConnections');
export const ZENDESK_IMPORT_CONNECTION_MODEL = Symbol('ZendeskImportConnectionModel');
/** ZendeskImportConnectionRepository (ADR-0079 §2): the organization's sealed Zendesk connection. */
export const ZENDESK_IMPORT_CONNECTION_REPOSITORY = Symbol('ZendeskImportConnectionRepository');
/** ZendeskAccount: the read-only calls of the connection (test, catalog). */
export const ZENDESK_ACCOUNT = Symbol('ZendeskAccount');
/** The `fetch` the Zendesk connection reaches Zendesk with (tests answer it locally, no network). */
export const ZENDESK_FETCH = Symbol('ZendeskFetch');
export const ZENDESK_IMPORT_SETUP_MODEL = Symbol('ZendeskImportSetupModel');
/** ADR-0079 §3: the setup (mapping) of the Zendesk import of the organization of the context. */
export const ZENDESK_IMPORT_SETUP_REPOSITORY = Symbol('ZendeskImportSetupRepository');
/** ADR-0079 §5: the runs of the organization as the panel lists them (the run repository's own reader). */
export const ZENDESK_IMPORT_RUN_READER = Symbol('ZendeskImportRunReader');
/** ADR-0079 §5: the items of a run a page at a time (the item repository's own reader). */
export const ZENDESK_IMPORT_ITEM_READER = Symbol('ZendeskImportItemReader');
/** ADR-0082 §2: the located model of `ticket_search_settings`, one document per organization. */
export const TICKET_SEARCH_SETTINGS_MODEL = Symbol('TicketSearchSettingsModel');
/** ADR-0082 §2: the engine the organization searches tickets with. */
export const TICKET_SEARCH_SETTINGS = Symbol('TicketSearchSettings');
/** ADR-0082 §2: the Atlas Search indexes of the tickets where the tenant in context lives. */
export const SEARCH_INDEX_CATALOG = Symbol('SearchIndexCatalog');
/** ADR-0082 §1: the ticket search over MongoDB's text indexes (always there, the fallback). */
export const TEXT_TICKET_SEARCH = Symbol('TextTicketSearch');
/** ADR-0082 §1: the ticket search over Atlas Search, used once the organization chose it and its index is `READY`. */
export const ATLAS_TICKET_SEARCH = Symbol('AtlasTicketSearch');
/** `AutomationRuleNoticeTemplates`, bound by `AutomationRuleStoreModule`: the template of a rule's customer notice (`AutomationNoticeTemplateDirectory`). */
export const AUTOMATION_NOTICE_TEMPLATE_DIRECTORY = Symbol('AutomationNoticeTemplateDirectory');
/** `AutomationPrecreatedNoticeRules`, bound by `AutomationRuleStoreModule`: the rules a product's old notices became (`PrecreatedNoticeRuleDirectory`). */
export const PRECREATED_NOTICE_RULE_DIRECTORY = Symbol('PrecreatedNoticeRuleDirectory');
/** `AutomationTicketLimitReaderAdapter`, bound by `AutomationRuleStoreModule`: whether a ticket reached the automation change limit (`AutomationTicketLimitReader`). */
export const TICKET_AUTOMATION_LIMIT_READER = Symbol('TicketAutomationLimitReader');
/** What the e-mail context reads of the mail of a ticket to remove it (`TicketMails`, ADR-0191 §7). */
export const TICKET_MAILS = Symbol('TicketMails');
