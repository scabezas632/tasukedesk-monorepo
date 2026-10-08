import { ref } from 'vue';

export type ToastKind = 'success' | 'error' | 'info';
export interface Toast {
  readonly id: number;
  readonly kind: ToastKind;
  readonly message: string;
}

/** The toasts on screen. A module singleton on purpose: the panel is a single-page app (ssr: false), so there is one window and one list. */
export const toasts = ref<Toast[]>([]);

let next = 1;

/** What worked leaves after 6 s; a failure stays 12 s, because it names a problem and what to do about it. */
const LIFETIME_MS: Readonly<Record<ToastKind, number>> = { success: 6_000, info: 6_000, error: 12_000 };

export function pushToast(toast: { kind: ToastKind; message: string }): number {
  const id = next++;
  toasts.value = [...toasts.value, { id, ...toast }];
  setTimeout(() => dismissToast(id), LIFETIME_MS[toast.kind]);
  return id;
}

export function dismissToast(id: number): void {
  toasts.value = toasts.value.filter((toast) => toast.id !== id);
}
