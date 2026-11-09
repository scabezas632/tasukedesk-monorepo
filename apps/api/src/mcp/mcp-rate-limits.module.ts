import { Module } from '@nestjs/common';
import type { Connection } from 'mongoose';
import { RateLimitWindowSchema } from '../shared/infrastructure/mongo-rate-limiter.js';
import type { RateLimitWindowDoc } from '../shared/infrastructure/mongo-rate-limiter.js';
import { MongoModule } from '../shared/infrastructure/persistence/mongo.module.js';
import { DIRECTORY_CONNECTION } from '../shared/infrastructure/persistence/persistence.tokens.js';
import { MCP_RATE_LIMIT_WINDOW_MODEL } from './mcp.tokens.js';

/**
 * ADR-0103 §8: the windows of the MCP's rate limiters shared by every replica (`rate_limit_windows`). Each gate (the authorization server, the Slackbot gate and
 * later `/v1/mcp`) imports this module and builds its own `MongoRateLimiter` over the model, so no gate depends on another to count its requests.
 */
@Module({
  imports: [MongoModule],
  providers: [
    // In the directory database: the counts are per address, client or agent, and belong to no organization.
    { provide: MCP_RATE_LIMIT_WINDOW_MODEL, useFactory: (directory: Connection) => directory.model<RateLimitWindowDoc>('RateLimitWindow', RateLimitWindowSchema), inject: [DIRECTORY_CONNECTION] },
  ],
  exports: [MCP_RATE_LIMIT_WINDOW_MODEL],
})
export class McpRateLimitsModule {}
