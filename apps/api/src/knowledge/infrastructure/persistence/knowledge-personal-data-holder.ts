import { ContactDocumentsHolder } from '../../../shared/infrastructure/persistence/contact-documents-holder.js';
import type { ContactScopedCollection } from '../../../shared/infrastructure/persistence/contact-documents-holder.js';

type Collection = ContactScopedCollection['collection'];

/** The privacy port `PersonalDataHolder` for the academy (ADR-0191 §4): what a customer read, answered, finished and was certified in is deleted. The figures of an article are its own. */
export const knowledgePersonalDataHolder = (deps: { readonly readings: Collection; readonly attempts: Collection; readonly progress: Collection; readonly certificates: Collection }): ContactDocumentsHolder<'knowledge'> =>
  new ContactDocumentsHolder(
    'knowledge',
    [deps.readings, deps.attempts, deps.progress, deps.certificates].map((collection) => ({ collection, filter: (contactId) => ({ contactId }) })),
  );
