export const AUTOMATION_RULE_MODEL = Symbol('AutomationRuleModel');
export const AUTOMATION_RULE_ORDER_MODEL = Symbol('AutomationRuleOrderModel');
/** ADR-0085 §5: the tombstones deleted rules leave (`automation_rule_tombstones`). */
export const AUTOMATION_RULE_TOMBSTONE_MODEL = Symbol('AutomationRuleTombstoneModel');
/** `MongoAutomationRuleRepository`: the rules of ADR-0085 (`AutomationRuleRepository`). */
export const AUTOMATION_RULE_REPOSITORY = Symbol('AutomationRuleRepository');
/** `MongoAutomationRuleOrderRepository`: the ordered list of each product's rules (`AutomationRuleOrderRepository`). */
export const AUTOMATION_RULE_ORDER_REPOSITORY = Symbol('AutomationRuleOrderRepository');
/** `ProductsAutomationDirectory`, bound by `ProductsModule`: the topics, statuses and teams of a product (`AutomationProductDirectory`). */
export const AUTOMATION_PRODUCT_DIRECTORY = Symbol('AutomationProductDirectory');
/** `CannedResponsesAutomationQuickReplyDirectory`, bound by `CannedResponseStoreModule`: whether a quick reply is an active product reply (`AutomationQuickReplyDirectory`). */
export const AUTOMATION_QUICK_REPLY_DIRECTORY = Symbol('AutomationQuickReplyDirectory');
/** The dependencies every administration use case of a rule shares (`AutomationRuleAdministrationDeps`). */
export const AUTOMATION_RULE_ADMINISTRATION_DEPS = Symbol('AutomationRuleAdministrationDeps');
export const AUTOMATION_RULE_RUN_MODEL = Symbol('AutomationRuleRunModel');
export const AUTOMATION_TICKET_TALLY_MODEL = Symbol('AutomationTicketTallyModel');
/** `MongoAutomationRuleRunLog`: the history of each rule (`AutomationRuleRunLog`). */
export const AUTOMATION_RULE_RUN_LOG = Symbol('AutomationRuleRunLog');
/** `MongoAutomationTicketTally`: the automatic changes of each ticket (`AutomationTicketTally`). */
export const AUTOMATION_TICKET_TALLY = Symbol('AutomationTicketTally');
/** `AutomationTicketLimitReaderAdapter`: whether a ticket reached the automatic-change limit (`AutomationTicketLimitReader`). */
export const AUTOMATION_TICKET_LIMIT_READER = Symbol('AutomationTicketLimitReader');
/** `TicketingAutomationGateway`, bound by `TicketingModule`: the facts of a ticket and the changes of a rule (`AutomationTicketGateway`). */
export const AUTOMATION_TICKET_GATEWAY = Symbol('AutomationTicketGateway');
/** `TicketingAutomationTicketDirectory`, bound by `TicketingModule`: the tickets an agent reads, by name (`AutomationTicketDirectory`). */
export const AUTOMATION_TICKET_DIRECTORY = Symbol('AutomationTicketDirectory');
/** `TicketingAutomationTrial`, bound by `TicketingModule`: ticketing for the trial of a rule, which keeps nothing (`AutomationTrialTickets`, ADR-0148 §5). */
export const AUTOMATION_TRIAL_TICKETS = Symbol('AutomationTrialTickets');
/** `NotificationsAutomationAgentNotifier`, bound by `NotificationsModule`: the notice of a rule to agents (`AutomationAgentNotifier`). */
export const AUTOMATION_AGENT_NOTIFIER = Symbol('AutomationAgentNotifier');
/** The same notifier over a store that keeps nothing, bound by `NotificationsModule`: whether a rule in trial would tell somebody (ADR-0148 §5). */
export const AUTOMATION_TRIAL_AGENT_NOTIFIER = Symbol('AutomationTrialAgentNotifier');
export const AUTOMATION_TIME_RULE_APPLICATION_MODEL = Symbol('AutomationTimeRuleApplicationModel');
/** `MongoAutomationTimeRuleApplications`: the tickets each rule by time applied to (`AutomationTimeRuleApplications`). */
export const AUTOMATION_TIME_RULE_APPLICATIONS = Symbol('AutomationTimeRuleApplications');
export const AUTOMATION_EXAMPLE_SEED_MODEL = Symbol('AutomationExampleSeedModel');
/** `MongoAutomationExampleSeeds`: the products that got their example rules (`AutomationExampleSeeds`). */
export const AUTOMATION_EXAMPLE_SEEDS = Symbol('AutomationExampleSeeds');
export const AUTOMATION_NOTICE_RULE_SEED_MODEL = Symbol('AutomationNoticeRuleSeedModel');
/** `MongoAutomationNoticeRuleSeeds`: the products that got their pre-created notice rules (`AutomationNoticeRuleSeeds`). */
export const AUTOMATION_NOTICE_RULE_SEEDS = Symbol('AutomationNoticeRuleSeeds');
/** `ProductsAutomationDirectory`, bound by `ProductsModule`: the customer notices of a product (`AutomationProductNotices`). */
export const AUTOMATION_PRODUCT_NOTICES = Symbol('AutomationProductNotices');
/** `ProductsAutomationDirectory`, bound by `ProductsModule`: the products of the organization (`AutomationProductList`). */
export const AUTOMATION_PRODUCT_LIST = Symbol('AutomationProductList');
/** `MongoPendingAutomationRules`, bound by `AutomationRuleStoreModule`: the rules pending activation (`PendingAutomationRules`, ADR-0085 §9). */
export const AUTOMATION_PENDING_RULES = Symbol('PendingAutomationRules');
