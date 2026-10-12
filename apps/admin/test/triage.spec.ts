import { expect, test } from '@playwright/test';
import { message } from './support/messages';
import { seedWorkspace, signIn } from './support/seed';
import { seedTriageTicket } from './support/triage';

/**
 * Triage (ADR-0018 as modified by ADR-0051): any agent with a team (here the agent of a fresh product's help desk) sends a ticket that arrived without a product to the product it
 * belongs to. The ticket leaves the queue, keeps its TRI- number and belongs to the product's help desk from then on. Other runs' tickets may wait in the same queue: the test
 * follows its own ticket by its number.
 */
test.describe('triage', () => {
  test('a ticket in triage is assigned to a product and leaves the triage inbox @critical', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await seedTriageTicket({ subject: `Consulta sin producto ${world.prefix}`, body: 'Escribí a la casilla general: no puedo entrar a mi cuenta.' });
    await signIn(page, world.agent);

    await test.step('the rail links the queue, with the tickets waiting', async () => {
      await expect(page.locator('[data-part="triage-badge"]')).toBeVisible();
      await page.locator('[data-part="triage-link"]').click();
      await expect(page).toHaveURL(/\/triage$/);
    });

    await test.step('the queue shows the ticket by its TRI- number', async () => {
      await expect(page.getByRole('link', { name: ticket.number, exact: true })).toBeVisible();
      await page.getByRole('link', { name: ticket.number, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/triage/${ticket.id}$`));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Consulta sin producto ${world.prefix}`);
    });

    await test.step('assigning it to a product sends it there and back to the queue, where it is no more', async () => {
      await page.getByLabel(message('triageQueue.classify.product')).selectOption({ value: world.productId });
      await page.getByRole('button', { name: message('triageQueue.classify.action') }).click();
      await expect(page.getByText(message('triageQueue.classify.done', { number: ticket.number, product: `Producto ${world.prefix}` }))).toBeVisible();
      await expect(page).toHaveURL(/\/triage$/);
      await expect(page.getByRole('link', { name: ticket.number, exact: true })).toHaveCount(0);
    });

    await test.step('the ticket belongs to the product\'s help desk now, with its TRI- number', async () => {
      const read = await world.asAgent.ticketsGet(ticket.id);
      expect(read).toMatchObject({ viewer: 'AGENT', number: ticket.number, productId: world.productId, ownerTeamId: world.teamId, statusCategory: 'NEW' });
    });
  });

  // Review R3-classify-409-message-hidden: when somebody else classified the ticket first, the agent reads why the assignment was refused.
  test('says the ticket is no longer in triage when somebody else assigned it meanwhile', async ({ page }) => {
    const world = await seedWorkspace();
    const ticket = await seedTriageTicket({ subject: `Otra consulta ${world.prefix}` });
    await signIn(page, world.agent);
    await page.goto(`/triage/${ticket.id}`);
    await page.getByLabel(message('triageQueue.classify.product')).selectOption({ value: world.productId });

    const elsewhere = await seedWorkspace(); // another agent sends it to another product first
    await elsewhere.asAgent.triageClassify(ticket.id, { productId: elsewhere.productId });
    await page.getByRole('button', { name: message('triageQueue.classify.action') }).click();
    await expect(page.getByRole('alert')).toHaveText(message('errors.TICKET_NOT_IN_TRIAGE'));
    await expect(page).toHaveURL(new RegExp(`/triage/${ticket.id}$`));
  });
});
