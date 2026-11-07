import { describe, expect, it } from 'vitest';
import { agentMark, initialsOf, personMark, priorityMark, statusMark } from '../select-marks';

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

  it('carries the image of a person when there is one, and their initials for when it does not load', () => {
    expect(agentMark('Ada Lovelace', '/api/agents/a/avatar?size=64&v=1')).toEqual({ kind: 'initials', initials: 'AL', src: '/api/agents/a/avatar?size=64&v=1' });
    expect(agentMark('Ada Lovelace', undefined)).toEqual({ kind: 'initials', initials: 'AL' });
    expect(agentMark(undefined, '/api/agents/a/avatar?size=64&v=1')).toEqual({ kind: 'nobody' });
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

describe('the mark of a known agent', () => {
  it('wears their image at the size of a list through the BFF, or their initials when they have none', () => {
    const id = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
    expect(personMark({ id, displayName: 'Ada Lovelace', avatar: { version: 2, url64: '', url256: '' } })).toEqual({ kind: 'initials', initials: 'AL', src: `/api/agents/${id}/avatar?size=64&v=2` });
    expect(personMark({ id, displayName: 'Ada Lovelace', avatar: null })).toEqual({ kind: 'initials', initials: 'AL' });
    expect(personMark({ id, displayName: 'Ada Lovelace' })).toEqual({ kind: 'initials', initials: 'AL' });
  });
});
