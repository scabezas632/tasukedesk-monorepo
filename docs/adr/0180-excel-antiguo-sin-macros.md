# ADR-0180: Excel de antes de 2007 (`.xls`), solo sin macros

- Estado: Aceptada (2026-12-29)
- Implementación: Completa
- Fecha: 2026-12-29
- Decidido por el dueño del producto, 2026-12-29: agregar `xls` como tipo opcional, comprobar si el archivo tiene macros,
  rechazarlo si las tiene y decir por qué.
- Modifica: [ADR-0049](0049-adjuntos.md) (§3: `xls` como tipo que la instalación puede agregar),
  [ADR-0162](0162-archivos-grandes-de-los-clientes-y-archivos-de-project.md) (§2: un `.xls` ya no se rechaza siempre),
  [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (§2: `xls` entra en la categoría `SPREADSHEET`)
- Relacionada con: [ADR-0048](0048-canal-de-correo.md) (§6, el contenido del correo entrante),
  [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (adjuntos desde el widget),
  [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) (página de los campos que faltan),
  [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (importación de Zendesk)

**En resumen:** la instalación puede aceptar archivos `.xls`. Tasuke lee cada uno y lo rechaza si tiene macros, o si una
contraseña no deja comprobarlo. A quien lo mandó le dice el motivo y cómo enviarlo.

## Contexto

Hay clientes que todavía mandan `.xls`, y Tasuke los rechazaba todos. En los formatos nuevos la extensión separa los que
llevan macros (`.xlsm`) de los que no (`.xlsx`); en el antiguo, los dos son `.xls`. Además usa el mismo contenedor (OLE) que un
instalador `.msi`.

Desde ADR-0162 Tasuke lee ese contenedor para reconocer los archivos de Project, así que puede mirar qué trae un `.xls`.

## Decisión

### 1. `xls`, como tipo que la instalación agrega
- `ATTACHMENT_EXTRA_TYPES` acepta `xls`, además de `zip` y `mpp`. Vale para todos los canales, como cualquier tipo. Sin él, un
  `.xls` se rechaza como hasta ahora.
- Donde no se admite, no se buscan sus macros: se rechaza igual, sin ese trabajo.
- Se reconoce por su contenido: un libro de Excel en la raíz del contenedor (`Workbook`, de Excel 97 a 2003, o `Book`, de Excel
  5.0 y 95). Un `.doc`, un `.ppt` o un `.msi` se sigue rechazando, también si se llama `.xls`.
- Lo que muchos sistemas exportan con extensión `.xls` sin ser un Excel (una página HTML, un CSV o un `.xlsx` renombrado) se
  rechaza: su nombre no dice lo que es.
- Se entrega siempre como descarga, nunca en línea. En un campo de archivo entra en la categoría «Hoja de cálculo».

### 2. Solo sin macros
Se rechaza el archivo que tiene alguna de estas cosas, en el libro o en otro archivo de Office incrustado en él:
- **un proyecto de VBA,** aunque esté vacío;
- **una hoja de macros de Excel 4.0.** No deja ningún proyecto de VBA, así que buscar solo VBA la dejaría pasar;
- **una contraseña para abrirlo:** el contenido está cifrado y no se puede saber si tiene macros.

Lo que no se puede comprobar también se rechaza, pero como tipo no permitido: no hay motivo para decir que tiene macros.
**Lo que no se puede comprobar nunca se da por bueno.** Es el caso de:
- un archivo cortado, dañado o armado de otra forma que la del formato;
- un `.xls` con un PowerPoint de antes de 2007 incrustado: guarda sus macros comprimidas dentro de su contenido, que Tasuke no lee;
- un `.xls` que lleva incrustado algo que dice ser un Office actual y no se reconoce como tal, o que está bajo contraseña;
- un `.xls` con más de 50 archivos de Office actuales incrustados: cada uno se descomprime para mirarlo, y sin tope un archivo
  chico podría ocupar la API durante segundos.

La comprobación dice si hay macros, no si son peligrosas. No reemplaza al antivirus de ADR-0049 §5: no busca enlaces externos,
fórmulas maliciosas ni otros archivos incrustados.

### 3. El motivo, en cada lugar
| Dónde | Qué se ve |
|---|---|
| Panel (tickets y respuestas rápidas) y widget | Que el Excel tiene macros o una contraseña, y que se guarde como `.xlsx` sin contraseña |
| Página de los campos que faltan | Lo mismo, en el campo. Si el campo no admite hojas de cálculo, el aviso de tipo no permitido |
| Correo entrante | El mensaje entra igual y la conversación dice al agente «es un Excel (.xls) con macros o con contraseña». El cliente no recibe un aviso, como con cualquier otro archivo rechazado |
| Importación de Zendesk | `macros` en el informe |
| API | 415 `ATTACHMENT_TYPE_NOT_ALLOWED`, como antes, con `field: "file"` y `reason: "MACROS"` |

- El código de la API no cambia: quien ya trata `ATTACHMENT_TYPE_NOT_ALLOWED` sigue funcionando, y un widget anterior muestra su
  aviso de siempre.
- El motivo cubre las dos situaciones (macros y contraseña) porque la solución es la misma.
- Un `.docm` o un `.xlsm` conserva el aviso de tipo no permitido, que ya dice «sin macros».

## Consecuencias
- Un `.xls` sin macros queda en el ticket, en las instalaciones que lo activan.
- Un `.xls` con un proyecto de VBA vacío se rechaza aunque no tenga código, y uno con un PowerPoint antiguo incrustado, aunque
  no tenga macros.
- `xls` se activa cuando todas las réplicas tienen esta versión: una anterior no lo conoce y no arranca con él. Para volver a una
  anterior, quitarlo antes de `ATTACHMENT_EXTRA_TYPES`. Los mensajes que ya guardaron el motivo `MACROS` lo conservan, y el panel
  anterior muestra ahí la clave del texto (`tickets.email.rejectedReason.MACROS`) en lugar del motivo. No se pierde nada y no hace
  falta cambiar los datos.
- `rejectedAttachments[].reason` de un mensaje puede valer `MACROS`: un cliente de la API con la lista cerrada tiene que agregarlo.
- Un correo que ya se procesó no se vuelve a leer: el archivo rechazado se busca en la casilla.

## Verificación
Se comparó con `olevba` (oletools) sobre las 419 muestras `.xls` públicas de Apache POI, que no están en el repositorio:

| Resultado de Tasuke | Archivos | Qué dice `olevba` |
|---|---|---|
| Aceptado | 344 | Sin macros, en todos |
| Rechazado por macros o contraseña | 57 | 49 con VBA, 1 con macros de Excel 4.0 y 7 cifrados |
| Rechazado porque no se puede comprobar | 18 | Sin macros, o no los puede leer: dañados, de prueba de fallos, de Excel 3 y 4, un `.xlsb` renombrado, un gráfico y dos con un PowerPoint antiguo incrustado |

El peor caso medido, un archivo de 34 MB armado para tardar, se resuelve en unos 350 ms.

## Alternativas consideradas
- **Aceptar los `.xls` con macros, como los `.mpp`:** en Project casi todos los archivos traen un proyecto de VBA; en Excel, 49 de
  419 muestras. Se puede exigir que no lo traigan.
- **`xls` en la lista de todas las instalaciones:** es un formato en retirada, con más superficie que `.xlsx`. Que lo decida cada
  instalación.
- **Quitar las macros y guardar el archivo limpio:** cambia lo que mandó el cliente, y un error al reescribirlo lo daña.
- **Convertirlo a `.xlsx`:** exige un programa de oficina en el servidor.
- **Un código de error nuevo:** quien ya trata `ATTACHMENT_TYPE_NOT_ALLOWED` dejaría de reconocer el rechazo.
