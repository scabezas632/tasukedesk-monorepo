import type { FakeApi } from './fake-api.ts';

/** A few requests of the demo customer, so the demo page shows a lived-in list. Fictional content only. */
export function seedDemo(fake: FakeApi): void {
  fake.seed('demo-customer', {
    createdAt: '2026-10-01T13:05:00.000Z',
    category: 'CLOSED',
    letters: [
      ['CUSTOMER', 'Necesito que un subcontratista vea solo el proyecto Las Palmas. ¿Se puede?'],
      ['SUPPORT', 'Sí. En Configuración › Accesos, al invitarlo elige «Solo este proyecto». Si no ves esa opción, avísanos.'],
    ],
  });
  fake.seed('demo-customer', {
    createdAt: '2026-10-11T14:20:00.000Z',
    category: 'OPEN',
    letters: [['CUSTOMER', 'Al exportar el presupuesto a Excel, las partidas con decimales salen redondeadas.']],
  });
  fake.seed('demo-customer', {
    createdAt: '2026-10-12T12:14:00.000Z',
    category: 'WAITING_CUSTOMER',
    letters: [
      ['CUSTOMER', 'Al subir el libro de obra desde el celular la aplicación se queda cargando y después dice «No se pudo guardar».'],
      ['CUSTOMER', 'Desde el computador sí funciona. Pasa en la obra de Las Palmas y en la de Quilicura.'],
      ['SUPPORT', 'Gracias por el detalle. ¿Nos indicas qué versión de la aplicación tienes? La ves en Perfil › Acerca de.'],
    ],
  });
}
