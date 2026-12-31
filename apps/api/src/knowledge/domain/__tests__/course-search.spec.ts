import { describe, expect, it } from 'vitest';
import { searchCourses } from '../course-search.js';
import type { ExcerptPiece } from '../article-excerpt.js';
import type { PublishedCourse } from '../course.repository.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/** ADR-0187: the courses that the search of the academy finds, by what they say of themselves. */
describe('the search of the courses', () => {
  const course = (id: string, content: Partial<PublishedCourse>): PublishedCourse => ({
    id, productId: PRODUCT, title: id, description: '', audience: '', image: null, language: 'es', articleIds: [], sections: [], certificate: false, translations: [], ...content,
  });
  const find = (courses: readonly PublishedCourse[], text: string) => searchCourses(courses, text).map(({ courseId }) => courseId);
  const marked = (pieces: readonly ExcerptPiece[]) => pieces.map((piece) => (piece.found ? `[${piece.text}]` : piece.text)).join('');

  it('finds what says it in the title, then in the description, and then in a section or in who it is for', () => {
    const courses = [
      course('section', { sections: [{ title: 'Presupuestos', articleIds: [], translations: [] }] }),
      course('audience', { audience: 'Para quien hace un presupuesto a diario' }),
      course('description', { description: 'Del presupuesto a la obra' }),
      course('title', { title: 'Presupuestos de principio a fin' }),
      course('other', { title: 'Bodega' }),
    ];
    expect(find(courses, 'presupuesto').slice(0, 2)).toEqual(['title', 'description']);
    expect(find(courses.slice(0, 2), 'presupuesto').sort()).toEqual(['audience', 'section']);
  });

  it('leaves out what says less than half of it, and looks for nothing without a word', () => {
    const courses = [course('one', { title: 'Presupuestos' })];
    expect([find(courses, 'presupuesto de bodega y contratos'), find(courses, ' ¿? ')]).toEqual([[], []]);
  });

  it('looks in every language, and finds a course once', () => {
    const courses = [course('one', { title: 'Presupuestos', translations: [{ language: 'en', title: 'Budgets', description: 'From the template', audience: '' }] })];
    expect([find(courses, 'budget'), find(courses, 'presupuesto')]).toEqual([['one'], ['one']]);
  });

  it('tells apart what was looked for in its title and in its whole description, in the language of the customer', () => {
    const description = `${'De la plantilla al archivo. '.repeat(9)}El presupuesto.`;
    const budgets = course('one', { title: 'Presupuestos', description, translations: [{ language: 'en', title: 'Budgets', description: 'Every budget', audience: '' }] });
    const [found] = searchCourses([budgets], 'presupuesto');
    expect(found && [marked(found.title), marked(found.description)]).toEqual(['[Presupuestos]', description.replace('presupuesto', '[presupuesto]')]);
    const [english] = searchCourses([budgets], 'budget', 'en');
    expect(english && [marked(english.title), marked(english.description)]).toEqual(['[Budgets]', 'Every [budget]']);
  });
});
