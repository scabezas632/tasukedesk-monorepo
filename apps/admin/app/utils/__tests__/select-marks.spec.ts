import { describe, expect, it } from 'vitest';
import { agentMark, initialsOf, priorityMark, statusMark } from '../select-marks';

describe('the initials of an agent', () => {
  it.each([
    ['Grace Hopper', 'GH'],
    ['Ada', 'A'],
    ['  tomás   técnico ', 'TT'],
    ['María José de la Cruz', 'MC'],
    ['Ángel Ñandú', 'ÁÑ'],
    ['A\u0301ngel N\u0303andu\u0301', 'ÁÑ'], // decomposed: one letter each, not a base without its accent
    ['Grace Hopper (ex)', 'GH'], // a word that does not start with a letter is no surname
    ['李 小龙', '李小'],
  ])('reads %j as %s', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });

  it.each([[undefined], [null], [''], ['   '], ['—'], ['(?)']])('has none for the unknown name %j', (name) => {
    expect(initialsOf(name)).toBe('');
  });
});

describe('the mark of an option', () => {
  it('names a person, and nobody when the name is missing', () => {
    expect(agentMark('Ada Lovelace')).toEqual({ kind: 'initials', initials: 'AL' });
    expect(agentMark(undefined)).toEqual({ kind: 'nobody' });
    expect(agentMark('   ')).toEqual({ kind: 'nobody' });
  });

  it('keeps a person whose name gives no initials apart from nobody', () => {
    expect(agentMark('(?)')).toEqual({ kind: 'initials', initials: '' });
  });

  it('wears the seal of a status category, and none for a category this panel does not know yet', () => {
    expect(statusMark('SOLVED')).toEqual({ kind: 'seal', category: 'SOLVED' });
    expect(statusMark('SOMETHING_NEW')).toBeUndefined();
    expect(statusMark(undefined)).toBeUndefined();
  });

  it('wears the tape of a priority, and none for a priority this panel does not know yet', () => {
    expect(priorityMark('URGENT')).toEqual({ kind: 'tape', priority: 'URGENT' });
    expect(priorityMark('SOMETHING_NEW')).toBeUndefined();
  });
});
