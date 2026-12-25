import type { OfferedArticle } from '@tasuke/sdk';

/** A published article of the fictional product. Its images are not said apart: every one an article names is `DEMO_PICTURE`. */
export interface DemoArticle extends OfferedArticle {
  readonly text: string;
  /** The topic it is in, the last four digits of its id in `DEMO_TOPICS`; `null` when all of its topics are archived. */
  readonly topic: string | null;
}

/** A 640 × 320 drawing in place of a photo of the screen. */
export const DEMO_PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 320 160"><rect width="320" height="160" fill="#c7d2fe"/><rect x="24" y="24" width="200" height="16" rx="8" fill="#1e3a8a"/><rect x="24" y="60" width="272" height="12" rx="6" fill="#818cf8"/><rect x="24" y="86" width="240" height="12" rx="6" fill="#818cf8"/></svg>';

/** The name the fictional product gives its academy (ADR-0170 §8). */
export const DEMO_ACADEMY = 'Academia Obra Pro';

const id = (last: string): string => `0198f0c1-7b2e-7c3a-9d41-00000000${last}`;
/** The one image. */
export const DEMO_IMAGE = id('e101');
/** The one video: `demo-video.webm`, which the development server serves as its three versions. */
export const DEMO_VIDEO = { id: id('e201'), duration: 12 } as const;

const article = (last: string, topic: string | null, title: string, summary: string, text: string, language: DemoArticle['language'] = 'es'): DemoArticle => ({ id: id(last), topic, title, summary, text, language });

/** With one of each thing an article can have. */
const recover = [
  'La aplicación te pide iniciar sesión otra vez cuando **cambias de teléfono** o pasan 30 días.',
  '## Antes de empezar',
  '1. Abre *Perfil › Acerca de* y mira tu versión.\n2. Actualiza si es anterior a la `4.12.0`.',
  `![La pantalla de Perfil](attachment:${DEMO_IMAGE})`,
  '| Rol | Puede invitar | Puede cambiar el correo | Ve las facturas de la empresa |\n| --- | --- | --- | --- |\n| Administrador | Sí | Sí | Sí |\n| Jefe de obra | Sí | No | No |',
  '> [!WARNING]\n> Si el correo cambió, pide que te inviten de nuevo.',
  '> [!TIP]\n> Guarda tu clave en el teléfono.',
  'Más detalles en [la guía de acceso](https://example.test/guia).',
].join('\n\n');

/** With a video, and what it says written under it. */
const upload = [
  `![Cómo subir el libro de obra](video:${DEMO_VIDEO.id})`,
  '1. Abre la obra y entra en **Documentos**.\n2. Elige *Subir* y busca el archivo.\n3. Espera a que diga «Guardado» antes de salir.',
].join('\n\n');

/** What the fictional product publishes for its customers (ADR-0170 §1). Fictional content only. */
export const DEMO_ARTICLES: readonly DemoArticle[] = [
  article('e001', '0005', 'Recuperar el acceso a la aplicación', 'Qué hacer cuando la aplicación te pide iniciar sesión otra vez.', recover),
  article('e002', '0005', 'Usuario no encontrado al ingresar', 'Revisa el correo con el que te invitaron.', 'Ingresa con el correo que recibió la invitación.\n\nSi tienes más de uno, pide a quien administra tu cuenta que te diga con cuál estás registrado.'),
  article('e003', '0005', 'Change the e-mail you sign in with', 'Ask who administers your account.', 'Only an administrator can change it, in *Configuration › People*.', 'en'),
  article('e004', '0004', 'Subir el libro de obra desde el celular', 'Los pasos para subirlo y el tamaño que admite la aplicación.', upload),
  article('e005', '0004', 'Qué hacer cuando un archivo no termina de subir', 'Las tres causas más comunes: la señal, el tamaño y el espacio del teléfono.', 'Prueba primero con otra red. Si pesa más de 40 MB, divídelo en partes.'),
  article('e006', '0001', 'Instalar la aplicación en tu teléfono', 'Dónde descargarla y qué versiones de Android y iPhone admite.', 'Busca «Obra Pro» en la tienda de tu teléfono.'),
  article('e007', '0001', 'Trabajar sin conexión en la obra', 'Qué puedes registrar sin señal y cuándo se envía.', 'Lo que registras sin señal se envía solo cuando el teléfono vuelve a tenerla.'),
  article('e008', '0002', 'Descargar una factura', 'Encuentra las facturas de tu empresa y descárgalas en PDF.', 'Las facturas están en **Configuración › Facturación**.'),
  article('e009', '0002', 'Cambiar los datos de facturación', 'Quién puede cambiarlos y desde cuándo valen.', 'Los cambios valen desde la próxima factura.'),
  article('e010', '0003', 'Crear un presupuesto desde una plantilla', 'Parte de un presupuesto anterior en vez de empezar de cero.', 'En **Presupuestos**, elige *Nuevo desde plantilla*.'),
  article('e011', '0006', 'Exportar un presupuesto a Excel sin perder los decimales', 'Cómo elegir el formato de los números antes de exportar.', 'Antes de exportar, marca **Todos los decimales**.'),
  article('e012', null, 'Cómo leer el avance financiero', 'Qué compara y por qué puede diferir del avance físico.', 'El avance financiero compara lo pagado con el total del contrato.'),
];

/** A path of the fictional product (ADR-0170 §5): its articles by the last four digits of their ids, in order. */
export interface DemoPath {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly articles: readonly string[];
}

export const DEMO_PATHS: readonly DemoPath[] = [
  { id: id('f001'), title: 'Primeros pasos en la obra', description: 'Instala la aplicación y registra tu primer día, también sin señal.', articles: ['e006', 'e001', 'e007', 'e004'] },
  { id: id('f002'), title: 'Presupuestos de principio a fin', description: 'Desde la plantilla hasta el archivo que recibe tu cliente.', articles: ['e010', 'e011'] },
];
