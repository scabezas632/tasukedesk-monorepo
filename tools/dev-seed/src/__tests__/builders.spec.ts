import { describe, expect, it } from 'vitest';
import {
  buildCompanies,
  buildContacts,
  chooseProductIdentity,
  fullNames,
  planTickets,
  platformAdminAgent,
  productAgents,
  shareTickets,
  slugOf,
  ticketContent,
} from '../builders.js';
import { BLUEPRINTS } from '../content.js';
import { runTag, seededRandom } from '../random.js';

const obras = BLUEPRINTS[0]!;
const none = { names: new Set<string>(), prefixes: new Set<string>() };

describe('chooseProductIdentity', () => {
  it('keeps the name and prefix of the blueprint when they are free', () => {
    expect(chooseProductIdentity(obras, none, seededRandom(1), 'ab12')).toEqual({ name: 'Obras', prefix: 'OBR' });
  });

  it('adds the run tag to a taken name and changes a taken prefix, always to a valid one', () => {
    const taken = { names: new Set(['obras']), prefixes: new Set(['OBR']) };
    for (let seed = 1; seed < 50; seed++) {
      const identity = chooseProductIdentity(obras, taken, seededRandom(seed), 'ab12');
      expect(identity.name).toBe('Obras ab12');
      expect(identity.prefix).toMatch(/^OBR[A-Z]{2}$/);
      expect(identity.prefix).not.toBe('OBR');
    }
  });

  it('avoids the prefixes already taken in the run', () => {
    const taken = { names: new Set<string>(), prefixes: new Set(['OBR', 'OBRAA']) };
    expect(chooseProductIdentity(obras, taken, seededRandom(3), 'x').prefix).not.toBe('OBRAA');
  });
});

describe('the blueprints', () => {
  it.each(BLUEPRINTS.map((blueprint) => [blueprint.key, blueprint] as const))('%s is valid for the API', (_key, blueprint) => {
    expect(blueprint.prefix).toMatch(/^[A-Z]{2,5}$/);
    expect(blueprint.topics.length).toBeGreaterThanOrEqual(4);
    expect(blueprint.topics.length).toBeLessThanOrEqual(6);
    expect(blueprint.specialistTeams.length).toBeGreaterThanOrEqual(1);
    expect(blueprint.specialistTeams.length).toBeLessThanOrEqual(2);
    for (const subtopic of blueprint.subtopics) expect(subtopic.parent).toBeLessThan(blueprint.topics.length); // ADR-0042: a subtopic hangs from a main topic
    for (const template of blueprint.templates) {
      expect(template.subject.length).toBeLessThanOrEqual(200);
      expect(template.topic).toBeLessThan(blueprint.topics.length + blueprint.subtopics.length);
    }
  });

  // ADR-0042: the seed shows the recommended two levels (service and problem) in the first products, with tickets on subtopics.
  it.each(BLUEPRINTS.slice(0, 2).map((blueprint) => [blueprint.key, blueprint] as const))('%s has topics on two levels, and tickets on its subtopics', (_key, blueprint) => {
    expect(blueprint.subtopics.length).toBeGreaterThanOrEqual(2);
    expect(blueprint.templates.some((template) => template.topic >= blueprint.topics.length)).toBe(true);
  });
});

describe('agents', () => {
  it('has a pair of AGENT, a SUPERVISOR and a PRODUCT_ADMIN, with subjects that carry the prefix and the tag', () => {
    const agents = productAgents('OBR', 'ab12', ['A', 'B', 'C', 'D']);
    expect(agents.map((agent) => agent.role)).toEqual(['AGENT', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
    expect(agents.map((agent) => agent.subject)).toEqual(['agente-obr-1-ab12', 'agente-obr-2-ab12', 'supervisor-obr-ab12', 'admin-obr-ab12']);
    for (const agent of agents) expect(agent.email).toBe(`${agent.subject}@example.test`);
  });

  it('adds a platform admin', () => {
    expect(platformAdminAgent('ab12', 'Ada').subject).toBe('plataforma-ab12');
  });

  it('draws different names', () => {
    const names = fullNames(seededRandom(5), 20);
    expect(new Set(names).size).toBe(20);
  });
});

describe('companies and contacts', () => {
  it('makes 5 to 8 companies with unique domains on the reserved .test domain', () => {
    for (let seed = 1; seed < 30; seed++) {
      const companies = buildCompanies(seededRandom(seed), 'ab12', new Set());
      expect(companies.length).toBeGreaterThanOrEqual(5);
      expect(companies.length).toBeLessThanOrEqual(8);
      const domains = companies.flatMap((company) => company.domains);
      expect(new Set(domains).size).toBe(domains.length);
      for (const domain of domains) expect(domain).toMatch(/^[a-z0-9-]+\.test$/);
    }
  });

  it('suffixes a company name that is taken', () => {
    const all = new Set(buildCompanies(seededRandom(1), 'zz', new Set()).map((company) => company.name.toLowerCase()));
    const again = buildCompanies(seededRandom(1), 'zz', all);
    expect(again.every((company) => company.name.endsWith(' zz'))).toBe(true);
  });

  it('mixes contacts from a company domain with free-mail ones, all with a valid unique address', () => {
    const companies = buildCompanies(seededRandom(2), 'ab12', new Set());
    const contacts = buildContacts(seededRandom(2), 'ab12', companies, 9);
    expect(contacts.some((contact) => contact.companyIndex !== null)).toBe(true);
    expect(contacts.some((contact) => contact.email.endsWith('@gmail.com'))).toBe(true);
    expect(new Set(contacts.map((contact) => contact.email)).size).toBe(9);
    for (const contact of contacts) {
      expect(contact.email).toMatch(/^[^\s@]+@[^\s@]+\.[^\s@]+$/);
      expect(contact.email.length).toBeLessThanOrEqual(254);
      if (contact.companyIndex !== null) expect(contact.email.endsWith(`@${companies[contact.companyIndex]!.domains[0]!}`)).toBe(true);
    }
  });
});

describe('planTickets', () => {
  const plan = planTickets(20, true);

  it('covers every status category, every discard reason, a restore and every priority', () => {
    const targets = new Set(plan.flatMap((p) => (p.outcome.kind === 'state' ? [p.outcome.target] : [])));
    expect([...targets].sort()).toEqual(['CLOSED', 'CUSTOM', 'NEW', 'ON_HOLD', 'OPEN', 'SOLVED', 'WAITING_CUSTOMER']);
    const reasons = new Set(plan.flatMap((p) => (p.outcome.kind === 'discard' ? [p.outcome.reason] : [])));
    expect([...reasons].sort()).toEqual(['AUTOMATED', 'NOT_SUPPORT', 'SPAM']);
    expect(plan.filter((p) => p.outcome.kind === 'discard' && p.outcome.restore)).toHaveLength(1);
    expect(new Set(plan.map((p) => p.priority))).toEqual(new Set(['LOW', 'NORMAL', 'HIGH', 'URGENT']));
  });

  it('has one split, some notes, assignments, reassignments, priority changes and company links', () => {
    expect(plan.filter((p) => p.splitFirstMessage)).toHaveLength(1);
    expect(plan.some((p) => p.notes > 0)).toBe(true);
    expect(plan.some((p) => p.assignment === 'self')).toBe(true);
    expect(plan.some((p) => p.assignment === 'reassigned')).toBe(true);
    expect(plan.some((p) => p.repriorityTo !== null)).toBe(true);
    expect(plan.some((p) => p.linkCompany === 'ticket-and-others')).toBe(true);
    expect(plan.some((p) => p.linkCompany === 'ticket')).toBe(true);
  });

  it('never assigns, annotates or links a discarded ticket (it takes nothing)', () => {
    for (const p of plan.filter((q) => q.outcome.kind === 'discard')) {
      expect(p).toMatchObject({ assignment: 'none', notes: 0, linkCompany: 'none', priority: 'NORMAL', repriorityTo: null });
    }
  });

  it('plans exactly the number asked for and only splits when asked', () => {
    expect(planTickets(3, false)).toHaveLength(3);
    expect(planTickets(3, false).some((p) => p.splitFirstMessage)).toBe(false);
    expect(planTickets(1, true)).toHaveLength(1);
  });
});

describe('ticketContent', () => {
  it('gives a regular ticket the subject, body and topic of a template of the product', () => {
    const content = ticketContent(planTickets(1, false)[0]!, obras, 0);
    expect(obras.templates.map((t) => t.subject)).toContain(content.subject);
    expect(content.topic).not.toBeNull();
  });

  it('gives a discard a mail of its kind and no topic', () => {
    const spam = planTickets(10, false).find((p) => p.outcome.kind === 'discard' && p.outcome.reason === 'SPAM')!;
    const content = ticketContent(spam, obras, 0);
    expect(content.topic).toBeNull();
    expect(content.body.length).toBeGreaterThan(0);
  });

  it('keeps every subject and body inside the API limits', () => {
    for (const blueprint of BLUEPRINTS) {
      for (const p of planTickets(60, false)) {
        const { subject, body } = ticketContent(p, blueprint, 3);
        expect(subject.length).toBeGreaterThan(0);
        expect(subject.length).toBeLessThanOrEqual(200);
        expect(body.length).toBeLessThanOrEqual(20_000);
      }
    }
  });
});

describe('helpers', () => {
  it('shares tickets among products, the remainder going to the first ones', () => {
    expect(shareTickets(60, 3)).toEqual([20, 20, 20]);
    expect(shareTickets(10, 3)).toEqual([4, 3, 3]);
    expect(shareTickets(2, 3)).toEqual([1, 1, 0]);
  });

  it('makes a slug without accents', () => {
    expect(slugOf('Facturación y Más')).toBe('facturacion-y-mas');
  });

  it('makes a different tag for a different random source', () => {
    expect(runTag(seededRandom(1))).not.toBe(runTag(seededRandom(2)));
    expect(runTag(seededRandom(1))).toMatch(/^[a-z0-9]{4}$/);
  });
});
