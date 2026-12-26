# ADR-0174: Novedades y recorridos guiados en Dojo

- Estado: Propuesta
- Implementación: Pendiente (el ADR no está aceptado)
- Fecha: 2026-12-26
- Pedido por el dueño del producto, 2026-12-26: ofrecer en Tasuke avisos de mejora y pasos guiados, como función para
  cualquier empresa y no para un caso de iBuilder.
- Decidido por el dueño del producto, 2026-12-26:
  - Van en Dojo, y en el orden de las etapas de §9.
  - Son de un producto, como los artículos, y se elige en qué grupos de productos se ven (§2). iBuilder empieza por Mesa de
    Ayuda, donde están sus artículos.
  - Un cliente ve como máximo una novedad en «Ventana» cada 7 días (§3).
  - El primer recorrido de iBuilder es el del artículo «Aprobar horas extras, de a una o todas juntas» (§9).
- El resto lo propone este ADR y está por confirmar.
- Modificaría, al aceptarse:
  - [ADR-0170](0170-academia-para-clientes.md) (§1: el botón «Mostrarme cómo» de un artículo; §9: qué puede hacer cada rol
    de Dojo; §10: los datos que se guardan de cada persona)
  - [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (§6: el inicio del widget suma «Novedades»)
- Relacionada con: [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (identidad del cliente),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (empresas),
  [ADR-0044](0044-origenes-permitidos-del-widget.md) (orígenes permitidos),
  [ADR-0113](0113-distribuir-el-widget-desde-la-api.md) (cómo llega el widget a los productos),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (grupos de productos),
  [ADR-0163](0163-marca-y-paginas-publicas.md) (marca),
  [ADR-0173](0173-comunicados-y-estado-del-servicio.md) (incidentes y mantenciones, Propuesta)

**En resumen:** Dojo suma dos formas de enseñar dentro del producto. Una **novedad** cuenta una mejora con imagen, texto y
un botón. Un **recorrido** acompaña al cliente paso a paso sobre la pantalla real. Las dos llegan por el widget que el
producto ya tiene instalado.

| Tema | Propuesta |
|---|---|
| Dónde vive | En Dojo, con sus roles Autor y Editor (§1 y §7) |
| De quién es | De un producto. Se elige en qué grupos de productos se ve (§2) |
| Novedad | Bloques fijos con la marca del producto, sin HTML libre (§2) |
| Frecuencia | Una vez por persona, y nunca durante un incidente (§3) |
| Recorrido | Señala elementos que el producto marca en su código (§4) |
| Cómo empieza | Desde un artículo, una novedad o el propio producto (§4) |
| Resultado | Cuántos lo terminan, y los tickets de ese tema antes y después (§6) |

## Contexto

Dojo explica con artículos, videos y rutas. Quedan dos huecos:

- **Una mejora que nadie conoce.** El cliente solo se entera si entra a la academia o si alguien le avisa por otro medio.
- **Un artículo que se entiende y no se logra aplicar.** Leer «haz clic en Subir» no muestra dónde está ese botón.

Hay herramientas dedicadas a esto. Userpilot, por ejemplo, elige
[a quién y con qué frecuencia](https://docs.userpilot.com/in-app-engagement/flows/getting-started/flow-settings.md) mostrar
un flujo según la página, un evento o un segmento, y [cobra por usuarios activos al mes](https://userpilot.com/pricing/)
(leído el 2026-12-26). Tasuke no busca reemplazarlas. Lo que puede sumar es tener en un mismo lugar los tickets, los
artículos y el widget:

```
muchos tickets de un tema → artículo → «Mostrarme cómo» → ¿bajaron los tickets de ese tema?
```

Lo que ya existe y se reutiliza: el botón de ayuda, que identifica al cliente y consulta la API al cargar cada página; los
roles y los artículos de Dojo; las imágenes de los artículos; la marca; las empresas.

## Decisión

Los nombres marcados *(propuesto)* no existen en el código.

### 1. Por qué en Dojo

| Aplicación | Para qué |
|---|---|
| Desk | Responderle al cliente |
| Dojo | Enseñarle: artículos, rutas, novedades y recorridos |
| Shirase (ADR-0173) | Avisarle de incidentes y mantenciones |

- Un incidente es urgente y lo publica soporte. Una novedad se prepara con tiempo, tiene diseño y suele escribirla otra
  área. Mezcladas, una mejora le quitaría atención a una caída.
- **Se dice «novedad»** (`NewsItem` *(propuesto)*) y no «aviso», que ya nombra los avisos del sistema al cliente. Un
  recorrido es un `GuidedTour` *(propuesto)*. Los dos viven en el contexto `knowledge`.

### 2. La novedad

**No es un artículo.** Son dos contenidos distintos, cada uno con su lugar en el menú de Dojo:

| | Novedad | Artículo |
|---|---|---|
| Responde a | ¿Qué cambió? | ¿Cómo se hace? |
| Largo | Unas líneas | Lo que haga falta |
| Dura | Hasta su fecha de fin | Mientras siga vigente (ADR-0170 §3) |
| Dónde aparece | En la página del producto y en «Novedades», en el widget | En la academia, el buscador, las rutas y las sugerencias |

- **Una novedad nunca aparece en la academia,** ni en el buscador ni en las sugerencias.
- **Si la mejora necesita explicación, se escribe o se actualiza el artículo** y la novedad lo enlaza. El artículo explica cómo
  se hace, sin decir que es nuevo, así que sigue sirviendo cuando la novedad termina.

**Cómo es**
- **Bloques fijos:** título, texto de hasta 280 caracteres *(propuesto)*, una imagen opcional con su texto alternativo y un
  botón opcional. Toma la marca del producto (ADR-0163) y sus temas claro y oscuro.
- **El botón hace una sola cosa:** abrir un artículo, iniciar un recorrido o ir a una dirección `https`. Sin él, la novedad
  solo tiene «Entendido», que la cierra.
- **Dos formatos:** «Tarjeta», en una esquina y sin interrumpir, es el de siempre. «Ventana», en el centro, queda para lo
  importante.
- **Estados:** borrador, publicada y archivada, con fecha de inicio y de fin. Dura 30 días si nadie elige otra *(propuesto)*.
- **Es de un producto,** como un artículo, y usa sus mismos roles.
- **Dónde se ve:** en los grupos de productos (ADR-0116) que se elijan, entre los que incluyen a ese producto. Cada grupo es un
  widget. Así, una mesa de ayuda que atiende varios sistemas no le muestra a los clientes de uno la mejora de otro.
  - Si el producto tiene además su propio widget, con `product-key`, aparece como una opción más.
  - Con más de una opción hay que elegir; con una sola, se usa esa.
  - Si el producto sale de un grupo, sus novedades dejan de verse ahí.
- **A quién le llega:** a todos los clientes de esos widgets o a algunas empresas. Un contacto sin empresa ve solo las que son
  para todos. La API filtra: la novedad de otro grupo o de otra empresa nunca llega a ese navegador.
- **Un artículo enlazado lo pueden leer todos los clientes del producto** (ADR-0170 §2), aunque la novedad sea para algunas
  empresas. El editor lo recuerda al elegirlo.
- **No admite HTML propio.** El widget corre dentro de la página del producto, con la sesión del cliente abierta. Un script
  pegado ahí, incluso por error, podría leer lo que ve o actuar en su nombre.

### 3. Cuándo se muestra

- **Una vez por persona,** en cualquier dispositivo. Cerrarla cuenta como vista.
- **Una por visita como máximo, y una «Ventana» cada 7 días.** Si hay varias, va primero la más reciente. Las
  vigentes quedan en «Novedades», dentro del widget.
- **El cliente puede apagarlas** con «No mostrar más novedades». Siguen en esa lista.
- **No aparece:**
  - mientras ese widget muestra un incidente abierto, si se acepta ADR-0173;
  - con el widget abierto o durante un recorrido;
  - en una página donde el producto puso `news="off"` *(propuesto)* en `<tasuke-launcher>`, como la de un pago o una firma.
- **Está apagada por defecto.** Cada producto la enciende con «Mostrar novedades» *(propuesto)*. Apagada, el widget no pide
  nada nuevo.
- En el widget de un grupo nunca se nombra el producto (ADR-0116 §6).

### 4. El recorrido

Es una lista ordenada de hasta 10 pasos *(propuesto)*. Cada paso tiene un texto corto y el nombre del elemento que señala.

**El producto marca sus elementos**

```html
<button data-tasuke-step="subir-documento">Subir</button>
```

- **La marca es un contrato estable.** Señalar por posición o por clase CSS se rompe con cualquier rediseño.
- **Sirve para cualquier empresa y tecnología:** Tasuke conoce el nombre, no la pantalla ni el framework.
- Un paso también puede no señalar nada y mostrarse en el centro, para abrir o cerrar el recorrido.

**Cómo empieza**

| Desde | Cómo |
|---|---|
| Un artículo | El botón «Mostrarme cómo» |
| Una novedad | Su botón |
| El propio producto | Una llamada al widget, por ejemplo desde su menú de ayuda |

El recorrido guarda la página donde empieza, de un origen permitido (ADR-0044). Si el cliente está en otra, el botón lo
lleva ahí. **Nunca empieza solo.**

**También elige sus grupos de productos,** con las reglas de §2, porque sus marcas están en las pantallas de un sistema. En los
demás widgets, el artículo se lee igual, sin el botón «Mostrarme cómo».

**Cómo se comporta**
- **Resalta el elemento sin bloquear la página.** El cliente avanza con «Siguiente» o usando el elemento señalado.
- **Nunca actúa por él:** no hace clic, no completa campos y no envía nada.
- **Sigue entre páginas** en la misma pestaña. Cerrarla lo termina.
- **Si no encuentra el elemento** en 10 segundos *(propuesto)*, lo dice y ofrece el artículo. Puede pasar porque la marca ya
  no está o porque el cliente no tiene permiso para verlo.
- **Se cierra en cualquier momento,** con el botón o con Escape. Funciona con teclado y lector de pantalla, y respeta la
  preferencia de reducir el movimiento. En un teléfono, el texto va al pie.
- **No llega a un `iframe` de otro origen** ni a un componente que esconde su contenido (Shadow DOM).
- **Va en un archivo aparte,** que se carga solo al iniciar un recorrido. El botón de ayuda no pesa más, igual que con la
  academia (ADR-0170 §8).

### 5. Armarlo y mantenerlo

- En el panel se escriben los pasos y el nombre de cada marca. Dojo muestra la línea que hay que agregar al código, lista
  para copiar.
- **«Probar en el producto»** *(propuesto)* abre la página de inicio con el borrador, mediante un enlace que vence en una
  hora. Muestra qué marcas faltan antes de publicar.
- **Avisa cuando se rompe.** Si un paso empieza a no encontrarse, el recorrido queda «Por revisar» y lo ve su responsable,
  como un artículo vencido (ADR-0170 §3).
- Archivar un recorrido quita el botón «Mostrarme cómo» del artículo. El artículo no cambia.

### 6. Qué se mide

- **De una novedad:** cuántas personas la vieron y cuántas usaron su botón.
- **De un recorrido:** cuántas lo empezaron, cuántas lo terminaron y en qué paso lo dejan.
- **Tickets del tema, antes y después.** Se comparan dos periodos iguales, para los temas del artículo que lo ofrece. El panel
  lo presenta como una comparación y no como una prueba: otras cosas pueden haber cambiado.
- Son cantidades, sin nombres. Las ve un Editor; la comparación pide además un rol en Desk, porque cuenta tickets (ADR-0170
  §4).
- **No se registra nada más** de lo que el cliente hace en la página.

### 7. Quién hace qué

| Acción | Autor | Editor | Admin. producto |
|---|---|---|---|
| Escribir una novedad o un recorrido, elegir dónde se ve y probarlo | ✅ | ✅ | ✅ |
| Publicar y archivar | ❌ | ✅ | ✅ |
| Encender «Mostrar novedades» | ❌ | ❌ | ✅ |

- **No hace falta un rol nuevo.** Marketing puede ser Autor sin acceso a ningún ticket (ADR-0170 §9).
- En la auditoría quedan publicar, archivar, cambiar a quién le llega y encender o apagar el ajuste.

### 8. Reglas de oro y datos personales

- **Regla 1:** una novedad y un recorrido se muestran donde el cliente mira, como un artículo. No pasan por el puerto de
  salida ni llevan contenido de un ticket, así que la regla no cambia.
- **Se guarda de cada persona:** qué novedad vio y cuándo, si las apagó, y qué recorridos empezó y terminó. Se borra 90 días
  después de que la novedad vence o el recorrido se archiva *(propuesto)*, o con los datos de esa persona (ADR-0170 §10).
- **No es un evento,** porque ni el outbox ni la auditoría se purgan.
- **El recorrido no lee la página:** solo busca la marca. No copia ni envía textos, campos ni direcciones.

### 9. Etapas

| Etapa | Entrega | Condición para seguir |
|---|---|---|
| 1. Novedades | §2 y §3, con sus cantidades | Un producto que publique novedades y clientes que usen el botón |
| 2. Recorridos con marcas | §4 y §5, y la comparación de tickets | Recorridos que los clientes terminan, y equipos frenados por tener que pedir las marcas |
| 3. Editor visual | Armar un recorrido haciendo clic sobre la página | Necesita su propio ADR |

**El primer recorrido, en iBuilder,** es «Aprobar horas extras»: cuatro pasos en la plataforma, que el cliente hace solo y son
del tema «Asistencia». A quien le falta el permiso no le aparece el botón, así que también prueba qué pasa cuando un paso no se
encuentra (§4).

Cada etapa sirve sola. El editor visual es lo que más pesa para una empresa que no puede esperar a un desarrollador. También
es lo más caro, así que va después de comprobar que los recorridos se usan.

## Consecuencias

**A favor**
- Una mejora se cuenta dentro del producto, sin instalar nada más ni sumar otro proveedor.
- El artículo deja de ser solo lectura: el cliente lo hace mientras aprende.
- La mesa de ayuda ve si enseñar un tema coincide con menos tickets.
- En una instalación propia, los datos de uso no salen de la empresa, y no hay un cobro por usuario activo.

**En contra**
- Un recorrido depende de que un desarrollador agregue las marcas y las conserve.
- Toda ventana interrumpe. Los topes de §3 ayudan, pero una novedad sin interés molesta igual.
- Marketing pierde libertad de diseño frente a un HTML propio.
- Un producto que ya usa otra herramienta puede terminar con dos abriendo ventanas en la misma página.
- El widget suma una consulta por carga en los productos que encienden las novedades.
- Dojo suma dos tipos de contenido que mantener.

## Alternativas consideradas

- **HTML libre de marketing en la página.** Descartada por seguridad (§2).
- **HTML libre dentro de un `iframe` aislado y sin scripts.** Descartada para empezar: es seguro, pero cada pieza habría que
  adaptarla y probarla en teléfono, en tema oscuro y con lector de pantalla. Se puede sumar como otro formato.
- **Buscar los elementos por selector CSS, sin marcas.** Descartada como base: no pide cambios en el producto, pero falla sin
  avisar con cada rediseño. El editor visual de la etapa 3 tendrá que resolver esto.
- **Empezar por el editor visual.** Descartada: es la parte más cara, y todavía no se sabe si los recorridos se usan.
- **Ponerlas en Shirase, junto a los incidentes.** Descartada: otra urgencia, otro responsable y otro ritmo (§1).
- **Integrar una herramienta externa.** Descartada como única vía: sumaría un tercero con datos de los clientes, y no conoce
  sus tickets. Quien ya la tiene puede seguir usándola y dejar apagadas las novedades.

## Fuera de alcance

- Analítica de uso del producto, audiencias según lo que hizo cada persona y experimentos (pruebas A/B).
- Listas de tareas de bienvenida y encuestas dentro del producto.
- Novedades por correo. Tocarían la regla de oro 1.
- Recorridos en aplicaciones móviles nativas.
- Que terminar un recorrido complete un artículo o una ruta.
- Versiones por idioma de una novedad o de un recorrido. Si se suman, siguen la regla de
  [ADR-0172](0172-articulos-en-varios-idiomas.md).

## Preguntas abiertas

Ninguna. El dueño del producto las resolvió el 2026-12-26; sus respuestas están en el encabezado.
