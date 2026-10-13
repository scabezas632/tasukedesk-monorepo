import { describe, expect, it } from 'vitest';
import type { OpenEscalationsReader } from '../../application/ports/open-escalations.reader.js';
import { NoOpenEscalations } from '../no-open-escalations.js';

describe('NoOpenEscalations (the Phase 1 adapter of the validator of golden rule 6)', () => {
  it('answers that no ticket has an open escalation: escalations do not exist before Phase 3', async () => {
    const reader: OpenEscalationsReader = new NoOpenEscalations(); // through the port, as the use case asks it
    expect(await reader.hasOpenEscalations('00000000-0000-7000-8000-0000000000a1')).toBe(false);
    expect(await reader.hasOpenEscalations('not-a-uuid')).toBe(false);
  });

  it('answers that no ticket has an escalation window open (ADR-0053 §4): an escalation notice never finds its window', async () => {
    const reader: OpenEscalationsReader = new NoOpenEscalations();
    expect(await reader.openWindowOf('00000000-0000-7000-8000-0000000000a1')).toBeNull();
  });
});
