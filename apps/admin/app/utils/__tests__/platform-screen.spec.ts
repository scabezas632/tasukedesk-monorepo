import { describe, expect, it } from 'vitest';
import { platformScreenState } from '../platform-screen';

const base = { workspaceLoading: false, workspaceError: undefined, entitled: true, dataError: undefined, dataReady: true };

describe('what a screen of the platform shows before it can show its data', () => {
  it('shows the data when the agent is entitled and the data is there', () => {
    expect(platformScreenState(base)).toEqual({ state: 'ready' });
  });

  it('waits for who the agent is before deciding anything', () => {
    expect(platformScreenState({ ...base, workspaceLoading: true, entitled: false })).toEqual({ state: 'loading' });
  });

  it('says why the agent is unknown when that failed', () => {
    expect(platformScreenState({ ...base, workspaceError: 'API_UNREACHABLE', entitled: false })).toEqual({ state: 'error', code: 'API_UNREACHABLE' });
  });

  it('tells an agent who is not entitled so, and asks nothing: the error of the data does not matter', () => {
    expect(platformScreenState({ ...base, entitled: false, dataReady: false })).toEqual({ state: 'forbidden' });
    expect(platformScreenState({ ...base, entitled: false, dataError: 'INSUFFICIENT_ROLE' })).toEqual({ state: 'forbidden' });
  });

  it('says the error of the data, and loads while there is neither data nor error', () => {
    expect(platformScreenState({ ...base, dataError: 'INSUFFICIENT_ROLE', dataReady: false })).toEqual({ state: 'error', code: 'INSUFFICIENT_ROLE' });
    expect(platformScreenState({ ...base, dataReady: false })).toEqual({ state: 'loading' });
  });
});
