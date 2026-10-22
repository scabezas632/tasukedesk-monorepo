import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { DirectoryModule } from '../../../shared/infrastructure/directory/directory.module.js';
import { EventingModule } from '../../../shared/infrastructure/eventing.module.js';
import type { InProcessEventDispatcher } from '../../../shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { EVENT_DISPATCHER } from '../../../shared/infrastructure/messaging/messaging.tokens.js';
import { MongoModule } from '../../../shared/infrastructure/persistence/mongo.module.js';
import { SchedulingModule } from '../../../shared/infrastructure/scheduling/scheduling.module.js';
import { TenantContextModule } from '../../../shared/infrastructure/tenancy/tenant-context.module.js';
import { SharedModule } from '../../../shared/shared.module.js';
import { ZENDESK_IMPORT_SERVICES } from '../../ticketing.tokens.js';
import { ZendeskImportModule } from './zendesk-import.module.js';
import type { ZendeskImportServices } from './zendesk-import.module.js';

/** The infrastructure of the API without its HTTP side (no controllers served, no Slack connection, no metrics server), and the import's own module. */
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), SharedModule, TenantContextModule, MongoModule, DirectoryModule, EventingModule, SchedulingModule, ZendeskImportModule],
})
export class ZendeskImportCommandModule {}

/**
 * Boots the application for one `import zendesk` run, with the API's own environment. The process runs no scheduled work (`SCHEDULER_ENABLED=false` for
 * itself: the API's runner takes the expiry tasks the import schedules) and dispatches no event (its dispatcher is stopped at once: the API's projects the
 * `ticketing.ticket-imported` events), so the command only writes what the use case writes.
 */
export async function openZendeskImportContext(): Promise<{ readonly services: ZendeskImportServices; close(): Promise<void> }> {
  process.env['SCHEDULER_ENABLED'] = 'false';
  const context = await NestFactory.createApplicationContext(ZendeskImportCommandModule, { abortOnError: false });
  try {
    await context.get<InProcessEventDispatcher>(EVENT_DISPATCHER, { strict: false }).stop();
    return { services: context.get<ZendeskImportServices>(ZENDESK_IMPORT_SERVICES, { strict: false }), close: () => context.close() };
  } catch (error) {
    await context.close();
    throw error;
  }
}
