# ADR-0173: Comunicados y estado del servicio

- Estado: Aceptada (2026-12-26)
- Implementación: Parcial (las tres etapas están completas: 1, «Comunicados»; 2, el monitoreo; y 3, la página pública. De la 2
  falta probar New Relic y Datadog con una cuenta real)
- Fecha: 2026-12-26
- Pedido por el dueño del producto, 2026-12-26: dejar por escrito, como propuesta, una tercera aplicación junto a Desk y
  Dojo que sirva a cualquier empresa y a cualquier herramienta de monitoreo. Ese día aprobó también el reparto: Desk
  responde, Dojo enseña y esta aplicación avisa de incidentes y mantenciones. Las novedades del producto van en Dojo
  ([ADR-0174](0174-novedades-y-recorridos-guiados.md)).
- Decidido por el dueño del producto, 2026-12-26:
  - La aplicación se llama «Tasuke Shirase» (§1).
  - Los componentes, los comunicados, el rol y la página pública son de la organización, no de un producto (§3, §8 y §9).
  - Los componentes se pueden agrupar, porque una organización puede ofrecer varios sistemas (§3).
  - La página pública empieza en la misma instalación. Una copia externa queda como opción para más adelante (§8).
  - Se implementa la etapa 1 sin esperar la condición de §11: es una función para ofrecer a cualquier empresa que use Tasuke.
  - Los diseños de sus pantallas, elegidos entre tres propuestas por pantalla. Dos definieron algo que el texto no decía:
    desde cuándo ve el cliente una mantención (§2) y qué significa «todos los widgets» (§3).
  - Mientras una mantención está «En curso», sus componentes dicen «En mantención»: un estado propio, más leve que «Con
    problemas» (§3).
- Decidido por el dueño del producto, 2026-12-27:
  - Se implementa la etapa 2 sin esperar su condición de §11 y, una vez publicada, también la 3. ADR-0174 sigue sin autorizar.
  - Los diseños de las pantallas de la etapa 2, elegidos entre varias propuestas. Seis definieron algo que el texto no decía:
    cuánto sirve la clave anterior al cambiarla, qué señales se muestran, qué trae escrito el borrador, juntar borradores a
    mano, qué pasa con la alerta de un borrador descartado, y que los descartados se guardan (§6).
  - Los diseños de la etapa 3, elegidos del mismo modo. Dos cambiaron lo que decía §8:
    - Los últimos 90 días se muestran como una lista por mes o como una barra por día. Lo elige el administrador, y el panel
      recomienda la barra mientras haya una conexión con el monitoreo.
    - Una página puede responder en un dominio de ese sistema o en uno que comparte con otras, y se configura.
  - Mostrar la disponibilidad que mide una herramienta queda para después, con su propia decisión.
- Decidido por el dueño del producto, 2026-12-28: el menú de Shirase tiene también la configuración de la organización que usa
  (§9).
- Modifica:
  - [ADR-0170](0170-academia-para-clientes.md) (§8: el selector suma una tercera aplicación, y la dirección para clientes
    sirve también las páginas de estado; §9: un rol más, de la organización)
  - [ADR-0017](0017-roles-y-permisos.md) (un rol de la organización que no la administra)
  - [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md) (§3: un tercer grupo para la respuesta común)
  - [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (§6: el inicio del widget)
  - [ADR-0126](0126-actor-de-integracion.md) (el actor de integración sin un producto)
  - [ADR-0163](0163-marca-y-paginas-publicas.md) (§2: las páginas de estado son otra página pública con esa marca)
- Relacionada con: [ADR-0016](0016-api-first-y-consumidores.md) (API y SDK),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y auditoría),
  [ADR-0030](0030-workspace-multi-tenant.md) (organizaciones),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (contactos y empresas),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel alcanza sin integraciones),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (grupos de productos)

**En resumen:** el equipo publica un comunicado (un incidente o una mantención) y el cliente lo ve en el widget antes de
escribir. Desk agrupa los tickets de ese incidente para responderlos juntos. Una herramienta de monitoreo puede
preparar el borrador, pero lo publica una persona.

| Tema | Propuesta |
|---|---|
| Principio | Tasuke comunica, no monitorea (§1) |
| De quién es | De la organización. Los productos siguen siendo dueños de sus tickets (§3 y §5) |
| Qué se afecta | Componentes con el nombre que reconoce el cliente, reunidos en grupos (§3) |
| Dónde se ve | En el widget y, si la organización la enciende, en una página pública (§4 y §8) |
| Tickets | Se vinculan al comunicado y se responden con la respuesta común (§5) |
| Monitoreo | Una conexión por herramienta, no una por servicio (§6) |
| Qué servicio es de qué componente | Una tabla en el panel (§7) |

## Contexto

Desk atiende al cliente que ya tiene un problema, y Dojo le permite resolverlo solo. Falta avisarle antes de que pregunte.
Cuando un sistema se cae, decenas de clientes abren un ticket por lo mismo (ADR-0076, «Contexto»). La respuesta común
ayuda después, cuando esos tickets ya existen.

Tres condiciones dan forma a la propuesta:

- **Tiene que servir a cualquier empresa.** Tasuke no puede depender de una herramienta de monitoreo ni conocer los
  sistemas de quien lo usa.
- **Una empresa puede tener muchos servicios.** iBuilder, por ejemplo, tiene más de 30 API, y algunas pueden servir a varios
  productos. Mostrarlas una por una no le dice nada al cliente y expone la arquitectura interna.
- **Un «producto» de Tasuke no siempre es lo que usa el cliente.** Puede ser un área, como «Mesa de Ayuda». Y una
  organización puede ofrecer varios sistemas, como iBuilder, IConstruye y Agilice, cada uno con sus partes.

Lo que ya existe y se reutiliza: el widget y sus grupos (ADR-0116), la marca (ADR-0163), las empresas (ADR-0032), la
respuesta común (ADR-0076), el selector de aplicación (ADR-0170) y el actor de integración (ADR-0126).

## Decisión

Los nombres marcados *(propuesto)* eran propuestas al decidir. Ya existen en el código con esos nombres.

### 1. Tasuke comunica, no monitorea

- Tasuke no consulta servicios, no mide disponibilidad y no decide si algo está caído. Conoce componentes y
  comunicados.
- **Todo funciona sin integraciones** (ADR-0037): una persona puede crear, publicar y cerrar un comunicado desde el panel.
- **La aplicación se llama «Tasuke Shirase»**: *shirase* (知らせ) es «aviso» o «noticia». Como «Dojo», el
  nombre vive solo en el panel. El cliente ve «Estado del servicio». Falta revisar los registros de marcas antes de usarlo
  en público.
- **Se dice «comunicado»** (`Bulletin` *(propuesto)*, en el contexto `bulletins`) y no «aviso», porque «aviso» ya nombra
  los avisos del sistema al cliente (ADR-0053, ADR-0085) y las notificaciones a los agentes.

### 2. El comunicado

| Tipo | Etapas | Para qué |
|---|---|---|
| Incidente | Investigando → Identificado → En observación → Resuelto | Algo falla ahora |
| Mantención | Programada → En curso → Terminada | Un corte previsto, con inicio y fin |

- **Contenido:** título, texto, componentes afectados y a quién le llega. Un incidente dice además, por componente, si está
  «Con problemas» o «Caído».
- **Nace como borrador.** Solo lo publicado llega al cliente. Un borrador se puede descartar.
- **Cada actualización se suma a las anteriores,** con su hora. Corregir una ya publicada la marca como «Editada» y queda
  en la auditoría.
- **Las etapas no son obligatorias en orden.** Un incidente puede pasar de «Investigando» a «Resuelto», y uno en
  observación puede volver a «Investigando».
- **Una mantención no cambia de etapa sola.** Al llegar la hora, el panel lo recuerda a quien publica.
- **Quien publica una mantención elige desde cuándo la ve el cliente:** desde que la publica o desde otro día. Una mantención
  avisada con un mes no tiene por qué ocupar el widget todo ese mes.
- **A quién le llega:** a todos los clientes que ven alguno de sus componentes (§3), o solo a algunas empresas. Un contacto
  sin empresa ve solo los que son para todos.
- **Antes de publicar, el panel muestra dónde se verá:** componentes, widgets y empresas. No hay ventana para deshacer:
  un comunicado equivocado se corrige o se cierra.

### 3. Componentes, reunidos en grupos

Los componentes son de la organización. Se pueden reunir en **grupos de componentes**, uno por cada sistema que ofrece:

| Grupo | Componentes | Se ve en |
|---|---|---|
| iBuilder | Ingreso, Asistencia, App Onsite | El widget de iBuilder |
| IConstruye | Ingreso, Compras, Facturación | El widget de IConstruye |
| Agilice | Ingreso, Documentos | El widget de Agilice |

**El componente**
- `ServiceComponent` *(propuesto)* tiene nombre, descripción opcional y orden. El nombre es único dentro de su grupo, así que
  «Ingreso» puede estar en los tres.
- **Se nombra por lo que el cliente hace, no por el servicio técnico.** El panel recomienda entre 5 y 10 por grupo y admite
  hasta 30 *(propuesto)*.
- **Su estado sale de los comunicados publicados,** del más leve al peor: «Operativo», «En mantención», «Con problemas» y
  «Caído». Sin ninguno abierto dice «Operativo», que significa «sin problemas informados», no «medido». Una mantención lo
  deja «En mantención» solo mientras está «En curso»: «Programada» no lo cambia.
- Uno en uso se archiva, no se elimina.

**El grupo**
- `ComponentGroup` *(propuesto)* tiene nombre y orden, y un solo nivel: no hay grupos dentro de grupos.
- **Es opcional.** Una empresa con un solo sistema puede no usar ninguno.
- **Su estado es el peor de sus componentes.**
- **No es un producto de Tasuke.** Un producto recibe tickets y tiene mesa de ayuda, temas y flujo; un grupo de componentes
  solo dice qué se puede caer. iBuilder es un grupo, aunque sus tickets se repartan entre Mesa de Ayuda, Tecnología y
  Facturación. Lo que los une es el widget: por ahí el cliente ve el estado y abre su consulta.
- Tampoco es un grupo de productos (ADR-0116), que reúne productos en un widget.

**Dónde se ve**
- **Se elige en el grupo, y vale para todos sus componentes:** en todos los widgets o en algunos. Un widget es el de un
  producto o el de un grupo de productos. Un componente sin grupo lo elige por su cuenta.
- **Si la organización tiene más de un widget, hay que elegirlo al crear el grupo.** Así los clientes de un sistema no se
  enteran por error de las fallas de otro.
- **«Todos los widgets» incluye los que se agreguen después,** y el panel lo dice al elegirlo.
- **Con un solo widget no se pregunta, y se guarda ese widget, no «todos».** Así, el día que la organización agregue otro
  sistema, sus clientes no empiezan a ver las fallas del primero.
- Eliminar un producto o un grupo de productos quita su widget de donde estaba elegido. Un grupo de componentes que se queda
  sin ninguno no se ve en ningún widget, nunca en todos.
- **La API filtra** según el token del cliente. Lo que un widget no muestra nunca llega a ese navegador.
- **Dos sistemas que comparten el mismo widget no se pueden separar:** para Tasuke son los mismos clientes.
- Un comunicado puede afectar componentes de varios grupos. Cada cliente ve solo los suyos, pero el texto es uno: el panel
  recuerda no nombrar otro sistema y sugiere publicar dos comunicados si hace falta.

### 4. Qué ve el cliente en el widget

```
abre la ayuda → ve el comunicado → «Me pasa lo mismo»   (no abre un ticket)
                                 → «Abrir consulta»     (el ticket nace vinculado)
```

- **Aparece en el inicio y al empezar una consulta nueva,** arriba del formulario. Los incidentes van antes que las
  mantenciones.
- **Nunca bloquea.** No hay un paso obligatorio, y «Enviar» sigue visible, igual que con las sugerencias (ADR-0170 §4).
- **«Me pasa lo mismo»** registra al contacto una sola vez en un incidente abierto. El equipo ve a cuántos afecta sin
  recibir un ticket de cada uno. No le promete una respuesta: el widget dice que siga el estado ahí.
- **Al resolverse** sigue visible 24 horas *(propuesto)* como «Resuelto».
- **Se nombra el componente, y también su grupo si ese widget muestra más de uno:** «IConstruye · Facturación». Nunca se
  nombra un producto de Tasuke, que puede ser un área interna (ADR-0116 §6).
- **Cada sistema puede construir su propio cartel** con la misma información, desde `/v1` y `@tasuke/sdk` (ADR-0016).

### 5. El vínculo con los tickets

El comunicado es de la organización, pero cada ticket sigue siendo de su producto y de su mesa de ayuda.

- La mesa de ayuda dueña de un ticket lo vincula a un comunicado, desde el ticket o desde el comunicado. Este ofrece los
  tickets abiertos desde el inicio del incidente, sin marcar ninguno.
- **Es un vínculo propio, no el de «relacionado».** Ese une dos tickets del mismo producto y pide elegir uno principal
  (ADR-0076 §1). Un incidente puede traer tickets de varios productos y no tiene uno principal.
- **La respuesta común suma un grupo:** los tickets de un producto vinculados a un comunicado. Rigen las reglas de
  ADR-0076: el agente ve y elige los destinatarios, hay hasta 200 por envío y cada uno pasa por `ReplyToCustomer`. Si hay
  tickets de varios productos, se envía una por producto.
- **Un comunicado nunca responde, cierra ni cambia un ticket,** ni pausa su SLA. Al resolverlo, el panel recuerda cuántos
  tickets vinculados siguen abiertos.

### 6. La conexión con el monitoreo

New Relic, Datadog, Grafana y Alertmanager (Prometheus) pueden enviar un `POST` cuando una alerta se dispara. Tasuke recibe
esa señal; no consulta a la herramienta.

- **Una conexión por herramienta, no una por servicio.** Es de la organización, como los componentes. Las claves de API
  actuales son de un producto, así que esta credencial es nueva.
- **La credencial solo sirve para enviar señales:** no lee ni publica nada. Se muestra una vez, se guarda como hash y se
  puede rotar o revocar. Viaja en la cabecera `X-Monitoring-Key` *(propuesto)*, distinta de la de las claves de API.
- **Al cambiarla, la anterior sirve 24 horas más,** así no se pierde una alerta mientras alguien pega la nueva en la
  herramienta. Si se filtró, se corta en el momento.
- **Cada señal dice tres cosas:** qué alerta es, si se disparó o se recuperó, y qué servicios afecta.

`POST /v1/monitoring/signals` *(propuesto)*, con las variables de Datadog como ejemplo:

```json
{
  "externalId": "$ALERT_CYCLE_KEY",
  "signal": "$ALERT_TRANSITION",
  "services": ["$TAGS[service]"]
}
```

**Cómo se traduce cada herramienta**

| Herramienta | Identificador | Se disparó | Se recuperó |
|---|---|---|---|
| [New Relic](https://docs.newrelic.com/docs/alerts/get-notified/custom-variables-alert-event-workflows/) | `issueId` | `ACTIVATED` | `CLOSED` |
| [Datadog](https://docs.datadoghq.com/integrations/webhooks/) | `$ALERT_CYCLE_KEY` | `Triggered`, `Re-Triggered` | `Recovered` |
| [Grafana](https://grafana.com/docs/grafana/latest/alerting/configure-notifications/manage-contact-points/integrations/webhook-notifier/) | `groupKey` | `firing` | `resolved` |
| [Alertmanager](https://prometheus.io/docs/alerting/latest/configuration/) | `groupKey` | `firing` | `resolved` |

- **Dos formatos de entrada:** el propio, para toda herramienta que permita editar el cuerpo, y el original de Alertmanager
  y Grafana, que comparten los campos necesarios. En el segundo, la conexión define qué etiqueta nombra al servicio.
- **Una palabra desconocida no crea nada.** La conexión muestra las señales de los últimos 7 días, también las ignoradas:
  qué hizo cada una, o por qué no hizo nada.

**Qué pasa al recibir una señal**

| Señal | Sin incidente abierto para esos componentes | Con un borrador o un incidente publicado |
|---|---|---|
| Se disparó | Crea un borrador y avisa a quien publica | Se suma al más reciente; sugiere componentes si trae otros |
| Se recuperó | No hace nada | Con todas recuperadas: el borrador dice «Recuperado»; el publicado sugiere «En observación» |

- **Una máquina nunca publica ni cierra.** Una falsa alarma ante todos los clientes cuesta más que unos minutos de demora.
- **Repetir una señal no duplica.** El identificador vale para esa conexión mientras el comunicado siga abierto. `groupKey`
  nombra al grupo de alertas y no a cada caída, así que después de cerrarlo una señal nueva abre otro borrador.
- **El borrador trae escrito un texto prudente,** hecho solo con los nombres de los componentes: «Algunas personas pueden
  tener problemas con Ingreso». No elige si están «Con problemas» o «Caídos», porque la alerta no lo sabe.
- **Varios borradores se pueden juntar a mano** en uno, o sumar a un incidente publicado: una misma falla puede llegar como
  alertas que no comparten componentes.
- **Un borrador recuperado que nadie publicó se descarta solo** a las 24 horas *(propuesto)* y queda en el historial, igual
  que los que descarta una persona.
- **Descartar un borrador calla sus alertas,** que siguen activas. No crean otro hasta que se recuperen y vuelvan a fallar, o
  hasta pasar 24 horas sin repetirse.
- **Lo que llega es un dato sin confianza y es interno.** El panel lo muestra como texto simple junto al borrador, nunca lo
  copia al texto para el cliente y no lo escribe en los registros.
- **Resguardos:** límite de tamaño y de ritmo por conexión, y el mismo 401 genérico para toda credencial que no sirve. La
  señal se guarda y se procesa aparte.
- **El actor es `INTEGRATION`** (ADR-0126), con un cambio: hoy lleva siempre un producto y solo existe para Linear. Una señal
  no es de ningún producto.

### 7. De qué componente es cada servicio

Tasuke no lo adivina: lo dice una tabla de la organización. Un servicio puede ir a varios componentes, y un componente
puede reunir varios servicios. Con nombres de ejemplo:

| Servicio, como llega en la señal | Componentes |
|---|---|
| `invoices-api` | IConstruye · Facturación |
| `payments-api` | IConstruye · Facturación |
| `auth-api` | Ingreso de los tres grupos |

- **Un servicio sin asignar no se pierde:** crea un borrador «Sin componente». Quien lo atiende elige los componentes y
  puede guardar esa elección en la tabla, que así se completa con el uso.
- **La tabla sugiere, no decide el impacto.** Una API lenta puede no notarse. Quien publica confirma los componentes y si
  están «Con problemas» o «Caídos».
- **El nombre técnico nunca llega al cliente,** ni en el widget ni en la API para clientes.

### 8. La página pública de estado

Le muestra cómo está un sistema a cualquiera que tenga el enlace, sin iniciar sesión. Es opcional y viene apagada.

**Qué páginas hay**
- **Una por grupo, y una general.** Cada una se enciende aparte y tiene su propia dirección, para enviarle a un cliente solo
  la de su sistema.
- **La de un grupo no nombra ni enlaza a otro.** La general reúne los grupos que tienen la suya encendida: uno apagado no
  aparece ni se menciona.
- **Los componentes sin grupo salen solo en la general,** y se encienden todos juntos. Si la general ya está encendida, el panel
  pregunta antes.
- **Sin ningún componente que mostrar, responde como una apagada,** y el panel dice por qué.

**Qué muestra**
- Los componentes por grupo con su estado, los comunicados abiertos, las mantenciones por venir y lo que se cerró en los
  últimos 90 días.
- **Solo comunicados para todos los clientes.** Uno dirigido a ciertas empresas nunca aparece, y el estado de un componente no
  lo delata: ahí sale solo de los comunicados que la página muestra.
- **De un comunicado que afecta a varios sistemas, cada página nombra solo los suyos.** El texto es uno (§3).
- **No mira en qué widgets se ve un grupo (§3).** Encender su página es otra decisión, y antes de tomarla el panel nombra cada
  componente que se hace público. Después, el diálogo del grupo sigue diciendo que ahí lo ve cualquiera con el enlace.
- **Los últimos 90 días son una lista por mes o una barra por día,** lo mismo en todas las páginas. Lo elige el administrador.
  - La barra tiene un cuadro por día y por componente, con el color de lo peor que se informó ese día. La lista queda debajo,
    plegada.
  - Ninguna de las dos dice un porcentaje: cuentan lo que se informó, no lo que se midió. Por eso un día tranquilo es «Sin
    comunicados», y no «Operativo».
- **Las horas van en una sola zona, y la página la nombra.** Empieza por la del navegador de quien enciende la primera.
- **Quien publica lo sabe antes.** El diálogo para publicar nombra cada página que mostrará el comunicado, y «Componentes» dice
  qué se ve en una. Abrir a todas las empresas uno que era para algunas también lo hace público, y el panel lo advierte.

**En qué dirección**
- **Termina en un nombre corto,** propuesto a partir del grupo y único en la organización. Se guarda al encender la página, así
  que renombrar el grupo no rompe un enlace. Apagada, la conserva mientras un administrador no se la dé a otra.
- **Una página con un dominio para ella sola no reserva el final que no muestra** *(corregido el 2026-12-28)*. Antes se rechazaba
  como dirección de otra página, sin que se viera en ninguna. Ahora se le da a la que lo pide, y la primera no se mueve. Un enlace
  sin dominio que terminaba así pasa a abrir la otra, y el panel lo dice antes de guardar.
- **Si se cambia, la anterior lleva a la nueva** mientras la página esté encendida, también al pasar de un dominio a otro. Vale
  para las últimas diez con dominio y las últimas diez sin él, y deja de valer si un administrador le da esa dirección a otra
  página.
- **Puede responder en un dominio de ese sistema, o en uno que comparte con otras:** `status.ventas.com`, o
  `status.empresa.com/ventas`.
  - Los agrega quien opera la instalación, con su registro DNS y su certificado
    ([13](../13-instalacion/03-configuracion.md#dominios-para-las-páginas-de-estado)). El administrador elige en el panel cuál
    usa cada página, y el panel propone el que lleva el nombre de su sistema.
  - En un dominio responden solo sus páginas. Pedida ahí la de otro, es una que no está disponible.
  - Sin dominio, responde en la dirección para clientes (ADR-0170 §8) y, si no hay, en la de la instalación. Ahí vuelve también
    cuando su dominio se quita, y los enlaces con ese dominio dejan de servir.
  - En el servicio alojado espera, como la dirección para clientes, a que una organización pueda usar dominios propios.
- **Una apagada, una que nunca existió y un enlace mal copiado responden lo mismo,** sin decir cuál es.
- **Si no se puede mostrar en ese momento, también responde una página,** que pide volver a intentarlo en un minuto. No dice por
  qué ni que el servicio esté mal: quien la abre suele hacerlo justo cuando algo falla.

**Qué cuida**
- **No recoge nada,** igual que las páginas públicas de la academia (ADR-0170 §2). No tiene scripts ni cookies, y pide no
  aparecer en buscadores. Usa la marca de la organización (ADR-0163).
- **Vive en la misma instalación, así que una caída total también se la lleva.** Sirve para fallas parciales, y el panel lo
  dice al encenderla.
- **Una copia externa queda para después,** si una organización la pide: un archivo HTML que Tasuke guarda en otra
  infraestructura cada vez que se publica algo. Se podría leer con Tasuke caído, pero mostraría lo último guardado, porque
  nadie podría publicar.

### 9. Quién hace qué

| Acción | Rol en Desk | Publicador *(propuesto)* | Admin. organización |
|---|---|---|---|
| Ver los comunicados y borradores | ✅ | ✅ | ✅ |
| Crear un borrador | ✅, salvo Lector | ✅ | ✅ |
| Publicar, actualizar y cerrar | ❌ | ✅ | ✅ |
| Asignar un servicio a sus componentes | ❌ | ✅ | ✅ |
| Definir componentes y grupos, dónde se ven y la página pública | ❌ | ❌ | ✅ |
| Ver en el panel las páginas de estado, y copiar su enlace | ✅ | ✅ | ✅ |
| Crear, rotar o revocar una conexión de monitoreo | ❌ | ❌ | ✅ |

- **El rol es de la organización,** a diferencia de los de Desk y Dojo, que se dan en cada producto. Quien publica puede
  hacerlo para todos los grupos, así que deberían ser pocas personas.
- **Shirase lo tiene** quien tenga un rol en Desk, el Publicador o la administración de la organización. Un rol solo en Dojo
  no lo da.
- **Un token de acceso personal (ADR-0131) no lleva el rol Publicador,** como no lleva el de administración: nada que llegue a
  los clientes sin poder deshacerse se publica desde un script.
- **Un solo rol nuevo.** Quien escribe también publica: un incidente a la madrugada no puede esperar a una segunda persona.
- **No da acceso a los tickets.** Quien solo tiene este rol ve cuántos hay vinculados, nunca cuáles.
- En Shirase no se elige un producto. El selector de aplicación conserva el que estaba abierto para cuando se vuelve a Desk
  o a Dojo.

**Lo que su menú comparte con el de Desk** *(decidido por el dueño del producto, 2026-12-28)*

Debajo de sus propias páginas, el menú de Shirase tiene la configuración de la organización que usa:

| En el menú de Shirase | Para qué la usa |
|---|---|
| «Productos» y «Grupos» | Los comunicados se ven en sus widgets (§3) |
| «Marca» y «Páginas públicas» | Dan su aspecto a las páginas de estado (§8) |
| «Personas» y «Acceso» | Ahí se da el rol Publicador y se define cómo entra el equipo |

- **Son las mismas páginas de Desk, con los mismos permisos,** y se leen en la aplicación de donde se viene, como las que comparte
  Dojo ([ADR-0170](0170-academia-para-clientes.md) §8). Solo las ve quien administra la organización: quien solo publica no
  encuentra nada nuevo.
- **No tiene nada de un producto,** porque Shirase es de la organización. Lo que solo sirve a los tickets queda en Desk, también
  «Claves de API»: una clave no alcanza a los comunicados.

**Qué queda registrado**
- **En la auditoría** quedan publicar, actualizar, corregir, cerrar, cambiar dónde se ve
  un grupo, cambiar la tabla y crear, rotar o revocar una conexión. También encender o apagar una página pública, y cambiar su
  dirección o lo que comparten todas.

### 10. Reglas de oro y datos personales

- **Regla 1:** un comunicado se muestra donde el cliente mira, como un artículo de la academia. No sale por el puerto de
  salida ni lleva contenido de un ticket, así que la regla no cambia. Enviarlo por correo sí la tocaría y queda fuera.
- **Reglas 2 y 7:** las señales, los nombres de servicios y los borradores son internos. Lo que Tasuke escriba en Slack o en
  una notificación sobre un comunicado no lleva datos de clientes, solo cantidades.
- **Regla 3:** la conexión es un adaptador con un actor identificado, y solo prepara borradores.
- **«Me pasa lo mismo»** guarda contacto, comunicado y fecha. Quiénes son lo ve solo la mesa de ayuda del producto que
  conoce a ese contacto; los demás ven la cantidad. Se borra 90 días después del cierre *(propuesto)* o con los datos de esa
  persona. No es un evento, porque ni el outbox ni la auditoría se borran con esos datos.

### 11. Etapas

| Etapa | Entrega | Condición para empezar |
|---|---|---|
| 1. Comunicados | La aplicación, los componentes y sus grupos, el widget, «Me pasa lo mismo» y el vínculo con los tickets | Los tickets de producción muestran que varios clientes escriben por la misma falla |
| 2. Monitoreo | La conexión, los dos formatos y la tabla de servicios | La etapa 1 usada en incidentes reales |
| 3. Página pública | §8 | Una organización que la pida |

- Cada etapa sirve sola. La 1 funciona en cualquier empresa sin conectar nada.
- **La condición de la etapa 1 todavía no está comprobada.** Contar tickets por semana y por tema no alcanza: hay que leer
  una muestra y ver si varios clientes describen la misma falla en las mismas horas.

## Consecuencias

**A favor**
- El cliente se entera antes de escribir, y una caída genera menos tickets repetidos.
- La mesa de ayuda sabe a cuántos afecta un incidente y les responde juntos.
- Cambiar de herramienta de monitoreo no toca el núcleo: cambia una conexión.
- El nombre que ve el cliente se decide en Tasuke, sin pedirle cambios a infraestructura.
- Una organización con varios sistemas los administra juntos, y cada cliente ve solo el suyo.

**En contra**
- Alguien tiene que publicar y actualizar. Un incidente sin actualizaciones durante horas genera más desconfianza
  que no avisar.
- «Operativo» puede ser falso si nadie informó el problema.
- Suma un contexto, una aplicación, un rol, una credencial y pantallas.
- Elegir mal dónde se ve un grupo muestra una falla a clientes de otro sistema. Por eso se elige al crearlo y se repite antes
  de publicar.
- La tabla de servicios se mantiene a mano. Un servicio renombrado vuelve a llegar «Sin componente».
- Una herramienta externa necesita que la API sea accesible desde internet. Una instalación cerrada solo recibe señales de
  su propia red.
- Si Tasuke comparte infraestructura con los productos, una caída grande puede dejar sin comunicado justo cuando más falta.

## Alternativas consideradas

- **Que Tasuke monitoree los servicios.** Descartada: ya hay herramientas para eso, y ataría el producto a los sistemas de
  cada empresa.
- **Un adaptador por herramienta.** Descartada para empezar: el formato propio cubre a las que permiten editar el cuerpo. Se
  puede sumar uno sin tocar el núcleo.
- **Publicar solo lo que dice el monitor.** Descartada: una falsa alarma llegaría a todos, y un monitor no conoce el impacto
  para el cliente.
- **Un webhook por servicio, o la clave de API de cada producto.** Descartada: con decenas de servicios compartidos habría
  que repetir la misma configuración muchas veces.
- **Etiquetar cada alerta con su componente en la herramienta.** Descartada como regla: el nombre para el cliente quedaría
  en manos de infraestructura. Quien lo prefiera puede enviarlo como nombre del servicio.
- **Mostrar cada servicio en la página.** Descartada: el cliente no reconoce esos nombres, y expone la arquitectura.
- **Contratar una página de estado.** Resuelve el alojamiento aparte, pero no conoce a los clientes, sus empresas ni sus
  tickets, y no aparece en el widget. Una empresa que ya tiene una puede seguir usándola.
- **Componentes y comunicados de cada producto.** Descartada por el dueño del producto, 2026-12-26: un producto de Tasuke
  puede ser un área, y una caída es un solo hecho para toda la organización.
- **Una sección «Comunicados» dentro de Desk.** Descartada, aunque es más barata: sin selector ni rol aparte.
  Obligaría a dar acceso a los tickets a quien solo publica, como producto o infraestructura.

## Fuera de alcance

- Novedades del producto y recorridos guiados: van en ADR-0174.
- Suscripción por correo a los comunicados. Toca la regla de oro 1 y pide su propia decisión.
- Webhooks salientes para otros sistemas, que ya están en el backlog de [08](../08-roadmap.md).
- Porcentaje de disponibilidad: Tasuke no mide, así que no puede informarlo. Mostrar el que mide una herramienta pide su propia
  decisión.
- Crear un comunicado desde una automatización, desde Slack o desde un cliente MCP.
- Comunicados en varios idiomas.
- La copia externa de la página pública (§8).
- Limitar a un Publicador a algunos grupos de componentes. Se puede sumar sin cambiar lo demás.

## Comprobado para la etapa 2

La tabla de §6 salió de la documentación de cada herramienta, leída el 2026-12-26. Al día siguiente se comprobó:

- **Un solo lector sirve para los formatos originales de Alertmanager y Grafana.** Se probó con los programas reales,
  Alertmanager 0.35.1 y Grafana 13.3.2, que además pueden agregar nuestra cabecera. Mientras una alerta del grupo siga activa,
  su `status` dice `firing` y la que ya se recuperó va al lado, como `resolved`. Por eso, de un grupo que falla se leen solo
  los servicios de las alertas activas.
- **New Relic avisa al cerrar un issue,** según su
  [documentación](https://docs.newrelic.com/docs/alerts/get-notified/alert-event-workflows/): «Closed» viene encendido, y
  «Activated» se enciende en el workflow.
- **En New Relic, el servicio es la política de alertas.** Desde el 2026-12-28, el cuerpo que da el panel la nombra con
  `accumulations.policyName`: toda alerta sale de una. Antes nombraba la entidad, que
  [puede faltar](https://docs.newrelic.com/docs/alerts/create-alert/condition-details/alert-event-attributes/) porque una
  alerta también puede apuntar a una consulta, y New Relic
  [no guarda un cuerpo](https://docs.newrelic.com/docs/alerts/get-notified/message-templates/) al que le falta un dato anidado.
  `entitiesData.names` sigue sirviendo para quien vigila muchas aplicaciones con una sola política.
- **Alertmanager permite editar el cuerpo desde la 0.32.0,** según su
  [registro de cambios](https://raw.githubusercontent.com/prometheus/alertmanager/main/CHANGELOG.md). No hace falta: su formato
  original alcanza.

Falta probar New Relic y Datadog con una cuenta real, sobre todo cómo escriben una lista de servicios en el cuerpo. Si llega
algo que no entendemos, la conexión lo muestra como una señal ignorada, con el motivo.

## Preguntas abiertas

Ninguna. El dueño del producto las resolvió el 2026-12-26; sus respuestas están en el encabezado.
