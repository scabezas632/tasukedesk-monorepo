import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';

const phone = { width: 390, height: 844 };

async function openForm(host: WidgetHost): Promise<void> {
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await expect(host.panel.getByLabel(copy('newTicket.message'))).toBeVisible();
}

// ADR-0107 points 4 to 9: «Nueva consulta» in the case look, and the confirmation that follows a sent request.
test.describe('a new request', () => {
  test('sits under an accent header named «Nueva consulta», in two cards, with the submit docked at the foot', async ({ host }) => {
    await host.page.setViewportSize(phone);
    await host.open();
    await openForm(host);
    const { launcher, panel } = host;
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('newTicket.title'));
    await expect(launcher.locator('[part~="panel-header"] [part~="back"]')).toBeVisible();
    await expect(launcher.getByRole('dialog', { name: copy('newTicket.title') })).toBeVisible();

    const form = panel.locator('tasuke-new-ticket');
    await expect(form.locator('[part~="topic-card"]')).toHaveClass(/\bcard\b/);
    await expect(form.locator('[part~="message-card"]')).toHaveClass(/\bcard\b/);
    await expect(form.locator('[part~="topic-card"]')).toHaveCSS('border-top-left-radius', '16px');
    await expect(form.locator('[part~="topic-card"]')).toContainText(copy('newTicket.topicHint'));

    // Controls take the control radius (12 on the Tasuke 10), the topic select included, and every field writes at 16 px (no zoom on iOS).
    const topic = panel.getByLabel(copy('newTicket.topic'));
    await expect(topic).toHaveCSS('border-top-left-radius', '12px');
    for (const control of [topic, panel.getByLabel(copy('newTicket.subject')), panel.getByLabel(copy('newTicket.message'))]) await expect(control).toHaveCSS('font-size', '16px');

    // A subtopic hangs from its parent with a 2 px edge.
    await topic.selectOption({ label: 'Aplicación móvil' });
    const nested = form.locator('.topic-level.nested');
    await expect(nested).toBeVisible();
    expect(await nested.evaluate((element) => getComputedStyle(element, '::before').borderInlineStartWidth)).toBe('2px');

    // The submit spans the form and sits at the foot of the panel: below a short form, and docked on screen while a form taller than the panel scrolls under it.
    // Where the reply will be is said under it.
    const submit = panel.getByRole('button', { name: copy('newTicket.submit') });
    const panelBody = launcher.locator('[part~="panel-body"]');
    for (const height of [phone.height, 520]) {
      await host.page.setViewportSize({ width: phone.width, height });
      await panelBody.evaluate((body) => body.scrollTo({ top: 0 }));
      const body = await panelBody.boundingBox();
      const button = await submit.boundingBox();
      const card = await form.locator('[part~="message-card"]').boundingBox();
      const bottom = (body?.y ?? 0) + (body?.height ?? 0);
      expect(button?.width ?? 0, `${height}`).toBeCloseTo(card?.width ?? -1, 0);
      expect((button?.y ?? 0) + (button?.height ?? 0), `${height}`).toBeLessThanOrEqual(bottom);
      expect(button?.y ?? 0, `${height}`).toBeGreaterThan(bottom - 120);
      const hint = await form.locator('[part~="foot"] .hint').boundingBox();
      expect(hint?.y ?? 0, `${height}`).toBeGreaterThan(button?.y ?? 0);
    }
    expect(await panelBody.evaluate((body) => body.scrollHeight > body.clientHeight)).toBe(true); // at 520 px the form is taller than the panel
    await expect(form.locator('[part~="foot"] .hint')).toHaveText(copy('newTicket.hint'));
  });

  test('keeps the draft when the panel closes, and its errors still point at their field', async ({ host }) => {
    await host.open();
    await openForm(host);
    const { launcher, panel } = host;
    await panel.getByLabel(copy('newTicket.subject')).fill('Borrador');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    const message = panel.getByLabel(copy('newTicket.message'));
    await expect(message).toBeFocused();
    await expect(message).toHaveAttribute('aria-invalid', 'true');
    await expect(message).toHaveAccessibleDescription(new RegExp(copy('newTicket.emptyMessage')));
    await launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(panel.getByLabel(copy('newTicket.subject'))).toHaveValue('Borrador');
  });
});

test.describe('the confirmation of a sent request', () => {
  async function send(host: WidgetHost): Promise<{ ticketId: string; number: string }> {
    await host.open();
    await openForm(host);
    const { panel } = host;
    await panel.getByLabel(copy('newTicket.topic')).selectOption({ label: 'Aplicación móvil' });
    await panel.getByLabel(copy('newTicket.subtopic', { name: 'Aplicación móvil' })).selectOption({ label: 'Problema de inicio de sesión' });
    await panel.getByLabel(copy('newTicket.subject')).fill('No puedo entrar a la app');
    await panel.getByLabel(copy('newTicket.message')).fill('Desde ayer la app me pide iniciar sesión de nuevo.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(panel.locator('[part~="sent"]')).toBeVisible();
    return (await host.events()).find((event) => event.type === 'tasuke:ticket-created')?.detail as { ticketId: string; number: string };
  }

  test('says the number and what was sent, with focus on its heading, and opens the request @critical', async ({ host }) => {
    const opening = host.page.waitForRequest((request) => request.method() === 'POST' && new URL(request.url()).pathname === '/v1/tickets');
    const { ticketId, number } = await send(host);
    // ADR-0118 §8: the request says the page it came from, never its query string (the harness page has one) or its fragment.
    const page = new URL(host.page.url());
    expect(page.search).not.toBe('');
    const { systemContext } = (await opening).postDataJSON() as { systemContext?: { sourcePage?: { url: string } } };
    expect(systemContext?.sourcePage?.url).toBe(`${page.origin}${page.pathname}`);
    const { panel } = host;
    expect(ticketId).toEqual(expect.any(String));
    const sent = panel.getByRole('status').filter({ hasText: copy('newTicket.sent.title', { number }) });
    await expect(sent).toBeVisible();
    await expect(sent).toContainText(copy('newTicket.sent.text'));
    await expect(sent).not.toHaveCSS('box-shadow', 'none'); // a raised card
    await expect(panel.getByRole('heading', { name: copy('newTicket.sent.title', { number }) })).toBeFocused();
    await expect(host.launcher.locator('#launcher-title')).toHaveText(copy('launcher.sentTitle')); // the header no longer says «Nueva consulta»
    const summary = panel.locator('[part~="sent-summary"]');
    await expect(summary.getByRole('heading', { name: copy('newTicket.sent.summary') })).toBeVisible();
    await expect(summary.locator('dd')).toHaveText(['Aplicación móvil › Problema de inicio de sesión', 'No puedo entrar a la app', 'Desde ayer la app me pide iniciar sesión de nuevo.']);
    await expect(panel.getByLabel(copy('newTicket.message'))).toHaveCount(0);

    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
    await expect(panel.locator('[part~="letter-customer"]')).toContainText('Desde ayer la app me pide iniciar sesión de nuevo.');
    expect((await host.events()).map((event) => event.type)).toEqual(['tasuke:new-ticket-requested', 'tasuke:ticket-created', 'tasuke:ticket-selected']);
  });

  test('stays when the panel closes, and goes back to the home with the request in it', async ({ host }) => {
    const { number } = await send(host);
    const { launcher, panel } = host;
    await launcher.getByRole('button', { name: copy('common.close'), exact: true }).click();
    await launcher.getByRole('button', { name: copy('launcher.open') }).click();
    await expect(panel.getByRole('heading', { name: copy('newTicket.sent.title', { number }) })).toBeVisible();
    await panel.getByRole('button', { name: copy('newTicket.sent.home') }).click();
    await expect(panel.locator('[part~="home-card"]')).toBeVisible();
    await expect(launcher.locator('#launcher-title')).toHaveText(copy('launcher.title'));
    await expect(launcher.locator('#launcher-title')).toBeFocused(); // the launcher owns focus; the form it left does not pull it back
    await expect(panel.getByRole('button', { name: new RegExp(number) })).toBeVisible();
  });
});

// ADR-0118 §4-§5, §10: the product's custom fields after the topic, worked out again on every change, with their errors tied to them. The fake has no form, so
// the test serves one; the request goes to the fake, which opens it.
test.describe('custom fields', () => {
  const form = {
    fields: [
      { id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01', key: 'projectId', label: 'Obra', help: 'El nombre de la obra afectada.', type: 'TEXT', options: [], defaultRule: 'REQUIRED', visibleToCustomer: true, condition: null },
      {
        id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f02',
        key: 'platform',
        label: 'Plataforma',
        help: null,
        type: 'SELECT',
        options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }],
        defaultRule: 'OPTIONAL',
        visibleToCustomer: true,
        condition: null,
      },
      {
        id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f03',
        key: 'appVersion',
        label: 'Versión de la app',
        help: null,
        type: 'TEXT',
        options: [],
        defaultRule: 'HIDDEN',
        visibleToCustomer: true,
        condition: { fieldId: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f02', values: ['app'], raiseTo: 'REQUIRED' },
      },
    ],
    topics: [],
  };

  test('asks for the fields of the form, shows one when a condition is met, and sends their values @critical', async ({ host }) => {
    await host.page.route('**/v1/me/form', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(form) }));
    const sent: unknown[] = [];
    await host.page.route('**/v1/tickets', async (route) => {
      if (route.request().method() === 'POST') sent.push(route.request().postDataJSON());
      await route.fallback();
    });
    await host.open();
    await openForm(host);
    const { panel } = host;
    const fields = panel.locator('tasuke-new-ticket [part~="custom-fields"]');
    await expect(fields.locator('[part~="custom-field"]')).toHaveCount(2);
    const project = panel.getByLabel(`Obra ${copy('customFields.required')}`);
    await expect(project).toHaveAccessibleDescription(/El nombre de la obra afectada\./);

    await panel.getByLabel(copy('newTicket.message')).fill('No sincroniza la obra.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await expect(project).toBeFocused();
    await expect(project).toHaveAttribute('aria-invalid', 'true');
    await expect(project).toHaveAccessibleDescription(new RegExp(copy('customFields.errors.REQUIRED')));
    expect(sent).toEqual([]);

    await project.fill('Obra Las Condes');
    await panel.getByLabel(`Plataforma ${copy('newTicket.optional')}`).selectOption({ label: 'App móvil' });
    const version = panel.getByLabel(`Versión de la app ${copy('customFields.required')}`);
    await expect(version).toBeVisible();
    await expect(fields.locator('[part~="custom-field-appVersion"]')).toBeVisible();
    await version.fill('2.3.1');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();

    await expect(panel.locator('[part~="sent"]')).toBeVisible();
    expect(sent).toEqual([expect.objectContaining({ customFields: { projectId: 'Obra Las Condes', platform: 'app', appVersion: '2.3.1' } })]);
  });
});

// ADR-0118 §7-§8: the host page preselects fields and gives the product's context, on the launcher. The fake serves this customer's form, with the projects of
// a HOST field signed in the demo token (DEMO_PROJECTS); the request goes to the fake, which checks the context's shape as the contracts do.
test.describe('values and context the host page gives', () => {
  const field = { help: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, condition: null };
  const form = {
    fields: [
      { ...field, id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f11', key: 'projectId', label: 'Obra', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST' },
      { ...field, id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f12', key: 'module', label: 'Módulo', type: 'TEXT', fill: 'SUGGESTED', source: 'STATIC' },
      { ...field, id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f13', key: 'platform', label: 'Plataforma', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] },
    ],
    topics: [],
  };

  test('preselects the fields the page names, which the customer may change, and sends the page context with the request @critical', async ({ host }) => {
    await host.control('/form', { customer: host.customer, form });
    const sent: unknown[] = [];
    await host.page.route('**/v1/tickets', async (route) => {
      if (route.request().method() === 'POST') sent.push(route.request().postDataJSON());
      await route.fallback();
    });
    await host.open();
    await host.launcher.evaluate((launcher) => {
      launcher.setAttribute('field-values', JSON.stringify({ projectId: 'prj_123', module: 'Planos', platform: 'desktop', nickname: 'Ana' }));
      (launcher as HTMLElement & { setContext(values: Record<string, unknown>): void }).setContext({ appVersion: '4.2.1', environment: 'production' });
    });
    await openForm(host);
    const { panel } = host;
    const project = panel.getByLabel(`Obra ${copy('newTicket.optional')}`);
    await expect(project).toHaveValue('prj_123');
    await expect(project.locator('option')).toHaveText([copy('customFields.chooseOption'), 'Obra Las Condes', 'Edificio Ñuñoa']);
    await expect(panel.getByLabel(`Módulo ${copy('newTicket.optional')}`)).toHaveValue('Planos');
    await expect(panel.getByLabel(`Plataforma ${copy('newTicket.optional')}`)).toHaveValue(''); // not an option: ignored
    await expect(panel.locator('tasuke-new-ticket')).not.toContainText('production'); // the context is never shown

    await host.launcher.evaluate((launcher) => (launcher as HTMLElement & { setFieldValues(values: Record<string, unknown>): void }).setFieldValues({ projectId: 'prj_456', module: 'Planos' }));
    await expect(project).toHaveValue('prj_456');
    await panel.getByLabel(`Módulo ${copy('newTicket.optional')}`).fill('Libro de obra');
    await panel.getByLabel(copy('newTicket.message')).fill('No sincroniza la obra.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();

    await expect(panel.locator('[part~="sent"]')).toBeVisible();
    expect(sent).toEqual([expect.objectContaining({ customFields: { projectId: 'prj_456', module: 'Libro de obra' }, context: { appVersion: '4.2.1', environment: 'production' } })]);
  });

  test('offers a MULTI_SELECT as a group of checkboxes, preselects the list the page names and sends the options checked (ADR-0118 Q8) @critical', async ({ host }) => {
    const multi = {
      fields: [
        { ...field, id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f14', key: 'projectId', label: 'Obras', type: 'MULTI_SELECT', fill: 'SUGGESTED', source: 'HOST' },
        { ...field, id: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f15', key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', fill: 'MANUAL', source: 'STATIC', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }] },
      ],
      topics: [],
    };
    await host.control('/form', { customer: host.customer, form: multi });
    const sent: unknown[] = [];
    await host.page.route('**/v1/tickets', async (route) => {
      if (route.request().method() === 'POST') sent.push(route.request().postDataJSON());
      await route.fallback();
    });
    await host.open();
    await host.launcher.evaluate((launcher) => launcher.setAttribute('field-values', JSON.stringify({ projectId: ['prj_123'] })));
    await openForm(host);
    const { panel } = host;
    const projects = panel.getByRole('group', { name: `Obras ${copy('newTicket.optional')}` });
    await expect(projects.getByRole('checkbox')).toHaveCount(2);
    await expect(projects.getByRole('checkbox', { name: 'Obra Las Condes' })).toBeChecked();
    await projects.getByRole('checkbox', { name: 'Edificio Ñuñoa' }).check();
    await panel.getByRole('group', { name: `Módulos ${copy('newTicket.optional')}` }).getByRole('checkbox', { name: 'Costos' }).check();
    await panel.getByLabel(copy('newTicket.message')).fill('No sincronizan las obras.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();

    await expect(panel.locator('[part~="sent"]')).toBeVisible();
    expect(sent).toEqual([expect.objectContaining({ customFields: { projectId: ['prj_123', 'prj_456'], modules: ['costos'] } })]);
  });
});
