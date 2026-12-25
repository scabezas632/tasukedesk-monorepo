import { describe, expect, it } from 'vitest';
import { ports, setupPorts } from '../ports';

describe('the ports of the browser test stacks', () => {
  it('are never the same for two servers: the shared stack is still up while the setup spec starts its own', () => {
    const taken = [...Object.entries(ports), ...Object.entries(setupPorts).map(([server, port]) => [`setup ${server}`, port] as const)];
    const shared = taken.filter(([, port]) => taken.filter(([, other]) => other === port).length > 1);
    expect(shared).toEqual([]);
  });
});
