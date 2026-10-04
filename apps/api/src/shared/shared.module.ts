import { Module } from '@nestjs/common';
import { DefaultDomainContextFactory } from './kernel/domain-context.js';
import type { Clock } from './kernel/clock.js';
import type { IdGenerator } from './kernel/id-generator.js';
import { CLOCK, DOMAIN_CONTEXT_FACTORY, ID_GENERATOR } from './shared.tokens.js';
import { SystemClock } from './infrastructure/system-clock.js';
import { UuidV7IdGenerator } from './infrastructure/uuid-v7-id-generator.js';

/** Clock, id generator and the domain context factory built from them. Tests override CLOCK and ID_GENERATOR. */
@Module({
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    { provide: ID_GENERATOR, useClass: UuidV7IdGenerator },
    {
      provide: DOMAIN_CONTEXT_FACTORY,
      useFactory: (clock: Clock, ids: IdGenerator) => new DefaultDomainContextFactory(clock, ids),
      inject: [CLOCK, ID_GENERATOR],
    },
  ],
  exports: [CLOCK, ID_GENERATOR, DOMAIN_CONTEXT_FACTORY],
})
export class SharedModule {}
