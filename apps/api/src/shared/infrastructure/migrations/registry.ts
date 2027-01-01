import type { Migration } from './migration.js';
import { directoryBaseline } from './scripts/2026-10-11-001-directory-baseline.js';
import { organizationBaseline } from './scripts/2026-10-11-002-organization-baseline.js';
import { systemNoticesWindowKey } from './scripts/2026-10-13-001-system-notices-window-key.js';
import { ticketRetentionStartsAt } from './scripts/2026-10-21-001-ticket-retention-starts-at.js';
import { ticketStatusChangedAt } from './scripts/2026-10-25-001-ticket-status-changed-at.js';
import { automationAutoCloseExample } from './scripts/2026-10-25-002-automation-auto-close-example.js';
import { automationTimeRulesSchedule } from './scripts/2026-10-25-003-automation-time-rules-schedule.js';
import { automationNoticeRules } from './scripts/2026-10-25-004-automation-notice-rules.js';
import { satisfactionSurveyTenantId } from './scripts/2026-10-28-001-satisfaction-survey-tenant-id.js';
import { csatSurveyFactsBackfill } from './scripts/2026-10-28-002-csat-survey-facts-backfill.js';
import { satisfactionHistoricalReasons } from './scripts/2026-10-28-003-satisfaction-historical-reasons.js';
import { contactEmailDomain } from './scripts/2026-10-29-001-contact-email-domain.js';
import { companySuggestions } from './scripts/2026-10-29-002-company-suggestions.js';
import { signatureMarkdown } from './scripts/2026-10-30-001-signature-markdown.js';
import { quickRepliesMarkdown } from './scripts/2026-10-30-002-quick-replies-markdown.js';
import { messageSearchText } from './scripts/2026-10-30-003-message-search-text.js';
import { expiredAttachmentReferences } from './scripts/2026-11-01-001-expired-attachment-references.js';
import { ticketSolvedAt } from './scripts/2026-11-12-001-ticket-solved-at.js';
import { automationProductChangeNoticeRules } from './scripts/2026-11-14-001-automation-product-change-notice-rules.js';
import { ticketStatusFactsBackfill } from './scripts/2026-11-16-001-ticket-status-facts-backfill.js';
import { ticketCustomFieldValuesIndex } from './scripts/2026-11-20-001-ticket-custom-field-values-index.js';
import { ticketPersonalContextUnderPii } from './scripts/2026-11-21-001-ticket-personal-context-under-pii.js';
import { organizationCustomFieldCatalogs } from './scripts/2026-11-23-001-organization-custom-field-catalogs.js';
import { customFieldUnifications } from './scripts/2026-11-24-001-custom-field-unifications.js';
import { messageProductId } from './scripts/2026-11-26-001-message-product-id.js';
import { informationRequestedStatus } from './scripts/2026-11-30-001-information-requested-status.js';
import { personalAccessTokens } from './scripts/2026-12-02-001-personal-access-tokens.js';
import { directoryPersonalAccessTokens } from './scripts/2026-12-02-002-directory-personal-access-tokens.js';
import { customerSubscriptions } from './scripts/2026-12-03-001-customer-subscriptions.js';
import { ticketWorkflowVersionIndex } from './scripts/2026-12-11-001-ticket-workflow-version-index.js';
import { ticketMigrations } from './scripts/2026-12-11-002-ticket-migrations.js';
import { escalationQueueOrder } from './scripts/2026-12-21-001-escalation-queue-order.js';
import { brand } from './scripts/2026-12-22-001-brand.js';
import { publicPagesTheme } from './scripts/2026-12-22-002-public-pages-theme.js';
import { reportDashboards } from './scripts/2026-12-31-001-report-dashboards.js';
import { timeInStatusDashboards } from './scripts/2027-01-01-001-time-in-status-dashboards.js';
import { dataRetention } from './scripts/2027-01-02-001-data-retention.js';
import { dataFreeze } from './scripts/2027-01-03-001-data-freeze.js';

/**
 * Every migration of this build. Add a module under `scripts/` named after its id and list it here; the runner orders them by id. A released migration is
 * never edited or removed: its id is recorded in the databases it ran in, and a build without it refuses them (docs/14).
 */
export const MIGRATIONS: readonly Migration[] = [directoryBaseline, organizationBaseline, systemNoticesWindowKey, ticketRetentionStartsAt, ticketStatusChangedAt, automationAutoCloseExample, automationTimeRulesSchedule, automationNoticeRules, satisfactionSurveyTenantId, csatSurveyFactsBackfill, satisfactionHistoricalReasons, contactEmailDomain, companySuggestions, signatureMarkdown, quickRepliesMarkdown, messageSearchText, expiredAttachmentReferences, ticketSolvedAt, automationProductChangeNoticeRules, ticketStatusFactsBackfill, ticketCustomFieldValuesIndex, ticketPersonalContextUnderPii, organizationCustomFieldCatalogs, customFieldUnifications, messageProductId, informationRequestedStatus, personalAccessTokens, directoryPersonalAccessTokens, customerSubscriptions, ticketWorkflowVersionIndex, ticketMigrations, escalationQueueOrder, brand, publicPagesTheme, reportDashboards, timeInStatusDashboards, dataRetention, dataFreeze];
