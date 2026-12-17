// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { describe, expect, it } from 'vitest';
import type { TicketActivityEntry } from '@tasuke/sdk';
import ActivityFact from '../ActivityFact.vue';
import { lookup, PRODUCT } from './fixtures';

const NuxtLink = defineComponent({ props: { to: { type: String, required: true } }, setup: (props, { slots }) => () => h('a', { href: props.to }, slots.default?.()) });
const linked: TicketActivityEntry = { id: 'e1', type: 'TICKET_LINKED', occurredAt: '2026-10-18T16:40:00.000Z', actor: { type: 'AGENT', id: 'a1' }, escalationId: 'x1', teamId: 'team1' };
const productName = (id: string): string | undefined => (id === PRODUCT.id ? PRODUCT.name : undefined);
const make = (entry: TicketActivityEntry = linked) => mount(ActivityFact, { props: { entry, lookup, contactId: 'ct1', contactName: 'Jane Customer', productName }, global: { stubs: { NuxtLink } } });

describe('one fact of the history (ADR-0067 §2, §9)', () => {
  it('is one line, who and what, with the instant in a <time>', () => {
    const line = make().get('button');
    expect(line.get('[data-part="what"]').text()).toBe('Ada Agent vinculó el ticket a la derivación a Mesa de ayuda');
    expect(line.get('time').attributes('datetime')).toBe(linked.occurredAt);
    expect(line.get('time').text()).not.toBe('');
  });

  // ADR-0156 §11: what an agent's AI assistant did names the assistant next to the agent, in the panel only.
  describe('a fact an AI assistant made for the agent (ADR-0156 §11)', () => {
    const priority = (actor: TicketActivityEntry['actor']): TicketActivityEntry => ({ id: 'e9', type: 'PRIORITY_CHANGED', occurredAt: linked.occurredAt, actor, from: 'LOW', to: 'HIGH' });

    it('says «vía {client}» after what the agent did, with the catalog name of the assistant', () => {
      const line = make(priority({ type: 'AGENT', id: 'a1', viaMcpClient: 'claude' })).get('button');
      expect(line.get('[data-part="what"]').text()).toBe('Ada Agent cambió la prioridad a Alta');
      expect(line.get('[data-part="via-mcp-client"]').text()).toBe('vía Claude');
    });

    // ADR-0157 §6: «{agente} obtuvo el adjunto «{archivo}» vía {cliente}»: the same mark as every other fact.
    it('says «vía {client}» after the attachment an agent obtained', () => {
      const obtained = { id: 'e8', type: 'ATTACHMENT_OBTAINED', occurredAt: linked.occurredAt, actor: { type: 'AGENT', id: 'a1', viaMcpClient: 'claude' }, attachmentId: 'f1', fileName: 'crash-log.txt' } as TicketActivityEntry;
      const line = make(obtained).get('button');
      expect(line.get('[data-part="what"]').text()).toBe('Ada Agent obtuvo el adjunto «crash-log.txt»');
      expect(line.get('[data-part="via-mcp-client"]').text()).toBe('vía Claude');
    });

    it('says nothing more for a fact the agent made in the panel, and for any other actor', () => {
      expect(make(priority({ type: 'AGENT', id: 'a1' })).find('[data-part="via-mcp-client"]').exists()).toBe(false);
      expect(make(priority({ type: 'AUTOMATION', id: 'r1' })).find('[data-part="via-mcp-client"]').exists()).toBe(false);
    });

    it('names a client the panel has no copy for by its id, as it does for a reply', () => {
      expect(make(priority({ type: 'AGENT', id: 'a1', viaMcpClient: 'cursor' })).get('[data-part="via-mcp-client"]').text()).toBe('vía Cursor');
    });
  });

  // ADR-0141 §7: a change of the copy that adds and removes tells each count on its own line, never an address.
  it('tells a change of the copy one line per count that is not zero', () => {
    const entry = { id: 'e2', type: 'PARTICIPANTS_CHANGED', occurredAt: '2026-10-18T16:40:00.000Z', actor: { type: 'AGENT', id: 'a1' }, addedCount: 2, removedCount: 1 } as TicketActivityEntry;
    expect(make(entry).findAll('[data-part="what"], [data-part="what-more"]').map((line) => line.text())).toEqual(['Ada Agent agregó 2 personas a la copia', 'Ada Agent quitó 1 persona de la copia']);
    expect(make({ ...entry, removedCount: 0 } as TicketActivityEntry).findAll('[data-part="what-more"]')).toHaveLength(0);
  });

  // ADR-0143 §4: a FILE field's files are told by name from the agent view, by the actor's wording.
  it('tells the files added to a FILE field by their names', () => {
    const entry = { id: 'e3', type: 'CUSTOM_FIELDS_CHANGED', occurredAt: '2026-10-18T16:40:00.000Z', actor: { type: 'CONTACT', id: 'ct1' }, changes: [{ fieldId: 'f1', key: 'invoice', from: null, to: { value: ['a1'] } }] } as TicketActivityEntry;
    const wrapper = mount(ActivityFact, {
      props: { entry, lookup, contactId: 'ct1', contactName: 'Jane Customer', productName, customFieldLabel: () => 'Factura', fileNamesOf: () => (id: string) => (id === 'a1' ? 'factura.pdf' : undefined) },
      global: { stubs: { NuxtLink } },
    });
    expect(wrapper.get('[data-part="fact-detail"]').text()).toContain('Jane Customer agregó factura.pdf a Factura');
  });

  it('folds its detail under a button that says whether it is open and which part it controls', async () => {
    const wrapper = make();
    const line = wrapper.get('button');
    const detail = wrapper.get('[data-part="fact-detail"]');
    expect(line.attributes('aria-expanded')).toBe('false');
    expect(line.attributes('aria-controls')).toBe(detail.attributes('id'));
    expect(detail.attributes('hidden')).toBeDefined();

    await line.trigger('click');
    expect(line.attributes('aria-expanded')).toBe('true');
    expect(detail.attributes('hidden')).toBeUndefined();
    expect(detail.text()).toContain('Equipo actual: Mesa de ayuda.');
    expect(detail.get('a').attributes('href')).toBe('/escalations/x1');
    expect(detail.get('a').text()).toBe('Ver la derivación');

    await line.trigger('click');
    expect(line.attributes('aria-expanded')).toBe('false');
    expect(detail.attributes('hidden')).toBeDefined();
  });

  it('names the product a ticket left triage to', async () => {
    const triaged: TicketActivityEntry = { id: 'e3', type: 'TICKET_TRIAGED', occurredAt: linked.occurredAt, actor: linked.actor, productId: 'p1', ownerTeamId: 'team1', statusId: 'unknown' };
    const wrapper = make(triaged);
    await wrapper.get('button').trigger('click');
    expect(wrapper.get('[data-part="fact-detail"]').text()).toContain('Quedó en Portal de obras, en Mesa de ayuda');
  });

  it('is a native button, so Enter and Space open it from the keyboard', () => {
    const line = make().get('button');
    expect(line.attributes('type')).toBe('button');
  });

  it('gives each line of a list its own detail id', () => {
    const List = defineComponent(() => () => [linked, { ...linked, id: 'e2' }].map((entry) => h(ActivityFact, { key: entry.id, entry, lookup, contactId: 'ct1', contactName: 'Jane Customer', productName })));
    const ids = mount(List, { global: { stubs: { NuxtLink } } }).findAll('button').map((button) => button.attributes('aria-controls'));
    expect(new Set(ids).size).toBe(2);
  });
});
