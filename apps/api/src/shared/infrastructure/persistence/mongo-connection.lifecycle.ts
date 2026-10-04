import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Connection } from 'mongoose';
import { mongoConfig } from '../../../config/mongo.config.js';
import { safeErrorCode } from '../safe-error-code.js';
import { MONGO_CONNECTION } from './persistence.tokens.js';

/**
 * Opens the connection at module init (so a database that is down fails the boot, and nothing connects
 * when the app is only created, as the OpenAPI generator does) and closes it on shutdown.
 */
@Injectable()
export class MongoConnectionLifecycle implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(MongoConnectionLifecycle.name);

  constructor(
    @Inject(MONGO_CONNECTION) private readonly connection: Connection,
    @Inject(mongoConfig.KEY) private readonly config: ConfigType<typeof mongoConfig>,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.connection.openUri(this.config.uri, { serverSelectionTimeoutMS: this.config.serverSelectionTimeoutMs });
      // Models are registered by the modules that own them; creating their indexes and collections here
      // makes the first transaction independent of lazy creation.
      await Promise.all(Object.values(this.connection.models).map((model) => model.init()));
    } catch (error) {
      // Driver messages can echo the connection string: log and rethrow only a classification.
      const code = safeErrorCode(error);
      const classification = `${error instanceof Error ? error.name : 'NonError'}${code === undefined ? '' : ` ${code}`}`;
      this.logger.fatal(`mongo_connect_failed error=${classification}`);
      // eslint-disable-next-line preserve-caught-error -- the cause is dropped on purpose: driver errors can echo the connection string
      throw new Error(`Cannot connect to MongoDB (${classification})`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.connection.close();
  }
}
