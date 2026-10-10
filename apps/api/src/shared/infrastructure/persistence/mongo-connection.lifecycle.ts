import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OnApplicationShutdown, OnModuleInit } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import type { Connection } from 'mongoose';
import { mongoConfig } from '../../../config/mongo.config.js';
import { classifyError } from '../safe-error-code.js';
import { DIRECTORY_CONNECTION, MONGO_CONNECTION } from './persistence.tokens.js';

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
    /** The global directory's database (ADR-0030 §3): `useDb` on the same client, so it opens with the connection; only its models need creating. */
    @Inject(DIRECTORY_CONNECTION) private readonly directory: Connection,
  ) {}

  async onModuleInit(): Promise<void> {
    try {
      await this.connection.openUri(this.config.uri, { serverSelectionTimeoutMS: this.config.serverSelectionTimeoutMs });
      // Models are registered by the modules that own them; creating their indexes and collections here
      // makes the first transaction independent of lazy creation.
      await Promise.all([...Object.values(this.connection.models), ...Object.values(this.directory.models)].map((model) => model.init()));
    } catch (error) {
      // Driver messages can echo the connection string: log and rethrow only a classification.
      const { name, code } = classifyError(error);
      const classification = `${name}${code === undefined ? '' : ` ${code}`}`;
      this.logger.fatal(`mongo_connect_failed error=${classification}`);
      // eslint-disable-next-line preserve-caught-error -- the cause is dropped on purpose: driver errors can echo the connection string
      throw new Error(`Cannot connect to MongoDB (${classification})`);
    }
  }

  async onApplicationShutdown(): Promise<void> {
    await this.connection.close();
  }
}
