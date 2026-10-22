// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { ApiKey } from '@tasuke/sdk';
import en from '../../../../i18n/locales/en.json';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import type { CreatedApiKey, NewApiKey } from '../../../utils/api-keys';
import { scopeChoices } from '../../../utils/platform-admin';
import ApiKeysPanel from '../ApiKeysPanel.vue';

const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU', active: true },
  { id: 'p2', name: 'Alfa', prefix: 'ALF', active: true },
  { id: 'p3', name: 'Zeta', prefix: 'ZET', active: false },
];
const key = (overrides: Partial<ApiKey>): ApiKey => ({ id: 'k1', label: 'Backoffice', prefix: 'abc123', productId: 'p1', createdBy: 'a1', createdAt: '2026-10-01T10:00:00.000Z', lastUsedAt: null, revokedAt: null, scopes: ['tickets:create'], ...overrides });
const keys: ApiKey[] = [
  key({ id: 'k1', label: 'Backoffice', scopes: ['tickets:create', 'tickets:read'] }),
  key({ id: 'k2', label: 'Métricas', prefix: 'def456', productId: 'p2', scopes: ['analytics:read'], lastUsedAt: '2026-10-05T10:00:00.000Z' }),
  key({ id: 'k3', label: 'Vieja', prefix: 'ghi789', revokedAt: '2026-10-03T10:00:00.000Z' }),
];
const ok: ConfigOutcome = { ok: true };
/** A key maker that answers each call with the next outcome (the last one keeps answering). */
function makeKey(...answers: CreatedApiKey[]): Mock<(input: NewApiKey) => Promise<CreatedApiKey>> {
  const fn = vi.fn<(input: NewApiKey) => Promise<CreatedApiKey>>();
  answers.forEach((answer, index) => (index === answers.length - 1 ? fn.mockResolvedValue(answer) : fn.mockResolvedValueOnce(answer)));
  return fn;
}

function make(options: { list?: ApiKey[]; submit?: (action: ConfigAction) => Promise<ConfigOutcome>; createKey?: Mock<(input: NewApiKey) => Promise<CreatedApiKey>>; props?: Record<string, unknown> } = {}) {
  const submit = options.submit ?? vi.fn(() => Promise.resolve(ok));
  const createKey = options.createKey ?? makeKey({ ok: true, id: 'k9', key: 'tsk_new_s3cret' });
  const wrapper = mount(ApiKeysPanel, { props: { keys: options.list ?? keys, products, submit, createKey, filter: '', hasMore: false, loadingMore: false, ...options.props }, attachTo: document.body });
  return { wrapper, submit: submit as ReturnType<typeof vi.fn>, createKey };
}
type W = ReturnType<typeof make>['wrapper'];
const row = (wrapper: W, label: string) => wrapper.findAll('tbody tr').find((r) => r.get('[data-part="label"]').text() === label)!;
const dialogOf = (wrapper: W, title: string) => wrapper.findAll('dialog').find((d) => d.text().includes(title))!;
const submitForm = async (dialog: ReturnType<typeof dialogOf>) => {
  await dialog.get('form').trigger('submit');
  await flushPromises();
};

describe('the API keys', () => {
  it('lists them in the order of the API, with the product by name, the permissions in words and the prefix, never a secret', () => {
    const { wrapper } = make();
    expect(wrapper.findAll('tbody [data-part="label"]').map((n) => n.text())).toEqual(['Backoffice', 'Métricas', 'Vieja']);
    expect(row(wrapper, 'Backoffice').get('[data-part="product"]').text()).toBe('iBuilder');
    expect(row(wrapper, 'Backoffice').findAll('[data-part="scope"]').map((s) => s.text())).toEqual(['Crear tickets', 'Leer tickets']);
    // The chip names the permission; what it leaves out («sin contenido de tickets») is said where it is chosen.
    expect(row(wrapper, 'Métricas').findAll('[data-part="scope"]').map((s) => s.text())).toEqual(['Leer métricas']);
    expect(row(wrapper, 'Backoffice').get('[data-part="prefix"]').text()).toBe('Prefijo abc123');
    expect(wrapper.text()).not.toContain('tsk_');
    wrapper.unmount();
  });

  it('says in words whether a key works, was used, or was revoked', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Backoffice').get('[data-part="state"]').text()).toBe(es.platform.keys.active);
    expect(row(wrapper, 'Backoffice').get('[data-part="use"]').text()).toBe(es.platform.keys.neverUsed);
    expect(row(wrapper, 'Métricas').get('[data-part="use"]').text()).toContain('Último uso el');
    expect(row(wrapper, 'Vieja').get('[data-part="state"]').text()).toBe(es.platform.keys.revoked);
    wrapper.unmount();
  });

  it('offers to revoke a key that works, and nothing on one that is revoked', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Backoffice').find('[data-part="revoke"]').exists()).toBe(true);
    expect(row(wrapper, 'Vieja').find('[data-part="revoke"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('labels every cell for the phone layout', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Backoffice').findAll('td').map((cell) => cell.attributes('data-label'))).toEqual(['Clave', 'Producto', 'Permisos', 'Uso', 'Acciones']);
    wrapper.unmount();
  });

  it('teaches how to start when there are none, and says so when the filter finds none', () => {
    const { wrapper } = make({ list: [] });
    expect(wrapper.text()).toContain(es.platform.keys.empty.title);
    wrapper.unmount();
    const filtered = make({ list: [], props: { filter: 'p2' } });
    expect(filtered.wrapper.text()).toContain(es.platform.keys.emptyFiltered.title);
    filtered.wrapper.unmount();
  });

  it('filters by product and loads more through its parent', async () => {
    const { wrapper } = make({ props: { hasMore: true } });
    await wrapper.get('[data-part="filter"] select').setValue('p2');
    expect(wrapper.emitted('update:filter')).toEqual([['p2']]);
    await wrapper.get('[data-part="load-more"]').trigger('click');
    expect(wrapper.emitted('load-more')).toHaveLength(1);
    wrapper.unmount();
  });
});

describe('a list that could not be read again', () => {
  it('says the rows may be old and offers to read them again, only when it happened', async () => {
    const { wrapper } = make();
    expect(wrapper.find('[data-part="stale"]').exists()).toBe(false);
    wrapper.unmount();
    const stale = make({ props: { stale: true } });
    expect(stale.wrapper.get('[data-part="stale"]').text()).toContain(es.platform.more.stale);
    await stale.wrapper.get('[data-part="reload"]').trigger('click');
    expect(stale.wrapper.emitted('reload')).toHaveLength(1);
    stale.wrapper.unmount();
  });
});

describe('creating a key', () => {
  const open = async (wrapper: W) => {
    await wrapper.get('[data-part="create"]').trigger('click');
    return dialogOf(wrapper, es.platform.keys.createTitle);
  };
  const fill = async (dialog: ReturnType<typeof dialogOf>, label = 'Nuevo') => {
    await dialog.get('[data-part="label"] input').setValue(label);
    await dialog.get('[data-part="product"] select').setValue('p1');
    await dialog.get('[data-scope="tickets:create"] input').setValue(true);
  };

  it('offers the active products and the three permissions, none chosen', async () => {
    const { wrapper } = make();
    const dialog = await open(wrapper);
    expect(dialog.findAll('[data-part="product"] option').map((o) => o.text())).toEqual([es.platform.keys.productChoose, 'Alfa', 'iBuilder']);
    expect(dialog.findAll('[data-scope]').map((s) => s.text())).toEqual(['Crear tickets', 'Leer tickets', 'Leer métricas (sin contenido de tickets)']);
    // The form names each permission with its choice label, which may say more than the chip of the list.
    expect(dialog.findAll('[data-scope]').map((s) => s.text())).toEqual(scopeChoices.map((scope) => es.platform.keys.scopeChoice[scope]));
    expect(dialog.findAll('[data-scope] input').every((box) => !(box.element as HTMLInputElement).checked)).toBe(true);
    wrapper.unmount();
  });

  it('asks the parent to make it with the label trimmed, the product and the permissions in the API order', async () => {
    const { wrapper, createKey } = make();
    const dialog = await open(wrapper);
    await fill(dialog, '  Backoffice nuevo ');
    await dialog.get('[data-scope="analytics:read"] input').setValue(true);
    await submitForm(dialog);
    expect(createKey).toHaveBeenCalledWith({ label: 'Backoffice nuevo', productId: 'p1', scopes: ['tickets:create', 'analytics:read'] });
    wrapper.unmount();
  });

  it('shows the secret once, in its own dialog, closes the form, and tells the parent a key exists', async () => {
    const { wrapper } = make();
    const dialog = await open(wrapper);
    await fill(dialog);
    await submitForm(dialog);
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    const secret = dialogOf(wrapper, es.platform.keys.secret.title);
    expect((secret.get('input[readonly]').element as HTMLInputElement).value).toBe('tsk_new_s3cret');
    expect(wrapper.emitted('created')).toHaveLength(1);
    expect(JSON.stringify(wrapper.emitted())).not.toContain('tsk_new_s3cret'); // the secret travels nowhere else
    wrapper.unmount();
  });

  it('forgets the secret when the dialog is left with its button: nothing of it stays in the page', async () => {
    const { wrapper } = make();
    const dialog = await open(wrapper);
    await fill(dialog);
    await submitForm(dialog);
    await dialogOf(wrapper, es.platform.keys.secret.title).get('[data-part="done"]').trigger('click');
    expect(wrapper.html()).not.toContain('tsk_new_s3cret');
    expect(wrapper.findAll('input[readonly]')).toHaveLength(0);
    wrapper.unmount();
  });

  it('does not show the secret of the previous key when the next one is made', async () => {
    const createKey = makeKey({ ok: true, id: 'k8', key: 'tsk_first' }, { ok: true, id: 'k9', key: 'tsk_second' });
    const { wrapper } = make({ createKey });
    for (const expected of ['tsk_first', 'tsk_second']) {
      const dialog = await open(wrapper);
      await fill(dialog);
      await submitForm(dialog);
      const secret = dialogOf(wrapper, es.platform.keys.secret.title);
      expect((secret.get('input[readonly]').element as HTMLInputElement).value).toBe(expected);
      await secret.get('[data-part="done"]').trigger('click');
    }
    wrapper.unmount();
  });

  it('asks for a name, a product and a permission before asking the parent', async () => {
    const { wrapper, createKey } = make();
    const dialog = await open(wrapper);
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.keys.labelEmpty);
    expect(dialog.text()).toContain(es.platform.keys.productRequired);
    expect(dialog.text()).toContain(es.platform.keys.scopesRequired);
    await dialog.get('[data-part="label"] input').setValue('x'.repeat(101));
    await submitForm(dialog);
    expect(dialog.text()).toContain(es.platform.keys.labelTooLong);
    expect(createKey).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('stays open with what was typed, shows no secret and says why when the API refuses', async () => {
    const { wrapper } = make({ createKey: makeKey({ ok: false, code: 'INSUFFICIENT_ROLE' }) });
    const dialog = await open(wrapper);
    await fill(dialog);
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.INSUFFICIENT_ROLE);
    expect((dialog.get('[data-part="label"] input').element as HTMLInputElement).value).toBe('Nuevo');
    expect(wrapper.findAll('input[readonly]')).toHaveLength(0);
    expect(wrapper.emitted('created')).toBeUndefined();
    wrapper.unmount();
  });

  it('does not send twice while the first is on its way', async () => {
    let finish: (value: CreatedApiKey) => void = () => undefined;
    const createKey = vi.fn<(input: NewApiKey) => Promise<CreatedApiKey>>(() => new Promise((resolve) => (finish = resolve)));
    const { wrapper } = make({ createKey });
    const dialog = await open(wrapper);
    await fill(dialog);
    await dialog.get('form').trigger('submit');
    await dialog.get('form').trigger('submit');
    expect(createKey).toHaveBeenCalledTimes(1);
    finish({ ok: true, id: 'k9', key: 'tsk_x' });
    await flushPromises();
    wrapper.unmount();
  });

  it('starts empty each time it is opened', async () => {
    const { wrapper } = make();
    let dialog = await open(wrapper);
    await fill(dialog);
    await dialog.get('[data-part="cancel"]').trigger('click');
    dialog = await open(wrapper);
    expect((dialog.get('[data-part="label"] input').element as HTMLInputElement).value).toBe('');
    expect((dialog.get('[data-part="product"] select').element as HTMLSelectElement).value).toBe('');
    expect(dialog.findAll('[data-scope] input').every((box) => !(box.element as HTMLInputElement).checked)).toBe(true);
    wrapper.unmount();
  });
});

describe('revoking a key', () => {
  it('says what it means first, naming the key, and only then does it', async () => {
    const { wrapper, submit } = make();
    await row(wrapper, 'Backoffice').get('[data-part="revoke"]').trigger('click');
    const dialog = dialogOf(wrapper, '¿Revocar la clave Backoffice?');
    expect(dialog.text()).toContain(es.platform.keys.revokeText);
    expect(submit).not.toHaveBeenCalled();
    await submitForm(dialog);
    expect(submit).toHaveBeenCalledWith({ kind: 'apiKey.revoke', keyId: 'k1' });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('labels the button with the key, for a screen reader', () => {
    const { wrapper } = make();
    expect(row(wrapper, 'Backoffice').get('[data-part="revoke"]').attributes('aria-label')).toBe('Revocar la clave Backoffice');
    wrapper.unmount();
  });

  it('says why the API refused and stays open', async () => {
    const { wrapper } = make({ submit: vi.fn(() => Promise.resolve<ConfigOutcome>({ ok: false, code: 'API_KEY_NOT_FOUND' })) });
    await row(wrapper, 'Backoffice').get('[data-part="revoke"]').trigger('click');
    const dialog = dialogOf(wrapper, '¿Revocar la clave Backoffice?');
    await submitForm(dialog);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.API_KEY_NOT_FOUND);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    wrapper.unmount();
  });
});

describe('the words of the permissions of a key', () => {
  // A permission the form offers needs a chip in the list and a label in the form, in both languages; a missing key would show the key itself.
  it.each([['es', es], ['en', en]] as const)('name every permission in the list and in the form (%s)', (_language, catalog) => {
    const chips: Record<string, string> = catalog.platform.keys.scope;
    const choices: Record<string, string> = catalog.platform.keys.scopeChoice;
    expect(scopeChoices.filter((scope) => !chips[scope]?.trim() || !choices[scope]?.trim())).toEqual([]);
    expect(Object.keys(chips).sort()).toEqual([...scopeChoices].sort());
    expect(Object.keys(choices).sort()).toEqual([...scopeChoices].sort());
  });
});
