import { describe, expect, it } from 'vitest';
import { trialPort } from '../trial-port.js';

interface Store {
  read(id: string): string;
  write(id: string): void;
}

describe('trialPort (ADR-0148 §5: what a trial does not name never reaches a store)', () => {
  it('answers with the methods it was given', () => {
    expect(trialPort<Store>('Store', { read: (id) => `row ${id}` }).read('1')).toBe('row 1');
  });

  it('fails on any other method, naming the port and the method', () => {
    expect(() => trialPort<Store>('Store', { read: () => '' }).write('1')).toThrow('A trial does not use Store.write');
  });
});
