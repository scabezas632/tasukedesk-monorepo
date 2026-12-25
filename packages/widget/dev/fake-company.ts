// The people of the company of a customer in the in-memory fake (ADR-0170 §10). DEVELOPMENT AND TESTS ONLY, as `fake-api.ts`. It answers with the shapes and the order of the real one
// (`apps/api/src/knowledge/application/company-progress.ts`): by name, a page at a time, and what each completed and passed, the last one first.
import type { Accomplishment, CompanyPerson, CompanyPersonList, CompanyPersonSummary } from '@tasuke/sdk';
import type { DemoPerson } from './demo-people.ts';

/** An article or a path of the academy. */
interface Titled {
  readonly id: string;
  readonly title: string;
}

/** Noon, so that it is the same day wherever it is read. */
const at = (day: string | undefined): string | null => (day === undefined ? null : `${day}T15:00:00.000Z`);
const lastOf = ({ completedAt, passedAt }: Accomplishment): string => [completedAt ?? '', passedAt ?? ''].sort().at(-1) ?? '';

export class FakeCompany {
  private readonly people: readonly CompanyPerson[];

  constructor(people: readonly DemoPerson[], paths: readonly Titled[], articles: readonly Titled[]) {
    this.people = people.map(({ id, name, completed, passed }) => {
      const did = (offered: readonly Titled[]): Accomplishment[] =>
        offered
          .map((one) => ({ id: one.id, title: one.title, completedAt: at(completed[one.id.slice(-4)]), passedAt: at(passed[one.id.slice(-4)]) }))
          .filter((one) => lastOf(one) !== '')
          .sort((a, b) => lastOf(b).localeCompare(lastOf(a)) || a.title.localeCompare(b.title, 'es'));
      return { id, name, paths: did(paths), articles: did(articles) } satisfies CompanyPerson;
    });
  }

  /** `cursor`: whoever the page before ended with. */
  list(limit: number, cursor?: string): CompanyPersonList {
    const from = this.people.findIndex(({ id }) => id === cursor) + 1;
    const items = this.people.slice(from, from + limit).map((person) => this.summaryOf(person));
    return { total: this.people.length, items, nextCursor: from + limit < this.people.length ? (items.at(-1)?.id ?? null) : null } satisfies CompanyPersonList;
  }

  person(id: string): CompanyPerson | undefined {
    return this.people.find((person) => person.id === id);
  }

  private summaryOf({ id, name, paths, articles }: CompanyPerson): CompanyPersonSummary {
    const [everything, completed] = [[...paths, ...articles], (items: readonly Accomplishment[]) => items.filter(({ completedAt }) => completedAt !== null).length];
    return { id, name, pathCount: completed(paths), articleCount: completed(articles), examCount: everything.filter(({ passedAt }) => passedAt !== null).length, lastAt: everything.map(lastOf).sort().at(-1) ?? '' };
  }
}
