import { Module } from '@nestjs/common';
import { IdentityModule } from '../../../identity/identity.module.js';
import { AgentAuthGuard } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ZendeskImportController } from '../http/zendesk-import.controller.js';
import { ZendeskImportModule } from './zendesk-import.module.js';

/**
 * The HTTP side of the Zendesk import (ADR-0079): the organization administrator's routes, with the agent guard. A module of its own so that the
 * `import zendesk` command, which builds `ZendeskImportModule` without an HTTP server, never wires a controller or a guard.
 */
@Module({
  imports: [ZendeskImportModule, IdentityModule],
  controllers: [ZendeskImportController],
  providers: [AgentAuthGuard],
})
export class ZendeskImportHttpModule {}
