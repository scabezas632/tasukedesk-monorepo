import { copy, expect, test } from './support/fixtures.ts';
import type { WidgetHost } from './support/fixtures.ts';

const pdf = { name: 'factura.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\n1 0 obj << >> endobj\n%%EOF\n') };
const png = { name: 'captura.png', mimeType: 'image/png', buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]) };

async function openForm(host: WidgetHost): Promise<void> {
  await host.launcher.getByRole('button', { name: copy('launcher.open') }).click();
  await host.panel.getByRole('button', { name: copy('myTickets.newTicket') }).click();
  await expect(host.panel.getByLabel(copy('newTicket.message'))).toBeVisible();
}

// ADR-0111 §6: the customer attaches files to a new request and to a reply, sees each upload's progress, and sends only once they are all up.
test.describe('attachments', () => {
  test('attaches a file to a new request: «Enviar consulta» waits for the upload, and the request carries it', async ({ host }) => {
    await host.open();
    await host.control('/upload-delay', { ms: 1500 });
    await openForm(host);
    const { panel } = host;
    await panel.getByLabel(copy('newTicket.message')).fill('Adjunto la factura que no cuadra.');
    const attach = panel.getByRole('button', { name: copy('attachments.attach') });
    await expect(attach).toBeVisible();
    await panel.locator('tasuke-new-ticket input[type="file"]').setInputFiles(pdf);
    const row = panel.locator('[part~="attachment"]');
    await expect(row.locator('[part~="attachment-name"]')).toHaveText('factura.pdf');
    await expect(row.getByRole('progressbar', { name: copy('attachments.uploadingName', { name: 'factura.pdf' }) })).toBeVisible();
    const submit = panel.getByRole('button', { name: copy('newTicket.submit') });
    await expect(submit).toHaveAttribute('aria-disabled', 'true');
    await expect(row.locator('[part~="attachment-status"]')).toHaveText(copy('attachments.ready'));
    await expect(submit).toHaveAttribute('aria-disabled', 'false');
    await submit.click();
    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
    await expect(panel.locator('[part~="letter-customer"] [part~="file-download"]')).toHaveText('factura.pdf');
  });

  // ADR-0194: nothing waits for an antivirus that does not answer, and the customer is told what happens to their file.
  test('sends a file the antivirus has not checked yet, says so in the request, and offers it once it is clean', async ({ host }) => {
    await host.open();
    await host.control('/scanner', { customer: host.customer, scan: 'PENDING' });
    await openForm(host);
    const { panel } = host;
    await panel.getByLabel(copy('newTicket.message')).fill('Adjunto la factura que no cuadra.');
    await panel.locator('tasuke-new-ticket input[type="file"]').setInputFiles([pdf, png]);
    await expect(panel.locator('[part~="attachment-status"]')).toHaveText([copy('attachments.checkingGoOn'), copy('attachments.checkingGoOn')]);
    for (const row of await panel.locator('[part~="attachment"]').all()) {
      const [name, status] = [await row.locator('[part~="attachment-name"]').boundingBox(), await row.locator('[part~="attachment-status"]').boundingBox()];
      expect(status?.y).toBeGreaterThanOrEqual((name?.y ?? Infinity) + (name?.height ?? 0)); // under the name, which keeps its room
    }
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
    const letter = panel.locator('[part~="letter-customer"]');
    await expect(letter.locator('[part~="file-name"]')).toHaveText(['factura.pdf', 'captura.png']);
    await expect(letter.locator('[part~="file-held"]')).toHaveText([copy('attachments.checking'), copy('attachments.checking')]);
    await expect(letter.locator('[part~="file-download"]')).toHaveCount(0);
    await host.control('/scanner', { customer: host.customer, scan: 'CLEAN' });
    await expect(letter.locator('[part~="file-download"]')).toHaveText(['factura.pdf', 'captura.png'], { timeout: 15_000 }); // the request reads itself again every 10 seconds
    await expect(letter.locator('[part~="file-held"]')).toHaveCount(0);
  });

  test('says of a file that turned out infected only that it was not accepted', async ({ host }) => {
    await host.open();
    await host.control('/scanner', { customer: host.customer, scan: 'PENDING' });
    await openForm(host);
    const { panel } = host;
    await panel.getByLabel(copy('newTicket.message')).fill('Adjunto la factura que no cuadra.');
    await panel.locator('tasuke-new-ticket input[type="file"]').setInputFiles(pdf);
    await expect(panel.locator('[part~="attachment-status"]')).toHaveText(copy('attachments.checkingGoOn'));
    await host.control('/scanner', { customer: host.customer, scan: 'INFECTED' });
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
    await expect(panel.locator('[part~="letter-customer"] [part~="file-held"]')).toHaveText(copy('attachments.notAccepted'));
  });

  // ADR-0195 §2: a real modal dialog inside the one of the panel. Only a browser says who gets the Escape and the focus.
  test('asks before it downloads a file nobody could check, by keyboard too, and leaves the panel open', async ({ host }) => {
    await host.open();
    await host.control('/scanner', { customer: host.customer, scan: 'UNSCANNABLE' });
    await openForm(host);
    const { panel } = host;
    await panel.getByLabel(copy('newTicket.message')).fill('Adjunto la factura que no cuadra.');
    await panel.locator('tasuke-new-ticket input[type="file"]').setInputFiles(pdf);
    await expect(panel.locator('[part~="attachment-status"]')).toHaveText(copy('attachments.ready'));
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
    const file = panel.locator('[part~="letter-customer"] [part~="file-download"]');
    const question = host.page.getByRole('dialog', { name: copy('attachments.unscanned.title') });
    const downloads: string[] = [];
    host.page.on('download', (download) => downloads.push(download.suggestedFilename()));

    await file.focus();
    await host.page.keyboard.press('Enter');
    await expect(question).toBeVisible();
    await expect(question).toHaveAccessibleDescription(copy('attachments.unscanned.text', { name: 'factura.pdf' }));
    await host.page.keyboard.press('Escape');
    await expect(question).toBeHidden();
    await expect(file).toBeFocused();
    expect(downloads).toEqual([]);

    await file.click();
    const [download] = await Promise.all([host.page.waitForEvent('download'), question.getByRole('button', { name: copy('attachments.unscanned.go') }).click()]);
    expect(download.suggestedFilename()).toBe('factura.pdf');
    await expect(question).toBeHidden();
    await expect(file).toBeVisible();
  });

  test('refuses a file of a type off the list beside it, and removes it with a button that names it', async ({ host }) => {
    await host.open();
    await openForm(host);
    const { panel } = host;
    await panel.locator('tasuke-new-ticket input[type="file"]').setInputFiles({ name: 'programa.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
    const remove = panel.getByRole('button', { name: copy('attachments.remove', { name: 'programa.exe' }) });
    await expect(remove).toHaveAccessibleDescription(copy('attachments.typeNotAllowed'));
    await expect(panel.getByRole('button', { name: copy('newTicket.submit') })).toHaveAttribute('aria-disabled', 'true');
    await remove.click();
    await expect(panel.locator('[part~="attachment"]')).toHaveCount(0);
  });

  test('attaches a file to a reply, which may go without text', async ({ host }) => {
    await host.open();
    await openForm(host);
    const { panel } = host;
    await panel.getByLabel(copy('newTicket.message')).fill('No puedo subir el libro de obra.');
    await panel.getByRole('button', { name: copy('newTicket.submit') }).click();
    await panel.getByRole('button', { name: copy('newTicket.sent.view') }).click();
    await panel.getByRole('button', { name: copy('thread.reply'), exact: true }).click();
    await panel.locator('tasuke-ticket-thread input[type="file"]').setInputFiles(png);
    await expect(panel.locator('[part~="attachment-status"]')).toHaveText(copy('attachments.ready'));
    await panel.getByRole('button', { name: copy('thread.send') }).click();
    await expect(panel.locator('[part~="notice"]')).toHaveText(copy('thread.sent'));
    await expect(panel.locator('[part~="letter-customer"] [part~="file-download"]')).toHaveText('captura.png');
  });
});
