import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { customerOf } from './support/customer';
import { dojoPersonOf } from './support/dojo';
import { message } from './support/messages';
import { picture } from './support/pictures';
import { seedWorkspace, signIn } from './support/seed';
import type { Workspace } from './support/seed';

/** ADR-0170 §7: the certificate of an exam or of a learning path, from the editor who gives it to the one who annuls it. With `E2E_SCREENSHOTS=1` it also writes pictures for design review (git-ignored). */
const part = (page: Page, name: string) => page.locator(`[data-part="${name}"]`);
const press = (page: Page, key: string) => page.getByRole('button', { name: message(key), exact: true }).click();
const option = (page: Page, of: 'article') => page.getByLabel(message(`dojo.certificate.label.${of}`), { exact: true });

async function written(world: Workspace, title: string): Promise<string> {
  const { id, version } = await world.asAgent.articlesCreate({ productId: world.productId, title, summary: 'Los pasos, uno por uno.', text: 'Abre tu perfil.', topicIds: [world.topics.access], language: 'es' });
  await world.asAgent.articlesPublish(id, { expectedVersion: version });
  return id;
}

test('an editor gives a certificate with an exam, a customer gets it, and the editor annuls it for good @critical', async ({ page }) => {
  test.setTimeout(120_000);
  const world = await seedWorkspace();
  const id = await written(world, 'Invitar a tu equipo');
  const asked = crypto.randomUUID();
  await world.asAgent.examsSave('article', id, {
    expectedVersion: 0, enabled: true, passMark: 80, attemptsPerDay: 3, shuffled: true, certificate: false,
    questions: [{ id: asked, kind: 'TRUE_FALSE', text: 'La invitación vence a los siete días.', options: [], answer: true, reviewArticleId: null }],
  });
  const customer = await customerOf(world, 'Ana Rojas');
  const { number, attempt } = await customer.customerExamsRead(id);
  await customer.customerExamsAnswer(id, { number, attempt, answers: [{ questionId: asked, chosen: ['TRUE'] }] });

  await signIn(page, await dojoPersonOf(world, 'Bruno', 'EDITOR'), /\/dojo$/);
  await page.goto(`/dojo/articles/${id}/exam`);
  await part(page, 'exam-rules-row').click();
  await expect(part(page, 'completer')).toContainText('Ana Rojas');
  await expect(part(page, 'completer-certificate')).toHaveCount(0);
  await option(page, 'article').check();
  await expect(part(page, 'certificate-no-name')).toHaveText(message('dojo.certificate.noName'));
  await picture(page, 'dojo-exam-certificate-no-name');
  await press(page, 'common.save');
  await expect(part(page, 'exam-save-state')).toHaveText(message('dojo.article.saved'));
  expect((await customer.customerCertificatesList()).items).toEqual([]); // the academy has no name yet

  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { academyName: 'Academia de obras' });
  expect((await customer.customerCertificatesList()).items).toMatchObject([{ id, title: 'Invitar a tu equipo' }]); // also of what was passed before
  expect(await customer.customerCertificatesOpen(id)).toMatchObject({ name: 'Ana Rojas', academyName: 'Academia de obras', examNumber: 1 });
  await page.reload();
  await part(page, 'exam-rules-row').click();
  await expect(part(page, 'certificate-no-name')).toHaveCount(0);
  const line = part(page, 'completer-certificate');
  await expect(line).toContainText(message('dojo.completers.certificate.issued', { date: '' }).replace(/\W+$/, ''));
  await picture(page, 'dojo-exam-certificate');

  await page.getByRole('button', { name: message('dojo.completers.certificate.annulOf', { name: 'Ana Rojas' }), exact: true }).press('Enter');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: message('dojo.completers.certificate.dialog.submit'), exact: true }).click();
  const reason = dialog.getByLabel(message('dojo.completers.certificate.dialog.reason'), { exact: true });
  await expect(reason).toBeFocused();
  await expect(dialog).toContainText(message('dojo.article.reasons.REQUIRED'));
  await reason.fill('Otra persona hizo el examen con su cuenta');
  await picture(page, 'dojo-certificate-annul');
  await dialog.getByRole('button', { name: message('dojo.completers.certificate.dialog.submit'), exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(line).toContainText('Otra persona hizo el examen con su cuenta');
  await expect(line).toBeFocused();
  await expect(part(page, 'completer-annul')).toHaveCount(0);
  await picture(page, 'dojo-certificate-annulled');
  const annulled = await customer.customerCertificatesOpen(id);
  expect(annulled.annulledAt).not.toBeNull();
  expect(JSON.stringify(annulled)).not.toContain('Otra persona'); // the reason is the team's
});

test('a learning path gives its certificate to whoever had completed it, and their contact says so', async ({ page }) => {
  test.setTimeout(90_000);
  const world = await seedWorkspace();
  await world.asAgent.knowledgeProductsChangeSettings(world.productId, { academyName: 'Academia de obras' });
  const articleId = await written(world, 'Crear tu cuenta');
  const path = await world.asAgent.learningPathsCreate({ productId: world.productId, title: 'Primeros pasos', description: 'Lo del primer día.', articleIds: [articleId], certificate: false });
  await world.asAgent.learningPathsPublish(path.id, { expectedVersion: path.version });
  const customer = await customerOf(world, 'Ana Rojas');
  await customer.customerArticlesComplete(articleId, { number: 1 });

  await signIn(page, world.agent);
  await page.goto(`/dojo/paths/${path.id}`);
  await page.getByRole('switch', { name: message('dojo.certificate.label.path'), exact: true }).click();
  await press(page, 'dojo.path.save');
  await expect(part(page, 'path-save-state')).toHaveText(message('dojo.path.savedLive'));
  expect(await customer.customerCertificatesOpen(path.id)).toMatchObject({ name: 'Ana Rojas', title: 'Primeros pasos', examNumber: null });
  await page.reload();
  await expect(part(page, 'completer-certificate')).toHaveCount(1);
  await picture(page, 'dojo-path-certificate');

  await part(page, 'completer').getByRole('link', { name: 'Ana Rojas' }).click();
  await expect(part(page, 'kept-readings')).toContainText(message('contacts.articleReadings.certificates', { count: 1 }, 1));
  await picture(page, 'contact-certificates');
});
