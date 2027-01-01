import type { DoctorCheck, Facts } from './doctor-finding.js';

/**
 * What the operator reads: the report of `doctor` is for the person installing Tasuke Desk, so its text is Spanish (docs/13, docs/15), kept apart from the code in
 * this table. Every code is English and stable (the machine summary and the docs name it). A problem (warn or fail) always says its cause and its fix in one line each.
 */

/** The title of each check in the report. */
export const CHECK_TITLES: Readonly<Record<DoctorCheck, string>> = {
  configuration: 'Configuración',
  secrets: 'Claves generadas',
  mongodb: 'MongoDB',
  databases: 'Bases de datos',
  migrations: 'Migraciones',
  clock: 'Reloj',
  attachments: 'Adjuntos',
  antivirus: 'Antivirus',
  erasures: 'Personas eliminadas',
  videos: 'Videos de artículos',
  captions: 'Subtítulos de los videos',
  'sign-in': 'Ingreso de agentes',
  mailboxes: 'Casillas de correo',
  'public-url': 'Dirección pública',
  'customer-public-url': 'Dirección para clientes',
  'status-public-urls': 'Dominios de las páginas de estado',
  'academy-public-urls': 'Dominios de los portales de la academia',
  widget: 'Widget',
};

type Text = (facts: Facts) => string;

export interface NoteMessage {
  readonly text: Text;
}

export interface ProblemMessage {
  readonly text: Text;
  readonly cause: Text;
  readonly fix: Text;
}

/** A fact as text; `?` when the finding did not carry it (never `undefined` in front of an operator). */
function show(facts: Facts, key: string): string {
  const value = facts[key];
  if (value === undefined) return '?';
  return Array.isArray(value) ? value.join(', ') : String(value);
}

const fixed =
  (text: string): Text =>
  () =>
    text;

/** Outcomes that need nothing from the operator: passed checks and skipped ones. */
export const NOTES = {
  CONFIG_VALID: { text: fixed('Las variables de entorno son válidas: son las mismas reglas con las que arranca la API.') },
  SECRETS_PRESENT: { text: fixed('Las claves generadas están presentes y bien formadas (sus valores no se muestran).') },
  MONGO_READY: { text: (f) => `MongoDB ${show(f, 'version')} responde como replica set ${show(f, 'replicaSet')} en ${show(f, 'latencyMs')} ms y una transacción de prueba funciona.` },
  DATABASE_WRITABLE: { text: (f) => `La base ${show(f, 'database')} admite escribir, leer y borrar con el usuario configurado.` },
  MIGRATIONS_UP_TO_DATE: { text: (f) => `Las migraciones de datos están al día (${show(f, 'applied')} registradas).` },
  CLOCK_IN_SYNC: { text: (f) => `El reloj coincide con el de MongoDB (diferencia de ${show(f, 'skewMs')} ms).` },
  ATTACHMENT_STORE_READY: {
    text: (f) =>
      f['previousStore'] === undefined
        ? `El almacén de adjuntos (${show(f, 'store')}) permite escribir, leer y borrar.`
        : `El almacén de adjuntos (${show(f, 'store')}) y el anterior (${show(f, 'previousStore')}), del que se leen los adjuntos aún no copiados, permiten escribir, leer y borrar.`,
  },
  ANTIVIRUS_READY: {
    text: (f) => `${show(f, 'antivirus')} detecta el archivo de prueba, avisa cuando no puede analizar un archivo y tiene firmas de hace ${show(f, 'signatureDays')} días.`,
  },
  ANTIVIRUS_OFF: { text: fixed('Sin antivirus (MALWARE_SCANNER): los adjuntos no se analizan.') },
  ERASURES_NONE: { text: fixed('Todavía no se eliminaron los datos de ninguna persona: no hay nada que volver a eliminar si se restaura un respaldo.') },
  ERASURE_REGISTER_READY: { text: (f) => `El registro de los datos eliminados (${show(f, 'erasures')}) está copiado en el almacén de adjuntos, fuera de la base.` },
  ARTICLE_VIDEO_STORE_READY: {
    text: (f) =>
      `El almacén de videos (${show(f, 'store')}) permite subir, leer y borrar con direcciones temporales${
        f['panel'] === undefined ? '. Sin PUBLIC_URL no se comprueba si el panel puede subirlos (la regla CORS del bucket).' : `, y el panel (${show(f, 'panel')}) puede subirlos y leerlos.`
      }`,
  },
  ARTICLE_VIDEOS_OFF: { text: fixed('Sin almacén de videos (ARTICLE_VIDEO_STORE): los artículos no los llevan.') },
  CAPTION_GENERATOR_READY: {
    text: (f) =>
      `${show(f, 'service')} acepta lo que la API le pide para escribir los subtítulos. Que Amazon no use los audios para mejorar su servicio se pide en AWS Organizations, y desde aquí no se puede comprobar (docs/13, «Subtítulos de los videos»).`,
  },
  CAPTION_GENERATOR_OFF: { text: fixed('Sin servicio que escriba los subtítulos de los videos (ARTICLE_CAPTIONS_GENERATOR): se suben en un archivo.') },
  PROVIDER_DISCOVERED: {
    text: (f) => `El proveedor ${show(f, 'provider')} publica su documento de descubrimiento. Las direcciones de retorno de abajo deben estar autorizadas en su cliente OAuth (Google Cloud).`,
  },
  PROVIDER_BRIDGE: { text: (f) => `El proveedor puente ${show(f, 'provider')} está configurado (no tiene documento de descubrimiento que comprobar).` },
  PUBLIC_URL_READY: { text: (f) => `${show(f, 'publicUrl')} resuelve en DNS y su certificado cubre ${show(f, 'host')} (vence el ${show(f, 'expiresAt')}).` },
  PUBLIC_URL_LOCAL: { text: (f) => `${show(f, 'publicUrl')} es una dirección de esta máquina (kubectl port-forward): no hay DNS ni certificado que comprobar.` },
  PUBLIC_URL_UNSET: { text: fixed('PUBLIC_URL no está configurada (panel y API en dos nombres): la dirección pública no se comprueba.') },
  CUSTOMER_PUBLIC_URL_UNSET: { text: fixed('Sin dirección para clientes (CUSTOMER_PUBLIC_URL): las páginas públicas (certificados y páginas de estado) responden en la dirección de la instalación.') },
  STATUS_PUBLIC_URLS_UNSET: { text: fixed('Sin dominios para las páginas de estado (STATUS_PUBLIC_URLS): responden en la dirección para clientes y, si no hay, en la de la instalación.') },
  ACADEMY_PUBLIC_URLS_UNSET: { text: fixed('Sin dominios para los portales de la academia (ACADEMY_PUBLIC_URLS): uno de ellos puede usar la dirección para clientes, si hay.') },
  GMAIL_CLIENT_CONFIGURED: {
    text: fixed('El cliente OAuth de Gmail está configurado (su secreto no se muestra). La dirección de retorno de abajo debe estar autorizada en ese cliente (Google Cloud).'),
  },
  GMAIL_CLIENT_SAVED: {
    text: fixed('El cliente OAuth de Gmail es el guardado desde el panel (Organización › Instalación; su secreto no se muestra). La dirección de retorno de abajo debe estar autorizada en ese cliente (Google Cloud).'),
  },
  MAILBOXES_STATUS: {
    text: (f) =>
      `Casillas: ${show(f, 'connected')} conectadas, ${show(f, 'notConnected')} sin conectar, ${show(f, 'disconnected')} desconectadas (${show(f, 'readOnly')} en solo lectura). Se conectan en el panel: Organización › Casillas de correo.`,
  },
  GMAIL_NOT_CONFIGURED: { text: fixed('Sin cliente OAuth de Gmail (GMAIL_OAUTH_CLIENT_ID): el canal de correo está apagado y no hay casillas registradas.') },
  WIDGET_BUNDLE_READY: {
    text: (f) => {
      const encodings = Array.isArray(f['encodings']) && f['encodings'].length > 0 ? `precomprimido (${show(f, 'encodings')})` : 'sin precomprimir';
      const versioned = f['version'] === undefined ? 'sin la dirección versionada (falta TASUKE_VERSION con una versión publicada)' : `también en /v1/widget/${show(f, 'version')}/${show(f, 'file')}`;
      return `La API sirve ${show(f, 'file')} en /v1/widget/${show(f, 'file')} desde ${show(f, 'directory')}, ${encodings}, y ${versioned}.`;
    },
  },
  SKIPPED_NO_DATABASE: { text: fixed('Omitido: necesita una conexión a MongoDB que funcione (ver MongoDB).') },
  SKIPPED_INVALID_CONFIGURATION: { text: fixed('Omitido: la configuración que necesita no es válida (ver Configuración).') },
} as const satisfies Record<string, NoteMessage>;

/** Outcomes the operator must act on (fail) or should look at (warn). */
export const PROBLEMS = {
  ANTIVIRUS_UNAVAILABLE: {
    text: (f) => `${show(f, 'antivirus')} no responde: los archivos que llegan por correo quedan retenidos y nadie puede adjuntar otros.`,
    cause: fixed('El antivirus está apagado, todavía carga sus firmas (hasta un par de minutos), se quedó sin memoria o la red no deja llegar a él.'),
    fix: fixed('Revise que esté en marcha y que tenga sus 4 GiB de memoria, y CLAMAV_HOST y CLAMAV_PORT (docs/13, «Antivirus»). Al volver, analiza solo lo retenido.'),
  },
  ANTIVIRUS_DETECTS_NOTHING: {
    text: (f) => `${show(f, 'antivirus')} no detectó EICAR, el archivo de prueba que todo antivirus detecta.`,
    cause: fixed('No tiene sus firmas, o las que tiene están incompletas.'),
    fix: fixed('Revise en sus registros la descarga de las firmas (freshclam necesita salir a database.clamav.net) y reinícielo.'),
  },
  ANTIVIRUS_HIDES_LOCKED_FILES: {
    text: (f) => `${show(f, 'antivirus')} da por limpio un archivo con contraseña, que no puede abrir: nadie vería el aviso «No se pudo analizar».`,
    cause: fixed('A su configuración le falta AlertEncrypted, que no viene encendido.'),
    fix: fixed('Ponga «AlertEncrypted yes» y «AlertExceedsMax yes» en su clamd.conf y reinícielo (docs/13, «Antivirus»).'),
  },
  ANTIVIRUS_SIGNATURES_OLD: {
    text: (f) => `Las firmas de ${show(f, 'antivirus')} tienen ${show(f, 'signatureDays')} días: no conoce lo que salió después.`,
    cause: fixed('No las está descargando: salen nuevas cada día.'),
    fix: fixed('Revise freshclam en sus registros: necesita salir a database.clamav.net por HTTPS.'),
  },
  ANTIVIRUS_SIGNATURES_UNKNOWN: {
    text: (f) => `${show(f, 'antivirus')} no dice de cuándo son sus firmas.`,
    cause: fixed('Todavía no tiene firmas diarias, o no es la versión que se espera.'),
    fix: fixed('Revise freshclam en sus registros y vuelva a ejecutar el diagnóstico.'),
  },
  ERASURES_TO_REAPPLY: {
    text: (f) => `Volvieron datos que se habían eliminado a pedido de su titular (${show(f, 'erasures')} eliminaciones).`,
    cause: fixed('Se restauró un respaldo de la base anterior a esas eliminaciones.'),
    fix: fixed('Ejecute el rol `privacy reapply` antes de abrir el servicio (docs/14, «Restauración»): vuelve a eliminarlos en todas las organizaciones.'),
  },
  ERASURES_NOT_COPIED: {
    text: (f) => `El registro de los datos eliminados no tiene su copia al día fuera de la base (faltan ${show(f, 'erasures')}).`,
    cause: fixed('El archivo del registro no está en el almacén de adjuntos, o es anterior a las últimas eliminaciones.'),
    fix: fixed('Ejecute el rol `privacy reapply`: escribe la copia que falta, y no toca una eliminación que quedó a medias en esta base.'),
  },
  ERASURE_REGISTER_IN_DATABASE: {
    text: (f) => `El registro de los datos eliminados (${show(f, 'erasures')}) está en la misma base que protege.`,
    cause: fixed('Los adjuntos se guardan en MongoDB (ATTACHMENT_STORE=gridfs), y el registro con ellos: al restaurar un respaldo se pierden las eliminaciones posteriores.'),
    fix: fixed('Guarde los adjuntos en S3 (ATTACHMENT_STORE=s3, docs/14). Si no, restaure con `scripts/restore.sh`, que guarda aparte el registro, o cópielo antes a mano (docs/14, «Restauración»).'),
  },
  CONFIG_INVALID: {
    text: fixed('La configuración no es válida: la API no arrancaría con ella.'),
    cause: (f) => `Falta el valor o no es válido en: ${show(f, 'variables')}.`,
    fix: fixed('Corrija esas variables (docs/13 en Compose, docs/15 en Kubernetes) y vuelva a ejecutar el diagnóstico.'),
  },
  SECRET_MISSING: {
    text: fixed('Faltan claves generadas de la instalación.'),
    cause: (f) => `No tienen valor: ${show(f, 'variables')}.`,
    fix: fixed('Compose: ejecute ./scripts/init.sh (nunca sobrescribe). Kubernetes: restaure el Secret <release>-generated del respaldo (docs/14) o ponga esas claves en api.existingSecret.'),
  },
  SECRET_MALFORMED: {
    text: fixed('Hay claves generadas con un formato inválido.'),
    cause: (f) => `No tienen el formato esperado: ${show(f, 'variables')}.`,
    fix: fixed('Restaure el valor original del respaldo (docs/14): una clave nueva cierra las sesiones y un llavero nuevo deja ilegibles los secretos sellados.'),
  },
  MONGO_UNREACHABLE: {
    text: fixed('No se puede conectar con MongoDB.'),
    cause: (f) => `Ningún servidor respondió a tiempo (${show(f, 'error')}).`,
    fix: fixed('Revise el host y el puerto de MONGODB_URI y que la red llegue al servidor; en Atlas, agregue la IP de salida del clúster a Network Access.'),
  },
  MONGO_AUTH_FAILED: {
    text: fixed('MongoDB rechazó el usuario o la contraseña.'),
    cause: fixed('La autenticación con las credenciales de MONGODB_URI falló.'),
    fix: fixed('Revise el usuario, la contraseña (codificada para URL) y authSource en MONGODB_URI.'),
  },
  MONGO_NOT_REPLICA_SET: {
    text: fixed('MongoDB no es un replica set.'),
    cause: fixed('Tasuke Desk guarda cada cambio y su evento en una transacción, y las transacciones solo existen en un replica set.'),
    fix: fixed('Use un replica set: Atlas siempre lo es; un servidor propio arranca con --replSet y se inicializa una vez (deploy/compose ya lo hace).'),
  },
  MONGO_TRANSACTIONS_FAILED: {
    text: fixed('Una transacción de prueba falló.'),
    cause: (f) => `MongoDB no permitió iniciar y abortar una transacción (${show(f, 'error')}).`,
    fix: fixed('Verifique que el usuario tenga readWrite sobre la base y que el servidor sea MongoDB 7 o más nuevo en un replica set.'),
  },
  MONGO_SLOW: {
    text: (f) => `MongoDB tarda ${show(f, 'latencyMs')} ms en responder.`,
    cause: fixed('La latencia supera los 250 ms, y cada pedido hace varias consultas.'),
    fix: fixed('Ubique la base en la misma región que la instalación (en Atlas, la misma región de AWS que el clúster de EKS).'),
  },
  DATABASE_ACCESS_DENIED: {
    text: (f) => `El usuario no puede escribir en la base ${show(f, 'database')}.`,
    cause: fixed('MongoDB rechazó la escritura de prueba por falta de permisos.'),
    fix: (f) => `Otorgue el rol readWrite sobre ${show(f, 'database')} al usuario de MONGODB_URI.`,
  },
  DATABASE_PROBE_FAILED: {
    text: (f) => `La escritura de prueba en la base ${show(f, 'database')} falló.`,
    cause: (f) => `MongoDB respondió con un error (${show(f, 'error')}).`,
    fix: fixed('Revise el estado del clúster y los permisos del usuario, y vuelva a ejecutar el diagnóstico.'),
  },
  MIGRATIONS_PENDING: {
    text: (f) => `Hay ${show(f, 'pending')} migraciones de datos pendientes.`,
    cause: fixed('Esta versión trae migraciones que todavía no se aplicaron a la base.'),
    fix: fixed('Se aplican al arrancar la API (MIGRATIONS_AUTO_RUN=true), con docker compose run --rm api migrate o con el Job de migraciones del chart (docs/14).'),
  },
  MIGRATIONS_FROM_NEWER_VERSION: {
    text: fixed('La base registra migraciones que esta versión no conoce.'),
    cause: (f) => `Una versión más nueva migró los datos: ${show(f, 'unknown')}.`,
    fix: fixed('Instale esa versión o restaure el respaldo previo a la actualización (docs/14); MIGRATIONS_ALLOW_DOWNGRADE=true solo si las notas de la versión lo permiten.'),
  },
  CLOCK_SKEW: {
    text: (f) => `El reloj difiere ${show(f, 'skewMs')} ms del de MongoDB.`,
    cause: fixed('Más de 2 segundos de diferencia desordena los vencimientos de tokens, sesiones y respuestas programadas.'),
    fix: fixed('Sincronice la hora del servidor o de los nodos con NTP (en EKS, Amazon Time Sync Service).'),
  },
  CLOCK_SKEW_SEVERE: {
    text: (f) => `El reloj difiere ${show(f, 'skewMs')} ms del de MongoDB.`,
    cause: fixed('Con más de 30 segundos de diferencia los tokens se rechazan como vencidos o emitidos en el futuro.'),
    fix: fixed('Sincronice la hora del servidor o de los nodos con NTP (en EKS, Amazon Time Sync Service) antes de usar la instalación.'),
  },
  ATTACHMENT_STORE_FAILED: {
    text: (f) => (f['previousStore'] === undefined ? `El almacén de adjuntos (${show(f, 'store')}) no funciona.` : `El almacén de adjuntos (${show(f, 'store')}) o el anterior (${show(f, 'previousStore')}) no funciona.`),
    cause: (f) => `${show(f, 'detail')} (${show(f, 'probeCode')}).`,
    fix: (f) =>
      f['permission'] === undefined
        ? 'Revise ATTACHMENT_STORE y sus variables, la red hacia el almacén y sus permisos (docs/13, «Adjuntos»).'
        : `Otorgue ${show(f, 'permission')} al rol de la API sobre el bucket (IRSA en EKS: deploy/terraform/attachments-bucket).`,
  },
  ARTICLE_VIDEO_STORE_FAILED: {
    text: (f) => `El almacén de videos (${show(f, 'store')}) no funciona.`,
    cause: (f) => `La prueba de ${show(f, 'permission')} falló (${show(f, 'error')}).`,
    fix: (f) => `Revise ARTICLE_VIDEO_S3_*, la red hacia el almacén y que el rol de la API tenga ${show(f, 'permission')} en la carpeta de los videos (docs/13, «Videos de los artículos»).`,
  },
  ARTICLE_VIDEO_CORS_MISSING: {
    text: (f) => `El panel no puede subir videos al almacén (${show(f, 'store')}).`,
    cause: (f) => `La regla CORS del bucket no permite que un navegador envíe archivos desde ${show(f, 'panel')}.`,
    fix: (f) => `Agregue al bucket una regla CORS con ese origen, los métodos PUT y GET y los encabezados ${show(f, 'headers')} (docs/13, «Videos de los artículos»; en AWS, panel_origins de deploy/terraform/attachments-bucket).`,
  },
  ARTICLE_VIDEO_CORS_READ_MISSING: {
    text: (f) => `El panel puede subir videos al almacén (${show(f, 'store')}), pero no sumarles el audio de otro idioma.`,
    cause: (f) => `La regla CORS del bucket no permite que un navegador lea archivos desde ${show(f, 'panel')}.`,
    fix: fixed('Agregue el método GET a la regla CORS del bucket (docs/13, «Videos de los artículos»; en AWS, vuelva a aplicar deploy/terraform/attachments-bucket).'),
  },
  CAPTION_GENERATOR_FAILED: {
    text: (f) => `${show(f, 'service')} no puede escribir los subtítulos de los videos.`,
    cause: (f) => `La prueba de ${show(f, 'permission')} falló (${show(f, 'error')}).`,
    fix: (f) => `Revise la red hacia el servicio, que la región lo ofrezca y que el rol de la API tenga ${show(f, 'permission')} (docs/13, «Subtítulos de los videos»; en AWS, writes_captions de deploy/terraform/attachments-bucket).`,
  },
  NO_SIGN_IN_PROVIDER: {
    text: fixed('No hay proveedores de ingreso configurados.'),
    cause: fixed('Sin AGENT_IDENTITY_PROVIDERS nadie puede iniciar sesión ni reclamar la instalación con el código de configuración.'),
    fix: fixed('Configure el cliente OAuth de Google Workspace en AGENT_IDENTITY_PROVIDERS (docs/13, paso 3).'),
  },
  PROVIDER_DISCOVERY_FAILED: {
    text: (f) => `No se pudo usar el documento de descubrimiento de ${show(f, 'provider')}.`,
    cause: (f) => `${show(f, 'issuer')}/.well-known/openid-configuration: ${show(f, 'reason')}.`,
    fix: fixed('Revise el issuer del proveedor y que la API tenga salida HTTPS a internet hacia él.'),
  },
  PUBLIC_URL_DNS_UNRESOLVED: {
    text: (f) => `${show(f, 'host')} no resuelve en DNS.`,
    cause: fixed('No existe un registro DNS para ese nombre, o todavía no se propagó.'),
    fix: fixed('Cree el registro (CNAME o alias al ALB, o A a la IP del servidor) o active external-dns (docs/15), y espere la propagación.'),
  },
  PUBLIC_URL_UNREACHABLE: {
    text: (f) => `No se pudo abrir una conexión TLS con ${show(f, 'host')}:${show(f, 'port')}.`,
    cause: (f) => `${show(f, 'error')}: el balanceador o Caddy no responde, o la red no deja volver a la dirección pública desde adentro.`,
    fix: (f) => `Pruebe desde afuera con curl -I https://${show(f, 'host')}/v1/health; si algo responde (en la dirección para clientes y en un dominio de las páginas de estado, un 404), el problema es solo de la red interna y puede ignorarse.`,
  },
  PUBLIC_URL_CERT_INVALID: {
    text: (f) => `El certificado que presenta ${show(f, 'host')} no es válido.`,
    cause: (f) => `La verificación TLS falló (${show(f, 'error')}).`,
    fix: fixed('Use un certificado vigente que cubra ese nombre: el de ACM (docs/15) o el de Caddy (docs/13: ACME_EMAIL y el puerto 80 abierto).'),
  },
  PUBLIC_URL_CERT_EXPIRING: {
    text: (f) => `El certificado de ${show(f, 'host')} vence el ${show(f, 'expiresAt')}.`,
    cause: fixed('Vence en menos de 14 días y todavía no se renovó.'),
    fix: fixed('Revise la renovación automática: ACM valida por DNS (su registro CNAME debe seguir existiendo); Caddy necesita el puerto 80 abierto.'),
  },
  GMAIL_SEALING_MISSING: {
    text: fixed('El cliente de Gmail está configurado, pero falta la clave maestra que sella el acceso a las casillas.'),
    cause: fixed('Sin SECRET_SEALING_KEYS la API no puede guardar el acceso de una casilla y el panel rechaza conectarla.'),
    fix: fixed('Restaure las claves generadas (docs/14) o defina SECRET_SEALING_KEYS y SECRET_SEALING_ACTIVE_KEY_ID.'),
  },
  GMAIL_CLIENT_MISSING: {
    text: (f) => `Hay ${show(f, 'mailboxes')} casillas registradas, pero no hay cliente OAuth de Gmail.`,
    cause: fixed('Sin GMAIL_OAUTH_CLIENT_ID y GMAIL_OAUTH_CLIENT_SECRET ninguna casilla se puede conectar, y las respuestas esperan.'),
    fix: fixed('Configure el cliente de Gmail (docs/13 en Compose, api.gmail.clientId en docs/15) con la dirección de retorno <PUBLIC_URL>/mailboxes/callback.'),
  },
  MAILBOXES_DISCONNECTED: {
    text: (f) => `Hay ${show(f, 'disconnected')} casillas desconectadas.`,
    cause: fixed('Se revocó el acceso en Google o un administrador las desconectó: no se lee el correo entrante ni salen respuestas por ellas.'),
    fix: fixed('Vuelva a conectarlas en el panel (Organización › Casillas de correo) con la cuenta de cada casilla.'),
  },
  MAILBOX_MESSAGES_FAILING: {
    text: (f) => `${show(f, 'messages')} correos fallaron repetidamente al entrar en la última semana.`,
    cause: fixed('Cada uno falló 5 veces o más: queda (o quedará, pasados 15 minutos desde el primer intento) con la etiqueta Tasuke/Error en su casilla, sin crear ticket.'),
    fix: fixed('Búsquelos en Gmail con label:Tasuke/Error y el motivo en el log de la API (email_quarantined).'),
  },
  WIDGET_BUNDLE_MISSING: {
    text: (f) => `Falta ${show(f, 'file')} en ${show(f, 'directory')}: /v1/widget/${show(f, 'file')} responde 404.`,
    cause: fixed('La imagen no trae el archivo (una construcción solo de la API) o WIDGET_BUNDLE_DIR apunta a otra carpeta. La API funciona igual; solo las páginas que cargan ese archivo desde ella no lo muestran.'),
    fix: fixed('Use la imagen publicada, que lo trae en /app/widget, o construya el widget (pnpm turbo run build --filter @tasuke/widget) y apunte WIDGET_BUNDLE_DIR a packages/widget/dist/served.'),
  },
  CHECK_TIMED_OUT: {
    text: fixed('La comprobación no terminó a tiempo y se abandonó.'),
    cause: (f) => `No respondió en ${show(f, 'timeoutMs')} ms: un servicio que no contesta o una red que descarta los paquetes en silencio.`,
    fix: fixed('Revise la conectividad hacia ese servicio (reglas de red, DNS, salida a internet) y vuelva a ejecutar el diagnóstico.'),
  },
  CHECK_CRASHED: {
    text: fixed('El diagnóstico no pudo completar esta comprobación.'),
    cause: (f) => `Error inesperado (${show(f, 'error')}).`,
    fix: fixed('Vuelva a ejecutarlo; si se repite, informe este código junto con la versión (TASUKE_VERSION).'),
  },
} as const satisfies Record<string, ProblemMessage>;

export type NoteCode = keyof typeof NOTES;
export type ProblemCode = keyof typeof PROBLEMS;
