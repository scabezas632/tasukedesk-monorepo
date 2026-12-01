import { reactive } from 'vue';
import { escalationRequestOf } from './escalations';
import type { EscalationAction, EscalationActionKind } from './escalations';
import { problemCode } from './problem';
import type { Notice } from './ticket-detail-store';

type Api = (url: string, options?: { method?: string; body?: unknown }) => Promise<unknown>;

/** Codes that mean the escalation is not what the screen shows any more: it is read again, so the agent sees where it stands. */
export const STALE_ESCALATION_CODES: ReadonlySet<string> = new Set(['INVALID_ESCALATION_TRANSITION', 'REDIRECT_LIMIT_REACHED', 'ESCALATION_ACTION_NOT_ALLOWED']);

export interface EscalationRunnerState {
  /** The dialog on screen: which escalation and which action it asks the words of. */
  dialog: { escalationId: string; kind: EscalationActionKind } | undefined;
  busy: boolean;
  /** Why the API refused what the open dialog sent; cleared when a dialog opens. */
  error: string | undefined;
}

/**
 * Runs the actions on escalations of one screen (the ticket's panel, the escalation page): one at a time, through the BFF. An action with words goes through its dialog, which stays open
 * with the reason when the API refuses (so does the choice of an assignee and the confirmation of a release); one without (take) says the refusal in a toast. Whatever went through, or found the escalation changed, makes the screen read it again.
 */
export function createEscalationRunner({ api, notify, onChanged }: { readonly api: Api; readonly notify: (notice: Notice) => void; readonly onChanged: () => void }) {
  const state = reactive<EscalationRunnerState>({ dialog: undefined, busy: false, error: undefined });

  async function run(escalationId: string, action: EscalationAction): Promise<boolean> {
    if (state.busy) return false;
    state.busy = true;
    state.error = undefined;
    const request = escalationRequestOf(escalationId, action);
    /** Only the dialog that sent the action takes its outcome; another one the agent opened meanwhile stays as it is. */
    const ownDialog = (): boolean => state.dialog?.escalationId === escalationId && state.dialog.kind === action.kind;
    try {
      const method = request.method ?? 'POST';
      await api(request.url, request.body === undefined ? { method } : { method, body: request.body });
      if (ownDialog()) state.dialog = undefined;
      notify({ kind: 'success', key: request.successKey });
      onChanged();
      return true;
    } catch (error) {
      const code = problemCode(error);
      if (ownDialog()) state.error = code;
      else notify({ kind: 'error', code });
      if (STALE_ESCALATION_CODES.has(code)) onChanged();
      return false;
    } finally {
      state.busy = false;
    }
  }

  return {
    state,
    run,
    open: (escalationId: string, kind: EscalationActionKind): void => {
      state.error = undefined;
      state.dialog = { escalationId, kind };
    },
    close: (): void => {
      state.dialog = undefined;
      state.error = undefined;
    },
  };
}
