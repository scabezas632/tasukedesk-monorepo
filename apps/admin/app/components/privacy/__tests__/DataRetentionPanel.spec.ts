// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { DataRetention, DataRetentionPreview, PreviewDataRetentionRequest } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DataRetentionPanel from '../DataRetentionPanel.vue';

const PRODUCTS = [{ id: 'p1', name: 'Nómina' }, { id: 'p2', name: 'Compras' }];
const PROPOSED: DataRetention = { ticketMonths: 24, auditMonths: 24, products: [], version: 0, configuredAt: null, fixed: { discardedTicketDays: 90, contactMonths: 24, deliveredEventDays: 90 } };
const SAVED: DataRetention = { ...PROPOSED, auditMonths: 36, products: [{ productId: 'p1', ticketMonths: 36 }], version: 3, configuredAt: '2027-01-02T12:00:00.000Z' };

const make = (props: Partial<{ retention: DataRetention; currentPreview: DataRetentionPreview | null; editable: boolean; files: boolean; previewOf: (terms: PreviewDataRetentionRequest) => Promise<DataRetentionPreview> }> = {}) =>
  mount(DataRetentionPanel, {
    props: { retention: SAVED, products: PRODUCTS, currentPreview: null, editable: true, files: true, previewOf: vi.fn(() => Promise.resolve({ tickets: 0, discarded: 0 })), ...props },
    attachTo: document.body,
  });
afterEach(() => {
  document.body.innerHTML = '';
});

type Panel = ReturnType<typeof make>;
const periods = (wrapper: Panel): string[] => wrapper.findAll('[data-part="data-period"]').map((row) => `${row.get('dt').text()} ${row.get('dd').text()}`);
const dialog = (): HTMLElement | null => document.body.querySelector('[data-part="data-retention-confirm"]');
const press = async (part: string): Promise<void> => {
  (document.body.querySelector(`[data-part="${part}"]`) as HTMLButtonElement).click();
  await flushPromises();
};
const open = async (wrapper: Panel): Promise<void> => void (await wrapper.get('[data-part="data-retention-change"]').trigger('click'));
const submit = async (wrapper: Panel): Promise<void> => {
  await wrapper.get('[data-part="data-retention-form"]').trigger('submit');
  await flushPromises();
};

/** ADR-0191 §6, S1 to S3, S11: how long each thing is kept (presentational: the page reads, counts and saves). */
describe('how long the data is kept', () => {
  it('lists every period and from when it counts, with the one of each product', () => {
    const wrapper = make();
    expect(periods(wrapper)).toEqual([
      'Tickets resueltos o cerrados 24 meses desde que se resolvieron o se cerraron',
      'Nómina 36 meses',
      'Tickets descartados 90 días desde que se descartaron',
      'Clientes sin tickets 24 meses desde la última vez que escribieron o entraron',
      'Archivos adjuntos Con su ticket o antes, según «Conservar los adjuntos»',
      'Registro de auditoría 36 meses desde cada hecho',
      'Eventos internos del sistema 90 días desde que se entregaron',
    ]);
    expect(wrapper.get('[data-part="state-tag"]').attributes('data-state')).toBe('configured');
    expect(make({ files: false }).text()).not.toContain('Conservar los adjuntos');
  });

  it('names the whole card, with its state and its form, as its part of the page', async () => {
    const wrapper = make();
    await open(wrapper);
    const card = wrapper.get('.config-card');
    expect(card.attributes('data-part')).toBe('data-retention');
    expect(card.find('[data-part="state-tag"]').exists()).toBe(true);
    expect(card.find('[data-part="data-retention-form"]').exists()).toBe(true);
  });

  it('names no product that the agent does not see', () => {
    expect(periods(make({ editable: false, retention: { ...SAVED, products: [{ productId: 'px', ticketMonths: 12 }] } }))[1]).toBe('Otro producto 12 meses');
  });

  it('says, while nobody saved them, that nothing is deleted yet and how many tickets they reach', () => {
    const wrapper = make({ retention: PROPOSED, currentPreview: { tickets: 12, discarded: 3 } });
    expect(wrapper.get('[data-part="state-tag"]').attributes('data-state')).toBe('off');
    expect(wrapper.get('[data-part="data-retention-not-configured"]').text()).toContain('Todavía no se borra nada');
    expect(wrapper.get('[data-part="data-retention-proposed"]').text()).toBe('Con estos plazos se borrarían hoy los datos personales de 12 tickets.');
    expect(wrapper.text()).not.toMatch(/para siempre|guardar siempre/i);
  });

  it('offers nothing to who only reads it', () => {
    const wrapper = make({ editable: false });
    expect(wrapper.find('[data-part="data-retention-change"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="data-retention-read-only"]').text()).toBe('Solo el administrador de la organización puede cambiar los plazos.');
  });

  it('gives a product a period of its own, and takes it away', async () => {
    const previewOf = vi.fn(() => Promise.resolve({ tickets: 4, discarded: 1 }));
    const wrapper = make({ previewOf });
    await open(wrapper);
    await wrapper.get('[data-part="data-retention-add-product"] select').setValue('p2');
    await wrapper.get('[data-part="data-retention-product-p2"] input').setValue('6');
    await wrapper.get('[data-part="data-retention-product-p1"] button').trigger('click');
    expect(wrapper.findAll('[data-part="data-retention-add-product"] option').map((option) => option.text())).toEqual(['Elegir un producto', 'Nómina']);
    await submit(wrapper);
    expect(previewOf).toHaveBeenCalledWith({ ticketMonths: 24, auditMonths: 36, products: [{ productId: 'p2', ticketMonths: 6 }] });
  });

  it('says what the save deletes, and sends the number that was confirmed with the version that was read', async () => {
    const wrapper = make({ previewOf: () => Promise.resolve({ tickets: 4, discarded: 1 }) });
    await open(wrapper);
    await wrapper.get('[data-part="data-retention-tickets"] input').setValue('12');
    await submit(wrapper);
    expect(dialog()?.textContent).toContain('Se borran los datos personales de 4 tickets');
    expect(dialog()?.textContent).toContain('no se puede deshacer');
    expect(wrapper.emitted('save')).toBeUndefined();
    await press('data-retention-confirm-save');
    expect(wrapper.emitted('save')).toEqual([[{ ticketMonths: 12, auditMonths: 36, products: [{ productId: 'p1', ticketMonths: 36 }], expectedVersion: 3, confirmedTickets: 4 }]]);
  });

  it('saves without asking what deletes nothing', async () => {
    const wrapper = make();
    await open(wrapper);
    await wrapper.get('[data-part="data-retention-audit"] input').setValue('48');
    await submit(wrapper);
    expect(dialog()).toBeNull();
    expect(wrapper.emitted('save')).toHaveLength(1);
  });

  it('takes the audit trail along when the tickets are kept for longer, says so, and refuses less', async () => {
    const wrapper = make();
    await open(wrapper);
    await wrapper.get('[data-part="data-retention-tickets"] input').setValue('60');
    const audit = wrapper.get('[data-part="data-retention-audit"]');
    expect((audit.get('input').element as HTMLInputElement).value).toBe('60');
    expect(wrapper.get('[data-part="data-retention-raised"]').text()).toBe('También alarga la auditoría a 60 meses: nunca dura menos que los tickets.');
    await audit.get('input').setValue('59');
    await submit(wrapper);
    expect(audit.text()).toContain('No puede ser menos de 60 meses');
    expect(wrapper.emitted('save')).toBeUndefined();
  });

  it('says why it could not count, and keeps what was typed', async () => {
    const wrapper = make({ previewOf: () => Promise.reject(Object.assign(new Error('x'), { data: { data: { code: 'INVALID_DATA_RETENTION' } } })) });
    await open(wrapper);
    await wrapper.get('[data-part="data-retention-tickets"] input').setValue('12');
    await submit(wrapper);
    expect(wrapper.get('[data-part="data-retention-error"]').text()).toBe('Los plazos no son válidos: van de 1 a 120 meses, y la auditoría nunca dura menos que los tickets.');
    expect((wrapper.get('[data-part="data-retention-tickets"] input').element as HTMLInputElement).value).toBe('12');
  });
});
