import { describe, expect, it, vi } from 'vitest';
import type { ConfigAction, ConfigOutcome } from '../../utils/config-actions';
import { useDialogAction } from '../useDialogAction';

const action: ConfigAction = { kind: 'topic.archive', topicId: 't' };
const deferred = () => {
  let settle: (outcome: ConfigOutcome) => void = () => undefined;
  const promise = new Promise<ConfigOutcome>((resolve) => (settle = resolve));
  return { promise, settle };
};

describe('the state of a dialog that sends an action', () => {
  it('is busy while the request is on its way and says whether it worked when it is done', async () => {
    const wait = deferred();
    const dialog = useDialogAction(() => wait.promise);
    expect(dialog.busy.value).toBe(false);
    const running = dialog.run(action);
    expect(dialog.busy.value).toBe(true);
    wait.settle({ ok: true });
    expect(await running).toBe(true);
    expect(dialog.busy.value).toBe(false);
    expect(dialog.error.value).toBeUndefined();
  });

  it('does not send a second request while the first is on its way', async () => {
    const wait = deferred();
    const submit = vi.fn(() => wait.promise);
    const dialog = useDialogAction(submit);
    const first = dialog.run(action);
    expect(await dialog.run(action)).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);
    wait.settle({ ok: true });
    await first;
  });

  it('keeps the reason of a refusal next to its code, and forgets both on the next try', async () => {
    const submit = vi.fn<(a: ConfigAction) => Promise<ConfigOutcome>>().mockResolvedValueOnce({ ok: false, code: 'INVALID_REPLY_SETTINGS', reason: 'UNKNOWN_FIELD' }).mockResolvedValueOnce({ ok: true });
    const dialog = useDialogAction(submit);
    await dialog.run(action);
    expect([dialog.error.value, dialog.reason.value]).toEqual(['INVALID_REPLY_SETTINGS', 'UNKNOWN_FIELD']);
    await dialog.run(action);
    expect([dialog.error.value, dialog.reason.value]).toEqual([undefined, undefined]);
  });

  it('keeps the code of a refusal for the dialog to say, answers false, and can be sent again', async () => {
    const submit = vi.fn<(a: ConfigAction) => Promise<ConfigOutcome>>().mockResolvedValueOnce({ ok: false, code: 'TOPIC_NOT_FOUND' }).mockResolvedValueOnce({ ok: true });
    const dialog = useDialogAction(submit);
    expect(await dialog.run(action)).toBe(false);
    expect(dialog.error.value).toBe('TOPIC_NOT_FOUND');
    expect(dialog.busy.value).toBe(false);
    expect(await dialog.run(action)).toBe(true);
    expect(dialog.error.value).toBeUndefined(); // the next try starts clean
  });

  it('forgets the refusal when the dialog is opened again', async () => {
    const dialog = useDialogAction(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_NOT_FOUND' }));
    await dialog.run(action);
    dialog.reset();
    expect(dialog.error.value).toBeUndefined();
  });

  // A dialog left while its request is on its way, and opened again for somebody else, is another dialog.
  it('is not closed, held nor blamed by the answer of the dialog it was before', async () => {
    const [left, now] = [deferred(), deferred()];
    const submit = vi.fn<(a: ConfigAction) => Promise<ConfigOutcome>>().mockReturnValueOnce(left.promise).mockReturnValueOnce(now.promise);
    const dialog = useDialogAction(submit);
    const before = dialog.run(action);
    dialog.reset();
    expect(dialog.busy.value).toBe(false);
    const running = dialog.run(action);
    left.settle({ ok: true });
    expect(await before).toBe(false); // whoever sent it closes nothing
    expect(dialog.busy.value).toBe(true);
    now.settle({ ok: false, code: 'TOPIC_NOT_FOUND' });
    expect(await running).toBe(false);
    expect([dialog.busy.value, dialog.error.value]).toEqual([false, 'TOPIC_NOT_FOUND']);
  });

  it.each([
    ['refused', () => Promise.resolve<ConfigOutcome>({ ok: false, code: 'TOPIC_NOT_FOUND' })],
    ['that failed', () => Promise.reject(new Error('boom'))],
  ])('says nothing of an answer %s after it was opened again', async (_, submit) => {
    const dialog = useDialogAction(submit);
    const before = dialog.run(action);
    dialog.reset();
    expect(await before).toBe(false);
    expect([dialog.busy.value, dialog.error.value]).toEqual([false, undefined]);
  });

  // F72: a submit that rejects (not one that answers a refusal) used to leave the rejection unhandled in the dialog's handler.
  it('treats a submit that rejects as a failure it cannot name: the dialog stays usable, says so, and does not throw', async () => {
    const submit = vi.fn<(a: ConfigAction) => Promise<ConfigOutcome>>().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce({ ok: true });
    const dialog = useDialogAction(submit);
    expect(await dialog.run(action)).toBe(false);
    expect(dialog.error.value).toBe('UNKNOWN');
    expect(dialog.busy.value).toBe(false);
    expect(await dialog.run(action)).toBe(true);
  });

  it('says the code of a rejection that carries one', async () => {
    const dialog = useDialogAction(() => Promise.reject(Object.assign(new Error('x'), { statusCode: 503, data: { data: { code: 'API_UNREACHABLE' } } })));
    expect(await dialog.run(action)).toBe(false);
    expect(dialog.error.value).toBe('API_UNREACHABLE');
  });

  // ADR-0118 §2, §5: a refused custom field names the input it is about, or the field that depends on it; the next run and a reset forget both.
  it('keeps the input and the dependent field a refusal names until the next run', async () => {
    const submit = vi
      .fn<(a: ConfigAction) => Promise<ConfigOutcome>>()
      .mockResolvedValueOnce({ ok: false, code: 'INVALID_CUSTOM_FIELD_DATA', field: 'options' })
      .mockResolvedValueOnce({ ok: false, code: 'CUSTOM_FIELD_CONTROLS_OTHERS', dependentFieldId: 'f2' });
    const dialog = useDialogAction(submit);
    await dialog.run(action);
    expect(dialog.field.value).toBe('options');
    expect(dialog.dependentFieldId.value).toBeUndefined();
    await dialog.run(action);
    expect(dialog.field.value).toBeUndefined();
    expect(dialog.dependentFieldId.value).toBe('f2');
    dialog.reset();
    expect(dialog.dependentFieldId.value).toBeUndefined();
  });
});
