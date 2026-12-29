import type { CustomerAlias, CustomerTopic } from '@tasuke/sdk';
import type { FakeApi } from './fake-api.ts';

const topic = (id: string, name: string, parentTopicId: string | null, depth: number): CustomerTopic => ({ id: `0198f0c1-7b2e-7c3a-9d41-00000000${id}`, name, parentTopicId: parentTopicId === null ? null : `0198f0c1-7b2e-7c3a-9d41-00000000${parentTopicId}`, depth });

/** The topics of the fictional product, as `GET /v1/me/topics` answers them: by level, and by name within a level. */
export const DEMO_TOPICS: readonly CustomerTopic[] = [
  topic('0001', 'Aplicación móvil', null, 1),
  topic('0002', 'Facturación', null, 1),
  topic('0003', 'Presupuestos', null, 1),
  topic('0005', 'Problema de inicio de sesión', '0001', 2),
  topic('0004', 'Subir archivos', '0001', 2),
  topic('0006', 'Exportar a Excel', '0003', 2),
];

/** The projects the demo host signs in every customer token (`tasuke_fields`, ADR-0118 §7), the options of a HOST field keyed `projectId`. */
export const DEMO_PROJECTS: readonly { readonly value: string; readonly label: string }[] = [
  { value: 'prj_123', label: 'Obra Las Condes' },
  { value: 'prj_456', label: 'Edificio Ñuñoa' },
];

/** The aliases of the fictional product group (ADR-0116 §6), in the administrator's order, each with the subtree of its level-1 topic. */
export const DEMO_ALIASES: readonly CustomerAlias[] = [
  { id: '0198f0c1-7b2e-7c3a-9d41-00000000a001', label: 'Facturas', topics: DEMO_TOPICS.filter((entry) => entry.name === 'Facturación') },
  { id: '0198f0c1-7b2e-7c3a-9d41-00000000a002', label: 'App de obra', topics: DEMO_TOPICS.filter((entry) => entry.id.endsWith('0001') || entry.parentTopicId?.endsWith('0001') === true) },
];

/** A few requests of the demo customer, one in each status category, so the demo page shows a lived-in list. Fictional content only. */
export function seedDemo(fake: FakeApi): void {
  // The first section of the first course done, and the second half way (ADR-0177 §2).
  fake.seedCompleted('demo-customer', 'e006', '2026-10-02T12:00:00.000Z');
  fake.seedCompleted('demo-customer', 'e001', '2026-10-03T12:00:00.000Z');
  // Another one, for the paths (ADR-0177 §3): with the second course done, one path is half way and the other finished.
  fake.seedCompleted('demo-walker', 'e010', '2026-10-04T12:00:00.000Z');
  fake.seedCompleted('demo-walker', 'e011', '2026-10-05T12:00:00.000Z');
  fake.seed('demo-customer', {
    createdAt: '2026-10-01T13:05:00.000Z',
    subject: 'Acceso de un subcontratista a un solo proyecto',
    category: 'CLOSED',
    letters: [
      ['CUSTOMER', 'Necesito que un subcontratista vea solo el proyecto Las Palmas. ¿Se puede?'],
      ['SUPPORT', 'Sí. En Configuración › Accesos, al invitarlo elige «Solo este proyecto». Si no ves esa opción, avísanos.'],
    ],
  });
  fake.seed('demo-customer', {
    createdAt: '2026-10-06T15:40:00.000Z',
    subject: 'Las fotos del avance no aparecen en el informe',
    category: 'SOLVED',
    letters: [
      ['CUSTOMER', 'Subo las fotos del avance desde la obra, pero en el informe semanal no aparecen.'],
      ['SUPPORT', 'Gracias por avisar. Encontramos el problema en la generación del informe y ya está corregido: las fotos de esta semana aparecen en el informe nuevo.'],
      ['CUSTOMER', 'Confirmado, ya se ven. Gracias.'],
    ],
  });
  fake.seed('demo-customer', {
    createdAt: '2026-10-08T11:20:00.000Z',
    subject: 'Diferencia en la cubicación de hormigón',
    category: 'ON_HOLD',
    letters: [
      ['CUSTOMER', 'La cubicación de hormigón de la losa del piso 3 no coincide con la del plano.'],
      ['SUPPORT', 'Lo estamos revisando con el equipo técnico; te escribimos apenas tengamos el resultado.'],
    ],
  });
  fake.seed('demo-customer', {
    createdAt: '2026-10-11T14:20:00.000Z',
    subject: 'Error al exportar el presupuesto a Excel',
    category: 'OPEN',
    letters: [['CUSTOMER', 'Al exportar el presupuesto a Excel, las partidas con decimales salen redondeadas.']],
  });
  fake.seed('demo-customer', {
    createdAt: '2026-10-12T12:14:00.000Z',
    subject: 'No puedo subir el libro de obra desde el celular',
    category: 'WAITING_CUSTOMER',
    letters: [
      ['CUSTOMER', 'Al subir el libro de obra desde el celular la aplicación se queda cargando y después dice «No se pudo guardar».'],
      ['CUSTOMER', 'Desde el computador sí funciona. Pasa en la obra de Las Palmas y en la de Quilicura.'],
      ['SUPPORT', 'Gracias por el detalle. ¿Nos indicas qué versión de la aplicación tienes? La ves en Perfil › Acerca de.'],
      ['CUSTOMER', 'Tengo la 4.12.0 en Android. En el iPhone de mi jefe de obra pasa lo mismo.'],
      ['SUPPORT', 'Gracias. Vimos que el libro de obra de Las Palmas pesa más de 40 MB, sobre el límite de la aplicación. Estamos subiendo ese límite en la próxima versión.'],
      ['SUPPORT', 'Mientras tanto, ¿puedes probar subiendo el libro en dos partes, separando los anexos de fotos? Cuéntanos si así se guarda.'],
    ],
  });
  fake.seed('demo-customer', {
    createdAt: '2026-10-14T09:02:00.000Z',
    subject: 'Cambio de administrador de la cuenta',
    category: 'NEW',
    letters: [['CUSTOMER', 'Quiero que la administración de la cuenta pase a otra persona de la empresa.']],
  });
}
