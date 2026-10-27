# ADR-0087: Formato del cuerpo en la conversación del ticket

- Estado: Propuesta (revisión de producto **pendiente**; no implementar hasta aceptar)
- Fecha: 2026-10-26
- Seguimiento: el dueño del producto revisará el ADR en otra sesión (anotado 2026-10-27)
- Origen: tickets importados desde Zendesk que muestran entidades HTML literales (`&nbsp;`) en el panel; expectativa de «texto enriquecido» al migrar desde otras mesas de ayuda
- Relacionada con: [ADR-0034](0034-nucleo-de-tickets.md) (cuerpo del mensaje), [ADR-0048](0048-canal-de-correo.md) (entrada y salida por correo),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (hilo de conversación), [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (texto en Slack),
  [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (cuerpo limpio, firma y cita), [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (cuerpo de comentarios importados),
  [ADR-0080](0080-respuestas-rapidas-por-producto.md) (formato enriquecido fuera de alcance), [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (índice del cuerpo),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (plantillas de avisos), [11](../11-oportunidades-y-paridad.md) (paridad con mesas de ayuda)

## Resumen
Hoy la conversación del ticket es **texto plano** en todo el producto: lo que se guarda en `Message.body` es una cadena UTF-8 NFC sin interpretar HTML ni markdown; el panel la muestra con `pre-wrap` y, en mensajes públicos de correo, imágenes en línea registradas en el adaptador. Este ADR fija si eso sigue siendo la decisión explícita o si Tasuke Desk adopta un **formato enriquecido acotado** (recomendación: **markdown con subconjunto seguro** solo donde el agente escribe en el panel), y qué implica para correo, widget, importaciones, búsqueda e integraciones.

## Contexto

### Comportamiento actual (verificado en código)
- **Dominio** ([ADR-0034](0034-nucleo-de-tickets.md) §4): el cuerpo se guarda tal como lo escribió la persona, con límites de longitud y sin NUL; no hay campo de formato.
- **Correo entrante** ([ADR-0048](0048-canal-de-correo.md) §6, [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md)): la parte `text/plain` es el cuerpo; si solo hay HTML, se convierte a texto sanitizado (`html-to-text`). El HTML original queda como adjunto derivado para agentes, no como fuente del hilo.
- **Correo saliente** (`compose-email.ts`): solo `text/plain`; no hay parte `text/html` generada por Tasuke.
- **Panel**: compositores de respuesta y nota interna son `<textarea>`; `EmailText` muestra segmentos de **texto, nunca HTML**; notas internas interpolan el cuerpo en un `<p>` sin markup.
- **Importación Zendesk** ([ADR-0078](0078-importador-de-tickets-desde-zendesk.md)): se prefiere `plain_body`; si falta, se usa `body`, que a menudo es HTML. Sin normalización, las entidades (`&nbsp;`, `&amp;`, etiquetas sueltas) llegan al hilo como caracteres visibles — no es «soporte de rich text», es **HTML sin convertir**.
- **Integraciones** ([ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md)): el texto que sale a Slack se escapa; el subconjunto de mrkdwn de Slack no es un contrato del panel.
- **Respuestas rápidas** ([ADR-0080](0080-respuestas-rapidas-por-producto.md)): el «formato enriquecido» quedó explícitamente fuera de alcance.

### Por qué importa ahora
- Migraciones desde Zendesk, Freshdesk o Help Scout traen hilos con listas, negritas y espaciado que el agente espera **ver** aunque el canal de origen fuera correo o web.
- El piloto es **correo primero** ([ADR-0048](0048-canal-de-correo.md)): cualquier formato enriquecido no puede romper el hilado, la firma, la cita configurable ni la regla de que el cliente recibe correo legible sin ejecutar scripts.
- La búsqueda ([ADR-0082](0082-busqueda-de-texto-en-tickets.md)) indexa el cuerpo almacenado: un segundo formato paralelo duplica índices o exige normalización al indexar.

### Reglas de oro y límites que no negocian
1. **Regla 2:** una nota interna nunca sale por un canal del cliente; el render enriquecido del panel no puede filtrar markup a respuestas públicas por error de plantilla.
2. **Regla 7:** integraciones no reciben HTML crudo del cliente; Slack sigue con escape y recorte.
3. **Regla 1:** solo `ReplyToCustomer` (y avisos del sistema acotados) llegan al cliente; el formato del aviso de automatización ([ADR-0085](0085-automatizaciones-de-tickets.md)) es plantilla de texto, no un editor WYSIWYG general.
4. **Seguridad:** no almacenar ni renderizar HTML arbitrario de agentes o importaciones sin sanitización estricta (XSS en el panel es superficie de ataque real).

## Decisión propuesta (pendiente de aceptación)

### 1. Una sola fuente de verdad en `Message.body`
- Se mantiene **un** campo `body` por mensaje (sin duplicar HTML y texto en el agregado).
- Se introduce un discriminador de formato en persistencia y API, por ejemplo `bodyFormat: 'PLAIN' | 'MARKDOWN'` (nombre *(propuesto)*), con valor por defecto **`PLAIN`** para todo lo existente y para mensajes que no lo necesiten.
- **`PLAIN`:** comportamiento actual (incluye correo entrante normalizado y mensajes del widget).
- **`MARKDOWN`:** el cuerpo es markdown con un **subconjunto permitido** *(propuesto)*: párrafos, saltos de línea, énfasis (`**`, `*`, `` ` ``), enlaces `[texto](url)` con esquema `https`/`mailto` en allow-list, listas con `-` / `1.`; sin HTML embebido, sin imágenes remotas en el markdown (las imágenes siguen siendo adjuntos o inline de correo según ADR-0049 y ADR-0073).

### 2. Dónde aplica el markdown (fase inicial)
| Origen | Formato al guardar | Render en panel |
|--------|-------------------|-----------------|
| Respuesta al cliente (`ReplyToCustomer`) escrita en el panel | `MARKDOWN` si el producto lo activa *(propuesto)*; si no, `PLAIN` | Sí, subset seguro |
| Nota interna (`AddInternalNote`) | Igual que la respuesta | Sí, subset seguro |
| Respuesta rápida insertada | Hereda el formato del borrador; la plantilla se guarda en el mismo formato que use el producto | Igual que el mensaje |
| Correo entrante del cliente | Siempre `PLAIN` (tras limpieza ADR-0073) | Texto + inline `cid` como hoy |
| Widget / API del cliente | `PLAIN` | Texto |
| Importación histórica (Zendesk, etc.) | Siempre normalizar a **`PLAIN`** (HTML → texto; entidades decodificadas) | Texto; no recrear el WYSIWYG de Zendesk en el panel |
| Automatizaciones y avisos del sistema | `PLAIN` con placeholders | Sin cambio |

**Importaciones:** no se persiste markdown reconstruido desde HTML de terceros en la primera versión: reduce riesgo de fidelidad falsa (listas rotas, tablas imposibles) y mantiene la búsqueda predecible. Si más adelante hace falta fidelidad visual, sería un ADR aparte («vista de archivo» o adjunto HTML, no el cuerpo canónico).

### 3. Correo saliente en la fase inicial
- **Sin cambio obligatorio en la primera entrega:** las respuestas siguen saliendo en `text/plain`.
- El adaptador **convierte** markdown a texto plano legible al componer el correo (enlaces como `texto <url>`, sin asteriscos de énfasis), de forma determinista y probada.
- **Fase posterior *(opcional)*:** multipart `text/plain` + `text/html` generado desde el mismo markdown sanitizado, con la parte plain siempre presente. Requiere pruebas de clientes de correo y no bloquea la fase del panel.

### 4. Render en el panel
- Sustituir la interpolación cruda por un componente que **parsea markdown del subconjunto** y emite solo nodos seguros (sin `v-html` de HTML libre).
- Los mensajes `PLAIN` siguen el camino actual (`EmailText`, `InternalNote`).
- Accesibilidad: el árbol renderizado debe ser legible con lectores de pantalla (listas reales, enlaces con texto visible).

### 5. Búsqueda y eventos
- El índice de texto ([ADR-0082](0082-busqueda-de-texto-en-tickets.md)) indexa una **forma normalizada a texto plano** derivada del cuerpo (markdown sin markup), no el markdown crudo, para que «factura» encuentre `**factura**`.
- Los eventos de dominio **no** incluyen el cuerpo (como hoy); el formato no cambia los contratos de eventos.

### 6. Configuración por producto
- Ajuste *(propuesto)* `richTextInConversation: boolean`, apagado por defecto en productos nuevos y existentes al publicar, al estilo de otras banderas de producto.
- Apagado: compositores y mensajes como hoy (`PLAIN` únicamente).
- Encendido: compositores con ayuda mínima (negrita, enlace, lista) y mensajes de agente guardados como `MARKDOWN`.

### 7. Normalización de importación (independiente del rich text del panel)
- Aunque este ADR no se acepte, la importación debe **normalizar siempre** el cuerpo de comentarios externos a texto plano (HTML y entidades), alineado con ADR-0048 §6. Eso corrige `&nbsp;` y etiquetas visibles sin abrir rich text en el hilo.

## Alternativas consideradas

| Alternativa | Ventaja | Por qué no (o cuándo) |
|-------------|---------|------------------------|
| **Solo texto plano para siempre** | Simple; coherente con correo; cero XSS | Paridad baja con Zendesk/Help Scout; agentes pierden énfasis en respuestas largas |
| **HTML sanitizado como almacenamiento** | Fidelidad WYSIWYG | Peor para búsqueda y diff; sanitización costosa; duplicaría el problema del correo entrante |
| **Dos campos (`body` + `bodyHtml`)** | Render fiel | Dos fuentes que divergen; eventos, búsqueda y exportación se complican; viola el espíritu de ADR-0034 §4 |
| **Rich text solo en notas internas** | Menor riesgo al cliente | Mitad de la expectativa del agente; dos compositores distintos |
| **Mostrar HTML de importación sin convertir** | «Se ve como en Zendesk» | XSS si algún día se renderiza; entidades rotas en texto plano (el bug actual) |

## Fuera de alcance (de este ADR)
- Editor colaborativo, menciones `@agente`, tablas complejas, colores de fuente, imágenes pegadas en el cuerpo del markdown.
- Formato enriquecido en el **widget** del cliente (Fase 8d).
- Reescribir cuerpos ya importados (backfill de formato): igual que ADR-0073, solo mensajes nuevos salvo script operativo explícito.
- Macros con acciones ([ADR-0080](0080-respuestas-rapidas-por-producto.md) «macros»).

## Consecuencias si se acepta
- El SDK y OpenAPI ganan `bodyFormat` en vistas de mensaje y en comandos de creación donde aplique.
- Tests de contrato: markdown → render seguro; markdown → plain en correo saliente; importación → siempre `PLAIN`.
- Las respuestas rápidas y plantillas de automatización deben documentar si aceptan markdown cuando el producto lo activa.
- Slack y Linear **no** interpretan markdown del panel: siguen recibiendo texto escapado derivado del plain normalizado (regla 7).

## Preguntas abiertas
1. ¿La primera entrega incluye **multipart HTML** en correo saliente o solo plain derivado del markdown?
2. ¿Los mensajes **públicos antiguos** del agente (ya `PLAIN`) se muestran igual cuando el producto activa markdown, sin migración?
3. ¿El subconjunto markdown admite **bloques de código** multilínea (útiles para soporte técnico) o se limita a inline code?
4. ¿Las **citas plegadas** (ADR-0073) y el markdown conviven en el mismo cuerpo sin ambigüedad con `>` al inicio de línea?

## Verificación pendiente
- Encuesta rápida a agentes del piloto: ¿markdown básico basta o exigen pegar desde Gmail/Outlook con formato preservado?
- Prueba con correos salientes en Gmail y Outlook: legibilidad del plain generado desde markdown frente a HTML opcional.
