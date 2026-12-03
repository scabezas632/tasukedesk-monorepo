import { describe, expect, it } from 'vitest';
import type { AgentPreferences } from '@tasuke/sdk';
import { applyChange, mergeChanges, preferenceWrites } from '../preference-writes';
import type { PreferenceChange } from '../preference-writes';

const base: AgentPreferences = { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} };

/** A stand-in API whose answers the test releases one by one, in any order: each answers the preferences whole, as the API does. */
function slowApi() {
  let server = base;
  const waiting: Array<{ change: PreferenceChange; answer: () => void; refuse: () => void }> = [];
  const send = (change: PreferenceChange) =>
    new Promise<AgentPreferences>((resolve, reject) => {
      waiting.push({
        change,
        answer: () => {
          const notifications = { ...server.notifications };
          for (const [kind, channels] of Object.entries(change.notifications ?? {})) notifications[kind] = { ...notifications[kind], ...channels };
          server = { ...server, ...change, notifications };
          resolve(server);
        },
        refuse: () => reject(new Error('refused')),
      });
    });
  return { send, waiting };
}

describe('the agent’s preferences, changed at once (ADR-0102 §5)', () => {
  it('shows a change straight away and keeps what the API answers', async () => {
    const api = slowApi();
    const writes = preferenceWrites({ initial: base, send: api.send });
    const saving = writes.write({ theme: 'dark' });
    expect(writes.current.value.theme).toBe('dark');
    api.waiting[0]!.answer();
    await saving;
    expect(writes.current.value.theme).toBe('dark');
  });

  it('puts back only the values of a refused change, never another change saved meanwhile', async () => {
    const api = slowApi();
    const writes = preferenceWrites({ initial: base, send: api.send });
    const theme = writes.write({ theme: 'dark' });
    const locale = writes.write({ locale: 'en' });
    api.waiting[1]!.answer();
    await locale;
    api.waiting[0]!.refuse();
    await expect(theme).rejects.toThrow('refused');
    expect(writes.current.value).toMatchObject({ theme: 'system', locale: 'en' });
  });

  it('keeps the newer of two changes of one value, whichever answers first', async () => {
    const api = slowApi();
    const writes = preferenceWrites({ initial: base, send: api.send });
    const older = writes.write({ theme: 'dark' });
    const newer = writes.write({ theme: 'light' });
    api.waiting[1]!.answer();
    await newer;
    api.waiting[0]!.refuse();
    await expect(older).rejects.toThrow();
    expect(writes.current.value.theme).toBe('light');
  });

  it('never lets a late answer of an older change stand for the value a newer change confirmed', async () => {
    const api = slowApi();
    const writes = preferenceWrites({ initial: base, send: api.send });
    const older = writes.write({ theme: 'dark' });
    const newer = writes.write({ theme: 'light' });
    api.waiting[1]!.answer();
    await newer;
    api.waiting[0]!.answer(); // the API stored them in another order: its answer says dark
    await older;
    expect(writes.current.value.theme).toBe('light');
    const third = writes.write({ theme: 'dark' });
    api.waiting[2]!.refuse();
    await expect(third).rejects.toThrow();
    expect(writes.current.value.theme).toBe('light');
  });

  it('changes one kind of notice at a time: a refused one leaves the other saved', async () => {
    const api = slowApi();
    const writes = preferenceWrites({ initial: base, send: api.send });
    const first = writes.write({ notifications: { CUSTOMER_MESSAGE: { PANEL: false } } });
    const second = writes.write({ notifications: { ESCALATION_OPENED: { PANEL: false } } });
    expect(writes.current.value.notifications).toEqual({ CUSTOMER_MESSAGE: { PANEL: false }, ESCALATION_OPENED: { PANEL: false } });
    api.waiting[1]!.answer();
    await second;
    api.waiting[0]!.refuse();
    await expect(first).rejects.toThrow();
    expect(writes.current.value.notifications).toEqual({ ESCALATION_OPENED: { PANEL: false } });
  });

  it('adopts the preferences read again, but for a change still on its way', () => {
    const api = slowApi();
    const writes = preferenceWrites({ initial: base, send: api.send });
    void writes.write({ theme: 'dark' });
    writes.adopt({ ...base, locale: 'en' });
    expect(writes.current.value).toMatchObject({ theme: 'dark', locale: 'en' });
  });

  it('keeps a pending notice choice whose kind holds a dot when the preferences are read again', () => {
    const api = slowApi();
    const writes = preferenceWrites({ initial: base, send: api.send });
    void writes.write({ notifications: { 'NEW.KIND': { PANEL: false } } });
    writes.adopt({ ...base, locale: 'en' });
    expect(writes.current.value.notifications).toEqual({ 'NEW.KIND': { PANEL: false } });
  });
});

describe('changes saved before the API answers', () => {
  it('apply to the preferences as the panel shows them', () => {
    expect(applyChange(base, { theme: 'dark', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } })).toEqual({ ...base, theme: 'dark', notifications: { CUSTOMER_MESSAGE: { PANEL: false } } });
  });

  it('merge into one change, the later winning value by value', () => {
    expect(mergeChanges({ theme: 'dark', notifications: { A: { PANEL: false, EMAIL: true } } }, { theme: 'light', locale: 'en', notifications: { A: { PANEL: true }, B: { PANEL: false } } })).toEqual({
      theme: 'light',
      locale: 'en',
      notifications: { A: { PANEL: true, EMAIL: true }, B: { PANEL: false } },
    });
    expect(mergeChanges({ theme: 'dark' }, { locale: 'en' })).toEqual({ theme: 'dark', locale: 'en' });
  });
});
