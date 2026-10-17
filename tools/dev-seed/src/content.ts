/** Spanish-language dummy content (the product UI is es-first). Fictional people, companies and requests; nothing here is a real person or company. */

export type StatusCategoryName = 'NEW' | 'OPEN' | 'WAITING_CUSTOMER' | 'ON_HOLD' | 'SOLVED' | 'CLOSED';

export interface TicketTemplate {
  readonly subject: string;
  readonly body: string;
  /** Index into the topics of the product: the main topics first, then the subtopics (`topics.length + i`). */
  readonly topic: number;
}

export interface ProductBlueprint {
  readonly key: string;
  readonly name: string;
  readonly prefix: string;
  readonly topics: readonly string[];
  /** ADR-0042: the second level of the tree (service and problem), each under the main topic at `parent`. */
  readonly subtopics: ReadonlyArray<{ readonly parent: number; readonly name: string }>;
  readonly customStatus: { readonly name: string; readonly category: StatusCategoryName };
  readonly specialistTeams: readonly string[];
  readonly templates: readonly TicketTemplate[];
}

export const BLUEPRINTS: readonly ProductBlueprint[] = [
  {
    key: 'obras',
    name: 'Obras',
    prefix: 'OBR',
    topics: ['Presupuestos', 'Avance de obra', 'Órdenes de compra', 'Subcontratos', 'Bodega y materiales', 'Reportes'],
    subtopics: [
      { parent: 0, name: 'Cierre de etapas' },
      { parent: 0, name: 'Reasignación de partidas' },
      { parent: 1, name: 'Fotos del avance' },
    ],
    customStatus: { name: 'Esperando proveedor', category: 'ON_HOLD' },
    specialistTeams: ['Tecnología', 'Datos e integraciones'],
    templates: [
      { subject: 'No puedo cerrar el presupuesto de la etapa 2', body: 'Buenos días. Al intentar cerrar el presupuesto de la etapa 2 el sistema muestra un error de partidas sin código. Revisé las partidas y todas tienen código asignado. ¿Pueden ayudarme?', topic: 6 },
      { subject: 'El avance físico no coincide con el financiero', body: 'Hola, en el reporte semanal el avance físico de la obra aparece en 62% pero el financiero en 48%. Creo que falta cargar la última estimación de pago. Necesito entender cómo se calcula.', topic: 1 },
      { subject: 'Orden de compra duplicada en bodega', body: 'Tenemos dos órdenes de compra con el mismo número para el mismo proveedor. La bodega ya recibió material contra una de ellas y la otra quedó pendiente. ¿Cómo la anulamos sin perder el historial?', topic: 2 },
      { subject: 'Solicitud de alta de subcontrato', body: 'Necesitamos registrar un subcontrato nuevo de movimiento de tierras con retención del 5%. No encuentro la opción de retención en el formulario. Adjunto las bases por correo aparte.', topic: 3 },
      { subject: 'Stock negativo en la bodega central', body: 'El material de ferretería aparece con stock negativo desde el lunes. Se hicieron traspasos entre obras ese día. Necesito corregirlo antes del cierre de mes.', topic: 4 },
      { subject: 'Error al exportar el reporte de costos a Excel', body: 'Cuando exporto el reporte de costos por centro de costo se descarga un archivo vacío. Con el filtro de un solo mes sí funciona. Me ocurre desde ayer.', topic: 5 },
      { subject: 'Cómo reasignar partidas entre dos obras', body: 'Una parte del presupuesto de la obra Los Aromos corresponde a la obra Costanera. ¿Hay una forma de mover partidas sin volver a ingresarlas?', topic: 7 },
      { subject: 'Fotos del avance no se adjuntan', body: 'Desde el celular intento subir las fotos del avance semanal y la carga se queda al 90%. Probé con wifi y con datos. Con el computador sí funciona.', topic: 8 },
      { subject: 'Necesito el detalle de retenciones por subcontrato', body: 'Para la auditoría me piden el detalle de retenciones acumuladas por subcontrato. Hoy solo veo el total. ¿Existe algún reporte para eso?', topic: 3 },
      { subject: 'Cambio de aprobadores en órdenes de compra', body: 'Se fue una persona de adquisiciones y necesito cambiar el flujo de aprobación de órdenes de compra mayores a 5 millones. No encuentro dónde se configura.', topic: 2 },
    ],
  },
  {
    key: 'facturacion',
    name: 'Facturación',
    prefix: 'FAC',
    topics: ['Emisión de documentos', 'Notas de crédito', 'Conciliación bancaria', 'Impuestos y declaraciones', 'Folios y certificados'],
    subtopics: [
      { parent: 0, name: 'Rechazos del SII' },
      { parent: 0, name: 'Envío por correo' },
      { parent: 4, name: 'Certificado digital' },
    ],
    customStatus: { name: 'En conciliación', category: 'ON_HOLD' },
    specialistTeams: ['Tecnología', 'Onboarding'],
    templates: [
      { subject: 'La factura quedó rechazada por el SII', body: 'Emití una factura electrónica y el estado figura como rechazada, sin detalle del motivo. El cliente la necesita hoy. ¿Pueden indicarme qué falló?', topic: 5 },
      { subject: 'Emitir nota de crédito parcial', body: 'Necesito anular solo dos líneas de una factura de 15 ítems. Al crear la nota de crédito me obliga a anular el documento completo. ¿Hay otra forma?', topic: 1 },
      { subject: 'Diferencias en la conciliación del banco', body: 'Cargué la cartola de marzo y quedaron 14 movimientos sin conciliar, varios corresponden a pagos agrupados. Me gustaría saber cómo se asocian a varias facturas.', topic: 2 },
      { subject: 'Declaración mensual con montos distintos', body: 'El borrador de la declaración de IVA muestra un débito fiscal menor al libro de ventas. Sospecho que falta un documento del último día del mes.', topic: 3 },
      { subject: 'Se agotaron los folios de factura', body: 'Nos quedan pocos folios y la solicitud de nuevos rangos no avanza desde el panel. Necesitamos emitir con normalidad esta semana.', topic: 4 },
      { subject: 'Vence el certificado digital', body: 'El certificado de firma vence en diez días. ¿Cuál es el procedimiento para cargar el nuevo sin interrumpir la emisión?', topic: 7 },
      { subject: 'Cliente no recibe el correo con la factura', body: 'Varios clientes dicen que no les llega el correo con el documento. Revisé y la dirección está bien escrita. ¿Hay un registro de envíos?', topic: 6 },
      { subject: 'Ajustar el plan de cuentas de ventas', body: 'Queremos separar los ingresos por servicios de los de productos. ¿Se puede cambiar la cuenta contable por defecto sin afectar los documentos ya emitidos?', topic: 3 },
      { subject: 'Guía de despacho sin referencia', body: 'Al emitir la factura desde una guía de despacho no se copia la referencia a la orden de compra del cliente, y él la exige.', topic: 0 },
      { subject: 'Pagos duplicados en la conciliación', body: 'Un pago aparece dos veces en la cartola importada y la conciliación lo cuenta doble. ¿Cómo lo descarto?', topic: 2 },
    ],
  },
  {
    key: 'portal',
    name: 'Portal Clientes',
    prefix: 'POR',
    topics: ['Acceso y contraseñas', 'Perfil de usuario', 'Descarga de documentos', 'Notificaciones', 'Integración con ERP', 'Rendimiento'],
    subtopics: [],
    customStatus: { name: 'En pruebas', category: 'OPEN' },
    specialistTeams: ['Tecnología'],
    templates: [
      { subject: 'No puedo restablecer mi contraseña', body: 'Pido el correo de restablecimiento y nunca llega, ni a la carpeta de spam. Ya lo intenté tres veces esta mañana.', topic: 0 },
      { subject: 'Un usuario de mi empresa quedó bloqueado', body: 'Una persona de mi equipo falló varias veces la contraseña y ahora la cuenta aparece bloqueada. Necesita ingresar hoy para revisar un contrato.', topic: 0 },
      { subject: 'Actualizar el teléfono de contacto del perfil', body: 'Quiero cambiar el teléfono de contacto de mi empresa pero el campo aparece deshabilitado. ¿Quién puede modificarlo?', topic: 1 },
      { subject: 'No se descargan los estados de cuenta', body: 'Al hacer clic en descargar el estado de cuenta de enero el navegador queda cargando y no entrega el archivo. Pasa con dos navegadores.', topic: 2 },
      { subject: 'Notificaciones llegan duplicadas', body: 'Cada vez que se publica un documento recibimos dos correos idénticos. Somos tres personas en la empresa y a todos nos pasa.', topic: 3 },
      { subject: 'Sincronización con nuestro ERP desfasada', body: 'Los pedidos que cargamos en el ERP tardan más de seis horas en verse en el portal. Antes era casi inmediato.', topic: 4 },
      { subject: 'El portal está muy lento por las tardes', body: 'Entre las 15 y las 18 horas las pantallas demoran más de diez segundos en cargar. Por la mañana funciona bien.', topic: 5 },
      { subject: 'Agregar un segundo administrador', body: 'Queremos que otra persona de la empresa pueda gestionar los usuarios del portal. ¿Se puede asignar ese permiso?', topic: 1 },
      { subject: 'Error 500 al abrir mis pedidos', body: 'Desde ayer la sección Mis pedidos muestra un error inesperado. El resto del portal funciona. Adjunto la hora aproximada del fallo.', topic: 5 },
      { subject: 'Cambiar el correo que recibe las alertas', body: 'Las alertas llegan a un correo de una persona que ya no trabaja con nosotros. Necesitamos cambiarlo por uno genérico.', topic: 3 },
    ],
  },
];

export const SPAM_TEMPLATES: readonly Pick<TicketTemplate, 'subject' | 'body'>[] = [
  { subject: 'Gane dinero rápido desde su casa', body: 'Oferta exclusiva solo por hoy: inversión mínima, ganancias garantizadas. Responda este mensaje para recibir el enlace de registro.' },
  { subject: 'Último aviso: su cuenta será suspendida', body: 'Confirme sus datos en el siguiente enlace para evitar la suspensión inmediata de su cuenta y reciba un premio sorpresa.' },
];

export const AUTOMATED_TEMPLATES: readonly Pick<TicketTemplate, 'subject' | 'body'>[] = [
  { subject: 'Respuesta automática: fuera de la oficina', body: 'Estimado remitente, me encuentro fuera de la oficina hasta el lunes con acceso limitado al correo. Este es un mensaje automático.' },
  { subject: 'No se pudo entregar el mensaje', body: 'Este es un aviso automático del servidor de correo: el mensaje enviado a la dirección indicada no pudo ser entregado.' },
];

export const NOT_SUPPORT_TEMPLATES: readonly Pick<TicketTemplate, 'subject' | 'body'>[] = [
  { subject: 'Consulta comercial por precios', body: 'Hola, somos una empresa que evalúa contratar el sistema para una nueva sucursal. ¿Con quién puedo conversar para conocer los planes y precios?' },
  { subject: 'Quiero postular a una vacante', body: 'Buenas tardes, les escribo para consultar si tienen cargos disponibles en el área de desarrollo. Adjunto mi currículum por otro correo.' },
];

export const INTERNAL_NOTES: readonly string[] = [
  'Revisé el caso con el cliente por teléfono; queda pendiente que confirme el dato.',
  'Reproduje el problema en el ambiente de pruebas. Es consistente con lo que describe.',
  'Parece relacionado con el último despliegue. Consulto con el equipo técnico.',
  'El cliente ya tuvo un caso parecido el mes pasado; revisar el historial antes de responder.',
  'Pendiente de respuesta del cliente. Si no contesta en tres días, cerrar con aviso.',
  'Se prioriza por cierre de mes del cliente.',
  'Cliente con contrato vigente; no requiere aprobación comercial.',
  'Dejé una nota para el turno de la tarde con los pasos que faltan.',
];

export const FIRST_NAMES: readonly string[] = ['Camila', 'Matías', 'Valentina', 'Sebastián', 'Francisca', 'Nicolás', 'Constanza', 'Tomás', 'Javiera', 'Diego', 'Catalina', 'Felipe', 'Daniela', 'Ignacio', 'Antonia', 'Joaquín'];
export const LAST_NAMES: readonly string[] = ['González', 'Muñoz', 'Rojas', 'Díaz', 'Pérez', 'Soto', 'Contreras', 'Silva', 'Martínez', 'Sepúlveda', 'Morales', 'Rodríguez', 'López', 'Fuentes', 'Hernández', 'Torres'];

export const COMPANY_NAMES: readonly string[] = [
  'Constructora Andes',
  'Inmobiliaria Los Aromos',
  'Ingeniería Pacífico',
  'Grupo Maitén',
  'Servicios Cordillera',
  'Transportes Austral',
  'Comercial Llanquihue',
  'Distribuidora del Sur',
  'Clínica Valle Verde',
  'Fundación Horizonte',
];

/** The words of an escalation between the help desk and a specialist team (ADR-0055): internal, never seen by the customer. */
export interface EscalationWords {
  readonly reason: string;
  readonly summary: string;
  readonly question: string;
  readonly answer: string;
  readonly specialistNote: string;
  readonly deskNote: string;
  readonly resolution: string;
  readonly returnReason: string;
  readonly redirectReason: string;
}

export const ESCALATION_WORDS: readonly EscalationWords[] = [
  {
    reason: 'Error que no podemos resolver desde la mesa de ayuda.',
    summary: 'El cliente reporta un error al guardar. Lo reproduje en pruebas y no es un problema de configuración.',
    question: '¿Desde qué fecha ocurre y en qué navegador?',
    answer: 'Desde el lunes, en Chrome y en Edge. El cliente lo confirmó por teléfono.',
    specialistNote: 'Revisando los registros del servicio; parece un cambio del último despliegue.',
    deskNote: 'El cliente pide una estimación de cuándo estará resuelto.',
    resolution: 'Se corrigió la validación que fallaba. El cliente ya puede guardar.',
    returnReason: 'Es un tema de permisos que la mesa de ayuda puede ajustar desde el panel.',
    redirectReason: 'Corresponde a la integración de datos, no a la aplicación.',
  },
  {
    reason: 'Necesitamos que revisen los datos en la base.',
    summary: 'Hay registros duplicados después de una importación. El cliente necesita corregirlos antes del cierre.',
    question: '¿El cliente tiene el archivo original de la importación?',
    answer: 'Sí, lo envió por correo y lo dejé en el ticket como nota interna.',
    specialistNote: 'Encontré el origen de los duplicados; preparo la corrección.',
    deskNote: 'Agrego contexto: el cliente ya intentó importar dos veces.',
    resolution: 'Se eliminaron los duplicados y se ajustó la importación para que no se repita.',
    returnReason: 'El caso se resuelve con la guía de importación; no requiere cambios.',
    redirectReason: 'La importación la mantiene el otro equipo.',
  },
  {
    reason: 'Posible falla del servicio en horas de alta carga.',
    summary: 'Varios clientes reportan lentitud por las tardes. Adjunto los horarios aproximados en el ticket.',
    question: '¿Hay más clientes afectados además de este?',
    answer: 'Dos clientes más reportaron lo mismo esta semana.',
    specialistNote: 'Estamos midiendo los tiempos de respuesta en ese horario.',
    deskNote: 'Avisé al cliente que el equipo técnico lo está revisando.',
    resolution: 'Se ajustó la capacidad del servicio en el horario de mayor uso.',
    returnReason: 'No logramos reproducirlo; pedir más detalles al cliente y derivar de nuevo si sigue.',
    redirectReason: 'La lentitud viene de la sincronización con sistemas externos.',
  },
];
