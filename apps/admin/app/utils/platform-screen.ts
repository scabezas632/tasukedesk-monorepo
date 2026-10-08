import type { ScreenState } from './product-config';

export interface PlatformScreenInput {
  readonly workspaceLoading: boolean;
  readonly workspaceError: string | undefined;
  /** Whether this agent may use the screen at all (the platform mark, or a role somewhere); the API still decides each read and write. */
  readonly entitled: boolean;
  readonly dataError: string | undefined;
  readonly dataReady: boolean;
}

/**
 * What a screen of the platform (companies, agents, API keys) shows before it can show its data. It waits for who the agent is, tells who is not entitled so without asking the API for
 * anything, and only then follows the data.
 */
export function platformScreenState(input: PlatformScreenInput): ScreenState {
  if (input.workspaceError !== undefined) return { state: 'error', code: input.workspaceError };
  if (input.workspaceLoading) return { state: 'loading' };
  if (!input.entitled) return { state: 'forbidden' };
  if (input.dataError !== undefined) return { state: 'error', code: input.dataError };
  return input.dataReady ? { state: 'ready' } : { state: 'loading' };
}
