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
