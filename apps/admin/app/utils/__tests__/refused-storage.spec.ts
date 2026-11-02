import { describe, expect, it } from 'vitest';
import { keepStorageReadable } from '../refused-storage';

const refusal = (): never => {
  throw new Error('SecurityError');
};

const browser = (descriptors: PropertyDescriptorMap): Record<string, unknown> => Object.defineProperties({}, descriptors);
const refusedGetter = { configurable: true, get: refusal };
const working = () => ({ getItem: () => 'kept', setItem: () => undefined, removeItem: () => undefined });

describe('a browser that refuses its storage', () => {
  it.each(['localStorage', 'sessionStorage'])('gets a %s for this visit when reading the property throws', (name) => {
    const target = browser({ localStorage: refusedGetter, sessionStorage: refusedGetter });
    keepStorageReadable(target);
    const storage = target[name] as Storage;
    expect(storage.getItem('a')).toBeNull();
    storage.setItem('a', '1');
    expect(storage.getItem('a')).toBe('1');
    storage.removeItem('a');
    expect(storage.getItem('a')).toBeNull();
  });

  it('gets one too when the property answers but reading it throws', () => {
    const target = browser({ localStorage: { configurable: true, value: { getItem: refusal } }, sessionStorage: { configurable: true, value: working() } });
    keepStorageReadable(target);
    expect((target.localStorage as Storage).getItem('a')).toBeNull();
  });

  it('leaves a working storage alone', () => {
    const local = working();
    const session = working();
    const target = browser({ localStorage: { configurable: true, value: local }, sessionStorage: { configurable: true, value: session } });
    keepStorageReadable(target);
    expect(target.localStorage).toBe(local);
    expect(target.sessionStorage).toBe(session);
  });
});
