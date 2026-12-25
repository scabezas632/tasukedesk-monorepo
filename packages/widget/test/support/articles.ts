import type { Page, Route } from '@playwright/test';

const ids = { clave: '0198f0c1-7b2e-7c3a-9d41-00000000e001', invitar: '0198f0c1-7b2e-7c3a-9d41-00000000e002', correo: '0198f0c1-7b2e-7c3a-9d41-00000000e003', image: '0198f0c1-7b2e-7c3a-9d41-00000000e101' };
const offered = [
  { id: ids.clave, title: 'Recuperar el acceso a la aplicación', summary: 'Qué hacer cuando la aplicación te pide iniciar sesión otra vez.', language: 'es' },
  { id: ids.invitar, title: 'Usuario no encontrado al ingresar', summary: 'Revisa el correo con el que te invitaron.', language: 'es' },
  { id: ids.correo, title: 'Change the e-mail you sign in with', summary: 'Ask who administers your account.', language: 'en' },
];
const text = [
  'La aplicación te pide iniciar sesión otra vez cuando **cambias de teléfono** o pasan 30 días.',
  '## Antes de empezar',
  '1. Abre *Perfil › Acerca de* y mira tu versión.\n2. Actualiza si es anterior a la `4.12.0`.',
  `![La pantalla de Perfil](attachment:${ids.image})`,
  '| Rol | Puede invitar | Puede cambiar el correo | Ve las facturas de la empresa |\n| --- | --- | --- | --- |\n| Administrador | Sí | Sí | Sí |\n| Jefe de obra | Sí | No | No |',
  '> [!WARNING]\n> Si el correo cambió, pide que te inviten de nuevo.',
  '> [!TIP]\n> Guarda tu clave en el teléfono.',
  'Más detalles en [la guía de acceso](https://example.test/guia).',
].join('\n\n');
/** A 320 × 160 drawing in place of a photo of the screen. */
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160"><rect width="320" height="160" fill="#c7d2fe"/><rect x="24" y="24" width="200" height="16" rx="8" fill="#1e3a8a"/><rect x="24" y="60" width="272" height="12" rx="6" fill="#818cf8"/><rect x="24" y="86" width="240" height="12" rx="6" fill="#818cf8"/></svg>';

const json = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

/** A product that offers its articles (ADR-0170 §4). Returns what the widget asked for. */
export async function serveArticles(page: Page): Promise<unknown[]> {
  const asked: unknown[] = [];
  await page.route('**/v1/me/form', (route) => json(route, { fields: [], topics: [], suggestsArticles: true }));
  await page.route('**/v1/me/article-suggestions', (route) => {
    const body = route.request().postDataJSON() as { text?: string };
    asked.push(body);
    return json(route, { items: body.text === undefined ? offered.slice(0, 2) : offered });
  });
  await page.route('**/v1/me/article-suggestions/shown', (route) => route.fulfill({ status: 204 }));
  await page.route('**/v1/me/articles/*', (route) => json(route, { ...offered[0], text }));
  await page.route('**/v1/me/articles/*/reading', (route) => route.fulfill({ status: 204 }));
  await page.route('**/v1/me/article-images/*', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: picture }));
  return asked;
}
