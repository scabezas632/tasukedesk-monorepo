import { ref } from 'vue';

export type ToastKind = 'success' | 'error' | 'info';
export interface Toast {
  readonly id: number;
  readonly kind: ToastKind;
  /** What it is about, above the message: only for what asks for somebody now. */
  readonly title?: string;
  readonly message: string;
}

/** The toasts on screen. A module singleton on purpose: the panel is a single-page app (ssr: false), so there is one window and one list. */
export const toasts = ref<Toast[]>([]);

let next = 1;

/** What worked leaves after 6 s; a failure, and what has a title, stays 12 s, because it names a problem and what to do about it. */
const LONG_MS = 12_000;
const LIFETIME_MS: Readonly<Record<ToastKind, number>> = { success: 6_000, info: 6_000, error: LONG_MS };

export function pushToast(toast: { kind: ToastKind; title?: string; message: string }): number {
  const id = next++;
  toasts.value = [...toasts.value, { id, ...toast }];
  setTimeout(() => dismissToast(id), toast.title === undefined ? LIFETIME_MS[toast.kind] : LONG_MS);
  return id;
}

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}
