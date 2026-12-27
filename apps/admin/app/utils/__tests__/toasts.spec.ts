import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissToast, pushToast, toasts } from '../toasts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  toasts.value = [];
  vi.useRealTimers();
});

describe('the toasts', () => {
  it('shows a message and takes it away by itself after a while', () => {
    pushToast({ kind: 'success', message: 'Prioridad cambiada' });
    expect(toasts.value.map((toast) => toast.message)).toEqual(['Prioridad cambiada']);
    vi.advanceTimersByTime(5_999);
    expect(toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(toasts.value).toHaveLength(0);
  });

  it('keeps an error longer, because it names a problem and its recovery', () => {
    pushToast({ kind: 'error', message: 'No se pudo cambiar la prioridad' });
    vi.advanceTimersByTime(6_000);
    expect(toasts.value).toHaveLength(1);
    vi.advanceTimersByTime(6_000);
    expect(toasts.value).toHaveLength(0);
  });

  it('keeps one with a title as long as an error, because it has two lines to read', () => {
    pushToast({ kind: 'info', title: 'Posible incidente en iBuilder', message: 'Revisa el borrador.' });
    vi.advanceTimersByTime(11_999);
    expect(toasts.value.map(({ title }) => title)).toEqual(['Posible incidente en iBuilder']);
    vi.advanceTimersByTime(1);
    expect(toasts.value).toHaveLength(0);
  });

  it('takes a toast away when the user dismisses it, and its timer does not remove another one', () => {
    const first = pushToast({ kind: 'info', message: 'uno' });
    dismissToast(first);
    const second = pushToast({ kind: 'info', message: 'dos' });
    vi.advanceTimersByTime(5_000);
    expect(toasts.value.map((toast) => toast.id)).toEqual([second]);
  });
});
