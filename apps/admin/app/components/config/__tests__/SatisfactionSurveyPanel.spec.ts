// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import type { ConfigAction, ConfigOutcome } from '../../../utils/config-actions';
import type { SatisfactionSurveySettings } from '@tasuke/sdk';
import SatisfactionSurveyPanel from '../SatisfactionSurveyPanel.vue';

const DEFAULT_TEMPLATE = 'Hola {{contact.firstName}}, valora en {{survey.link}}';
const settings: SatisfactionSurveySettings = {
  enabled: true,
  delayHours: 24,
  frequencyCapDays: 7,
  scale: 'THUMBS',
  lowRatingBellEnabled: true,
  lowRatingReasons: [],
  reportMinimumRole: 'SUPERVISOR',
  excludedCompanyIds: [],
  excludedTopicIds: [],
  template: DEFAULT_TEMPLATE,
  defaultTemplate: DEFAULT_TEMPLATE,
};
const ok: ConfigOutcome = { ok: true };

const ACME = '00000000-0000-7000-8000-0000000000a1';
const BETA = '00000000-0000-7000-8000-0000000000a2';
const BILLING = '00000000-0000-7000-8000-0000000000f1';
const LOGIN = '00000000-0000-7000-8000-0000000000f2';
const companies = [
  { value: ACME, label: 'Acme Construcciones' },
  { value: BETA, label: 'Beta Ingeniería' },
];
const topics = [
  { value: BILLING, label: 'Facturación' },
  { value: LOGIN, label: 'Aplicación › Login' },
];

function panel(submit = vi.fn<(action: ConfigAction) => Promise<ConfigOutcome>>(() => Promise.resolve(ok)), current: SatisfactionSurveySettings = settings) {
  const wrapper = mount(SatisfactionSurveyPanel, { props: { productId: 'p', productName: 'Acme', settings: current, companies, topics, submit }, attachTo: document.body });
  return { wrapper, submit };
}

describe('the satisfaction survey editor (ADR-0086 §1)', () => {
  it('refuses zero delay hours with an inline error and a disabled save', async () => {
    const { wrapper } = panel();
    const delay = wrapper.get('[data-part="csat-delay-hours"] input');
    await delay.setValue('0');
    expect(wrapper.text()).toContain(es.config.satisfactionSurvey.delayHoursInvalid.replace('{min}', '1').replace('{max}', '720'));
    expect(wrapper.get('[data-part="csat-save"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('clears a numeric field to empty, shows the error and never the literal NaN, and disables save', async () => {
    const { wrapper } = panel();
    const delay = wrapper.get('[data-part="csat-delay-hours"] input');
    await delay.setValue('');
    expect((delay.element as HTMLInputElement).value).toBe('');
    expect(wrapper.text()).not.toContain('NaN');
    expect(wrapper.text()).toContain(es.config.satisfactionSurvey.delayHoursInvalid.replace('{min}', '1').replace('{max}', '720'));
    expect(wrapper.get('[data-part="csat-save"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('refuses an out-of-range frequency cap with an inline error and a disabled save', async () => {
    const { wrapper } = panel();
    const cap = wrapper.get('[data-part="csat-frequency-cap"] input');
    await cap.setValue('366');
    expect(wrapper.text()).toContain(es.config.satisfactionSurvey.frequencyCapDaysInvalid.replace('{min}', '0').replace('{max}', '365'));
    expect(wrapper.get('[data-part="csat-save"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('sends the configured body when the numbers are valid', async () => {
    const { wrapper, submit } = panel();
    await wrapper.get('[data-part="csat-save"]').trigger('click');
    await flushPromises();
    expect(submit).toHaveBeenCalledWith({
      kind: 'satisfactionSurvey.configure',
      productId: 'p',
      body: {
        enabled: true,
        delayHours: 24,
        frequencyCapDays: 7,
        scale: 'THUMBS',
        lowRatingBellEnabled: true,
        lowRatingReasons: [],
        reportMinimumRole: 'SUPERVISOR',
        excludedCompanyIds: [],
        excludedTopicIds: [],
        template: DEFAULT_TEMPLATE,
      },
    });
    wrapper.unmount();
  });

  it('lets the administrator choose the least role that sees the CSAT report (ADR-0089 §3)', async () => {
    const { wrapper, submit } = panel();
    const select = wrapper.get('[data-part="csat-report-minimum-role"] select');
    expect((select.element as HTMLSelectElement).value).toBe('SUPERVISOR');
    expect(wrapper.get('[data-part="csat-report-minimum-role"]').text()).toContain(es.config.satisfactionSurvey.reportMinimumRole.label);
    await select.setValue('AGENT');
    await wrapper.get('[data-part="csat-save"]').trigger('click');
    await flushPromises();
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ body: { reportMinimumRole: 'AGENT' } });
    wrapper.unmount();
  });

  it('offers the viewer as the least role that sees the CSAT report, below the agent (ADR-0121 §5)', async () => {
    const { wrapper, submit } = panel();
    const select = wrapper.get('[data-part="csat-report-minimum-role"] select');
    expect(select.findAll('option').map((option) => option.attributes('value'))).toEqual(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
    expect(select.findAll('option')[0]?.text()).toBe(es.config.satisfactionSurvey.reportMinimumRole.VIEWER);
    await select.setValue('VIEWER');
    await wrapper.get('[data-part="csat-save"]').trigger('click');
    await flushPromises();
    expect(submit.mock.calls[0]?.[0]).toMatchObject({ body: { reportMinimumRole: 'VIEWER' } });
    wrapper.unmount();
  });

  describe('low-rating reasons, archived instead of removed (ADR-0089 §2)', () => {
    const SLOW = '00000000-0000-7000-8000-0000000000d1';
    const RUDE = '00000000-0000-7000-8000-0000000000d2';
    const withReasons: SatisfactionSurveySettings = {
      ...settings,
      lowRatingReasons: [
        { id: SLOW, text: 'Lento', archived: false },
        { id: RUDE, text: 'Descortés', archived: true },
      ],
    };
    const sentReasons = async (wrapper: ReturnType<typeof panel>['wrapper'], submit: ReturnType<typeof panel>['submit']) => {
      await wrapper.get('[data-part="csat-save"]').trigger('click');
      await flushPromises();
      return (submit.mock.calls.at(-1)?.[0] as { body: { lowRatingReasons: unknown } }).body.lowRatingReasons;
    };

    it('lists the archived reasons apart, and offers to archive a stored reason, never to remove it', () => {
      const { wrapper } = panel(undefined, withReasons);
      const active = wrapper.findAll('[data-part="csat-reason"]');
      expect(active.map((row) => (row.get('input').element as HTMLInputElement).value)).toEqual(['Lento']);
      expect(active[0]!.find('[data-part="csat-reason-remove"]').exists()).toBe(false);
      expect(active[0]!.get('[data-part="csat-reason-archive"]').text()).toBe(es.config.satisfactionSurvey.reasons.archive);
      const archived = wrapper.get('[data-part="csat-archived-reasons"]');
      expect(archived.text()).toContain(es.config.satisfactionSurvey.reasons.archivedTitle);
      expect(archived.findAll('[data-part="csat-archived-reason"]').map((row) => (row.get('input').element as HTMLInputElement).value)).toEqual(['Descortés']);
      wrapper.unmount();
    });

    it('archives and restores reasons, sending every stored reason with its mark', async () => {
      const { wrapper, submit } = panel(undefined, withReasons);
      await wrapper.get('[data-part="csat-archived-reason"] [data-part="csat-reason-unarchive"]').trigger('click');
      await wrapper.get('[data-part="csat-reason"] [data-part="csat-reason-archive"]').trigger('click');
      expect(await sentReasons(wrapper, submit)).toEqual([
        { id: SLOW, text: 'Lento', archived: true },
        { id: RUDE, text: 'Descortés', archived: false },
      ]);
      wrapper.unmount();
    });

    it('renames an archived reason, the name the report shows', async () => {
      const { wrapper, submit } = panel(undefined, withReasons);
      await wrapper.get('[data-part="csat-archived-reason"] input').setValue('Poco amable');
      expect(await sentReasons(wrapper, submit)).toContainEqual({ id: RUDE, text: 'Poco amable', archived: true });
      wrapper.unmount();
    });

    it('removes a reason that was never saved, and does not send a new one left blank', async () => {
      const { wrapper, submit } = panel(undefined, withReasons);
      await wrapper.get('[data-part="csat-reason-add"]').trigger('click');
      await wrapper.get('[data-part="csat-reason-add"]').trigger('click');
      const added = wrapper.findAll('[data-part="csat-reason"]').slice(1);
      expect(added).toHaveLength(2);
      await added[0]!.get('input').setValue('Caro');
      await added[1]!.get('[data-part="csat-reason-remove"]').trigger('click');
      await wrapper.get('[data-part="csat-reason-add"]').trigger('click');
      const sent = (await sentReasons(wrapper, submit)) as { text: string; archived: boolean }[];
      expect(sent.map((reason) => [reason.text, reason.archived])).toEqual([
        ['Lento', false],
        ['Descortés', true],
        ['Caro', false],
      ]);
      wrapper.unmount();
    });

    it('allows 20 active reasons, archived ones apart', async () => {
      const many: SatisfactionSurveySettings = {
        ...settings,
        lowRatingReasons: Array.from({ length: 25 }, (_, i) => ({ id: `00000000-0000-7000-8000-${(0xd000 + i).toString(16).padStart(12, '0')}`, text: `R${String(i)}`, archived: i >= 19 })),
      };
      const { wrapper } = panel(undefined, many);
      const add = wrapper.get('[data-part="csat-reason-add"]');
      expect(add.attributes('disabled')).toBeUndefined();
      await add.trigger('click');
      expect(wrapper.get('[data-part="csat-reason-add"]').attributes('disabled')).toBeDefined();
      await wrapper.get('[data-part="csat-archived-reason"] [data-part="csat-reason-unarchive"]').trigger('click');
      expect(wrapper.findAll('[data-part="csat-reason"]')).toHaveLength(20);
      wrapper.unmount();
    });
  });

  describe('the exclusion list (ADR-0086 §11)', () => {
    const exclusion = (wrapper: ReturnType<typeof panel>['wrapper'], part: string) => wrapper.get(`[data-part="${part}"]`);
    async function pick(wrapper: ReturnType<typeof panel>['wrapper'], part: string, label: string, on = true): Promise<void> {
      const box = exclusion(wrapper, part);
      if (!box.find('[data-part="menu-panel"]').exists()) await box.get('[data-part="multi-select-trigger"]').trigger('click');
      await nextTick();
      const row = exclusion(wrapper, part).findAll('[data-part="menu-panel"] .check').find((check) => check.get('label').text() === label);
      await row!.get('input').setValue(on);
    }
    const sentBody = async (wrapper: ReturnType<typeof panel>['wrapper'], submit: ReturnType<typeof panel>['submit']) => {
      await wrapper.get('[data-part="csat-save"]').trigger('click');
      await flushPromises();
      return (submit.mock.calls.at(-1)?.[0] as unknown as { body: Record<string, unknown> }).body;
    };

    it('names both lists and explains that the survey never reaches them', () => {
      const { wrapper } = panel();
      const section = wrapper.get('[data-part="csat-exclusions"]');
      expect(section.text()).toContain(es.config.satisfactionSurvey.exclusions.title);
      expect(section.text()).toContain(es.config.satisfactionSurvey.exclusions.hint);
      expect(exclusion(wrapper, 'csat-excluded-companies').text()).toContain(es.config.satisfactionSurvey.exclusions.companies);
      expect(exclusion(wrapper, 'csat-excluded-topics').text()).toContain(es.config.satisfactionSurvey.exclusions.topics);
      wrapper.unmount();
    });

    it('starts from the stored lists and sends the companies and topics chosen', async () => {
      const { wrapper, submit } = panel(undefined, { ...settings, excludedCompanyIds: [BETA], excludedTopicIds: [] });
      await pick(wrapper, 'csat-excluded-companies', 'Acme Construcciones');
      await pick(wrapper, 'csat-excluded-topics', 'Aplicación › Login');
      expect(await sentBody(wrapper, submit)).toMatchObject({ excludedCompanyIds: [ACME, BETA], excludedTopicIds: [LOGIN] });
      wrapper.unmount();
    });

    it('sends an emptied list as empty', async () => {
      const { wrapper, submit } = panel(undefined, { ...settings, excludedCompanyIds: [ACME], excludedTopicIds: [BILLING] });
      await pick(wrapper, 'csat-excluded-companies', 'Acme Construcciones', false);
      await pick(wrapper, 'csat-excluded-topics', 'Facturación', false);
      expect(await sentBody(wrapper, submit)).toMatchObject({ excludedCompanyIds: [], excludedTopicIds: [] });
      wrapper.unmount();
    });
  });
});
