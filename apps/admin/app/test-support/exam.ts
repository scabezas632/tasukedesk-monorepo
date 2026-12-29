import type { CompleterList, Exam } from '@tasuke/sdk';

/** The exam that nobody wrote yet, as the API answers it. */
export const noExam = (kind: Exam['kind'], id: string): Exam => ({ id, kind, productId: 'p1', title: '', language: 'es', version: 0, number: 1, enabled: false, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false, questions: [], articles: [], answered: 0, passed: 0, updatedAt: null, updatedBy: null });

/** What the cards beside an article or a course read by themselves, by the address they ask: the exam that nobody wrote, or that nobody completed it. */
export function besideAnswer(url: string): Exam | CompleterList {
  const [, kind, id] = /^\/api\/knowledge\/exams\/(article|course)\/([^/]+)$/.exec(url) ?? [];
  return id === undefined ? { total: 0, items: [], nextCursor: null } : noExam(kind === 'course' ? 'COURSE' : 'ARTICLE', id);
}
