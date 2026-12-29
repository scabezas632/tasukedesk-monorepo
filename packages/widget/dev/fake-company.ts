// The people of the company of a customer in the in-memory fake (ADR-0170 §10). DEVELOPMENT AND TESTS ONLY, as `fake-api.ts`. It answers with the shapes and the order of the real one
// (`apps/api/src/knowledge/application/company-progress.ts`): by name, a page at a time, and what each completed and passed, the last one first; and the same by path, by course and by article.
import type { Accomplishment, CompanyPerson, CompanyPersonList, CompanyPersonSummary, CompanySubject, CompanySubjectList, CompanySubjectSummary, SubjectPerson } from '@tasuke/sdk';
import type { DemoPerson } from './demo-people.ts';

/** An article, a course or a path of the academy. */
interface Titled {
  readonly id: string;
  readonly title: string;
}

/** The days of something done. */
type Days = Pick<Accomplishment, 'completedAt' | 'passedAt'>;

/** One of them that somebody did, and who. */
interface Done {
  readonly summary: CompanySubjectSummary;
  readonly people: readonly SubjectPerson[];
}

/** Noon, so that it is the same day wherever it is read. */
const at = (day: string | undefined): string | null => (day === undefined ? null : `${day}T15:00:00.000Z`);
const lastOf = (did: readonly Days[]): string => did.flatMap(({ completedAt, passedAt }) => [completedAt ?? '', passedAt ?? '']).sort().at(-1) ?? '';
const countsOf = (did: readonly Days[]): { readonly completed: number; readonly passed: number } => ({
  completed: did.filter(({ completedAt }) => completedAt !== null).length,
  passed: did.filter(({ passedAt }) => passedAt !== null).length,
});

/** `cursor`: whoever the page before ended with. */
function pageOf<T extends { readonly id: string }>(everybody: readonly T[], limit: number, cursor: string | undefined): { items: T[]; nextCursor: string | null } {
  const from = everybody.findIndex(({ id }) => id === cursor) + 1;
  const items = everybody.slice(from, from + limit);
  return { items, nextCursor: from + limit < everybody.length ? (items.at(-1)?.id ?? null) : null };
}

export class FakeCompany {
  private readonly people: readonly CompanyPerson[];
  private readonly done: readonly Done[];

  constructor(people: readonly DemoPerson[], courses: readonly Titled[], articles: readonly Titled[], paths: readonly Titled[] = []) {
    this.people = people.map(({ id, name, completed, passed }) => {
      const did = (offered: readonly Titled[]): Accomplishment[] =>
        offered
          .map((one) => ({ id: one.id, title: one.title, completedAt: at(completed[one.id.slice(-4)]), passedAt: at(passed[one.id.slice(-4)]) }))
          .filter((one) => lastOf([one]) !== '')
          .sort((a, b) => lastOf([b]).localeCompare(lastOf([a])) || a.title.localeCompare(b.title, 'es'));
      return { id, name, learningPaths: did(paths), courses: did(courses), articles: did(articles) } satisfies CompanyPerson;
    });
    this.done = [...this.doneOf('PATH', paths), ...this.doneOf('COURSE', courses), ...this.doneOf('ARTICLE', articles)];
  }

  list(limit: number, cursor?: string): CompanyPersonList {
    const { items, nextCursor } = pageOf(this.people, limit, cursor);
    return { total: this.people.length, items: items.map((person) => this.summaryOf(person)), nextCursor } satisfies CompanyPersonList;
  }

  person(id: string): CompanyPerson | undefined {
    return this.people.find((person) => person.id === id);
  }

  subjects(): CompanySubjectList {
    return { items: this.done.map(({ summary }) => summary) } satisfies CompanySubjectList;
  }

  subject(id: string, limit: number, cursor?: string): CompanySubject | undefined {
    const done = this.done.find(({ summary }) => summary.id === id);
    return done === undefined ? undefined : ({ ...done.summary, ...pageOf(done.people, limit, cursor) } satisfies CompanySubject);
  }

  private summaryOf({ id, name, learningPaths, courses, articles }: CompanyPerson): CompanyPersonSummary {
    const everything = [...learningPaths, ...courses, ...articles];
    return { id, name, learningPathCount: countsOf(learningPaths).completed, courseCount: countsOf(courses).completed, articleCount: countsOf(articles).completed, examCount: countsOf(everything).passed, lastAt: lastOf(everything) };
  }

  private doneOf(kind: CompanySubjectSummary['kind'], offered: readonly Titled[]): Done[] {
    return [...offered]
      .sort((a, b) => a.title.localeCompare(b.title, 'es'))
      .map(({ id, title }): Done => {
        const people = this.people.flatMap((person) => [...person.learningPaths, ...person.courses, ...person.articles].filter((one) => one.id === id).map(({ completedAt, passedAt }) => ({ id: person.id, name: person.name, completedAt, passedAt })));
        const { completed, passed } = countsOf(people);
        return { summary: { kind, id, title, completedCount: completed, passedCount: passed, lastAt: lastOf(people) }, people };
      })
      .filter(({ people }) => people.length > 0);
  }
}
