import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { platformAdminClient } from './support/admin-api';
import { message } from './support/messages';
import { agent } from './support/ports';
import { neverClosing, seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';

const row = (page: Page, number: string): Locator => page.getByRole('row').filter({ hasText: number });
const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const statusSelect = (page: Page): Locator => detail(page).getByLabel(message('tickets.actions.status'), { exact: true });
const assigneeSelect = (page: Page): Locator => detail(page).getByLabel(message('tickets.actions.assignee'), { exact: true });
/** How the signed-in agent is named among the assignees. */
const asMe = (name: string): string => message('tickets.actions.assigneeMe', { name });
/** The rare actions of the ticket («Descartar…», «Restaurar ticket») sit behind «Más acciones» in the top bar of the detail (T7). */
const moreActions = (page: Page): Locator => detail(page).getByRole('button', { name: message('tickets.actions.more') });

async function open(page: Page, number: string): Promise<void> {
  await row(page, number).getByRole('link', { name: number }).click();
  await expect(detail(page).locator('[data-part="number"]')).toHaveText(number);
}

/** `allDay`: the product's calendar never closes (`neverClosing`), for a test that measures the layout, which the badge of the SLA changes off working hours. */
async function withTicket(
  overrides: { body?: string; subject?: string; priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'; topic?: 'access' | 'billing' | 'login' } = {},
  { allDay = false }: { allDay?: boolean } = {},
): Promise<{ world: Workspace; id: string; number: string }> {
  const world = await seedWorkspace();
  if (allDay) await neverClosing(world);
  const { topic, ...rest } = overrides;
  const opened = await world.openTicket({ body: overrides.body ?? 'No puedo iniciar sesión desde ayer', ...rest, ...(topic === undefined ? {} : { topicId: world.topics[topic] }) });
  return { world, ...opened };
}

test.describe('the ticket', () => {
  test('keeps an internal note apart from what the customer reads, and adds one in place @critical', async ({ page }) => {
    const { world, number } = await withTicket({ subject: 'No puedo entrar' });
    await signIn(page, world.agent);
    await open(page, number);

    await test.step('the customer message says who wrote it and from which side (ADR-0158 §3)', async () => {
      const customer = detail(page).getByRole('article', { name: /Mensaje del cliente de Jane Customer/ });
      await expect(customer.locator('[data-part="author"]')).toHaveText('Jane Customer');
      await expect(customer.locator('[data-part="side"]')).toHaveText(message('tickets.message.side.CUSTOMER'));
      await expect(customer.locator('[data-part="notice"]')).toHaveCount(0);
    });

    await test.step('a note is added without leaving the screen', async () => {
      await detail(page).locator('[data-part="open-note"]').click();
      await detail(page).getByRole('textbox', { name: message('tickets.note.label') }).fill('Pedir los logs al cliente antes de escalar');
      await detail(page).getByRole('button', { name: message('tickets.composer.submit') }).click();
      const note = detail(page).getByRole('article', { name: /Nota interna de Grace Hopper/ });
      await expect(note).toContainText('Pedir los logs al cliente antes de escalar');
      await expect(note.locator('[data-part="label"]')).toHaveText(message('tickets.note.heading'));
      await expect(page.getByRole('status').filter({ hasText: message('tickets.toast.noteAdded') })).toBeVisible();
    });

    await test.step('the composer closes and a note is not a public message', async () => {
      await expect(detail(page).getByRole('textbox', { name: message('tickets.note.label') })).toBeHidden();
      await expect(detail(page).locator('.message--customer')).toHaveCount(1);
      await expect(detail(page).locator('.note')).toHaveCount(1);
    });

    await test.step('the note survives a reload, where the API keeps it', async () => {
      await page.reload();
      await expect(detail(page).getByRole('article', { name: /Nota interna de Grace Hopper/ })).toContainText('Pedir los logs');
    });
  });

  // F62: the panel keeps what the agent opened (tickets, directory, who they are); the next agent in the same window must never find it.
  test('shows a second agent none of the data of the first one after a logout @critical', async ({ page }) => {
    const { world, id, number } = await withTicket({ subject: 'Asunto que solo ve el primer agente' });
    const admin = await platformAdminClient();
    const subject = `e2e-second-${Date.now().toString(36)}`;
    const second = { subject, email: `${subject}@example.test` };
    const { id: secondId } = await admin.agentsRegister({ displayName: 'Barbara Liskov', email: second.email });
    await admin.agentsLinkIdentity(secondId, { provider: agent.provider, subject });
    const { id: otherProduct } = await admin.productsCreate({ name: 'Otro producto', prefix: Array.from({ length: 5 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join(''), timeZone: 'America/Santiago', ownerMembership: false });
    await admin.agentsGrantRole(secondId, otherProduct, { role: 'AGENT' });

    await signIn(page, world.agent);
    await open(page, number);
    await expect(detail(page)).toContainText('Asunto que solo ve el primer agente');
    await page.getByRole('button', { name: message('auth.logout.action') }).click();
    await expect(page).toHaveURL(/\/login$/);

    await signIn(page, second);
    await expect(page.getByTestId('agent-name')).toHaveText('Barbara Liskov');
    // Opening the first agent's ticket without a reload (a reload empties the memory by itself, which made the old check prove nothing): a history entry and the popstate of the browser, the
    // way the back button does it, which the router follows. The second agent must be TOLD the ticket does not exist before the absence of its content means anything.
    // What the client forgets between two agents is pinned by the unit tests of `trackAgent` and `forgetAgentData`: the sign-in is a cross-site navigation that reloads the page, so a
    // browser test cannot observe the in-memory caches of the first agent.
    await page.evaluate((path) => {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
    }, `/inbox/${id}`);
    await expect(detail(page).getByText(message('errors.TICKET_NOT_FOUND'))).toBeVisible();
    for (const secret of ['Asunto que solo ve el primer agente', number, world.agent.displayName]) await expect(page.getByText(secret)).toHaveCount(0);
  });

  test('repaints the band when the priority changes, in the header and in the list @critical', async ({ page }) => {
    const { world, number } = await withTicket();
    await signIn(page, world.agent);
    await open(page, number);
    const headerCode = detail(page).locator('[data-part="code"]');
    await expect(headerCode).toHaveText(message('tickets.tape.code.NORMAL'));

    await detail(page).getByLabel(message('tickets.actions.priority'), { exact: true }).selectOption('URGENT');
    await expect(headerCode).toHaveText(message('tickets.tape.code.URGENT'));
    await expect(row(page, number).locator('[data-part="code"]')).toHaveText(message('tickets.tape.code.URGENT'));
    await expect(page.getByRole('status').filter({ hasText: message('tickets.toast.priorityChanged') })).toBeVisible();

    await page.reload();
    await expect(detail(page).locator('[data-part="code"]')).toHaveText(message('tickets.tape.code.URGENT'));
  });

  test('goes to the next and the previous ticket with j and k, and closes with Escape', async ({ page }) => {
    const world = await seedWorkspace();
    const first = await world.openTicket({ body: 'Primer ticket del día' });
    const second = await world.openTicket({ body: 'Segundo ticket del día' });
    await signIn(page, world.agent);
    await expect(row(page, second.number)).toBeVisible();
    // The inbox opens by triage: with the same priority, the ticket that has waited longest (the first) leads the list.
    await open(page, first.number);

    await page.keyboard.press('j');
    await expect(page).toHaveURL(new RegExp(`/inbox/${second.id}`));
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(second.number);

    await page.keyboard.press('k');
    await expect(page).toHaveURL(new RegExp(`/inbox/${first.id}`));
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(first.number);

    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(detail(page)).toHaveCount(0);
  });

  test('closes the ticket beside the list with its close button, as Escape does @critical', async ({ page }) => {
    const { world, number } = await withTicket();
    await signIn(page, world.agent);
    await open(page, number);
    await expect(detail(page).getByRole('button', { name: message('tickets.detail.back') })).toHaveCount(0);
    await detail(page).getByRole('button', { name: message('tickets.detail.close'), exact: true }).click();
    await expect(page).toHaveURL(/\/inbox$/);
    await expect(detail(page)).toHaveCount(0);
    await expect(row(page, number)).toBeVisible();
  });

  test('does not take j or k typed into a note for a move through the queue', async ({ page }) => {
    const { world, number } = await withTicket();
    await signIn(page, world.agent);
    await open(page, number);
    await detail(page).locator('[data-part="open-note"]').click();
    const field = detail(page).getByRole('textbox', { name: message('tickets.note.label') });
    await field.click();
    await page.keyboard.type('jjkk');
    await expect(field).toHaveText('jjkk'); // a rich text field (ADR-0087 §4), not an input
    await expect(page).toHaveURL(/\/inbox\/[0-9a-f-]+$/);
  });

  test('rewrites the subject, and clears it so that the start of the message shows again', async ({ page }) => {
    const { world, number } = await withTicket({ subject: 'Asunto original', body: 'Texto del primer mensaje del cliente' });
    await signIn(page, world.agent);
    await open(page, number);
    await expect(detail(page).getByRole('heading', { level: 2 })).toContainText('Asunto original');

    await detail(page).getByRole('button', { name: message('tickets.detail.editSubject') }).click();
    await detail(page).getByRole('textbox', { name: message('tickets.detail.subject') }).fill('Asunto corregido');
    await page.keyboard.press('Enter');
    await expect(detail(page).getByRole('heading', { level: 2 })).toContainText('Asunto corregido');
    await expect(row(page, number).locator('[data-part="subject"]')).toHaveText('Asunto corregido');

    await detail(page).getByRole('button', { name: message('tickets.detail.editSubject') }).click();
    await detail(page).getByRole('textbox', { name: message('tickets.detail.subject') }).fill('');
    await page.keyboard.press('Enter');
    await expect(detail(page).getByRole('heading', { level: 2 })).toContainText('Texto del primer mensaje del cliente');
  });

  // ADR-0063 §3: «Asignado a» is one select with «Sin asignar» and every active agent of the product, the agent marked as themselves.
  test('gives a ticket to the agent from «Asignado a», takes it away with «Sin asignar», and the list follows @critical', async ({ page }) => {
    const { world, number } = await withTicket();
    await signIn(page, world.agent);
    await open(page, number);
    await expect(assigneeSelect(page).locator('option:checked')).toHaveText(message('inbox.row.unassigned'));
    await assigneeSelect(page).selectOption({ label: asMe('Grace Hopper') });
    await expect(page.getByRole('status').filter({ hasText: message('tickets.toast.assigned') })).toBeVisible();
    await expect(row(page, number).locator('[data-part="assignee"]')).toHaveText('Grace Hopper');
    await expect(assigneeSelect(page).locator('option:checked')).toHaveText(asMe('Grace Hopper'));
    await expect(detail(page).locator('[data-part="assignee"]'), 'the select says who has it: no second line repeats it').toHaveCount(0);

    await assigneeSelect(page).selectOption({ label: message('inbox.row.unassigned') });
    await expect(page.getByRole('status').filter({ hasText: message('tickets.toast.unassigned') })).toBeVisible();
    await expect(assigneeSelect(page).locator('option:checked')).toHaveText(message('inbox.row.unassigned'));
    await expect(row(page, number).locator('[data-part="take"]'), 'nobody has it: the row offers to take it').toBeVisible();
  });

  test('moves a ticket along the workflow it was created with, and shows a refused move blocked with its reason @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const catalog = await world.asAgent.statusesRead(world.productId);
    const v1 = await world.asAgent.workflowsRead(world.productId, '1');
    const fromNew = v1.transitions.filter((edge) => edge.fromStatusId === catalog.defaultNewStatusId);
    expect(fromNew.length).toBeGreaterThan(0);
    const restricted = fromNew[0]!;
    const restrictedName = catalog.statuses.find((status) => status.id === restricted.toStatusId)!.name;
    await world.asAgent.workflowsPublish(world.productId, {
      basedOnVersion: 1,
      transitions: v1.transitions.map((edge) => ({
        fromStatusId: edge.fromStatusId,
        toStatusId: edge.toStatusId,
        validators: edge.validators,
        conditions: edge === restricted ? { ...edge.conditions, assigneeOnly: true } : edge.conditions,
      })),
    });
    const { number } = await world.openTicket({ body: 'Ticket creado con la versión 2 del flujo' });
    await signIn(page, world.agent);
    await open(page, number);
    const status = statusSelect(page);
    const move = status.locator('option', { hasText: restrictedName });

    await test.step('the status is one select, the current status first, the moves of the workflow after it', async () => {
      await expect(detail(page).locator('[data-part="move"]')).toHaveCount(0);
      await expect(status.locator('option')).toHaveCount(fromNew.length + 1);
      await expect(status.locator('option').first()).toHaveText(catalog.statuses.find((entry) => entry.id === catalog.defaultNewStatusId)!.name);
    });

    await test.step('the workflow refuses a move reserved to the assignee, and the select says so in words', async () => {
      await status.selectOption({ label: restrictedName });
      await expect(move).toBeDisabled();
      await expect(move).toHaveText(message('tickets.actions.moveRefused', { status: restrictedName }));
      await expect(detail(page).locator('[data-part="refused-moves"]')).toContainText(message('errors.TRANSITION_NOT_ALLOWED'));
      await expect(status).toHaveAccessibleDescription(`${restrictedName} ${message('errors.TRANSITION_NOT_ALLOWED')}`);
      await expect(status.locator('option:checked')).toHaveText(catalog.statuses.find((entry) => entry.id === catalog.defaultNewStatusId)!.name);
    });

    await test.step('once the agent has the ticket, the same move goes through', async () => {
      await assigneeSelect(page).selectOption({ label: asMe('Grace Hopper') });
      await expect(assigneeSelect(page).locator('option:checked')).toHaveText(asMe('Grace Hopper'));
      await expect(move).toBeEnabled();
      await expect(detail(page).locator('[data-part="refused-moves"]')).toHaveCount(0);
      await status.selectOption({ label: restrictedName });
      await expect(detail(page).locator('[data-part="status"]')).toContainText(restrictedName);
      await expect(row(page, number).locator('[data-part="status"]')).toHaveText(restrictedName);
      await expect(status.locator('option:checked')).toHaveText(restrictedName);
    });
  });

  test('discards a new ticket with a reason, keeps it with its stamp, and restores it', async ({ page }) => {
    const { world, number } = await withTicket();
    await signIn(page, world.agent);
    await open(page, number);

    await moreActions(page).click();
    await detail(page).getByRole('button', { name: message('tickets.actions.discard') }).click();
    const dialog = page.getByRole('dialog', { name: message('tickets.actions.discardTitle') });
    await expect(dialog.getByRole('button', { name: message('tickets.actions.discardConfirm') })).toBeDisabled();
    await dialog.getByLabel(message('tickets.actions.discardReason')).selectOption('SPAM');
    await dialog.getByRole('button', { name: message('tickets.actions.discardConfirm') }).click();

    await expect(detail(page).locator('[data-part="stamp"]')).toHaveText(message('tickets.discard.stamp'));
    await expect(row(page, number)).toHaveCount(0);
    await expect(detail(page).getByLabel(message('tickets.actions.priority'), { exact: true })).toHaveCount(0);

    await moreActions(page).click();
    await detail(page).getByRole('button', { name: message('tickets.actions.restore') }).click();
    await expect(detail(page).locator('[data-part="stamp"]')).toHaveCount(0);
    await expect(row(page, number)).toBeVisible();
  });

  test('splits a customer message into a new ticket after asking', async ({ page }) => {
    const { world, number } = await withTicket({ body: 'Mi factura llegó dos veces' });
    await signIn(page, world.agent);
    await open(page, number);
    await detail(page).getByRole('button', { name: message('tickets.message.split') }).click();
    const dialog = page.getByRole('dialog', { name: message('tickets.message.splitTitle') });
    await dialog.getByRole('button', { name: message('tickets.message.splitConfirm') }).click();
    await expect(page.getByRole('status').filter({ hasText: /Se creó el ticket/ })).toBeVisible();
    await expect(page.locator('tbody [data-ticket-id]')).toHaveCount(2);
  });

  test('shows the error of the API in words when a ticket cannot be read', async ({ page }) => {
    const { world } = await withTicket();
    await signIn(page, world.agent);
    await page.goto('/inbox/00000000-0000-7000-8000-000000000001');
    await expect(page.getByRole('alert').filter({ hasText: message('errors.TICKET_NOT_FOUND') })).toBeVisible();
  });
});

// ADR-0042: the owner team chooses the topic of a ticket with cascading selectors, and the ticket shows its whole path.
test.describe('the topic of the ticket', () => {
  /** The topic the API holds for the ticket, as the agent reads it. */
  const storedTopic = async (world: Workspace, id: string): Promise<string | null | undefined> => {
    const view = await world.asAgent.ticketsGet(id);
    return view.viewer === 'AGENT' ? view.topicId : undefined;
  };

  test('is changed with cascading selectors to a subtopic, and the header shows the whole path @critical', async ({ page }) => {
    const { world, id, number } = await withTicket({ topic: 'access' });
    await signIn(page, world.agent);
    await open(page, number);
    const separator = message('common.pathSeparator');
    const topic = detail(page).locator('[data-part="topic"]');
    await expect(topic).toHaveText('Acceso');

    await detail(page).getByRole('button', { name: `${message('tickets.detail.topic')} Acceso` }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel(message('tickets.topic.level1'), { exact: true })).toHaveValue(world.topics.access);
    await dialog.getByLabel(message('tickets.topic.level2'), { exact: true }).selectOption({ label: 'Problema de Login' });
    await expect(dialog.locator('[data-part="preview"]')).toHaveText(message('tickets.topic.preview', { path: ['Acceso', 'Problema de Login'].join(separator) }));
    await dialog.getByRole('button', { name: message('tickets.topic.submit') }).click();
    await expect(page.getByRole('status').filter({ hasText: message('tickets.toast.topicChanged') })).toBeVisible();
    await expect(topic).toHaveText(['Acceso', 'Problema de Login'].join(separator));
    expect(await storedTopic(world, id)).toBe(world.topics.login);
  });

  test('does not take the topic out, and the dialog fits a 320 px screen', async ({ page }) => {
    const { world, id, number } = await withTicket({ topic: 'login' });
    await signIn(page, world.agent);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`/inbox/${id}`);
    await expect(detail(page).locator('[data-part="number"]')).toHaveText(number);
    await detail(page).locator('[data-part="change-topic"]').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel(message('tickets.topic.level2'), { exact: true })).toHaveValue(world.topics.login);
    expect((await dialog.boundingBox())?.width ?? 0).toBeLessThanOrEqual(320);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await dialog.getByLabel(message('tickets.topic.level1'), { exact: true }).selectOption('');
    await expect(dialog.getByRole('button', { name: message('tickets.topic.submit') })).toBeDisabled();
    await dialog.getByRole('button', { name: message('common.cancel') }).click();
    expect(await storedTopic(world, id)).toBe(world.topics.login);
  });
});

test.describe('the facts of the header', () => {
  // The link that changes the company sits inline with the contact, on the same row when it fits and flush under it, on the left edge of the facts, when it does not; the target is at least 24 px: measured in the page, with the computed style.
  test('keeps the "change company" link with the contact, on desktop and on a phone', async ({ page }) => {
    const { world, number } = await withTicket({ subject: 'Sin acceso' });
    await signIn(page, world.agent);
    for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.goto('/inbox');
      await open(page, number);
      const link = detail(page).locator('[data-part="link-company"]');
      const contact = detail(page).locator('[data-part="contact"]');
      await expect(link).toBeVisible();
      const [linkBox, contactBox] = [await link.boundingBox(), await contact.boundingBox()];
      expect(linkBox, 'the link has a box').not.toBeNull();
      expect(contactBox, 'the contact has a box').not.toBeNull();
      const middle = (box: { y: number; height: number } | null): number => (box?.y ?? 0) + (box?.height ?? 0) / 2; // the link is a 44 px target centered on the line
      const sameRow = Math.abs(middle(linkBox) - middle(contactBox)) < 8 && (linkBox?.x ?? 0) > (contactBox?.x ?? 0);
      const flushBelow = Math.abs((linkBox?.x ?? -99) - (contactBox?.x ?? 99)) < 1.5 && (linkBox?.y ?? 0) > (contactBox?.y ?? 0);
      expect(sameRow || flushBelow, `the link is inline with the contact or flush under it at ${viewport.width}px`).toBe(true);
      expect(linkBox?.height ?? 0, 'the target is at least 24 px tall').toBeGreaterThanOrEqual(24);
      expect(linkBox?.width ?? 0, 'the target is at least 24 px wide').toBeGreaterThanOrEqual(24);
      expect(await link.evaluate((element) => getComputedStyle(element).paddingInlineStart)).toBe('0px');
    }
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('goes from the inbox to a ticket that takes the whole screen and back, and walks the queue with a swipe @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const first = await world.openTicket({ body: 'Primer ticket del día' });
    const second = await world.openTicket({ body: 'Segundo ticket del día' });
    await signIn(page, world.agent);

    await test.step('the list is the whole screen, with the menu behind a button', async () => {
      await expect(row(page, second.number)).toBeVisible();
      await expect(page.getByRole('navigation', { name: message('shell.nav.label') })).toBeHidden();
      await page.getByRole('button', { name: message('shell.menu') }).click();
      await expect(page.getByRole('navigation', { name: message('shell.nav.label') })).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('navigation', { name: message('shell.nav.label') })).toBeHidden();
    });

    await test.step('a ticket replaces the list, with a way back', async () => {
      await open(page, first.number); // by triage the ticket that has waited longest leads the list
      await expect(row(page, first.number)).toBeHidden();
      await expect(detail(page).getByRole('button', { name: message('tickets.detail.back') })).toBeVisible();
      await expect(detail(page).getByRole('button', { name: message('tickets.detail.close'), exact: true })).toHaveCount(0); // back is the one way out here
    });

    await test.step('a swipe to the left opens the next ticket, one to the right the previous one', async () => {
      await detail(page).evaluate((element, [fromX, toX]) => {
        const touch = (x: number) => new Touch({ identifier: 1, target: element, clientX: x, clientY: 400 });
        element.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(fromX!)], changedTouches: [touch(fromX!)], bubbles: true }));
        element.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(toX!)], bubbles: true }));
      }, [300, 120]);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(second.number);
      await detail(page).evaluate((element, [fromX, toX]) => {
        const touch = (x: number) => new Touch({ identifier: 1, target: element, clientX: x, clientY: 400 });
        element.dispatchEvent(new TouchEvent('touchstart', { touches: [touch(fromX!)], changedTouches: [touch(fromX!)], bubbles: true }));
        element.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [touch(toX!)], bubbles: true }));
      }, [100, 300]);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(first.number);
    });

    await test.step('back returns to the list', async () => {
      await detail(page).getByRole('button', { name: message('tickets.detail.back') }).click();
      await expect(row(page, second.number)).toBeVisible();
      await expect(detail(page)).toHaveCount(0);
    });
  });

  // T7: each fact once in the header, changed in place; the actions in the top bar beside the way back and the arrows; nothing between the header and the conversation.
  test('keeps the facts in pairs with each label above its value, and the actions on the top bar of a phone @critical', async ({ page }) => {
    const viewport = { width: 390, height: 844 };
    await page.setViewportSize(viewport);
    // A first message made here, short and fixed, so that what is measured is the layout and not the length of a seed or the fonts of a machine.
    const { world, number } = await withTicket({ subject: 'Sin acceso', body: 'Hola, necesito ayuda.' });
    await signIn(page, world.agent);
    await open(page, number);
    // Every element is checked to be on screen before it is measured: a hidden one has no box, and an absent box is a failure, never a zero.
    const box = async (locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> => {
      await expect(locator).toBeVisible();
      const measured = await locator.boundingBox();
      if (measured === null) throw new Error('the element is visible but has no box');
      return measured;
    };
    const middle = (measured: { y: number; height: number }): number => measured.y + measured.height / 2;

    await test.step('the way back, «Derivar», «Más acciones» and the arrows share one row, inside the screen', async () => {
      const bar = await Promise.all(['back', 'escalate', 'more-actions', 'previous', 'next'].map((part) => box(detail(page).locator(`[data-part="${part}"]`))));
      for (const item of bar) expect(Math.abs(middle(item) - middle(bar[0]!)), 'one row').toBeLessThan(4);
      for (const [index, item] of bar.entries()) if (index > 0) expect(item.x, 'in this order').toBeGreaterThanOrEqual(bar[index - 1]!.x + bar[index - 1]!.width);
      expect(bar.at(-1)!.x + bar.at(-1)!.width, 'nothing leaves the screen').toBeLessThanOrEqual(viewport.width);
      await expect(detail(page).locator('[data-part="back"]')).toHaveAccessibleName(message('tickets.detail.back'));
    });

    await test.step('the topic has a row, the four facts under it lie in pairs each label above its value, and the tags have the last row', async () => {
      const labels = detail(page).locator('[data-part="fields"]').locator('.fields__label, .field__label');
      await expect(labels).toHaveText([message('tickets.detail.topic'), message('tickets.actions.priority'), message('tickets.detail.team'), message('tickets.actions.assignee'), message('tickets.actions.status'), message('tags.ticket.label')]);
      const values = [detail(page).locator('[data-part="change-topic"]'), detail(page).getByLabel(message('tickets.actions.priority'), { exact: true }), detail(page).locator('[data-part="team"]'), assigneeSelect(page), statusSelect(page), detail(page).locator('[data-part="ticket-tags"]')];
      const valueBoxes = await Promise.all(values.map((value) => box(value)));
      for (const [index, value] of valueBoxes.entries()) {
        const label = await box(labels.nth(index));
        if (index < valueBoxes.length - 1) expect(label.y + label.height, `fact ${index}: the label is above its value`).toBeLessThanOrEqual(value.y + 1);
        else expect(value.x, 'a ticket without tags says so beside the label').toBeGreaterThanOrEqual(label.x + label.width);
        if (index === 2 || index === 4) expect(Math.abs(value.y - valueBoxes[index - 1]!.y), `facts ${index - 1} and ${index} share a row`).toBeLessThan(2);
        else if (index > 0) expect(value.y, `fact ${index} starts a row`).toBeGreaterThanOrEqual(valueBoxes[index - 1]!.y + valueBoxes[index - 1]!.height);
      }
    });

    await test.step('the conversation follows the header, and the first message opens in view, under the bar', async () => {
      await expect(detail(page).getByRole('group', { name: message('tickets.actions.label') })).toBeVisible();
      const bar = await box(detail(page).locator('[data-part="bar"]'));
      const header = await box(detail(page).locator('header.head'));
      const first = detail(page).getByRole('article', { name: message('tickets.message.customerOf', { author: 'Jane Customer' }) });
      const firstMessage = await box(first);
      const tabs = await box(detail(page).locator('.activity-switch'));
      expect(tabs.y - (header.y + header.height), 'nothing sits between the header and the tabs on a ticket without escalations').toBeLessThan(16);
      expect(firstMessage.y - (tabs.y + tabs.height), 'nothing sits between the tabs and the card of the message').toBeLessThan(32);
      // The invariant is where the first message starts, not how tall it is: it begins at or below the bar and its head (who wrote it and from which side, ADR-0158 §3)
      // is wholly on screen. The body is left out on purpose, because its height follows the text and the fonts, not the layout.
      expect(firstMessage.y, 'the first message starts below the bar, not under it').toBeGreaterThanOrEqual(bar.y + bar.height);
      for (const part of ['author', 'side']) {
        const head = await box(first.locator(`[data-part="${part}"]`));
        expect(head.y, `the ${part} of the first message is below the bar`).toBeGreaterThanOrEqual(bar.y + bar.height);
        expect(head.y + head.height, `the ${part} of the first message ends inside the viewport`).toBeLessThanOrEqual(viewport.height);
      }
    });
  });

  // The ticket pane: the facts in pairs, the reply as the main action in sight while the conversation scrolls, and a control reached with the keyboard never under the foot.
  test('keeps the facts in pairs and the reply actions docked at the foot of the pane', async ({ page }) => {
    const viewport = { width: 1440, height: 900 };
    await page.setViewportSize(viewport);
    const { world, number } = await withTicket({ subject: 'Sin acceso', body: `Hola, necesito ayuda.\n\n${'Una línea más del mensaje del cliente.\n\n'.repeat(40)}` }, { allDay: true });
    // In the product's own zone, so the header gives no second hour for the SLA (ADR-0102 §5.4): with the date, when the day differs too, that text takes a line of its own,
    // and the first message was measured 4 px too low only for the tickets opened between 13:00 and 16:00 in Santiago.
    await world.asAgent.profileUpdatePreferences({ timeZone: 'America/Santiago' });
    await signIn(page, world.agent);
    await open(page, number);
    const pane = page.locator('.workspace__detail');
    const foot = detail(page).locator('[data-part="compose-foot"]');
    const reply = foot.locator('[data-part="open-reply"]');
    const box = async (locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> => {
      await expect(locator).toBeVisible();
      const measured = await locator.boundingBox();
      if (measured === null) throw new Error('the element is visible but has no box');
      return measured;
    };
    const paneBottom = async (): Promise<number> => {
      const measured = await box(pane);
      return measured.y + measured.height;
    };

    await test.step('the topic has a row and the four facts under it lie in pairs, each label above its value', async () => {
      const values = [detail(page).locator('[data-part="change-topic"]'), detail(page).getByLabel(message('tickets.actions.priority'), { exact: true }), detail(page).locator('[data-part="team"]'), assigneeSelect(page), statusSelect(page), detail(page).locator('[data-part="ticket-tags"]')];
      const boxes = await Promise.all(values.map((value) => box(value)));
      for (const [left, right] of [[1, 2], [3, 4]] as const) {
        expect(Math.abs(boxes[left]!.y - boxes[right]!.y), `facts ${left} and ${right} share a row`).toBeLessThan(2);
        expect(boxes[right]!.x, `fact ${right} is to the right of fact ${left}`).toBeGreaterThanOrEqual(boxes[left]!.x + boxes[left]!.width);
      }
    });

    await test.step('the first message starts higher than the 697 px it started at', async () => {
      const first = await box(detail(page).getByRole('article', { name: message('tickets.message.customerOf', { author: 'Jane Customer' }) }));
      expect(first.y).toBeLessThan(697);
    });

    await test.step('the foot stays at the bottom of the pane at either end of the scroll, the reply first', async () => {
      const buttons = foot.locator('button');
      await expect(buttons).toHaveText([message('tickets.composer.openReply'), message('tickets.composer.openNote')]);
      for (const top of [0, 100_000]) {
        await pane.evaluate((element, to) => element.scrollTo({ top: to }), top);
        const measured = await box(foot);
        expect(Math.abs(measured.y + measured.height - (await paneBottom())), `at scroll ${top}`).toBeLessThan(3);
      }
    });

    await test.step('a control reached with the keyboard is not covered by the foot', async () => {
      await pane.evaluate((element) => element.scrollTo({ top: 0 }));
      const reached = await pane.evaluate((element) => {
        const foot = element.querySelector<HTMLElement>('[data-part="compose-foot"]');
        if (foot === null) throw new Error('the foot is not there');
        const under = [...element.querySelectorAll<HTMLElement>('.detail__body a, .detail__body button')].find((candidate) => candidate.getBoundingClientRect().top > foot.getBoundingClientRect().top);
        if (under === undefined) return undefined;
        // Far below the pane, focus() would centre the control by itself; lying on screen behind the foot, only the scroll margin moves it out.
        const footBox = foot.getBoundingClientRect();
        element.scrollTop += under.getBoundingClientRect().top - (footBox.top + (footBox.height - under.getBoundingClientRect().height) / 2);
        const behind = under.getBoundingClientRect().top >= foot.getBoundingClientRect().top && under.getBoundingClientRect().bottom <= foot.getBoundingClientRect().bottom;
        under.focus();
        return { behind, focused: document.activeElement === under, bottom: under.getBoundingClientRect().bottom, footTop: foot.getBoundingClientRect().top };
      });
      if (reached === undefined) throw new Error('no control lies below the foot, so this step would prove nothing');
      expect(reached.behind, 'before the focus the control lies behind the foot').toBe(true);
      expect(reached.focused, 'the control takes the focus').toBe(true);
      expect(reached.bottom, 'the control stops above the foot').toBeLessThanOrEqual(reached.footTop);
    });

    await test.step('opening a composer takes the foot away, and «Cancelar» brings it back with the focus on the button', async () => {
      await reply.click();
      await expect(foot).toHaveCount(0);
      await expect(detail(page).locator('[data-part="reply-composer"]')).toContainText(message('tickets.replyComposer.heading'));
      await detail(page).locator('[data-part="close-composer"]').click();
      await expect(reply).toBeFocused();
    });

    await test.step('in the wide ticket view the foot is at the bottom of the left column', async () => {
      await detail(page).locator('[data-part="expand"]').click();
      await expect(detail(page).locator('[data-part="expand"]')).toHaveText(message('tickets.detail.reduce'));
      await expect(page.locator('.workspace--full .queue')).toBeHidden();
      await expect(async () => {
        const side = await box(detail(page).locator('.detail__side'));
        const measured = await box(foot);
        expect(measured.x + measured.width, 'left of the side column').toBeLessThanOrEqual(side.x);
        expect(Math.abs(measured.y + measured.height - viewport.height), 'at the bottom of the screen').toBeLessThan(3);
      }).toPass({ timeout: 5_000 });
    });
  });

  // The approved scroll of the ticket (2026-12-21): the seal and the number become small in the bar, never over a text of the ticket nor over an action.
  test('keeps the number and the seal in the bar while the ticket scrolls, and gives them back to the header at the top', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { world, number } = await withTicket({ subject: 'Sin acceso', body: `Hola, necesito ayuda.\n\n${'Una línea más del mensaje del cliente.\n\n'.repeat(40)}` });
    await signIn(page, world.agent);
    await open(page, number);
    const pane = page.locator('.workspace__detail');
    const box = async (locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> => {
      const measured = await locator.boundingBox();
      if (measured === null) throw new Error('the element is on screen but has no box');
      return measured;
    };
    const dockedNumber = detail(page).locator('[data-part="docked-number"]');
    const dockedSeal = detail(page).locator('[data-part="docked-seal"] .seal__stamp');
    await expect(detail(page).locator('header.head')).toBeVisible();
    await expect(dockedSeal).toHaveCount(0);

    await pane.evaluate((element) => element.scrollTo({ top: 600 }));
    await expect(dockedNumber).toHaveText(number);
    await expect(async () => {
      const [bar, seal, small, action] = await Promise.all([box(detail(page).locator('[data-part="bar"]')), box(dockedSeal), box(dockedNumber), box(detail(page).locator('[data-part="escalate"]'))]);
      for (const item of [seal, small]) {
        expect(item.y, 'inside the bar').toBeGreaterThanOrEqual(bar.y);
        expect(item.y + item.height, 'inside the bar').toBeLessThanOrEqual(bar.y + bar.height);
      }
      expect(seal.width, 'the seal is small').toBeLessThan(36);
      expect(small.x, 'the number is after the seal').toBeGreaterThan(seal.x + seal.width);
      expect(small.x + small.width, 'the number ends before the actions').toBeLessThanOrEqual(action.x);
    }).toPass({ timeout: 5_000 });

    await pane.evaluate((element) => element.scrollTo({ top: 0 }));
    await expect(dockedSeal).toHaveCount(0);
    await expect(detail(page).locator('[data-part="number"]')).toBeVisible();
  });

  test('says a refused move under the facts, across both of their columns', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const { world, id, number } = await withTicket();
    const tomas = await specialistOf(world);
    const statuses = (await world.asAgent.statusesRead(world.productId)).statuses;
    const named = (name: string): string => statuses.find((status) => status.name === name)?.id ?? '';
    await world.asAgent.ticketsTransition(id, { statusId: named('En progreso') });
    await world.asAgent.ticketEscalationsEscalate(id, { teamId: tomas.teamId, reason: 'Facturas en blanco', summary: 'El PDF sale vacío' });
    await expect.poll(async () => {
      const current = await world.asAgent.ticketsGet(id);
      return current.viewer === 'AGENT' ? current.statusId : undefined;
    }, { timeout: 20_000 }).toBe(named('En revisión interna'));
    await world.asAgent.ticketsTransition(id, { statusId: named('En progreso') }); // the help desk takes it back by hand while the escalation is still open
    await signIn(page, world.agent);
    await open(page, number);

    await statusSelect(page).selectOption({ label: 'Resuelto' });
    const refused = detail(page).locator('[data-part="refused-moves"]');
    await expect(refused).toContainText(message('escalations.panel.solvedBlocked'));
    const facts = await detail(page).locator('.fields__facts').boundingBox();
    const cell = await detail(page).locator('.fields__facts > .fields__row').nth(1).boundingBox(); // the first one is the topic, with a row of its own
    const note = await refused.boundingBox();
    if (facts === null || cell === null || note === null) throw new Error('the facts and the note are on screen');
    expect(cell.width, 'the facts lie in two columns').toBeLessThan(facts.width * 0.6);
    expect(Math.abs(note.x - facts.x), 'the note starts with the first column').toBeLessThan(1);
    expect(Math.abs(note.x + note.width - (facts.x + facts.width)), 'the note ends with the second column').toBeLessThan(1);
  });

  test('keeps the reply actions in sight on a phone, without horizontal scroll at 320 px', async ({ page }) => {
    const { world, number } = await withTicket({ subject: 'Sin acceso', body: `Hola.\n\n${'Una línea más del mensaje del cliente.\n\n'.repeat(40)}` });
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, world.agent);
    await open(page, number);
    const foot = detail(page).locator('[data-part="compose-foot"]');
    for (const top of [0, 100_000]) {
      await page.evaluate((to) => window.scrollTo({ top: to }), top);
      await expect(foot).toBeInViewport({ ratio: 1 });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    const cells = await detail(page).locator('.fields__facts > .fields__row').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().x));
    expect(new Set(cells.map((x) => Math.round(x))).size, 'the facts have the whole width of the header, so two columns still fit').toBe(2);
  });

  test('has no horizontal scroll at 320 px', async ({ page }) => {
    const { world, number } = await withTicket({ subject: 'Un asunto bastante largo para comprobar que el texto se parte en lugar de salirse de la pantalla' });
    await page.setViewportSize({ width: 320, height: 640 });
    await signIn(page, world.agent);
    await expect(row(page, number)).toBeVisible();
    const fits = (): Promise<boolean> => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    expect(await fits()).toBe(true);
    await open(page, number);
    expect(await fits()).toBe(true);
  });
});
