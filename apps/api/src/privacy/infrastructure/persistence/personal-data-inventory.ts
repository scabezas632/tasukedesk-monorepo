import type { ErasingContext } from '../../domain/erasure-run.js';

/**
 * What every collection keeps about people (ADR-0191 §4). A test fails when a collection is missing here, so nobody adds one without deciding how a person is
 * erased from it. `erasedBy` names the context whose `PersonalDataHolder` does it.
 */

/**
 * How long a document lives.
 * - `EXPIRES`: MongoDB deletes it by itself (a TTL index).
 * - `WHILE_USED`: as long as what it belongs to.
 * - `BY_PERIOD`: what the organization chose (ADR-0191 §6): a daily task erases it. For ever while nobody saved the periods.
 * - `NO_LIMIT_YET`: for ever.
 */
export type Kept = 'EXPIRES' | 'WHILE_USED' | 'BY_PERIOD' | 'NO_LIMIT_YET';

export type CollectionDeclaration =
  /** Configuration, counts and technical state: nothing that names or points to a person. */
  | { readonly holds: 'NOTHING' }
  /** Ids of people or of their records. They say nothing once the record is erased, but they still tell facts of one person apart. */
  | { readonly holds: 'IDS'; readonly what: string; readonly kept: Kept; readonly erasedBy?: ErasingContext }
  /** Data of the people who work here, which ADR-0191 leaves out. */
  | { readonly holds: 'AGENT'; readonly what: string; readonly kept: Kept }
  /** Data of a customer, or text that may name one. `CLOSING`: the request itself forgets who asked when it closes (ADR-0191 §8). */
  | { readonly holds: 'CUSTOMER'; readonly what: string; readonly kept: Kept; readonly erasedBy: ErasingContext | 'EXPIRY' | 'CLOSING' };

const nothing: CollectionDeclaration = { holds: 'NOTHING' };
const ids = (what: string, kept: Kept, erasedBy?: ErasingContext): CollectionDeclaration => ({ holds: 'IDS', what, kept, ...(erasedBy === undefined ? {} : { erasedBy }) });
const agent = (what: string, kept: Kept): CollectionDeclaration => ({ holds: 'AGENT', what, kept });
const customer = (what: string, kept: Kept, erasedBy: ErasingContext | 'EXPIRY' | 'CLOSING'): CollectionDeclaration => ({ holds: 'CUSTOMER', what, kept, erasedBy });

/** By the name of the collection, or of the bucket for what GridFS keeps in two (`<bucket>.files` and `<bucket>.chunks`). */
export const PERSONAL_DATA_INVENTORY: Readonly<Record<string, CollectionDeclaration>> = {
  // Customers and their companies
  contacts: customer('name, e-mail, identities in each product, and the incidents they said happen to them too', 'BY_PERIOD', 'contacts'),
  company_suggestions: customer('the domain of an e-mail, which may be a person\'s own', 'WHILE_USED', 'contacts'),
  portal_returns: customer('name, e-mail and company of who enters an academy portal', 'EXPIRES', 'contacts'),
  portal_sessions: customer('name, e-mail and company of who is in an academy portal', 'EXPIRES', 'contacts'),
  companies: nothing, // a company is not a person: its name and its domains stay
  company_tags: nothing,
  company_sla_policies: nothing,

  // Tickets and their conversation
  tickets: customer('name, e-mail, subject, excerpt, context and custom field values', 'BY_PERIOD', 'ticketing'),
  messages: customer('what was written, by whom, and the addresses in copy', 'BY_PERIOD', 'ticketing'),
  email_conversations: customer('the addresses that take part in the e-mail thread', 'BY_PERIOD', 'ticketing'),
  common_replies: customer('a reply sent to several tickets, which may name a customer', 'BY_PERIOD', 'ticketing'),
  attachments: customer('the name and the fingerprint of each file', 'BY_PERIOD', 'ticketing'),
  attachment_contents: customer('the content of the files, when they live in MongoDB, and for seven days the file of who asked to see their data', 'BY_PERIOD', 'ticketing'),
  zendesk_import_items: customer('the names of the files a Zendesk import skipped', 'BY_PERIOD', 'ticketing'),
  ticket_activity: customer('the values that the fields of a ticket had, the names of files, the comment of a survey and the contact who acted on it', 'BY_PERIOD', 'ticketing'),
  field_requests: ids('the contact asked to fill in the fields of a ticket', 'BY_PERIOD', 'ticketing'),
  field_request_links: ids('the open link of a request for fields, by its hash', 'EXPIRES', 'ticketing'),
  escalations: customer('reasons, questions, notes, summaries and the subject of the ticket', 'BY_PERIOD', 'escalations'),
  satisfaction_surveys: customer('the comment of a survey and who answered it', 'BY_PERIOD', 'satisfaction'),
  ticket_relations: ids('the agent who related two tickets', 'NO_LIMIT_YET'),
  ticket_dependencies: ids('the agent who opened an internal request', 'NO_LIMIT_YET'),
  ticket_migrations: ids('the agent who moved tickets to another workflow version', 'NO_LIMIT_YET'),
  system_notices: ids('the ticket each automatic notice was sent for', 'NO_LIMIT_YET'),
  system_notice_quotas: ids('how many notices a recipient got, without the address', 'EXPIRES'),
  ticket_event_counters: nothing,
  counters: nothing,
  attachment_store_copies: nothing,
  ticket_search_settings: ids('the agent who chose the search engine', 'WHILE_USED'),
  retention_settings: ids('the agent who set the retention of the files', 'WHILE_USED'),

  // Requests about personal data
  personal_data_requests: customer('the name and the address of who asked, and what the officer tells them, until the request closes', 'NO_LIMIT_YET', 'CLOSING'),
  data_retention: ids('the agent who set how long data is kept', 'WHILE_USED'),
  external_removals: ids('the copies of a ticket that are left to remove outside', 'WHILE_USED'),
  erasure_register: ids('the contacts, the tickets and the messages that were erased, and fingerprints of their addresses and e-mails', 'NO_LIMIT_YET'),

  // E-mail
  email_sent_replies: ids('the ids of each e-mail sent, until it goes to the trash of the mailbox', 'WHILE_USED'),
  email_intake_failures: ids('the ids of the e-mails that could not be read', 'EXPIRES'),
  support_mailboxes: nothing, // the organization's own addresses
  mailbox_addresses: nothing,
  mailbox_sync: nothing,
  mailbox_connection_attempts: ids('the agent who is connecting a mailbox', 'EXPIRES'),

  // Academy
  article_readings: customer('what each customer read, when, and whether it helped', 'EXPIRES', 'knowledge'),
  exam_attempts: customer('what each customer answered in an exam', 'EXPIRES', 'knowledge'),
  learning_progress: customer('how far each customer is in a course', 'BY_PERIOD', 'knowledge'),
  certificates: customer('the name of who passed a course', 'BY_PERIOD', 'knowledge'),
  academy_portals: ids('the agent who last changed a portal', 'WHILE_USED'),
  knowledge_settings: ids('the agent who last changed the academy', 'WHILE_USED'),
  articles: ids('the agents who wrote an article', 'WHILE_USED'),
  article_versions: ids('the agent who published each version', 'WHILE_USED'),
  article_editors: ids('the agent who has an article open', 'EXPIRES'),
  article_videos: ids('the agent who uploaded a video', 'WHILE_USED'),
  courses: ids('the agents who wrote a course', 'WHILE_USED'),
  learning_paths: ids('the agents who wrote a path', 'WHILE_USED'),
  exams: ids('the agent who last changed an exam', 'WHILE_USED'),
  article_showings: nothing, // counts by hour
  article_captions: nothing,
  article_images: nothing,

  // Facts, history and work in progress
  outbox: customer('who did each thing and to which record; of a ticket, also the values its fields had and the names of files', 'BY_PERIOD', 'ticketing'), // 90 days once delivered; the ones with a dedupe key stay (ADR-0075)
  audit_entries: ids('who did each thing, and to which record', 'BY_PERIOD'),
  scheduled_tasks: ids('the record each pending task is about', 'EXPIRES'),
  inbox: nothing,
  csat_survey_facts: ids('the ticket and the agent of each rating, without the comment', 'NO_LIMIT_YET'),
  ticket_status_facts: ids('the ticket and the agent of each period in a status', 'NO_LIMIT_YET'),
  ticket_dependency_facts: ids('the tickets of each internal request', 'NO_LIMIT_YET'),
  report_dashboards: ids('the agents a card filters by', 'WHILE_USED'),
  report_dashboard_seeds: nothing,
  organization_report_dashboards: nothing,
  rate_limit_windows: agent('the network address of who signs in from an AI assistant', 'EXPIRES'),

  // Agents
  agents: agent('name, e-mail, memberships and preferences', 'NO_LIMIT_YET'),
  agent_avatars: agent('the photo of each agent', 'WHILE_USED'),
  agent_avatar_cleanups: ids('the agent whose old photo is to be deleted', 'WHILE_USED'),
  agent_identities: agent('the identity of each agent at their provider', 'WHILE_USED'),
  agent_sessions: agent('who is signed in, with their photo', 'EXPIRES'),
  agent_sign_ins: agent('the identity each agent signed in with', 'NO_LIMIT_YET'),
  agent_sign_in_attempts: ids('the agent who is linking an identity', 'EXPIRES'),
  agent_invitations: ids('the agent invited and who invited them', 'EXPIRES'),
  agent_notifications: agent('the notices in the bell of each agent', 'EXPIRES'),
  customer_subscriptions: ids('the contact an agent follows', 'WHILE_USED', 'notifications'),
  personal_access_tokens: ids('the agent each token belongs to', 'WHILE_USED'),
  agent_identity_providers: nothing,
  agent_used_tokens: nothing,
  platform_admin_guard: nothing,
  api_keys: ids('the agent who created each key', 'WHILE_USED'),

  // Configuration of the products
  tenants: nothing,
  products: nothing,
  product_groups: nothing,
  product_signature_attachments: agent('the files of a signature, and who uploaded them', 'WHILE_USED'),
  customer_issuers: nothing,
  teams: ids('the agents of each team', 'WHILE_USED'),
  topic_trees: nothing,
  tag_catalogs: nothing,
  status_catalogs: nothing,
  workflows: nothing,
  workflow_canvas_layouts: nothing,
  custom_field_catalogs: nothing,
  custom_field_merges: nothing,
  custom_field_unifications: nothing,
  organization_custom_field_catalogs: nothing,
  canned_responses: ids('the agent a personal quick reply belongs to', 'WHILE_USED'),
  canned_response_attachments: agent('the files of a quick reply, and who uploaded them', 'WHILE_USED'),
  widget_appearance_settings: ids('the agent who last changed the widget', 'WHILE_USED'),
  widget_logos: nothing,
  integration_settings: ids('the agent who last changed the integrations', 'WHILE_USED'),

  // Automations
  automation_rules: ids('the agents a rule assigns or notifies', 'WHILE_USED'),
  automation_rule_runs: ids('the ticket each rule ran on', 'EXPIRES'),
  automation_ticket_tallies: ids('how many times the rules ran on a ticket', 'EXPIRES'),
  automation_time_rule_applications: ids('the tickets a rule by time already ran on', 'WHILE_USED'),
  automation_rule_orders: nothing,
  automation_rule_tombstones: nothing,
  automation_example_seeds: nothing,
  automation_notice_rule_seeds: nothing,

  // Bulletins and monitoring
  bulletins: ids('the agents who wrote an incident', 'WHILE_USED'),
  service_catalogs: nothing,
  status_pages: nothing,
  monitored_services: nothing,
  monitoring_alerts: nothing,
  monitoring_connections: ids('the agent who connected a monitoring tool', 'WHILE_USED'),
  monitoring_keys: nothing,
  monitoring_signals: nothing,

  // Slack
  slack_threads: ids('the thread of each ticket', 'NO_LIMIT_YET'),
  slack_direct_messages: ids('the direct messages of Slack about a ticket, until they are deleted there', 'WHILE_USED'),
  slack_home_views: ids('the agent who opened the app in Slack', 'EXPIRES'),
  slack_note_echoes: ids('the notes written from Slack', 'EXPIRES'),
  slack_channel_bindings: nothing,
  slack_connection_lease: nothing,
  slack_inbox: nothing,
  slack_thread_cursors: nothing,

  // Linear
  linear_webhook_deliveries: customer('the text of a comment made in Linear, until it is processed', 'EXPIRES', 'EXPIRY'),
  linear_ticket_issues: ids('the issue of each ticket, and the agent who asked for it', 'NO_LIMIT_YET'),
  linear_comment_links: ids('the comment of each message, until it is removed in Linear', 'WHILE_USED'),
  linear_comment_refusals: ids('the comments that were not taken in, until the issue is removed in Linear', 'WHILE_USED'),
  linear_connections: ids('the agent who connected Linear', 'WHILE_USED'),
  linear_connection_attempts: ids('the agent who is connecting Linear', 'EXPIRES'),
  linear_product_links: ids('the agent who linked a product to a team', 'WHILE_USED'),
  linear_issue_state_changes: nothing,
  linear_workspace_tenants: nothing,

  // AI assistants
  mcp_grants: agent('the identity of each agent who connected an assistant', 'NO_LIMIT_YET'),
  mcp_authorization_codes: agent('the identity of the agent who is connecting an assistant', 'EXPIRES'),
  mcp_authorization_transactions: agent('the identity of the agent who is connecting an assistant', 'EXPIRES'),
  mcp_attachment_downloads: ids('the agent and the file of a download link', 'EXPIRES'),
  mcp_signing_key_rings: nothing,

  // Zendesk import
  zendesk_import_connections: agent('the e-mail of who connected Zendesk', 'WHILE_USED'),
  zendesk_import_runs: ids('the agent who started an import', 'NO_LIMIT_YET'),
  zendesk_import_setups: ids('the agent who last changed the import', 'WHILE_USED'),

  // The installation
  installation_settings: ids('the agent who closed the first steps', 'WHILE_USED'),
  installation_gmail_client: nothing,
  installation_slack_app: nothing,
  installation_setup_codes: nothing,
  migrations: nothing,
  migration_lock: nothing,
  doctor_probes: nothing,
};
