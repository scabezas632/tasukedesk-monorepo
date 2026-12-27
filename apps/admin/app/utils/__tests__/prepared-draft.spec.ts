import { describe, expect, it } from 'vitest';
import { wordsForCustomers } from '../prepared-draft';

/** The API writes the same ones when an alert prepares a draft: its spec (`apps/api/src/bulletins/domain/__tests__/prepared-draft.spec.ts`) has these very cases. */
describe('the words of the draft of an alert, for the components chosen in it', () => {
  it.each([
    [['Ingreso'], 'Problemas en Ingreso', 'Algunas personas pueden tener problemas con Ingreso. Estamos revisando y avisaremos aquí.'],
    [['Ingreso', 'App Onsite'], 'Problemas en Ingreso y App Onsite', 'Algunas personas pueden tener problemas con Ingreso y App Onsite. Estamos revisando y avisaremos aquí.'],
    [['Ingreso', 'Informes'], 'Problemas en Ingreso e Informes', 'Algunas personas pueden tener problemas con Ingreso e Informes. Estamos revisando y avisaremos aquí.'],
    [['A', 'B', 'C', 'D'], 'Problemas en A, B, C y D', 'Algunas personas pueden tener problemas con A, B, C y D. Estamos revisando y avisaremos aquí.'],
    [['A', 'B', 'C', 'D', 'E'], 'Problemas en A, B, C y 2 más', 'Algunas personas pueden tener problemas con A, B, C y 2 más. Estamos revisando y avisaremos aquí.'],
  ])('of %j name them and nothing else', (names, title, text) => {
    expect(wordsForCustomers(names)).toEqual({ title, text });
  });

  it('say once the name that two systems share, and nothing without a component', () => {
    expect(wordsForCustomers(['Ingreso', 'Documentos', 'Ingreso']).title).toBe('Problemas en Ingreso y Documentos');
    expect(wordsForCustomers([])).toEqual({ title: '', text: '' });
  });

  it('fit in a title whatever the names are', () => {
    const long = (letter: string) => letter.repeat(100); // the longest a component can be
    expect(wordsForCustomers([long('a'), long('b'), long('c')]).title).toBe(`Problemas en ${long('a')} y 2 más`);
  });
});
