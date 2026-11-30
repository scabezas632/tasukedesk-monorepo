import { describe, expect, it } from 'vitest';
import { FINISH_INFORMATION_REQUESTED_ROLLOUT_TASK, FinishInformationRequestedRollout } from '../finish-information-requested-rollout.js';

describe('FinishInformationRequestedRollout (ADR-0125 §5: the post-rollout step of the INFORMATION_REQUESTED status)', () => {
  it('adds the status to every catalog of the organization that still lacks it, and says how many', async () => {
    let runs = 0;
    const finish = new FinishInformationRequestedRollout({ catalogs: { addToCatalogsLackingIt: () => Promise.resolve(++runs === 1 ? 2 : 0) } });
    expect(await finish.execute()).toEqual({ added: 2 });
    expect(await finish.execute()).toEqual({ added: 0 });
  });

  it('is the task the migration schedules: never renamed', () => {
    expect(FINISH_INFORMATION_REQUESTED_ROLLOUT_TASK).toBe('products.finish-information-requested-rollout');
  });
});
