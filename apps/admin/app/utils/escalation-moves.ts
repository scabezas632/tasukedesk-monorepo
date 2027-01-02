import { reactive } from 'vue';
import type { EscalationState, EscalationSummary } from '@tasuke/sdk';
import { escalationRequestOf, isFrozenEscalation } from './escalations';
import type { EscalationAction } from './escalations';
import { STALE_ESCALATION_CODES } from './escalation-runner';
import { problemCode, problemMessageKey } from './problem';

/** The steps of an escalation that move its card between columns, and that ask for words (ADR-0129 §5). */
export type MoveKind = 'take' | 'release' | 'request-information' | 'provide-information' | 'resolve' | 'return';
export type TextMoveKind = Exclude<MoveKind, 'take' | 'release'>;

/** One destination of a card: the state it reaches, the use case that takes it there, and whether that step asks for words (the question, the answer, the resolution, the reason). */
export interface EscalationMove {
  readonly to: EscalationState;
  readonly kind: MoveKind;
  readonly text: boolean;
}

const step = (to: EscalationState, kind: MoveKind): EscalationMove => ({ to, kind, text: kind !== 'take' && kind !== 'release' });

/** ADR-0129 §5, the table of moves. Redirecting and assigning do not change the state, so they are not here. The API decides who may; this only says where a card can go. */
const MOVES: Readonly<Record<EscalationState, readonly EscalationMove[]>> = {
  PENDING: [step('IN_PROGRESS', 'take'), step('RETURNED', 'return')],
  IN_PROGRESS: [step('PENDING', 'release'), step('AWAITING_INFORMATION', 'request-information'), step('RESOLVED', 'resolve'), step('RETURNED', 'return')],
  AWAITING_INFORMATION: [step('IN_PROGRESS', 'provide-information')],
  RESOLVED: [],
  RETURNED: [],
};

export const escalationMoveTargets = (state: string): readonly EscalationMove[] => MOVES[state as EscalationState] ?? [];

/** What a move needs of an escalation: where it is, and the number the board says aloud. */
export type MovableEscalation = Pick<EscalationSummary, 'id' | 'state' | 'ticketIds'> & Partial<Pick<EscalationSummary, 'tickets'>> & { readonly number?: string };

/** What the board says aloud after a move: it went through, or the API refused it with a code. `id` changes every time, so the same words said twice are announced twice. */
export type EscalationAnnouncement =
  | { readonly id: number; readonly kind: 'moved'; readonly escalationId: string; readonly number: string; readonly state: EscalationState }
  | { readonly id: number; readonly kind: 'refused'; readonly escalationId: string; readonly number: string; readonly state: EscalationState; readonly code: string };

export interface EscalationMovesState {
  /** The cards whose move waits for the API, by escalation id, with the state they were sent to. */
  moving: Record<string, EscalationState>;
  /** The last refused move of a card, by escalation id; cleared when that card is moved again. */
  failures: Record<string, { readonly to: EscalationState; readonly code: string }>;
  announcement: EscalationAnnouncement | undefined;
  /** The move that waits for words in the form of the detail; cancelling it puts the card back, with no call to the API. */
  asking: { readonly item: MovableEscalation; readonly move: EscalationMove } | undefined;
}

export interface EscalationMovesDeps {
  /** The BFF call of the detail (`POST /api/escalations/:id/...`): the same routes and use cases as the escalation page (golden rule 9). Rejects with the problem the API answered. */
  readonly api: (url: string, options: { method: string; body?: unknown }) => Promise<unknown>;
  /** The number the board says aloud for a card: the one of its first ticket, which the escalation itself does not carry. */
  readonly numberOf?: (item: MovableEscalation) => string;
  /** Reads the given columns again, and the counts. */
  readonly refresh: (states: readonly EscalationState[]) => Promise<void>;
}

const without = <V>(record: Record<string, V>, key: string): Record<string, V> => Object.fromEntries(Object.entries(record).filter(([entry]) => entry !== key));

/**
 * The moves of the cards of the escalations board and its menu (ADR-0129 §5), shaped like the moves of the inbox (`createKanbanMoves`): a move asks the API and waits for it (the card is «moving» until it
 * answers, nothing is optimistic), then the two columns are read again; a refusal leaves the card where it was with the code of the reason. A step that asks for words opens `asking` first, and
 * `submit` sends them. The panel never weighs who may do what: the API refuses, and the refusal is said.
 */
export function createEscalationMoves({ api, refresh, numberOf }: EscalationMovesDeps) {
  const state = reactive<EscalationMovesState>({ moving: {}, failures: {}, announcement: undefined, asking: undefined });
  let said = 0;

  const targets = (item: MovableEscalation): readonly EscalationMove[] => (isFrozenEscalation(item) ? [] : escalationMoveTargets(item.state)); // ADR-0191 §5
  const movable = (item: MovableEscalation): boolean => targets(item).length > 0;

  function announce(announcement: Omit<Extract<EscalationAnnouncement, { kind: 'moved' }>, 'id'> | Omit<Extract<EscalationAnnouncement, { kind: 'refused' }>, 'id'>): void {
    said += 1;
    state.announcement = { ...announcement, id: said };
  }

  const settle = (id: string): void => void (state.moving = without(state.moving, id));

  async function run(item: MovableEscalation, move: EscalationMove, text?: string): Promise<boolean> {
    state.failures = without(state.failures, item.id);
    state.moving = { ...state.moving, [item.id]: move.to };
    const number = numberOf?.(item) ?? item.number ?? '';
    const action: EscalationAction = move.kind === 'take' || move.kind === 'release' ? { kind: move.kind } : { kind: move.kind, text: text ?? '' };
    const request = escalationRequestOf(item.id, action);
    try {
      await api(request.url, request.body === undefined ? { method: request.method ?? 'POST' } : { method: request.method ?? 'POST', body: request.body });
    } catch (error) {
      const code = problemCode(error);
      state.failures = { ...state.failures, [item.id]: { to: move.to, code } };
      announce({ kind: 'refused', escalationId: item.id, number, state: move.to, code });
      if (STALE_ESCALATION_CODES.has(code)) await refresh([item.state, move.to]).catch(() => undefined);
      settle(item.id);
      return false;
    }
    announce({ kind: 'moved', escalationId: item.id, number, state: move.to });
    try {
      await refresh([item.state, move.to]); // the card stays «moving» until it shows in its new column
    } catch {
      // The move went through; the columns catch up on the next refresh.
    }
    settle(item.id);
    return true;
  }

  /**
   * Moves a card to one of its destinations; answers whether the API took it. A step that asks for words does not call the API yet: it waits in `asking` and answers `false`. A card on its way,
   * or a state that is not a destination of it, asks nothing.
   */
  async function move(item: MovableEscalation, to: string): Promise<boolean> {
    const found = targets(item).find((candidate) => candidate.to === to);
    if (found === undefined || state.moving[item.id] !== undefined) return false;
    if (found.text) {
      state.asking = { item, move: found };
      return false;
    }
    return run(item, found);
  }

  /** Sends the words of the step that waits for them; answers whether the API took it. */
  async function submit(text: string): Promise<boolean> {
    const waiting = state.asking;
    if (waiting === undefined || state.moving[waiting.item.id] !== undefined) return false;
    state.asking = undefined;
    return run(waiting.item, waiting.move, text);
  }

  return {
    state,
    movable,
    targets,
    move,
    submit,
    cancel: (): void => {
      state.asking = undefined;
    },
  };
}

export type EscalationMoves = ReturnType<typeof createEscalationMoves>;

type Translate = (key: string, params?: Record<string, string>) => string;

/** The words of a refused move: the words of its code, as everywhere else. */
export const escalationRefusalText = (code: string, t: Translate, has: (key: string) => boolean): string => t(problemMessageKey(code, has));

/** What the board says aloud after a move: nothing before the first, the state it reached, or the one it did not with the reason. */
export function escalationAnnouncementText(said: EscalationAnnouncement | undefined, t: Translate, has: (key: string) => boolean): string {
  if (said === undefined) return '';
  const state = t(`escalations.state.${said.state}`);
  return said.kind === 'moved'
    ? t('escalations.kanban.move.moved', { number: said.number, state })
    : t('escalations.kanban.move.refused', { number: said.number, state, reason: escalationRefusalText(said.code, t, has) });
}
