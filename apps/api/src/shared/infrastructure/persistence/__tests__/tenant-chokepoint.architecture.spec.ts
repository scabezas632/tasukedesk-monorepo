import { existsSync, globSync } from 'node:fs';
import { sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { beforeAll, describe, expect, it } from 'vitest';

/** A path with `/` separators, the form the TypeScript host gives file names on every platform (the virtual fixtures are looked up by it). */
const posix = (path: string): string => path.split(sep).join('/');
/** `apps/api/src`, where every repository, reader and module of the API lives. */
const SRC = posix(fileURLToPath(new URL('../../../../', import.meta.url)));
/** `apps/api`, whose tsconfig the type checker uses. */
const API = posix(fileURLToPath(new URL('../../../../../', import.meta.url)));

/**
 * The files that may touch a Mongoose model, a driver collection or the connection directly, each with its reason (ADR-0030: «una sola compuerta»). Everything
 * else reaches MongoDB through `TenantScopedCollection` only. A file listed here that no longer exists fails the test, so the list never outlives its reasons.
 */
const RAW_ACCESS_EXCEPTIONS: ReadonlyArray<{ readonly file: string; readonly classes: readonly string[]; readonly reason: string }> = [
  { file: 'shared/infrastructure/persistence/tenant-scoped-collection.ts', classes: ['TenantScopedCollection'], reason: 'The chokepoint itself.' },
  {
    file: 'shared/infrastructure/persistence/aggregate-writer.ts',
    classes: ['AggregateWriter'],
    reason: 'Writes the outbox rows of every aggregate (stamped with the tenant of the event) and the tenants directory, which is not tenant-scoped.',
  },
  {
    file: 'shared/infrastructure/messaging/in-process-event-dispatcher.ts',
    classes: ['InProcessEventDispatcher'],
    reason: 'The relay: claims outbox rows across tenants by design and runs each handler inside the tenant of its row.',
  },
  {
    file: 'shared/infrastructure/scheduling/scheduled-task-runner.ts',
    classes: ['ScheduledTaskRunner'],
    reason: 'The scheduler runner (ADR-0006): claims due tasks across tenants by design and runs each handler inside the tenant of its task.',
  },
  // The gauges of the operational metrics (SP-14, docs/14): counts per status and type across tenants, read on a scrape (cached), never a document.
  {
    file: 'shared/infrastructure/scheduling/scheduler-gauges.ts',
    classes: ['MongoSchedulerGauges'],
    reason: 'Counts the due and failed scheduled tasks of every tenant location by type, like the runner across tenants; reads no payload and writes nothing.',
  },
  {
    file: 'shared/infrastructure/messaging/outbox-gauges.ts',
    classes: ['MongoOutboxGauges'],
    reason: 'Counts the pending and failed outbox rows of every tenant location, like the dispatcher across tenants; reads one date, no payload, and writes nothing.',
  },
  {
    file: 'email/infrastructure/metrics/mongo-mailbox-gauges.ts',
    classes: ['MongoMailboxGauges'],
    reason: 'Counts the support mailboxes of every tenant location by status; reads the status only, never an address, and writes nothing.',
  },
  {
    file: 'ticketing/infrastructure/metrics/mongo-held-attachments.gauge.ts',
    classes: ['MongoHeldAttachments'],
    reason: 'Counts the attachments the antivirus holds in every tenant location (ADR-0193 §7); one number, never an id, a name or a tenant, and writes nothing.',
  },
  {
    file: 'shared/infrastructure/persistence/tenant-models.ts',
    classes: ['TenantModels'],
    reason: 'The registry of the models of each tenant location (ADR-0030 §2): registers them per database and hands each use the one of the tenant in context.',
  },
  {
    file: 'shared/infrastructure/mongo-rate-limiter.ts',
    classes: ['MongoRateLimiter'],
    reason: 'The rate limiter shared by the replicas (ADR-0103 §8): one window per digest of a client key, in the directory database; belongs to no organization and holds no document of one.',
  },
  { file: 'shared/infrastructure/persistence/mongo-inbox.ts', classes: ['MongoInbox'], reason: 'Deduplicates (consumer, event id), unique across tenants; used by the dispatcher only.' },
  ...['mongo.module.ts', 'mongo.setup.ts', 'mongo-connection.lifecycle.ts', 'mongo-readiness-probe.ts', 'mongo-transaction-runner.ts'].map((name) => ({
    file: `shared/infrastructure/persistence/${name}`,
    classes: [],
    reason: 'Connection plumbing (open, close, index creation, ping, transactions): reads and writes no document.',
  })),
  {
    file: 'identity/infrastructure/persistence/agent.schema.ts',
    classes: [],
    reason: 'Registers the model of the admin-set sentinel once per connection (reuses `connection.models`); the repository wraps it in the chokepoint.',
  },
  // The global directory (ADR-0030 §3): keys unique in the whole installation and the tenant that owns each, in a database of its own. It answers
  // before any tenant is known, so it cannot be scoped to one; its writes take the tenant from the context, never from an argument.
  { file: 'shared/infrastructure/directory/mongo-global-directory.ts', classes: ['MongoGlobalDirectory'], reason: 'The global directory: maps installation-wide keys to their tenant (ADR-0030 §3).' },
  { file: 'shared/infrastructure/directory/directory.schema.ts', classes: [], reason: 'Registers the models of the global directory on the directory connection, once per connection.' },
  { file: 'shared/infrastructure/directory/directory.module.ts', classes: [], reason: 'Wires the global directory over the directory connection: reads and writes no document itself.' },
  { file: 'tenancy/infrastructure/persistence/mongo-tenant.repository.ts', classes: ['MongoTenantRepository'], reason: 'The tenants directory (ADR-0030 §3): not data of one tenant.' },
  {
    file: 'identity/infrastructure/persistence/mongo-used-token.store.ts',
    classes: ['MongoUsedTokenStore'],
    reason: 'The replay store of external agent tokens is installation-wide on purpose (a used jti is refused in every tenant): it lives in the directory database.',
  },
  {
    file: 'identity/infrastructure/persistence/mongo-sign-in-attempt.store.ts',
    classes: ['MongoSignInAttemptStore'],
    reason: 'The OIDC sign-ins in progress live in the directory database (ADR-0046 §3): the return of the browser names no organization, the attempt does.',
  },
  {
    file: 'mcp/infrastructure/persistence/mongo-mcp-authorization.stores.ts',
    classes: ['MongoMcpAuthorizationTransactionStore'],
    reason: 'The MCP authorizations in progress live in the directory database (ADR-0103 §2): the panel\'s consent calls name no organization, the transaction does.',
  },
  { file: 'mcp/mcp-authorization.module.ts', classes: [], reason: 'Wires the MCP authorization transactions over the directory connection: reads and writes no document itself.' },
  { file: 'mcp/mcp-rate-limits.module.ts', classes: [], reason: 'Wires the windows of the MCP rate limiters over the directory connection: reads and writes no document itself.' },
  {
    file: 'identity/infrastructure/persistence/mongo-setup-code.store.ts',
    classes: ['MongoSetupCodeStore'],
    reason: 'The setup codes of unclaimed installations live in the directory database (ADR-0052 §4): asked for before anybody of the organization signed in; each row names its tenant.',
  },
  {
    file: 'email/infrastructure/persistence/mongo-mailbox-address.directory.ts',
    classes: ['MongoMailboxAddressDirectory'],
    reason: 'The addresses of every support mailbox of the installation, unique across organizations, in the directory database (ADR-0048 §3).',
  },
  {
    file: 'email/infrastructure/persistence/installation-gmail-client.store.ts',
    classes: ['MongoInstallationGmailClientStore'],
    reason: 'The Gmail OAuth client a self-hosted installation saved from its panel (ADR-0052 §5), one document in the directory database: it serves the installation, no tenant.',
  },
  { file: 'email/email.module.ts', classes: [], reason: 'Wires the mailbox address directory over the directory connection: reads and writes no document itself.' },
  {
    file: 'linear/infrastructure/persistence/mongo-linear-workspace-tenants.ts',
    classes: ['MongoLinearWorkspaceTenants'],
    reason: 'The Linear workspace of each organization, unique across organizations, in the directory database (ADR-0124 §7): a webhook names the workspace, never the tenant.',
  },
  {
    file: 'linear/infrastructure/persistence/linear-workspace-tenants.provider.ts',
    classes: [],
    reason: 'Wires the Linear workspace lookup over the directory connection, and nothing else (the rest of the Linear module stays under the chokepoint): reads and writes no document itself.',
  },
  {
    file: 'ticketing/infrastructure/persistence/mongo-field-request-link.store.ts',
    classes: ['MongoFieldRequestLinkStore'],
    reason: 'Whose request the link of an e-mail is of, by the hash of its token, in the directory database (ADR-0145 §9): the page names no organization, its link does.',
  },
  {
    file: 'ticketing/infrastructure/persistence/field-request-link.store.provider.ts',
    classes: [],
    reason: 'Wires the links of the field requests over the directory connection, and nothing else (the rest of the ticketing module stays under the chokepoint): reads and writes no document itself.',
  },
  {
    file: 'slack/infrastructure/persistence/installation-slack-app.store.ts',
    classes: ['MongoInstallationSlackAppStore'],
    reason: 'The Slack app a self-hosted installation saved from its panel (ADR-0054 §3), one document in the directory database: it serves the installation, no tenant.',
  },
  { file: 'slack/slack.module.ts', classes: [], reason: 'Wires the Slack app store and the connection lease over the directory connection: reads and writes no document itself.' },
  { file: 'slack/slack-app.module.ts', classes: [], reason: 'Wires the Slack app store over the directory connection: reads and writes no document itself.' },
  { file: 'slack/infrastructure/socket/mongo-slack-connection-lease.ts', classes: ['MongoSlackConnectionLease'], reason: 'The one Socket Mode connection lease of the installation (ADR-0054 §4), in the directory database.' },
  // The data migrations (docs/14) run before any tenant is in context, on whole databases (the directory and every organization location), by design. A
  // migration script under `migrations/scripts/` that touches its database is listed here too, with what it changes.
  { file: 'shared/infrastructure/migrations/migration-runner.ts', classes: ['MigrationRunner'], reason: 'Runs and records the data migrations on the directory and on every organization location.' },
  { file: 'shared/infrastructure/migrations/migration.ts', classes: [], reason: 'Declares the database handle a migration receives: its whole database, outside any tenant.' },
  { file: 'shared/infrastructure/migrations/migration-lock.ts', classes: ['MigrationLock'], reason: 'The one migration lock of the installation, a lease in the directory database.' },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-13-001-system-notices-window-key.ts',
    classes: [],
    reason: 'Drops the unique index of system_notices per ticket and kind (ADR-0053 §5) in every organization location: an index, never a document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-21-001-ticket-retention-starts-at.ts',
    classes: [],
    reason: 'Sets retentionStartsAt (ADR-0072 §6) on the SOLVED, CLOSED and discarded tickets that have none, in every organization location: of every tenant there.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-25-001-ticket-status-changed-at.ts',
    classes: [],
    reason: 'Sets statusChangedAt (P18, ADR-0085 §1) on the tickets stored without one, from their outbox events, in every organization location: of every tenant there.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-25-002-automation-auto-close-example.ts',
    classes: [],
    reason: 'Gives every product the disabled auto-close example rule (ADR-0085 §8) once, with its order and mark, in every organization location: in the tenant of each product.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-25-003-automation-time-rules-schedule.ts',
    classes: [],
    reason: 'Schedules the hourly check of the rules by time (ADR-0085 §4) of every product with an enabled one, once, in every organization location: in the tenant of each rule.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-25-004-automation-notice-rules.ts',
    classes: [],
    reason: 'Gives every product its acknowledgement and escalation notice as pre-created rules (ADR-0085 §9) once, first in its order, with its mark, in every organization location: in the tenant of each product.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-28-001-satisfaction-survey-tenant-id.ts',
    classes: [],
    reason: 'Backfills tenantId on satisfaction survey documents stored without it (ADR-0086), from their ticket, in every organization location.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-28-002-csat-survey-facts-backfill.ts',
    classes: [],
    reason: 'Seeds the CSAT projection of analytics from the sent surveys (ADR-0089 §1) once, in every organization location: each fact carries the tenant of its survey.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-28-003-satisfaction-historical-reasons.ts',
    classes: [],
    reason: 'Adds back, archived, the low-rating reasons the surveys of a product name and its settings lost (ADR-0089 §2), in every organization location: in the product of each survey.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-29-001-contact-email-domain.ts',
    classes: [],
    reason: 'Writes the domain of the stored address of every contact (ADR-0092 §1) once, in every organization location: each contact keeps its tenant, derived from its own document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-29-002-company-suggestions.ts',
    classes: [],
    reason: 'Builds the suggestions of companies (ADR-0092 §3) once, in every organization location, from the contacts and companies: each row takes the tenant of the contacts it counts.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-30-001-signature-markdown.ts',
    classes: [],
    reason: 'Escapes the stored signature of every product to the markdown subset (ADR-0087 §1) once, in every organization location: each product keeps its tenant, in its own document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-30-002-quick-replies-markdown.ts',
    classes: [],
    reason: 'Escapes the stored text of every quick reply to the markdown subset (ADR-0087 §1) once, in every organization location: each quick reply keeps its tenant, in its own document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-10-30-003-message-search-text.ts',
    classes: [],
    reason: 'Moves the markdown messages stored before their search form to the layout of ADR-0087 §9 once, in every organization location: each message keeps its tenant, in its own document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-01-001-expired-attachment-references.ts',
    classes: [],
    reason: 'Takes the names of files that already expired out of stored bodies, PLAIN markers, excerpts, split copies and common-reply records (ADR-0072 §8), in every organization of a location.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-12-001-ticket-solved-at.ts',
    classes: [],
    reason: 'Sets solvedAt (ADR-0107 §15) on the SOLVED tickets that have none, in every organization location: of every tenant there.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-14-001-automation-product-change-notice-rules.ts',
    classes: [],
    reason: 'Gives every seeded product its «Aviso al mover» and «Aviso al dividir» rules (ADR-0095 sections 6 and 10) and schedules the post-rollout step, in every organization location: of every tenant there.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-16-001-ticket-status-facts-backfill.ts',
    classes: [],
    reason: 'Seeds the time in status projection of analytics (ADR-0114) once from the stored ticket events, in every organization location: each fact carries the tenant of its ticket.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-20-001-ticket-custom-field-values-index.ts',
    classes: [],
    reason: 'Builds the multikey index of tickets by custom field value (ADR-0118 sections 10 and 14), led by tenantId, in every organization location: an index, never a document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-21-001-ticket-personal-context-under-pii.ts',
    classes: [],
    reason: 'Moves the system context and the text of TEXT custom field values of every ticket under its pii (ADR-0118 sections 3 and 8, ADR-0021), in every organization location: of every tenant there, each document by its own id.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-23-001-organization-custom-field-catalogs.ts',
    classes: [],
    reason: 'Creates the collection of the organization custom field catalogs (ADR-0120 sections 1 and 5), one document per tenant, in every organization location: a collection, never a document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-24-001-custom-field-unifications.ts',
    classes: [],
    reason: 'Creates the collections of the custom field unifications (ADR-0120 section 5), with its two indexes led by tenantId, and of the custom field merges the ticket store maps, in every organization location: collections and indexes, never a document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-26-001-message-product-id.ts',
    classes: [],
    reason: 'Gives every message stored before ADR-0104 §6 the product of its ticket, in every organization location: a message takes it only from a ticket of its own tenant, each document by its own id.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-11-30-001-information-requested-status.ts',
    classes: [],
    reason: 'Gives every status catalog the INFORMATION_REQUESTED status (ADR-0125 section 5), each catalog by its own id at its own version, and schedules the post-rollout step once per organization of the location, keyed by its tenant.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-02-001-personal-access-tokens.ts',
    classes: [],
    reason: 'Creates the personal_access_tokens collection and its tenant-led indexes (ADR-0131 section 2) in every organization location; it changes no stored document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-02-002-directory-personal-access-tokens.ts',
    classes: [],
    reason: 'Creates the personal access token collection of the global directory (ADR-0131 section 2) before the first token is written in a transaction; it changes no stored document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-03-001-customer-subscriptions.ts',
    classes: [],
    reason: 'Creates the customer_subscriptions collection and its tenant-led indexes (ADR-0140 section 1) in every organization location; it changes no stored document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-11-001-ticket-workflow-version-index.ts',
    classes: [],
    reason: 'Builds the index of tickets by product and workflow version (ADR-0142 section 5), led by tenantId, in every organization location: an index, never a document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-11-002-ticket-migrations.ts',
    classes: [],
    reason: 'Creates the ticket_migrations collection and its tenant-led indexes (ADR-0142 section 5) in every organization location; it changes no stored document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-21-001-escalation-queue-order.ts',
    classes: [],
    reason: 'Fills levelSlaBreachAt, levelSlaAtRiskAt and firstTicket (ADR-0161 sections 8, 9) on every stored escalation, of every tenant of the location, reading the product calendars and the first tickets; it never touches version or any other field. It schedules one repair task per organization (section 10).',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-22-001-brand.ts',
    classes: [],
    reason: 'Copies the widget appearance of every stored product and organization of the location into brand and widget (ADR-0163, migration); it never touches the old fields, version or any other field.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-22-002-public-pages-theme.ts',
    classes: [],
    reason: 'Copies the theme of the widget of every stored product and organization of the location to its public pages, where nobody saved them (ADR-0163, migration); it never touches the widget, version or any other field.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2026-12-31-001-report-dashboards.ts',
    classes: [],
    reason: 'Gives every stored product of the location its first report dashboard, in the tenant of the product, and builds the indexes of the reports (ADR-0192 section 7); it changes no stored document.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2027-01-01-001-time-in-status-dashboards.ts',
    classes: [],
    reason: 'Gives every stored product of the location the dashboard that replaces its page of time in status, in the tenant of the product, marks it, and builds the index of the dashboards of several products (ADR-0192 section 8); it changes no product.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2027-01-02-001-data-retention.ts',
    classes: [],
    reason: 'Builds the indexes of the daily task of the periods and dates the last activity of every stored contact of the location that has none (ADR-0191 section 6): the same date for all, whatever their tenant.',
  },
  {
    file: 'shared/infrastructure/migrations/scripts/2027-01-03-001-data-freeze.ts',
    classes: [],
    reason: 'Builds the indexes that find the tickets and the contacts whose data are frozen (ADR-0191 section 5); it changes no stored document.',
  },
  // The install diagnosis (`doctor` role, docs/14) runs outside any tenant, on whole databases, and writes nothing but its own probes, which it deletes.
  {
    file: 'doctor/mongo-doctor-database.ts',
    classes: ['MongoDoctorDatabase'],
    reason: 'Reads server facts and recorded migrations, and writes and deletes its own probe documents in every database of the installation.',
  },
  // The commands that serve every organization without the application (`attachments copy-store`, `privacy reapply`).
  {
    file: 'shared/infrastructure/persistence/installation-database.ts',
    classes: ['InstallationDatabase'],
    reason: "Opens the command's own connection and reads the directory's tenants and their locations; the documents of an organization are reached through its TenantModels, inside that tenant.",
  },
  // The store change copy (`attachments copy-store`, ADR-0072 §4) runs outside any tenant, over every organization location.
  {
    file: 'ticketing/infrastructure/attachments/copy-store/mongo-attachment-copy.database.ts',
    classes: ['MongoAttachmentCopyDatabase'],
    reason: "Reads the directory's tenants and each organization's attachment rows, quick reply files and product signature files (always filtered by its tenantId), and writes only its own copy checkpoints.",
  },
  {
    file: 'ticketing/infrastructure/attachments/gridfs-attachment.store.ts',
    classes: ['GridFsAttachmentStore'],
    reason: 'GridFS needs the raw database of the location (ADR-0049 §1); every file carries metadata.tenantId and every read and delete filters on it.',
  },
  {
    file: 'identity/infrastructure/avatars/gridfs-agent-avatar.store.ts',
    classes: ['GridFsAgentAvatarStore'],
    reason: 'GridFS needs the raw database of the location (ADR-0102 §2.4); every avatar file carries metadata.tenantId and every read and delete filters on it.',
  },
  {
    file: 'knowledge/infrastructure/article-images/gridfs-article-image.store.ts',
    classes: ['GridFsArticleImageStore'],
    reason: 'GridFS needs the raw database of the location (ADR-0170 §1); every image file carries metadata.tenantId and every read and delete filters on it.',
  },
  {
    file: 'products/infrastructure/widget-logos/gridfs-widget-logo.store.ts',
    classes: ['GridFsWidgetLogoStore'],
    reason: 'GridFS needs the raw database of the location (ADR-0107 §21); every logo file carries metadata.tenantId and every read and delete filters on it.',
  },
  {
    file: 'ticketing/infrastructure/persistence/mongo-search-index-catalog.ts',
    classes: ['MongoSearchIndexCatalog'],
    reason: 'Atlas Search index DDL (ADR-0082 §2, §6) on the tickets and messages collections of the tenant location: lists, creates and updates search indexes; reads and writes no document.',
  },
  {
    file: 'audit/infrastructure/persistence/mongo-audit-entry.repository.ts',
    classes: ['MongoAuditEntryRepository'],
    reason: 'Appended by the dispatcher inside the tenant of each event; no route reads it yet. The first read for a tenant moves it behind the chokepoint.',
  },
];

/** Types of a raw handle (declared in mongoose or the driver): whoever holds one can read or write any tenant's documents. */
const RAW_TYPE_NAMES = new Set(['Model', 'Connection', 'Collection', 'Db']);
/** Property names that open a raw handle wherever they appear (`connection.collection('x')`, `model.collection.find`, `connection.models`, `connection.useDb`). */
const RAW_PROPERTIES = new Set(['collection', 'models', 'useDb']);

const allowedClasses = new Set(['TenantScopedCollection', ...RAW_ACCESS_EXCEPTIONS.flatMap((entry) => entry.classes)]);

/** Is `symbol` one of the raw handle types, declared in mongoose or the driver (not a project type that happens to share the name)? */
function isRawSymbol(symbol: ts.Symbol | undefined): boolean {
  if (symbol === undefined || !RAW_TYPE_NAMES.has(symbol.getName())) return false;
  return (symbol.declarations ?? []).some((declaration) => /[\\/]node_modules[\\/](mongoose|mongodb)[\\/]/.test(declaration.getSourceFile().fileName));
}

/**
 * Is `type` (or one member of a union such as `Model | undefined`) a Mongoose model, a connection, or a driver collection or database? Both the alias and the
 * symbol of the type count: a project-level alias (`type ThingModel = Model<ThingDoc>`) carries its own alias symbol, while the type it names is still raw.
 */
function isRawType(type: ts.Type): boolean {
  if (type.isUnion()) return type.types.some(isRawType);
  return isRawSymbol(type.aliasSymbol) || isRawSymbol(type.getSymbol());
}

/** Where a raw value may go: wrapped in the chokepoint (or handed to an exception), possibly through `model.db` and a `*Model(...)` registration helper. */
function flowsIntoAllowedClass(start: ts.Node): boolean {
  let node = start;
  for (;;) {
    const parent = node.parent;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === 'model') {
      // `connection.model('Name', Schema)`: a registration (the provider hands the model to a factory, checked there). A lookup, or a registration chained into a query, is not.
      const call = parent.parent;
      return ts.isCallExpression(call) && call.expression === parent && call.arguments.length >= 2 && !ts.isPropertyAccessExpression(call.parent);
    }
    if (ts.isPropertyAccessExpression(parent) && parent.expression === node && parent.name.text === 'db') {
      node = parent;
      continue;
    }
    if (ts.isCallExpression(parent) && parent.arguments.some((arg) => arg === node) && /Model$/.test(parent.expression.getText())) {
      node = parent;
      continue;
    }
    if (ts.isNewExpression(parent) && (parent.arguments ?? []).some((arg) => arg === node)) return allowedClasses.has(parent.expression.getText());
    return false;
  }
}

/** Is the value of `node` read for one of its members right away (through parentheses): `(await x).find`, `x().collection`? */
function isQueriedOnTheSpot(node: ts.Node): boolean {
  let outer: ts.Node = node;
  while (ts.isParenthesizedExpression(outer.parent)) outer = outer.parent;
  return (ts.isPropertyAccessExpression(outer.parent) || ts.isElementAccessExpression(outer.parent)) && outer.parent.expression === outer;
}

/** An identifier that names something (a declaration, a type, an import, a property key) rather than reading a value. */
function isNameOnly(node: ts.Identifier): boolean {
  const parent = node.parent;
  if ((ts.isPropertyAccessExpression(parent) && parent.name === node) || (ts.isQualifiedName(parent) && parent.right === node)) return true;
  if (ts.isTypeReferenceNode(parent) || ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isExportSpecifier(parent)) return true;
  return (
    (ts.isParameter(parent) || ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isBindingElement(parent) || ts.isMethodDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isFunctionDeclaration(parent) || ts.isPropertySignature(parent)) &&
    parent.name === node
  );
}

/** The symbol an expression names, through an import alias. */
function symbolOf(checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
  const symbol = checker.getSymbolAtLocation(node);
  return symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0 ? checker.getAliasedSymbol(symbol) : symbol;
}

/** The `provide`, `useFactory` and `inject` of a Nest provider written as an object literal, if `node` is one. */
function providerOf(node: ts.Node): { provide: ts.Expression | undefined; factory: ts.ArrowFunction | ts.FunctionExpression; inject: readonly ts.Expression[] } | undefined {
  if (!ts.isObjectLiteralExpression(node)) return undefined;
  const property = (name: string): ts.Expression | undefined => {
    const found = node.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === name);
    return found?.initializer;
  };
  const factory = property('useFactory');
  if (factory === undefined || !(ts.isArrowFunction(factory) || ts.isFunctionExpression(factory))) return undefined;
  const inject = property('inject');
  return { provide: property('provide'), factory, inject: inject !== undefined && ts.isArrayLiteralExpression(inject) ? inject.elements : [] };
}

/**
 * Every raw access in `files` of `program`, as `file:line what`, with the type checker: a handle counts by its TYPE, declared or inferred, so an untyped factory
 * parameter (typed through the provider token it is injected from), a class field whose type is inferred, or a registered model kept in a local are all seen.
 */
function rawAccessesIn(program: ts.Program, files: readonly string[]): string[] {
  const checker = program.getTypeChecker();
  const sources = files.map((file) => program.getSourceFile(file)).filter((source): source is ts.SourceFile => source !== undefined);

  // The provider tokens whose factory answers a raw handle (`MONGO_CONNECTION`, every `*_MODEL`), across the whole program: a parameter injected from one is raw
  // whatever its annotation says (or does not say).
  const rawTokens = new Set<ts.Symbol>();
  const rawParameters = new Set<ts.Symbol>();
  const providers = (visit: (provider: NonNullable<ReturnType<typeof providerOf>>) => void) => (source: ts.SourceFile) => {
    const walk = (node: ts.Node): void => {
      const provider = providerOf(node);
      if (provider !== undefined) visit(provider);
      ts.forEachChild(node, walk);
    };
    walk(source);
  };
  for (const source of program.getSourceFiles().filter((s) => !s.isDeclarationFile)) {
    providers((provider) => {
      if (provider.provide === undefined) return;
      const signature = checker.getSignatureFromDeclaration(provider.factory);
      const token = symbolOf(checker, provider.provide);
      if (signature !== undefined && token !== undefined && isRawType(checker.getReturnTypeOfSignature(signature))) rawTokens.add(token);
    })(source);
  }
  for (const source of sources) {
    providers((provider) => {
      provider.factory.parameters.forEach((parameter, index) => {
        const token = provider.inject[index];
        const symbol = symbolOf(checker, parameter.name);
        if (token !== undefined && symbol !== undefined) {
          const tokenSymbol = symbolOf(checker, token);
          if (tokenSymbol !== undefined && rawTokens.has(tokenSymbol)) rawParameters.add(symbol);
        }
      });
    })(source);
  }

  const found: string[] = [];
  for (const source of sources) {
    const file = source.fileName.startsWith(SRC) ? source.fileName.slice(SRC.length) : source.fileName;
    const report = (node: ts.Node, what: string): void => {
      found.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} ${what}`);
    };
    const visit = (node: ts.Node): void => {
      if (ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword)) return; // a `declare`: a type, no code
      // A class (a repository, a reader, a guard) that keeps a raw handle as a member or a constructor parameter, declared or inferred.
      if ((ts.isParameter(node) && ts.isConstructorDeclaration(node.parent)) || ts.isPropertyDeclaration(node)) {
        if (isRawType(checker.getTypeAtLocation(node.name))) report(node, 'a class holds a raw handle');
      }
      if (ts.isPropertyAccessExpression(node) && (RAW_PROPERTIES.has(node.name.text) || (node.expression.getText(source) === 'mongoose' && ['connection', 'model', 'models'].includes(node.name.text)))) {
        report(node, `opens a raw handle with .${node.name.text}`);
      }
      // A raw value read anywhere (a factory parameter, a local, a field): it may only be wrapped in the chokepoint, handed to an exception, or registered.
      // A call or an await that answers a raw handle and is queried on the spot (`(await models.modelAt(location, 'Thing')).find({})`, a registration chained into a query).
      if ((ts.isCallExpression(node) || ts.isAwaitExpression(node)) && isRawType(checker.getTypeAtLocation(node)) && isQueriedOnTheSpot(node)) {
        report(node, 'uses a raw handle outside the chokepoint');
      }
      if ((ts.isIdentifier(node) && !isNameOnly(node)) || (ts.isPropertyAccessExpression(node) && !RAW_PROPERTIES.has(node.name.text))) {
        const symbol = symbolOf(checker, node);
        const raw = (symbol !== undefined && rawParameters.has(symbol)) || isRawType(checker.getTypeAtLocation(node));
        if (raw && !flowsIntoAllowedClass(node)) report(node, 'uses a raw handle outside the chokepoint');
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return found;
}

/** A program of the API's compiler options over `files`, plus `virtual` sources that exist only in memory (the fixtures, placed beside the real code). */
function programOf(files: readonly string[], virtual: ReadonlyMap<string, string> = new Map()): ts.Program {
  const config = ts.getParsedCommandLineOfConfigFile(`${API}tsconfig.json`, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined });
  if (config === undefined) throw new Error('apps/api/tsconfig.json cannot be read');
  const host = ts.createCompilerHost(config.options);
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  const getSourceFile = host.getSourceFile.bind(host);
  host.fileExists = (name) => virtual.has(name) || fileExists(name);
  host.readFile = (name) => virtual.get(name) ?? readFile(name);
  host.getSourceFile = (name, language, ...rest) => {
    const text = virtual.get(name);
    return text === undefined ? getSourceFile(name, language, ...rest) : ts.createSourceFile(name, text, language, true);
  };
  return ts.createProgram({ rootNames: [...files], options: { ...config.options, noEmit: true }, host });
}

const exceptionFiles = new Set(RAW_ACCESS_EXCEPTIONS.map((entry) => entry.file));
const productionFiles = globSync('**/*.ts', { cwd: SRC }).map(posix).filter((file) => !file.split('/').includes('__tests__') && !file.endsWith('.spec.ts'));

/** What every fixture declares: a Mongoose schema of a document, the chokepoint and a repository, so each one is a small module the checker understands. */
const PRELUDE = `import type { Connection, Model, Schema } from 'mongoose';
interface ThingDoc { name: string }
declare const ThingSchema: Schema<ThingDoc>;
declare const tenants: unknown;
declare function createConnection(): Connection;
declare function sentinelModel(connection: Connection): Model<ThingDoc>;
declare class TenantScopedCollection<T> { constructor(model: Model<T>, tenants: unknown); }
declare class MongoThingRepository { constructor(...args: unknown[]); }
declare class ThingReader { constructor(...args: unknown[]); }
declare class TenantModels { model<T>(name: string, schema: Schema<T>): Model<T>; modelAt<T>(location: unknown, name: string): Promise<Model<T>>; }
declare const tenantModels: TenantModels;
const MONGO = Symbol('Mongo');
const THING_MODEL = Symbol('ThingModel');
const connectionProvider = { provide: MONGO, useFactory: (): Connection => createConnection() };
const modelProvider = { provide: THING_MODEL, useFactory: (connection: Connection) => connection.model<ThingDoc>('Thing', ThingSchema), inject: [MONGO] };
export const registered = [connectionProvider, modelProvider];
`;

/** Each way a new store could slip past the chokepoint, as a module of its own. */
const CAUGHT: ReadonlyArray<[string, string]> = [
  ['a repository that keeps the Mongoose model', `export class MongoThingStore { constructor(private readonly model: Model<ThingDoc>) {} find() { return this.model.find({}); } }`],
  ['a reader that keeps the connection', `export class ThingStore { private readonly connection!: Connection; }`],
  ['a reader that opens a driver collection', `export class ThingStore { constructor(private readonly c: { collection(n: string): unknown }) {} list() { return this.c.collection('things'); } }`],
  ['a module factory that hands the raw model to a repository', `export const p = { useFactory: (model: Model<ThingDoc>) => new MongoThingRepository(model), inject: [THING_MODEL] };`],
  ['a module factory that queries the model itself', `export const p = { useFactory: (model: Model<ThingDoc>) => ({ all: () => model.find({}) }), inject: [THING_MODEL] };`],
  ['a module factory that looks a model up and queries it', `export const p = { useFactory: (connection: Connection) => connection.model('Thing').find({}), inject: [MONGO] };`],
  ['the global mongoose connection', `import mongoose from 'mongoose'; export const db = () => mongoose.connection.db;`],
  // What only the type checker sees.
  ['an UNTYPED factory parameter injected with a model token', `export const p = { useFactory: (model) => new MongoThingRepository(model), inject: [THING_MODEL] };`],
  ['an UNTYPED factory parameter injected with the connection token', `export const p = { useFactory: (connection) => new ThingReader(connection), inject: [MONGO] };`],
  [
    'a class field whose raw type is INFERRED',
    `export class ThingStore { constructor(private readonly registry: { readonly connection: Connection }) {} private readonly things = this.registry.connection.model<ThingDoc>('Thing', ThingSchema); }`,
  ],
  [
    'a registered model kept in a LOCAL and then queried',
    `export const p = { useFactory: (connection: Connection) => { const things = connection.model<ThingDoc>('Thing', ThingSchema); return { all: () => things.find({}) }; }, inject: [MONGO] };`,
  ],
  // A project-level alias names the raw handle with a name of its own, declared outside mongoose.
  ['a repository that keeps the model through a project-level type ALIAS', `type ThingModel = Model<ThingDoc>; export class ThingStore { constructor(private readonly things: ThingModel) {} }`],
  ['a reader that keeps the connection through a project-level type ALIAS', `type Handle = Connection; export class ThingStore { private readonly handle!: Handle; }`],
  ['a reader that keeps the model through a generic project-level type ALIAS', `type Raw<T> = Model<T>; export class ThingStore { constructor(private readonly things: Raw<ThingDoc>) {} }`],
  // The models of the tenant locations (ADR-0030 §2): the registry hands raw models too.
  ['a reader that queries the model of a location straight from the registry', `export const all = async () => (await tenantModels.modelAt<ThingDoc>({ kind: 'SHARED' }, 'Thing')).find({});`],
  ['a reader that keeps the model of a location the registry handed it', `export const all = async () => { const things = await tenantModels.modelAt<ThingDoc>({ kind: 'SHARED' }, 'Thing'); return things.find({}); };`],
  ['a module factory that queries a model it registers on the registry', `export const p = { useFactory: (models: TenantModels) => models.model<ThingDoc>('Thing', ThingSchema).find({}), inject: [] };`],
];

const ACCEPTED = `export const providers = [
  { provide: 'repository', useFactory: (model: Model<ThingDoc>) => new MongoThingRepository(new TenantScopedCollection(model, tenants), new TenantScopedCollection(sentinelModel(model.db), tenants)), inject: [THING_MODEL] },
  { provide: 'reader', useFactory: (model) => new ThingReader(new TenantScopedCollection(model, tenants)), inject: [THING_MODEL] },
  { provide: 'located', useFactory: (models: TenantModels) => models.model<ThingDoc>('Thing', ThingSchema), inject: [] },
  { provide: 'located reader', useFactory: (models: TenantModels) => new ThingReader(new TenantScopedCollection(models.model<ThingDoc>('Thing', ThingSchema), tenants)), inject: [] },
];`;

const fixturePath = (index: number): string => `${SRC}__chokepoint_fixtures__/fixture-${index}.ts`;
const fixtures = new Map([...CAUGHT.map(([, code], index) => [fixturePath(index), `${PRELUDE}${code}\n`] as const), [fixturePath(CAUGHT.length), `${PRELUDE}${ACCEPTED}\n`]]);

describe('architecture: repositories and readers reach MongoDB only through the tenant chokepoint (ADR-0030)', () => {
  let program: ts.Program;
  let fixtureProgram: ts.Program;
  // Type-checking every source of the API takes a few seconds alone and minutes on a loaded machine: the limits only say how long to wait.
  beforeAll(() => {
    program = programOf(productionFiles.map((file) => `${SRC}${file}`));
    fixtureProgram = programOf([...fixtures.keys()], fixtures);
  }, 600_000);

  it('scans the production sources of the API', () => {
    expect(productionFiles.length).toBeGreaterThan(200);
    expect(productionFiles).toContain('ticketing/infrastructure/persistence/mongo-ticket.repository.ts');
  });

  it('finds no raw model, collection or connection access outside the chokepoint and its listed exceptions', () => {
    expect(rawAccessesIn(program, productionFiles.filter((file) => !exceptionFiles.has(file)).map((file) => `${SRC}${file}`))).toEqual([]);
  }, 300_000);

  it('keeps no exception for a file that is gone, and explains every one', () => {
    expect(RAW_ACCESS_EXCEPTIONS.filter((entry) => !existsSync(`${SRC}${entry.file}`))).toEqual([]);
    expect(RAW_ACCESS_EXCEPTIONS.filter((entry) => entry.reason.trim().length < 20)).toEqual([]);
  });

  it('understands the fixtures (they are valid modules over the real mongoose types, so a miss is the detector, not a broken fixture)', () => {
    const fixture = fixtureProgram.getSourceFile(fixturePath(0));
    expect(fixture).toBeDefined();
    expect(fixtureProgram.getSemanticDiagnostics(fixture).filter((d) => d.category === ts.DiagnosticCategory.Error && /Cannot find module/.test(ts.flattenDiagnosticMessageText(d.messageText, '\n')))).toEqual([]);
  }, 300_000);

  /** The line where a fixture's own code starts: a report from the prelude would prove nothing. */
  const ownCodeFrom = PRELUDE.split('\n').length;
  it.each(CAUGHT.map(([name], index) => [name, index] as const))('the detector catches %s', (_, index) => {
    const lines = rawAccessesIn(fixtureProgram, [fixturePath(index)]).map((found) => Number(/:(\d+) /.exec(found)?.[1]));
    expect(lines.filter((line) => line >= ownCodeFrom)).not.toEqual([]);
    expect(lines.filter((line) => line < ownCodeFrom)).toEqual([]);
  });

  it('accepts what the modules do today: register a model (on a connection or on the registry of tenant locations), wrap it in the chokepoint (typed or not), register a helper model on its connection', () => {
    expect(rawAccessesIn(fixtureProgram, [fixturePath(CAUGHT.length)])).toEqual([]);
  });
});
