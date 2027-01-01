import { Module } from '@nestjs/common';
import type { InjectionToken, Provider } from '@nestjs/common';
import { PersonDataSources } from './application/ports/person-data.js';
import type { DisclosingContext, InternalTextSource, PersonDataSource } from './application/ports/person-data.js';
import { PersonalDataHolders } from './application/ports/personal-data-holder.js';
import type { PersonalDataHolder } from './application/ports/personal-data-holder.js';
import type { ErasingContext } from './domain/erasure-run.js';
import { PERSON_DATA_SOURCES, PERSONAL_DATA_HOLDERS } from './privacy.tokens.js';

/** ADR-0191 §3, §4: the registries of who tells and who erases a person in each context. A module of its own, importing nothing, so that each one registers itself without a cycle. */
@Module({
  providers: [
    { provide: PERSONAL_DATA_HOLDERS, useFactory: () => new PersonalDataHolders() },
    { provide: PERSON_DATA_SOURCES, useFactory: () => new PersonDataSources() },
  ],
  exports: [PERSONAL_DATA_HOLDERS, PERSON_DATA_SOURCES],
})
export class PersonalDataHoldersModule {}

/** A provider that registers the holder of one context when its module is built. The module that lists it imports `PersonalDataHoldersModule`. Nothing injects the provider itself. */
export function personalDataHolderRegistration(context: ErasingContext, build: (...deps: never[]) => PersonalDataHolder, inject: readonly InjectionToken[]): Provider {
  return {
    provide: Symbol(`PersonalDataHolderRegistration(${context})`),
    useFactory: (holders: PersonalDataHolders, ...deps: never[]): true => {
      holders.register(build(...deps));
      return true;
    },
    inject: [PERSONAL_DATA_HOLDERS, ...inject],
  };
}

/** The same for who tells what a context keeps of a person (ADR-0191 §3). */
export function personDataSourceRegistration<C extends DisclosingContext>(context: C, build: (...deps: never[]) => PersonDataSource<C>, inject: readonly InjectionToken[]): Provider {
  return {
    provide: Symbol(`PersonDataSourceRegistration(${context})`),
    useFactory: (sources: PersonDataSources, ...deps: never[]): true => {
      sources.register(build(...deps));
      return true;
    },
    inject: [PERSON_DATA_SOURCES, ...inject],
  };
}

/** The same for the internal texts that only the officer reads. */
export function internalTextSourceRegistration(context: InternalTextSource['context'], build: (...deps: never[]) => InternalTextSource, inject: readonly InjectionToken[]): Provider {
  return {
    provide: Symbol(`InternalTextSourceRegistration(${context})`),
    useFactory: (sources: PersonDataSources, ...deps: never[]): true => {
      sources.registerInternal(build(...deps));
      return true;
    },
    inject: [PERSON_DATA_SOURCES, ...inject],
  };
}
