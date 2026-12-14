/**
 * A port for a trial (ADR-0148 §5): only the methods given answer, and they keep nothing; any other one fails. The code a trial runs takes whole ports, and a
 * method added to one of them later must never reach a real store through a trial, so nothing passes unless it is named here.
 */
export function trialPort<T extends object>(name: string, methods: Partial<T>): T {
  return new Proxy(methods, {
    get(target, key, receiver): unknown {
      if (typeof key === 'symbol' || Reflect.has(target, key)) return Reflect.get(target, key, receiver);
      throw new Error(`A trial does not use ${name}.${key}`);
    },
  }) as T;
}
