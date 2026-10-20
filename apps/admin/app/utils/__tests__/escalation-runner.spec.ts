import { describe, expect, it, vi } from 'vitest';
import { createEscalationRunner } from '../escalation-runner';

const refusal = (code: string) => Object.assign(new Error(code), { data: { data: { code } } });

function runner(answer: () => Promise<unknown> = () => Promise.resolve({})) {
  const api = vi.fn<(url: string, options?: { method?: string; body?: unknown }) => Promise<unknown>>(() => answer());
  const notify = vi.fn();
  const changed = vi.fn();
  return { api, notify, changed, actions: createEscalationRunner({ api, notify, onChanged: changed }) };
}

describe('the actions on an escalation', () => {
  it('opens the dialog of an action for one escalation, and closes it', () => {
    const { actions } = runner();
    actions.open('e1', 'resolve');
    expect(actions.state.dialog).toEqual({ escalationId: 'e1', kind: 'resolve' });
    actions.close();
    expect(actions.state.dialog).toBeUndefined();
  });

  it('sends the action, says it worked, closes the dialog and tells the screen to read again', async () => {
    const { api, notify, changed, actions } = runner();
    actions.open('e1', 'resolve');
    expect(await actions.run('e1', { kind: 'resolve', text: 'Corregido' })).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/escalations/e1/resolve', { method: 'POST', body: { resolution: 'Corregido' } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'escalations.toast.resolved' });
    expect(actions.state.dialog).toBeUndefined();
    expect(changed).toHaveBeenCalledOnce();
  });

  // ADR-0071 §8: assigning is a PUT of the agent, the only action that is not a POST.
  it('sends an assignment with its method and the agent it names', async () => {
    const { api, notify, actions } = runner();
    actions.open('e1', 'assign');
    expect(await actions.run('e1', { kind: 'assign', agentId: 'sara' })).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/escalations/e1/assignee', { method: 'PUT', body: { agentId: 'sara' } });
    expect(notify).toHaveBeenCalledWith({ kind: 'success', key: 'escalations.toast.assigned' });
    expect(actions.state.dialog).toBeUndefined();
  });

  it('keeps the dialog open with the reason of a refusal, and announces nothing', async () => {
    const { notify, changed, actions } = runner(() => Promise.reject(refusal('ESCALATION_LIMIT_REACHED')));
    actions.open('e1', 'resolve');
    expect(await actions.run('e1', { kind: 'resolve', text: 'Corregido' })).toBe(false);
    expect(actions.state.dialog).toEqual({ escalationId: 'e1', kind: 'resolve' });
    expect(actions.state.error).toBe('ESCALATION_LIMIT_REACHED');
    expect(notify).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
  });

  it.each(['ESCALATION_ACTION_NOT_ALLOWED', 'INVALID_ESCALATION_TRANSITION', 'REDIRECT_LIMIT_REACHED'])('reads the escalation again when the API refuses with %s: it changed under the agent', async (code) => {
    const { changed, actions } = runner(() => Promise.reject(refusal(code)));
    actions.open('e1', 'redirect');
    await actions.run('e1', { kind: 'redirect', text: 'x', teamId: 't' });
    expect(actions.state.error).toBe(code);
    expect(changed).toHaveBeenCalledOnce();
  });

  it('announces the refusal of an action without a dialog (take), and reads again when the escalation changed under the agent', async () => {
    const { notify, changed, actions } = runner(() => Promise.reject(refusal('INVALID_ESCALATION_TRANSITION')));
    expect(await actions.run('e1', { kind: 'take' })).toBe(false);
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'INVALID_ESCALATION_TRANSITION' });
    expect(changed).toHaveBeenCalledOnce();
  });

  it('announces a refusal in a toast when its dialog was closed while the request was on its way', async () => {
    let refuse: (error: unknown) => void = () => undefined;
    const { notify, actions } = runner(() => new Promise((_resolve, reject) => (refuse = reject)));
    actions.open('e1', 'resolve');
    const running = actions.run('e1', { kind: 'resolve', text: 'Corregido' });
    actions.close();
    refuse(refusal('INVALID_ESCALATION_TRANSITION'));
    expect(await running).toBe(false);
    expect(actions.state.error).toBeUndefined();
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'INVALID_ESCALATION_TRANSITION' });
  });

  it('never puts a refusal, nor its success, on the dialog of another escalation or action opened meanwhile', async () => {
    let settle: { resolve: (value: unknown) => void; reject: (error: unknown) => void } = { resolve: () => undefined, reject: () => undefined };
    const { notify, actions } = runner(() => new Promise((resolve, reject) => (settle = { resolve, reject })));
    actions.open('e1', 'resolve');
    const refused = actions.run('e1', { kind: 'resolve', text: 'Corregido' });
    actions.open('e2', 'note');
    settle.reject(refusal('ESCALATION_LIMIT_REACHED'));
    expect(await refused).toBe(false);
    expect(actions.state.dialog).toEqual({ escalationId: 'e2', kind: 'note' });
    expect(actions.state.error).toBeUndefined();
    expect(notify).toHaveBeenCalledWith({ kind: 'error', code: 'ESCALATION_LIMIT_REACHED' });

    actions.open('e1', 'resolve');
    const done = actions.run('e1', { kind: 'resolve', text: 'Corregido' });
    actions.open('e1', 'return');
    settle.resolve({});
    expect(await done).toBe(true);
    expect(actions.state.dialog).toEqual({ escalationId: 'e1', kind: 'return' });
  });

  it('runs one action at a time', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const { api, actions } = runner(() => new Promise((resolve) => (finish = resolve)));
    const first = actions.run('e1', { kind: 'take' });
    expect(actions.state.busy).toBe(true);
    expect(await actions.run('e1', { kind: 'take' })).toBe(false);
    finish({});
    expect(await first).toBe(true);
    expect(api).toHaveBeenCalledOnce();
    expect(actions.state.busy).toBe(false);
  });

  it('clears the reason of an earlier refusal when a dialog opens again', async () => {
    const { actions } = runner(() => Promise.reject(refusal('VALIDATION_FAILED')));
    actions.open('e1', 'note');
    await actions.run('e1', { kind: 'note', text: 'x' });
    actions.open('e1', 'note');
    expect(actions.state.error).toBeUndefined();
  });
});
