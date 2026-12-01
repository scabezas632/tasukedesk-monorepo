// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import EscalationActionDialog from '../EscalationActionDialog.vue';

afterEach(() => {
  document.body.innerHTML = '';
});

const mountDialog = (kind: 'request-information' | 'provide-information' | 'resolve') => mount(EscalationActionDialog, { props: { kind }, attachTo: document.body });

// ADR-0129 §5: moving a card asks for the question and the answer in the same dialog the resolution and the reason are asked in.
describe('the dialog of the actions with words', () => {
  it.each([
    ['request-information', es.escalations.dialog.requestInformation],
    ['provide-information', es.escalations.dialog.provideInformation],
    ['resolve', es.escalations.dialog.resolve],
  ] as const)('asks for the words of %s with its own title and button', (kind, words) => {
    const wrapper = mountDialog(kind);
    expect(document.body.textContent).toContain(words.title);
    expect(document.body.textContent).toContain(words.submit);
    wrapper.unmount();
  });

  it('sends the question as written, trimmed, once it has some', async () => {
    const wrapper = mountDialog('request-information');
    const field = document.body.querySelector('textarea') as HTMLTextAreaElement;
    field.value = '  Which build?  ';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    (Array.from(document.body.querySelectorAll('button')).find((button) => button.textContent?.trim() === es.escalations.dialog.requestInformation.submit) as HTMLButtonElement).click();
    await nextTick();
    expect(wrapper.emitted('submit')?.[0]).toEqual([{ kind: 'request-information', text: 'Which build?' }]);
    wrapper.unmount();
  });
});
