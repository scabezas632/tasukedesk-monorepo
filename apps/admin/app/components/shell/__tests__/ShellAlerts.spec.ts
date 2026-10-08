// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ShellAlerts from '../ShellAlerts.vue';

const problem = (code: string) => ({ statusCode: 503, data: { statusCode: 503, data: { code } } });

describe('the alerts of the shell', () => {
  it('says nothing when all is well', () => {
    const wrapper = mountAlerts({});
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.find('.alerts').exists()).toBe(false); // and takes no room
  });

  it('says in words, as an alert, that who the agent is or which products they have could not be read, and offers to try again', async () => {
    const wrapper = mountAlerts({ workspaceError: problem('API_UNREACHABLE') });
    expect(wrapper.get('[role="alert"]').text()).toContain('No se pudo contactar con Tasuke Desk');
    await wrapper.get('[data-part="retry"]').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('says that signing out failed and that the agent is still signed in', () => {
    const wrapper = mountAlerts({ logoutFailed: true });
    expect(wrapper.get('[data-testid="logout-error"]').text()).toContain('Sigues con la sesión iniciada');
    expect(wrapper.get('[data-testid="logout-error"]').attributes('role')).toBe('alert');
  });
});

function mountAlerts(props: Record<string, unknown>) {
  return mount(ShellAlerts, { props: { logoutFailed: false, ...props } as never });
}
