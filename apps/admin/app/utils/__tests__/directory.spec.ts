import { describe, expect, it } from 'vitest';
import { agentsMeFirst, cellText, createLookup, UNKNOWN } from '../directory';
import type { Directory } from '../directory';

const directory: Directory = {
  defaultNewStatusId: 's-new',
  statuses: [
    { id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null },
    { id: 's-old', name: 'En revisión (antiguo)', category: 'ON_HOLD', archived: true, syncRole: null },
  ],
  topics: [{ id: 't1', name: 'Acceso', archived: false, productId: 'p', parentTopicId: null, depth: 1 }],
  teams: [{ id: 'team1', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['a1'], productId: 'p' }],
  agents: [
    { id: 'a1', displayName: 'Ada Agent', active: true },
    { id: 'a2', displayName: 'Bruno Baja', active: false },
  ],
  companies: [{ id: 'c1', name: 'Acme', domains: ['acme.test'] }],
};
const lookup = createLookup(directory);

describe('the companies of the directory', () => {
  it('are listed by name, ignoring case and accents, for the dialog that links a customer to one', () => {
    const list = createLookup({ ...directory, companies: [{ id: 'c1', name: 'zeta', domains: [] }, { id: 'c2', name: 'Árbol', domains: [] }, { id: 'c3', name: 'Acme', domains: [] }] }).companies();
    expect(list.map((c) => c.name)).toEqual(['Acme', 'Árbol', 'zeta']);
  });
});

describe('the directory lookup', () => {
  it('turns ids into names', () => {
    expect(lookup.statusName('s-new')).toBe('Nuevo');
    expect(lookup.topicName('t1')).toBe('Acceso');
    expect(lookup.teamName('team1')).toBe('Mesa de ayuda');
    expect(lookup.agentName('a1')).toBe('Ada Agent');
    expect(lookup.companyName('c1')).toBe('Acme');
  });

  it('says nothing for an id it does not know, and for no id: the screen shows a dash, never the id', () => {
    expect(lookup.statusName('nope')).toBeUndefined();
    expect(lookup.agentName(null)).toBeUndefined();
    expect(lookup.topicName(undefined)).toBeUndefined();
  });

  it('keeps an archived status readable and marks it, because tickets keep the status they have', () => {
    expect(lookup.status('s-old')).toMatchObject({ name: 'En revisión (antiguo)', archived: true, category: 'ON_HOLD' });
  });

  it('knows whether an agent is still active, so a deactivated assignee can be marked', () => {
    expect(lookup.agent('a2')).toMatchObject({ displayName: 'Bruno Baja', active: false });
  });

  it('lists the active agents of the product by name, for assigning, whatever their team (ADR-0063 §3)', () => {
    expect(lookup.activeAgents().map((agent) => agent.id)).toEqual(['a1']);
    const many = createLookup({ ...directory, agents: [{ id: 'z', displayName: 'Zoe', active: true }, { id: 'x', displayName: 'Álvaro', active: true }, { id: 'y', displayName: 'Bea', active: false }] });
    expect(many.activeAgents().map((agent) => agent.displayName)).toEqual(['Álvaro', 'Zoe']);
  });

  // ADR-0121 §4: the directory lists every agent with a role (the history names them); a viewer is marked not assignable and is never offered. No mark reads as assignable.
  it('lists who can be given work in the product by name: active, and not marked as not assignable', () => {
    const marked = createLookup({
      ...directory,
      agents: [
        { id: 'v', displayName: 'Vera', active: true, assignable: false },
        { id: 'z', displayName: 'Zoe', active: true, assignable: true },
        { id: 'x', displayName: 'Álvaro', active: true },
        { id: 'y', displayName: 'Bea', active: false, assignable: false },
      ],
    });
    expect(marked.assignableAgents().map((agent) => agent.displayName)).toEqual(['Álvaro', 'Zoe']);
    expect(marked.agentName('v')).toBe('Vera');
  });

  // ADR-0042: a ticket shows the whole path of its topic, and the choices of a filter are the active topics in the order of their tree.
  it('says the path of a topic, root first, and nothing for an unknown one', () => {
    const tree = createLookup({ ...directory, topics: [...directory.topics, { id: 't4', name: 'Problema de Login', archived: false, productId: 'p', parentTopicId: 't1', depth: 2 }] });
    expect(tree.topicPath('t4')).toEqual(['Acceso', 'Problema de Login']);
    expect(tree.topicPath('t1')).toEqual(['Acceso']);
    expect(tree.topicPath('nope')).toBeUndefined();
    expect(tree.topicPath(null)).toBeUndefined();
  });

  it('offers the active topics as choices in the order of the tree, each with its path, and says which have active subtopics', () => {
    const tree = createLookup({
      ...directory,
      topics: [
        ...directory.topics,
        { id: 't5', name: 'Zeta', archived: false, productId: 'p', parentTopicId: null, depth: 1 },
        { id: 't4', name: 'Problema de Login', archived: false, productId: 'p', parentTopicId: 't1', depth: 2 },
        { id: 't6', name: 'Viejo', archived: true, productId: 'p', parentTopicId: 't1', depth: 2 },
      ],
    });
    expect(tree.topicChoices().map((choice) => [choice.id, choice.path, choice.hasChildren])).toEqual([
      ['t1', ['Acceso'], true],
      ['t4', ['Acceso', 'Problema de Login'], false],
      ['t5', ['Zeta'], false],
    ]);
  });

  it('lists the active topics for a filter, in name order, leaving the archived ones out', () => {
    const topics = createLookup({ ...directory, topics: [{ id: 't2', name: 'Zeta', archived: false, productId: 'p', parentTopicId: null, depth: 1 }, { id: 't3', name: 'Alfa', archived: true, productId: 'p', parentTopicId: null, depth: 1 }, ...directory.topics] });
    expect(topics.activeTopics().map((topic) => topic.name)).toEqual(['Acceso', 'Zeta']);
  });
});

// F58, F59: "nothing" and "something I cannot name" are different states and read differently.
describe('the text of a cell that holds an id', () => {
  it('says the missing-state words when there is no id: unassigned, no topic', () => {
    expect(cellText(null, undefined, 'Sin asignar')).toBe('Sin asignar');
    expect(cellText(undefined, undefined, 'Sin tema')).toBe('Sin tema');
  });

  it('says the name of an id the directory knows', () => {
    expect(cellText('a1', lookup.agentName('a1'), 'Sin asignar')).toBe('Ada Agent');
  });

  it('shows a dash for an id the directory does not know: it is not unassigned, and it is never shown raw', () => {
    expect(cellText('ghost', lookup.agentName('ghost'), 'Sin asignar')).toBe(UNKNOWN);
    expect(UNKNOWN).toBe('—');
  });

  it('defaults the missing state to a dash too', () => {
    expect(cellText(null, undefined)).toBe(UNKNOWN);
  });
});

describe('the people of a picker, the logged-in agent first (ADR-0134 §3)', () => {
  const people = [
    { id: 'z', displayName: 'Zoe' },
    { id: 'me', displayName: 'Marta' },
    { id: 'a', displayName: 'Abel' },
  ];

  it('puts the logged-in agent first and the rest by display name', () => {
    expect(agentsMeFirst(people, 'me').map((agent) => agent.id)).toEqual(['me', 'a', 'z']);
  });

  it('is plain alphabetical without a logged-in agent, or when they are not in the list, and leaves the input alone', () => {
    expect(agentsMeFirst(people, undefined).map((agent) => agent.id)).toEqual(['a', 'me', 'z']);
    expect(agentsMeFirst(people, 'other').map((agent) => agent.id)).toEqual(['a', 'me', 'z']);
    expect(people.map((agent) => agent.id)).toEqual(['z', 'me', 'a']);
  });
});
