import { Module, StandardSchemaSerializerInterceptor, StandardSchemaValidationPipe } from '@nestjs/common';
import { APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ProblemDetailsFilter } from './shared/infrastructure/http/problem-details.filter.js';
import { ValidationProblemException } from './shared/infrastructure/http/problem-exceptions.js';
import {
  PROBLEM_TYPE_BASE_URI,
  readProblemTypeBaseUri,
} from './shared/infrastructure/http/problem-type-base-uri.js';
import { HealthController } from './shared/infrastructure/http/health.controller.js';

@Module({
  controllers: [HealthController],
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
