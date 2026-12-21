import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { message } from './support/messages';
import { agentClient, seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';
import { specialistOf } from './support/specialist';

const detail = (page: Page): Locator => page.getByRole('region', { name: message('tickets.detail.label') });
const panel = (page: Page): Locator => page.getByRole('region', { name: message('escalations.panel.title') });
const card = (scope: Page | Locator, team: string): Locator => scope.getByRole('article', { name: message('escalations.card.label', { team }) });
const dialog = (page: Page, title: string): Locator => page.getByRole('dialog', { name: message(title) });
/** The composer at the foot of an escalation's activity: notes, the team's question, the help desk's answer. */
const composer = (escalation: Locator): Locator => escalation.locator('[data-part="composer"]');

/** The status of a ticket as the API leaves it: escalations move it on their own, a moment after the change (ADR-0055 §5). */
async function statusBecomes(world: Workspace, ticketId: string, name: string): Promise<void> {
  const statuses = (await world.asAgent.statusesRead(world.productId)).statuses;
  const wanted = statuses.find((status) => status.name === name)?.id;
  await expect.poll(async () => {
    const ticket = await world.asAgent.ticketsGet(ticketId);
    return ticket.viewer === 'AGENT' ? ticket.statusId : undefined;
  }, { timeout: 20_000 }).toBe(wanted);
}

test.describe('the escalations', () => {
  test('the help desk escalates, the specialist takes it and asks, the help desk answers and the specialist resolves @critical', async ({ page, browser }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const requester = `jane-${Date.now().toString(36)}@example.test`;
    const ticket = await world.openTicket({ body: 'No puedo exportar las obras', subject: 'Exportar obras', requester });

    await test.step('the help desk escalates the ticket from the ticket itself', async () => {
      await signIn(page, world.agent);
      const escalationsRead = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/tickets/${ticket.id}/escalations`);
      await page.goto(`/inbox/${ticket.id}`);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(ticket.number);
      expect((await escalationsRead).ok()).toBe(true); // the panel has its answer: no panel now is the empty state, not a read still on its way
      await expect(panel(page)).toHaveCount(0); // a ticket without escalations shows no panel
      await detail(page).getByRole('button', { name: message('escalations.panel.escalate') }).click();
      const escalate = dialog(page, 'escalations.dialog.escalate.title');
      await escalate.getByLabel(message('escalations.dialog.escalate.team')).selectOption({ label: `${tomas.teamName} · ${message('escalations.card.level', { level: 2 })}` });
      await escalate.getByLabel(message('escalations.dialog.escalate.reason')).fill('Falla la exportación');
      await escalate.getByLabel(message('escalations.dialog.escalate.summary')).fill('El cliente no puede exportar las obras desde ayer');
      await escalate.getByRole('button', { name: message('escalations.dialog.escalate.submit') }).click();
      await expect(escalate).toHaveCount(0);
      await expect(card(panel(page), tomas.teamName).locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.PENDING'));
    });

    const other = await browser.newContext();
    const specialist = await other.newPage();
    await test.step('the specialist finds it in the queue of the team and takes it', async () => {
      await signIn(specialist, tomas);
      await specialist.locator('[data-part="escalations-link"]').click();
      await expect(specialist).toHaveURL(/\/escalations$/);
      const row = specialist.locator('[data-part="escalation-queue"] tbody tr').filter({ hasText: ticket.number });
      await expect(row).toContainText('Exportar obras');
      await row.getByRole('link', { name: ticket.number }).click();
      await expect(specialist).toHaveURL(/\/escalations\/[0-9a-f-]+$/);
      const escalation = card(specialist, tomas.teamName);
      await expect(escalation.locator('[data-part="summary"]')).toHaveText('El cliente no puede exportar las obras desde ayer');
      await escalation.getByRole('button', { name: message('escalations.actions.take') }).click();
      await expect(escalation.locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.IN_PROGRESS'));
      await expect(escalation.locator('[data-part="taker"]')).toHaveText('Tomás Técnico'); // «Tomada por» is the label of the field beside it
    });

    await test.step('the specialist reads the ticket, changes only its triage (ADR-0063 §1), without the customer\'s address (golden rule 7)', async () => {
      await specialist.locator('[data-part="ticket-link"]').click();
      await expect(detail(specialist).locator('[data-part="escalation-access"]')).toHaveText(message('escalations.panel.readOnly'));
      await expect(detail(specialist)).toContainText('No puedo exportar las obras');
      await expect(detail(specialist).getByRole('textbox')).toHaveCount(1); // no reply, no ticket note: the one text box is the escalation's composer
      await expect(composer(panel(specialist)).getByRole('textbox')).toHaveCount(1);
      await expect(detail(specialist).getByLabel(message('tickets.actions.status'), { exact: true })).toHaveCount(0);
      await expect(detail(specialist).getByLabel(message('tickets.actions.assignee'), { exact: true })).toHaveCount(1);
      await expect(specialist.locator('body')).not.toContainText(requester);
      await specialist.goBack();
    });

    await test.step('the specialist asks the help desk for information', async () => {
      const escalation = card(specialist, tomas.teamName);
      const write = composer(escalation);
      await write.getByRole('radio', { name: message('escalations.composer.modes.requestInformation') }).check();
      await write.getByRole('textbox', { name: message('escalations.composer.text.requestInformation') }).fill('¿Qué versión de la aplicación usa?');
      await write.getByRole('button', { name: message('escalations.actions.requestInformation') }).click();
      await expect(escalation.locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.AWAITING_INFORMATION'));
      const asked = escalation.locator('[data-part="pending-question"]');
      await expect(asked).toContainText(message('escalations.card.awaitingAnswer')); // marked in its place in the thread
      await expect(asked).toContainText('interna, no sale al cliente'); // golden rules 1 and 2: never read as something the customer gets
      /** The tokens as the browser resolves them, against the material and the pin the question really has. */
      const onTheNote = async (): Promise<void> => {
        const [ground, tape, wantedGround, wantedTape] = await asked.evaluate((element) => {
          const resolved = (token: string): string => {
            const probe = document.createElement('span');
            probe.style.background = `var(${token})`;
            document.body.append(probe);
            const color = getComputedStyle(probe).backgroundColor;
            probe.remove();
            return color;
          };
          return [getComputedStyle(element).backgroundColor, getComputedStyle(element, '::before').backgroundColor, resolved('--note-bg'), resolved('--note-tape')];
        });
        expect(ground).toBe(wantedGround);
        expect(tape).toBe(wantedTape);
      };
      await onTheNote();
      await specialist.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
      await onTheNote();
      await specialist.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
    });

    await test.step('the help desk answers the escalation from the ticket', async () => {
      await page.reload();
      const escalation = card(panel(page), tomas.teamName);
      await expect(escalation.locator('[data-part="pending-question"]')).toContainText('¿Qué versión de la aplicación usa?');
      const write = composer(escalation);
      await expect(write.getByRole('radio', { name: message('escalations.composer.modes.provideInformation') })).toBeChecked(); // answering is the default while it waits
      await write.getByRole('textbox', { name: message('escalations.composer.text.provideInformation') }).fill('La 4.2, en Android');
      await write.getByRole('button', { name: message('escalations.actions.provideInformation') }).click();
      await expect(escalation.locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.IN_PROGRESS'));
      await expect(escalation.locator('[data-part="pending-question"]')).toHaveCount(0);
    });

    await test.step('the specialist resolves it with a note', async () => {
      await specialist.reload();
      const escalation = card(specialist, tomas.teamName);
      await expect(escalation.locator('[data-part="answer"]')).toHaveText('La 4.2, en Android');
      await escalation.getByRole('button', { name: message('escalations.actions.resolve') }).click();
      const resolve = dialog(specialist, 'escalations.dialog.resolve.title');
      await expect(resolve.getByRole('button', { name: message('escalations.dialog.resolve.submit') })).toBeDisabled(); // the note is required
      await resolve.getByLabel(message('escalations.dialog.resolve.label')).fill('Corregido en la 4.3');
      await resolve.getByRole('button', { name: message('escalations.dialog.resolve.submit') }).click();
      await expect(escalation.locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.RESOLVED'));
      await expect(escalation.locator('[data-part="closure"]')).toContainText('Corregido en la 4.3');
    });

    await test.step('the ticket is «Pendiente de comunicar» for the help desk (ADR-0055 §5)', async () => {
      await statusBecomes(world, ticket.id, 'Pendiente de comunicar');
      await page.reload();
      await expect(detail(page).locator('[data-part="status"]')).toHaveText('Pendiente de comunicar');
      await expect(card(panel(page), tomas.teamName).locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.RESOLVED'));
    });
    await other.close();
  });

  // ADR-0056: both sides add notes, the assignee hears of the question in the bell and finds the escalation in «Mis derivaciones».
  test('the help desk adds a note, hears of the question in the bell and finds it in «Mis derivaciones» @critical', async ({ page, browser }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const ticket = await world.openTicket({ body: 'No llegan los correos', subject: 'Correos perdidos' });
    await world.asAgent.ticketsAssign(ticket.id, { agentId: world.agent.id });
    const { escalationId } = await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Correos', summary: 'No llegan desde el lunes' });

    await test.step('the help desk adds a note to the open escalation from the ticket', async () => {
      await signIn(page, world.agent);
      await page.goto(`/inbox/${ticket.id}`);
      const escalation = card(panel(page), tomas.teamName);
      await escalation.getByRole('button', { expanded: false }).click(); // nothing for the help desk to act on: its row starts collapsed
      const write = composer(escalation);
      await write.getByRole('textbox', { name: message('escalations.composer.text.note') }).fill('El cliente usa Outlook');
      await write.getByRole('button', { name: message('escalations.actions.note') }).click();
      await expect(escalation.locator('[data-part="last-activity"]')).toContainText('El cliente usa Outlook');
      await expect(write.getByRole('textbox', { name: message('escalations.composer.text.note') })).toHaveValue(''); // cleared once it went through
    });

    const other = await browser.newContext();
    const specialist = await other.newPage();
    await test.step('the specialist reads the note, takes the escalation and asks the help desk', async () => {
      await signIn(specialist, tomas);
      await specialist.goto(`/escalations/${escalationId}`);
      const escalation = card(specialist, tomas.teamName);
      await expect(escalation.locator('[data-part="notes"]').filter({ hasText: 'El cliente usa Outlook' })).toHaveCount(1);
      await escalation.getByRole('button', { name: message('escalations.actions.take') }).click();
      await expect(escalation.locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.IN_PROGRESS'));
      const write = composer(escalation);
      await write.getByRole('radio', { name: message('escalations.composer.modes.requestInformation') }).check();
      await write.getByRole('textbox', { name: message('escalations.composer.text.requestInformation') }).fill('¿Qué versión de Outlook?');
      await write.getByRole('button', { name: message('escalations.actions.requestInformation') }).click();
      await expect(escalation.locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.AWAITING_INFORMATION'));
    });
    await other.close();

    await test.step('the assignee hears of the question in the bell, which opens the ticket at its escalations', async () => {
      await expect.poll(async () => {
        await page.reload();
        await page.locator('[data-part="bell"]').waitFor();
        return page.locator('[data-part="bell-badge"]').count();
      }, { timeout: 20_000 }).toBeGreaterThan(0);
      await page.locator('[data-part="bell"]').click();
      const notice = page.locator('[data-part="notification"]').filter({ hasText: ticket.number });
      await expect(notice.first().locator('[data-part="notification-text"]')).toHaveText(message('shell.notifications.kind.ESCALATION_INFORMATION_REQUESTED', { number: ticket.number }));
      await expect(notice.first()).not.toContainText('¿Qué versión de Outlook?'); // golden rule 7: the notice carries no text
      await page.keyboard.press('Escape');
    });

    await test.step('«Mis derivaciones» lists it first, waiting for the help desk, and opens the ticket at its escalations', async () => {
      await page.locator('[data-part="my-escalations-link"]').click();
      await expect(page).toHaveURL(/\/my-escalations$/);
      const row = page.locator('[data-part="my-escalations"] tbody tr').filter({ hasText: ticket.number });
      await expect(row.locator('[data-part="subject"]')).toHaveText('Correos perdidos');
      await expect(row.locator('[data-part="team"]')).toHaveText(tomas.teamName);
      await expect(row.locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.AWAITING_INFORMATION'));
      await row.getByRole('link', { name: ticket.number }).click();
      await expect(page).toHaveURL(new RegExp(`/inbox/${ticket.id}#escalations$`));
      await expect(card(panel(page), tomas.teamName).locator('[data-part="pending-question"]')).toContainText('¿Qué versión de Outlook?');
    });
  });

  // ADR-0062 §5, ADR-0129 §2: «Mis derivaciones» opens on every ticket of the help desk in every state; «Derivé yo» follows what the agent escalated until it closes.
  test('«Mis derivaciones» opens on every ticket in every state, and «Cerradas» shows the closed escalations with when they closed', async ({ page }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const asTomas = await agentClient(tomas.subject, tomas.email);
    const [open, resolved, returned] = [
      await world.openTicket({ body: 'Sigue abierta', subject: 'Derivación abierta' }),
      await world.openTicket({ body: 'Se resolvió', subject: 'Derivación resuelta' }),
      await world.openTicket({ body: 'Se devolvió', subject: 'Derivación devuelta' }),
    ];
    const escalate = async (ticketId: string): Promise<string> => (await world.asAgent.ticketEscalationsEscalate(ticketId, { teamId: tomas.teamId, reason: 'Motivo', summary: 'Resumen' })).escalationId;
    await escalate(open.id);
    const toResolve = await escalate(resolved.id);
    const toReturn = await escalate(returned.id);
    await asTomas.escalationsTake(toResolve);
    await asTomas.escalationsResolve(toResolve, { resolution: 'Corregido' });
    await asTomas.escalationsReturn(toReturn, { reason: 'No es de Tecnología' });
    const rows = page.locator('[data-part="my-escalations"] tbody tr');
    // `exact`: the layout toggle is the group «Vista de las derivaciones».
    const scope = page.getByLabel(message('escalations.mine.scope'), { exact: true });
    const state = page.getByLabel(message('escalations.mine.state'), { exact: true });

    await test.step('the page opens on «Todas» and «Todos»: every escalation, the open one first', async () => {
      await signIn(page, world.agent);
      await page.goto('/my-escalations?scope=team'); // an old address falls back to the default
      await expect(scope).toHaveValue('all');
      await expect(state).toHaveValue('');
      await expect(rows).toHaveCount(3);
      await expect(rows.first()).toContainText(open.number);
    });

    await test.step('«Derivé yo» keeps every state, «Cerradas» only the closed ones, and the address keeps both', async () => {
      await scope.selectOption('opened');
      await expect(page).toHaveURL(/\/my-escalations\?scope=opened$/);
      await expect(rows).toHaveCount(3);
      await state.selectOption('closed');
      await expect(page).toHaveURL(/\/my-escalations\?scope=opened&state=closed$/);
      await expect(page.getByRole('columnheader', { name: message('escalations.mine.columns.closed') })).toBeVisible();
      await expect(rows).toHaveCount(2);
      await expect(rows.nth(0)).toContainText(returned.number); // the most recently closed first
      await expect(rows.nth(0).locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.RETURNED'));
      await expect(rows.nth(1).locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.RESOLVED'));
      for (const index of [0, 1]) await expect(rows.nth(index).locator('[data-part="age"]')).toHaveText(new RegExp(`^${message('escalations.mine.closedOn', { date: '' })}\\S`));
      await expect(page.locator('[data-part="my-escalations"]')).not.toContainText('Corregido'); // the closing text stays in the escalation
    });

    await test.step('the address brings the closed view back', async () => {
      await page.reload();
      await expect(scope).toHaveValue('opened');
      await expect(state).toHaveValue('closed');
      await expect(rows).toHaveCount(2);
    });
  });

  // ADR-0066 §7: the help desk links a fresh ticket to an open escalation from the ticket's «Más acciones» and unlinks it from the escalation page; the origin ticket stays.
  test('the help desk links a second ticket to an open escalation and unlinks it from the escalation page @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const origin = await world.openTicket({ body: 'No puedo exportar las obras', subject: 'Exportar obras' });
    const second = await world.openTicket({ body: 'Tampoco exporta', subject: 'Exportación' });
    const { escalationId } = await world.asAgent.ticketEscalationsEscalate(origin.id, { teamId: tomas.teamId, reason: 'Exportación', summary: 'Falla la exportación' });

    await test.step('the help desk links the second ticket, which has no escalation, from «Más acciones»', async () => {
      await signIn(page, world.agent);
      const escalationsRead = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === `/api/tickets/${second.id}/escalations`);
      await page.goto(`/inbox/${second.id}`);
      await expect(detail(page).locator('[data-part="number"]')).toHaveText(second.number);
      expect((await escalationsRead).ok()).toBe(true);
      await expect(panel(page)).toHaveCount(0); // no escalation yet: no panel
      await detail(page).getByRole('button', { name: message('tickets.actions.more') }).click(); // a rare action: behind «Más acciones», off the phone's bar
      await page.getByRole('button', { name: message('escalations.link.action') }).click();
      const link = dialog(page, 'escalations.link.title');
      await link.getByLabel(message('escalations.link.escalation')).selectOption({ label: message('escalations.link.option', { team: tomas.teamName, tickets: origin.number }) });
      await link.getByRole('button', { name: message('escalations.link.submit') }).click();
      await expect(link).toHaveCount(0);
      await expect(card(panel(page), tomas.teamName)).toHaveCount(1); // the panel appears with the escalation it joined
    });

    await test.step('the escalation page lists both tickets, the origin one marked, and unlinks the second', async () => {
      await page.goto(`/escalations/${escalationId}`);
      const rows = page.locator('[data-linked-ticket]');
      await expect(rows).toHaveCount(2);
      await expect(rows.filter({ hasText: origin.number }).locator('[data-part="origin"]')).toHaveText(message('escalations.detail.origin'));
      await expect(rows.filter({ hasText: origin.number }).getByRole('button')).toHaveCount(0);
      await rows.filter({ hasText: second.number }).getByRole('button', { name: message('escalations.unlink.label', { number: second.number }) }).click();
      const unlink = dialog(page, 'escalations.unlink.title');
      await unlink.getByRole('button', { name: message('escalations.unlink.submit') }).click();
      await expect(unlink).toHaveCount(0);
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText(origin.number);
    });
  });

  test('a ticket with an open escalation cannot be solved, and the move says why (golden rule 6)', async ({ page }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const ticket = await world.openTicket({ body: 'La factura sale en blanco' });
    const statuses = (await world.asAgent.statusesRead(world.productId)).statuses;
    const id = (name: string): string => statuses.find((status) => status.name === name)?.id ?? '';
    await world.asAgent.ticketsTransition(ticket.id, { statusId: id('En progreso') });
    await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Facturas en blanco', summary: 'El PDF sale vacío' });
    await statusBecomes(world, ticket.id, 'En revisión interna');
    await world.asAgent.ticketsTransition(ticket.id, { statusId: id('En progreso') }); // the help desk takes it back by hand while the escalation is still open

    await signIn(page, world.agent);
    await page.goto(`/inbox/${ticket.id}`);
    await expect(card(panel(page), tomas.teamName).locator('[data-part="escalation-state"]')).toHaveText(message('escalations.state.PENDING'));
    const status = detail(page).getByLabel(message('tickets.actions.status'), { exact: true });
    await status.selectOption({ label: 'Resuelto' });
    await expect(status.locator('option', { hasText: 'Resuelto' })).toBeDisabled();
    await expect(detail(page).locator('[data-part="refused-moves"]')).toContainText(message('escalations.panel.solvedBlocked'));
    await expect.poll(async () => {
      const current = await world.asAgent.ticketsGet(ticket.id);
      return current.viewer === 'AGENT' ? current.statusId : undefined;
    }).toBe(id('En progreso'));
  });

  test('the queue and the escalation fit a phone without scrolling sideways', async ({ page }) => {
    const world = await seedWorkspace();
    const tomas = await specialistOf(world);
    const ticket = await world.openTicket({ body: 'Un ticket para el teléfono', subject: 'Un asunto bastante largo para ver cómo se acomoda en la pantalla de un teléfono' });
    await world.asAgent.ticketEscalationsEscalate(ticket.id, { teamId: tomas.teamId, reason: 'Motivo', summary: 'Resumen' });
    await page.setViewportSize({ width: 390, height: 844 });
    await signIn(page, tomas);
    await page.goto('/escalations');
    await expect(page.locator('[data-part="escalation-queue"] tbody tr')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the queue does not scroll sideways').toBe(true);
    const queued = page.locator('[data-part="escalation-queue"] tbody tr');
    const [rowBox, tapeBox] = [await queued.boundingBox(), await queued.locator('.row__tape .tape').boundingBox()];
    expect(Math.abs((tapeBox?.x ?? -9) - (rowBox?.x ?? 9)), 'the tape is flush with the edge of the list').toBeLessThanOrEqual(1);
    await page.locator('[data-part="escalation-queue"] tbody tr').getByRole('link', { name: ticket.number }).click();
    await expect(card(page, tomas.teamName)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'the escalation does not scroll sideways').toBe(true);
  });
});
