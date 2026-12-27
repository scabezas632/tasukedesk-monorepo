import { describe, expect, it } from 'vitest';
import { characterCount } from '../../../shared/kernel/text.js';
import { wordsForCustomers } from '../prepared-draft.js';

describe('the words of the draft of an alert (ADR-0173 §6)', () => {
  it.each([
    [['Ingreso'], 'Problemas en Ingreso', 'Algunas personas pueden tener problemas con Ingreso. Estamos revisando y avisaremos aquí.'],
    [['Ingreso', 'App Onsite'], 'Problemas en Ingreso y App Onsite', 'Algunas personas pueden tener problemas con Ingreso y App Onsite. Estamos revisando y avisaremos aquí.'],
    [['Ingreso', 'Informes'], 'Problemas en Ingreso e Informes', 'Algunas personas pueden tener problemas con Ingreso e Informes. Estamos revisando y avisaremos aquí.'],
    [['A', 'B', 'C', 'D'], 'Problemas en A, B, C y D', 'Algunas personas pueden tener problemas con A, B, C y D. Estamos revisando y avisaremos aquí.'],
    [['A', 'B', 'C', 'D', 'E'], 'Problemas en A, B, C y 2 más', 'Algunas personas pueden tener problemas con A, B, C y 2 más. Estamos revisando y avisaremos aquí.'],
  ])('of %j name them and nothing else', (names, title, text) => {
    expect(wordsForCustomers(names, 150)).toEqual({ title, text });
  });

  it('say once the name that two systems share', () => {
    expect(wordsForCustomers(['Ingreso', 'Documentos', 'Ingreso'], 150).title).toBe('Problemas en Ingreso y Documentos');
  });

  it('say nothing when it is not known what fails: the name of a service is not for a customer', () => {
    expect(wordsForCustomers([], 150)).toEqual({ title: '', text: '' });
  });

  it('fit in a title whatever the names are', () => {
    const long = (letter: string) => letter.repeat(100); // the longest a component can be
    expect(wordsForCustomers([long('a'), long('b'), long('c')], 150).title).toBe(`Problemas en ${long('a')} y 2 más`);
    const many = Array.from({ length: 630 }, (_, i) => `${long('ñ').slice(3)}${String(i).padStart(3, '0')}`);
    expect(characterCount(wordsForCustomers(many, 150).title)).toBeLessThanOrEqual(150);
  });
});
