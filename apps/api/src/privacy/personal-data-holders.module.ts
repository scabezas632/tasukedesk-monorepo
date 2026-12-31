import { Module } from '@nestjs/common';
import type { InjectionToken, Provider } from '@nestjs/common';
import { PersonalDataHolders } from './application/ports/personal-data-holder.js';
import type { PersonalDataHolder } from './application/ports/personal-data-holder.js';
import type { ErasingContext } from './domain/erasure-run.js';
import { PERSONAL_DATA_HOLDERS } from './privacy.tokens.js';

/** ADR-0191 §4: the registry of who erases a person from each context. A module of its own, importing nothing, so that each one registers its holder without a cycle. */
@Module({
  providers: [{ provide: PERSONAL_DATA_HOLDERS, useFactory: () => new PersonalDataHolders() }],
  exports: [PERSONAL_DATA_HOLDERS],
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
