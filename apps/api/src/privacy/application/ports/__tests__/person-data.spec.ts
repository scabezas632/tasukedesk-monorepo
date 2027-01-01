import { describe, expect, it } from 'vitest';
import { PersonDataSources } from '../person-data.js';
import type { InternalTextSource, PersonDataSource } from '../person-data.js';

const contacts: PersonDataSource<'contacts'> = { context: 'contacts', read: () => Promise.resolve([]) };
const internal = (context: InternalTextSource['context']): InternalTextSource => ({ context, countOf: () => Promise.resolve(new Map()), textsOf: () => Promise.resolve([]) });

describe('who tells what each context keeps of a person (ADR-0191 §3)', () => {
  it('has one source for each context, and a missing one is never taken for nothing to tell', () => {
    const sources = new PersonDataSources();
    sources.register(contacts);
    expect(sources.of('contacts')).toBe(contacts);
    expect(() => sources.register(contacts)).toThrow('Two sources of personal data for contacts');
    expect(() => sources.of('knowledge')).toThrow('Nobody tells the personal data of knowledge');
  });

  it('has both sources of internal texts, or it says which one is missing', () => {
    const sources = new PersonDataSources();
    sources.registerInternal(internal('escalations'));
    expect(() => sources.internalTexts()).toThrow('Nobody tells the internal texts of ticketing');
    sources.registerInternal(internal('ticketing'));
    expect(sources.internalTexts().map(({ context }) => context)).toEqual(['ticketing', 'escalations']);
    expect(() => sources.registerInternal(internal('ticketing'))).toThrow('Two sources of internal texts for ticketing');
  });
});
