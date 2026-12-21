// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import QueueTable from '../QueueTable.vue';

const table = (props: Record<string, unknown> = {}) => mount(QueueTable, { props: { label: 'Derivaciones', ...props }, slots: { head: '<th>Ticket</th>', default: '<tr><td>IBU-1</td></tr>' } });

describe('the base of a queue table', () => {
  it('lays its rows out as blocks on a phone, unless whoever shows it has a layout of its own', () => {
    expect(table().get('.queue-sheet').classes()).toContain('queue-sheet--rows');
    expect(table({ ownLayout: true }).get('.queue-sheet').classes()).not.toContain('queue-sheet--rows');
  });

  // The rows give their own cells a padding (`QueueRow`: none around the tape, so it is flush with the edge of the list) with the weight these rules have always had. The class that says whose rows they are must
  // add nothing to that weight, or the table wins over the row: the tape of an escalation left the edge on a phone.
  it('says whose rows it lays out without weighing more than the styles of the row', () => {
    const style = (readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../QueueTable.vue'), 'utf8').split('<style')[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(style.match(/:where\(\.queue-sheet--rows\)/g)?.length ?? 0).toBeGreaterThan(0);
    expect(style.replaceAll(':where(.queue-sheet--rows)', '')).not.toContain('queue-sheet--rows');
  });
});
