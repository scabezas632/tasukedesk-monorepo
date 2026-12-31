import type { ArticleCaptions, ArticleScreen, AskedQuestion, CourseImage, OfferedArticle, OfferedCaptions, ShownArticleVideo } from '@tasuke/sdk';

/** A published article of the fictional product. Its images are not said apart: every one its text names is `DEMO_PICTURE`. */
export interface DemoArticle extends OfferedArticle {
  readonly text: string;
  /** The topic it is in, the last four digits of its id in `DEMO_TOPICS`; `null` when all of its topics are archived. */
  readonly topic: string | null;
  readonly video: ShownArticleVideo | null;
  /** ADR-0189: the screen of the fictional product that it explains. */
  readonly screen: ArticleScreen | null;
}

/** A 640 × 320 drawing in place of a photo of the screen. */
export const DEMO_PICTURE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="320" viewBox="0 0 320 160"><rect width="320" height="160" fill="#c7d2fe"/><rect x="24" y="24" width="200" height="16" rx="8" fill="#1e3a8a"/><rect x="24" y="60" width="272" height="12" rx="6" fill="#818cf8"/><rect x="24" y="86" width="240" height="12" rx="6" fill="#818cf8"/></svg>';

/** The cover of the one video, as wide for its height as the video is. */
export const DEMO_COVER =
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 320 180"><rect width="320" height="180" fill="#c7d2fe"/><path d="M0 148h320v32H0z" fill="#a5b4fc"/><path d="M40 148V72h44v76M96 148V48h52v100M40 96h44M40 122h44M96 74h52M96 98h52M96 122h52M96 48 60 60h140" fill="none" stroke="#818cf8" stroke-width="4"/><rect x="216" y="24" width="72" height="140" rx="10" fill="#1e3a8a"/><rect x="222" y="34" width="60" height="120" rx="4" fill="#fff"/><path d="M230 52h44M230 68h36M230 84h40" stroke="#818cf8" stroke-width="6" stroke-linecap="round"/><rect x="230" y="130" width="44" height="14" rx="4" fill="#1e3a8a"/></svg>';

/** The name the fictional product gives its academy (ADR-0170 §8). */
export const DEMO_ACADEMY = 'Academia Obra Pro';

const id = (last: string): string => `0198f0c1-7b2e-7c3a-9d41-00000000${last}`;
/** The one image. */
export const DEMO_IMAGE = id('e101');
/** The one video: `demo-video.webm`, which the development server serves as its three versions. */
export const DEMO_VIDEO = { id: id('e201'), duration: 12, coverId: id('e102') } as const;

const article = (last: string, topic: string | null, title: string, summary: string, text: string, language: DemoArticle['language'] = 'es', video: DemoArticle['video'] = null, screen: DemoArticle['screen'] = null): DemoArticle => ({ id: id(last), topic, title, summary, text, language, video, screen });

/** With one of each thing an article can have. */
const recover = [
  'La aplicación te pide iniciar sesión otra vez cuando **cambias de teléfono** o pasan 30 días. Tus registros no se pierden: siguen en la obra y vuelven a aparecer apenas entras.',
  '## Antes de empezar',
  '1. Abre *Perfil › Acerca de* y mira tu versión.\n2. Actualiza si es anterior a la `4.12.0`.',
  `![La pantalla de Perfil](attachment:${DEMO_IMAGE})`,
  '| Rol | Puede invitar | Puede cambiar el correo | Ve las facturas de la empresa |\n| --- | --- | --- | --- |\n| Administrador | Sí | Sí | Sí |\n| Jefe de obra | Sí | No | No |',
  '## Pide un código nuevo',
  'En la pantalla de inicio elige **Olvidé mi acceso** y escribe el correo con el que te invitaron. El código llega en menos de un minuto y vale por una hora.',
  '> [!WARNING]\n> Si el correo cambió, pide que te inviten de nuevo.',
  '> [!TIP]\n> Guarda tu clave en el teléfono.',
  '## Si el código no llega',
  'Revisa la carpeta de correo no deseado. Si tampoco está ahí, pide a quien administra la obra que confirme tu correo.',
  'Más detalles en [la guía de acceso](https://example.test/guia).',
].join('\n\n');

/** The one video heard in English: the same file, which has no sound. */
export const DEMO_AUDIO = { language: 'en', id: id('e202') } as const;

/** The subtitles of the one video, in each language it has them in. */
export const DEMO_CAPTIONS: ReadonlyArray<OfferedCaptions & ArticleCaptions> = [
  { language: 'es', id: '0198f0c1-7b2e-7c3a-9d41-00000000f003', cues: [{ start: 0, end: 4000, text: 'Abre la obra y entra a Documentos.' }, { start: 4000, end: 8000, text: 'Elige Subir y busca el archivo:\nun plano, un presupuesto o una foto.' }, { start: 8000, end: 12_000, text: 'Espera a que diga «Guardado».' }] },
  { language: 'en', id: '0198f0c1-7b2e-7c3a-9d41-00000000f004', cues: [{ start: 0, end: 4000, text: 'Open the site and go to Documents.' }, { start: 4000, end: 8000, text: 'Choose Upload and pick the file:\na drawing, a budget or a photo.' }, { start: 8000, end: 12_000, text: 'Wait until it says “Saved”.' }] },
];

/** What its video says, written under it. */
const upload = [
  '1. Abre la obra y entra en **Documentos**.\n2. Elige *Subir* y busca el archivo.\n3. Espera a que diga «Guardado» antes de salir.',
].join('\n\n');

/** What the fictional product publishes for its customers (ADR-0170 §1). Fictional content only. */
export const DEMO_ARTICLES: readonly DemoArticle[] = [
  article('e001', '0005', 'Recuperar el acceso a la aplicación', 'Qué hacer cuando la aplicación te pide iniciar sesión otra vez.', recover),
  article('e002', '0005', 'Usuario no encontrado al ingresar', 'Revisa el correo con el que te invitaron.', 'Ingresa con el correo que recibió la invitación.\n\nSi tienes más de uno, pide a quien administra tu cuenta que te diga con cuál estás registrado.'),
  article('e003', '0005', 'Change the e-mail you sign in with', 'Ask who administers your account.', 'Only an administrator can change it, in *Configuration › People*.', 'en'),
  article('e004', '0004', 'Subir el libro de obra desde el celular', 'Los pasos para subirlo y el tamaño que admite la aplicación.', upload, 'es', DEMO_VIDEO, { name: 'Documentos', url: 'https://example.com/documentos' }),
  article('e005', '0004', 'Qué hacer cuando un archivo no termina de subir', 'Las tres causas más comunes: la señal, el tamaño y el espacio del teléfono.', 'Prueba primero con otra red. Si pesa más de 40 MB, divídelo en partes.'),
  article('e006', '0001', 'Instalar la aplicación en tu teléfono', 'Dónde descargarla y qué versiones de Android y iPhone admite.', 'Busca «Obra Pro» en la tienda de tu teléfono.'),
  article('e007', '0001', 'Trabajar sin conexión en la obra', 'Qué puedes registrar sin señal y cuándo se envía.', 'Lo que registras sin señal se envía solo cuando el teléfono vuelve a tenerla.'),
  article('e008', '0002', 'Descargar una factura', 'Encuentra las facturas de tu empresa y descárgalas en PDF.', 'Las facturas están en **Configuración › Facturación**.'),
  article('e009', '0002', 'Cambiar los datos de facturación', 'Quién puede cambiarlos y desde cuándo valen.', 'Los cambios valen desde la próxima factura.'),
  article('e010', '0003', 'Crear un presupuesto desde una plantilla', 'Parte de un presupuesto anterior en vez de empezar de cero.', 'En **Presupuestos**, elige *Nuevo desde plantilla*.', 'es', null, { name: 'Presupuestos', url: 'https://example.com/presupuestos' }),
  article('e011', '0006', 'Exportar un presupuesto a Excel sin perder los decimales', 'Cómo elegir el formato de los números antes de exportar.', 'Antes de exportar, marca **Todos los decimales**.'),
  article('e012', null, 'Cómo leer el avance financiero', 'Qué compara y por qué puede diferir del avance físico.', 'El avance financiero compara lo pagado con el total del contrato.'),
];

/** A course of the fictional product (ADR-0170 §5): its articles by the last four digits of their ids, in order. */
export interface DemoCourse {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** Who it is for (ADR-0178 §2); left out in one that does not say it. */
  readonly audience?: string;
  readonly articles: readonly string[];
  /** Its sections (ADR-0177 §2), which cover `articles` in their order; left out in a course without them. */
  readonly sections?: ReadonlyArray<{ readonly title: string; readonly articles: readonly string[] }>;
  /** Whether finishing it gives a certificate (§7). */
  readonly certificate: boolean;
  /** The image that was chosen for it (ADR-0182 §2); left out in one with the automatic drawing. */
  readonly image?: CourseImage;
}

export const DEMO_COURSES: readonly DemoCourse[] = [
  { id: id('f001'), title: 'Primeros pasos en la obra', description: 'Instala la aplicación y registra tu primer día, también sin señal.', audience: 'Para quien registra el día a día en terreno', articles: ['e006', 'e001', 'e007', 'e004'], certificate: true, sections: [
    { title: 'Antes de empezar', articles: ['e006'] },
    { title: 'Tu primer día', articles: ['e001', 'e007'] },
    { title: 'Cuando no hay señal', articles: ['e004'] },
  ] },
  { id: id('f002'), title: 'Presupuestos de principio a fin', description: 'Desde la plantilla hasta el archivo que recibe tu cliente.', articles: ['e010', 'e011'], certificate: true, image: { kind: 'DRAWING', drawing: 'CALCULATION' } },
];

/** A path of courses (ADR-0177 §3), by the last four digits of the id of each. */
export interface DemoLearningPath {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly courses: readonly string[];
  readonly certificate: boolean;
}

export const DEMO_LEARNING_PATHS: readonly DemoLearningPath[] = [
  { id: id('b001'), title: 'De la obra al presupuesto', description: 'Primero registra la obra y después prepara los presupuestos que recibe tu cliente.', courses: ['f001', 'f002'], certificate: true },
  { id: id('b002'), title: 'Solo presupuestos', description: 'Lo necesario para preparar presupuestos.', courses: ['f002'], certificate: false },
];

/** A question of an exam (ADR-0170 §6), with what is right in it. */
export interface DemoQuestion extends Pick<AskedQuestion, 'kind' | 'text'> {
  /** None in one of true or false. */
  readonly options: readonly string[];
  /** The options that are right, or `TRUE` or `FALSE`. */
  readonly right: readonly string[];
  /** The last four digits of the article where it is reviewed. */
  readonly review: string;
}

export interface DemoExam {
  /** The article it completes, or the course it ends. */
  readonly of: string;
  readonly passMark: number;
  /** Whether passing that of an article gives a certificate (§7). */
  readonly certificate: boolean;
  readonly questions: readonly DemoQuestion[];
}

const trueOrFalse = (text: string, right: 'TRUE' | 'FALSE', review: string): DemoQuestion => ({ kind: 'TRUE_FALSE', text, options: [], right: [right], review });

export const DEMO_EXAMS: readonly DemoExam[] = [
  {
    of: id('f001'),
    passMark: 75,
    certificate: false,
    questions: [
      {
        kind: 'ONE',
        text: '¿Cuándo se envía lo que registras sin señal?',
        options: ['Nunca: hay que registrarlo otra vez', 'Solo, cuando el teléfono vuelve a tener señal', 'Al cerrar la obra'],
        right: ['Solo, cuando el teléfono vuelve a tener señal'],
        review: 'e007',
      },
      { kind: 'SEVERAL', text: '¿Quiénes pueden invitar a otras personas?', options: ['Administrador', 'Cualquier persona de la obra', 'Jefe de obra'], right: ['Administrador', 'Jefe de obra'], review: 'e001' },
      trueOrFalse('Conviene esperar a que diga «Guardado» antes de salir de Documentos.', 'TRUE', 'e004'),
      trueOrFalse('La aplicación recuerda tu sesión aunque cambies de teléfono.', 'FALSE', 'e001'),
    ],
  },
  {
    of: id('e009'),
    passMark: 100,
    certificate: true,
    questions: [
      { kind: 'ONE', text: '¿Desde cuándo valen los datos nuevos?', options: ['Desde el mismo día', 'Desde la próxima factura', 'Desde el año siguiente'], right: ['Desde la próxima factura'], review: 'e009' },
      trueOrFalse('Las facturas anteriores se corrigen solas.', 'FALSE', 'e009'),
    ],
  },
];
