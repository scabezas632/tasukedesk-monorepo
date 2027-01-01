import { Module, StandardSchemaSerializerInterceptor, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ProblemDetailsFilter } from './shared/infrastructure/http/problem-details.filter.js';
import { ValidationProblemException } from './shared/infrastructure/http/problem-exceptions.js';
import {
  PROBLEM_TYPE_BASE_URI,
  readProblemTypeBaseUri,
} from './shared/infrastructure/http/problem-type-base-uri.js';
import { HealthController } from './shared/infrastructure/http/health.controller.js';
import { ReadinessController } from './shared/infrastructure/http/readiness.controller.js';
import { EventingModule } from './shared/infrastructure/eventing.module.js';
import { MongoModule } from './shared/infrastructure/persistence/mongo.module.js';
import { SharedModule } from './shared/shared.module.js';
import { MetricsModule } from './shared/infrastructure/metrics/metrics.module.js';
import { TenantContextModule } from './shared/infrastructure/tenancy/tenant-context.module.js';
import { DirectoryModule } from './shared/infrastructure/directory/directory.module.js';
import { SchedulingModule } from './shared/infrastructure/scheduling/scheduling.module.js';
import { AuditModule } from './audit/audit.module.js';
import { ContactsModule } from './contacts/contacts.module.js';
import { IdentityModule } from './identity/identity.module.js';
import { ContactsHttpModule } from './contacts/contacts-http.module.js';
import { ProductsHttpModule } from './products/products-http.module.js';
import { ProductsModule } from './products/products.module.js';
import { TicketingModule } from './ticketing/ticketing.module.js';
import { EscalationsModule } from './escalations/escalations.module.js';
import { CannedResponsesModule } from './canned-responses/canned-responses.module.js';
import { AutomationEngineModule } from './automations/automation-engine.module.js';
import { AutomationsModule } from './automations/automations.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { TenancyModule } from './tenancy/tenancy.module.js';
import { EmailModule } from './email/email.module.js';
import { InstallationModule } from './installation/installation.module.js';
import { WidgetBundleModule } from './installation/widget-bundle.module.js';
import { SlackModule } from './slack/slack.module.js';
import { McpModule } from './mcp/mcp.module.js';
import { McpOAuthGateModule } from './mcp/mcp-oauth-gate.module.js';
import { SlackbotMcpModule } from './mcp/slackbot-mcp.module.js';
import { McpAuthorizationModule } from './mcp/mcp-authorization.module.js';
import { ZendeskImportHttpModule } from './ticketing/infrastructure/import/zendesk-import-http.module.js';
import { ZendeskImportModule } from './ticketing/infrastructure/import/zendesk-import.module.js';
import { LinearModule } from './linear/linear.module.js';
import { AcademyPortalModule } from './knowledge/academy-portal.module.js';
import { KnowledgeModule } from './knowledge/knowledge.module.js';
import { BulletinsModule } from './bulletins/bulletins.module.js';
import { MonitoringModule } from './bulletins/monitoring.module.js';
import { StatusPagesModule } from './bulletins/status-pages.module.js';
import { DataRetentionModule } from './privacy/data-retention.module.js';
import { PrivacyModule } from './privacy/privacy.module.js';
import { SatisfactionModule } from './satisfaction/satisfaction.module.js';
import { AnalyticsModule } from './analytics/analytics.module.js';

@Module({
  imports: [
    // Configuration comes from the process environment (`node --env-file` locally); no .env file is read here.
    ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
    MetricsModule,
    SharedModule,
    TenantContextModule,
    MongoModule,
    DirectoryModule,
    EventingModule,
    SchedulingModule,
    AuditModule,
    TenancyModule,
    IdentityModule,
    ProductsModule,
    ProductsHttpModule,
    ContactsHttpModule,
    ContactsModule,
    TicketingModule,
    SatisfactionModule,
    // ADR-0089 §1: read models for statistics, fed by outbox events (the CSAT projection first).
    AnalyticsModule,
    EscalationsModule,
    CannedResponsesModule,
    KnowledgeModule,
    AcademyPortalModule,
    // ADR-0173: Shirase, incidents and maintenances, the monitoring that warns of them and the pages that show them to anybody.
    BulletinsModule,
    MonitoringModule,
    StatusPagesModule,
    // ADR-0191: the rights over personal data.
    PrivacyModule,
    DataRetentionModule,
    // ADR-0085: the administration of automation rules. Nothing runs a rule yet.
    AutomationsModule,
    AutomationEngineModule,
    NotificationsModule,
    EmailModule,
    InstallationModule,
    // ADR-0113: the widget bundle, served from the files of the image.
    WidgetBundleModule,
    SlackModule,
    // ADR-0103 §1: the common read-only tool layer of the MCP server; its gates arrive in slices 2 and 3c.
    McpModule,
    SlackbotMcpModule,
    McpOAuthGateModule,
    McpAuthorizationModule,
    // ADR-0079: the Zendesk import of each organization. Its scheduler handler (ticketing.zendesk-import-run) registers in the API process.
    ZendeskImportModule,
    ZendeskImportHttpModule,
    // ADR-0124 §1: the organization's Linear connection (OAuth, sealed tokens); the sync itself arrives in later slices.
    LinearModule,
  ],
  controllers: [HealthController, ReadinessController],
  providers: [
    { provide: PROBLEM_TYPE_BASE_URI, useFactory: () => readProblemTypeBaseUri() },
    // Response allowlist: schemas from @ApiOk strip undeclared keys (golden rules 2 and 7).
    { provide: APP_INTERCEPTOR, useClass: StandardSchemaSerializerInterceptor },
    {
      provide: APP_PIPE,
      useValue: new StandardSchemaValidationPipe({
        exceptionFactory: (issues) => new ValidationProblemException(issues),
      }),
    },
    // One catch-all filter writes every error body as application/problem+json (errors-and-results).
    { provide: APP_FILTER, useClass: ProblemDetailsFilter },
  ],
})
export class AppModule {}
