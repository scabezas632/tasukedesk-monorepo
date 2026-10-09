import type { StatusCategory } from '@tasuke/sdk';

/** The six tones of the status seals, one per status category (golden rule 5: status is read by category). The tone names a `--seal-*` color token in the stylesheet. */
export type SealTone = 'new' | 'open' | 'waiting' | 'hold' | 'solved' | 'closed';

interface Seal {
  readonly tone: SealTone;
  /** The kanji cut in the seal: 新 new, 進 in progress, 待 waiting, 止 on hold, 済 done, 閉 closed. It is decoration: the status name is the accessible text. */
  readonly kanji: string;
}

const SEALS: Readonly<Record<StatusCategory, Seal>> = {
  NEW: { tone: 'new', kanji: '新' },
  OPEN: { tone: 'open', kanji: '進' },
  WAITING_CUSTOMER: { tone: 'waiting', kanji: '待' },
  ON_HOLD: { tone: 'hold', kanji: '止' },
  SOLVED: { tone: 'solved', kanji: '済' },
  CLOSED: { tone: 'closed', kanji: '閉' },
};

export const sealOf = (category: StatusCategory): Seal => SEALS[category];
