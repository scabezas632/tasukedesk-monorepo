import { Module } from '@nestjs/common';
import type { InjectionToken, Provider } from '@nestjs/common';
import { ExternalCopySources } from './application/ports/external-copies.js';
import type { ExternalCopySource } from './application/ports/external-copies.js';
import { EXTERNAL_COPY_SOURCES } from './privacy.tokens.js';

/** ADR-0191 §7: the registry of what each integration copied outside. A module of its own, importing nothing, so that each one registers its source without a cycle. */
@Module({
  providers: [{ provide: EXTERNAL_COPY_SOURCES, useFactory: () => new ExternalCopySources() }],
  exports: [EXTERNAL_COPY_SOURCES],
})
export class ExternalCopiesModule {}

/** A provider that registers one integration's source when its module is built. The module that lists it imports `ExternalCopiesModule`. Nothing injects the provider itself. */
export function externalCopyRegistration(name: string, build: (...deps: never[]) => ExternalCopySource, inject: readonly InjectionToken[]): Provider {
  return {
    provide: Symbol(`ExternalCopyRegistration(${name})`),
    useFactory: (sources: ExternalCopySources, ...deps: never[]): true => {
      sources.register(build(...deps));
      return true;
    },
    inject: [EXTERNAL_COPY_SOURCES, ...inject],
  };
}
